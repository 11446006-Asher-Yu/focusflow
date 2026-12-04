#!/usr/bin/env bash
# 還原演練：把最新備份還原到暫時的資料庫 focusflow_restore_check，逐表比對筆數後刪除（不動正式資料庫）。
#   bash /srv/focusflow/deploy/restore-check.sh
set -euo pipefail
F=$(ls -t /srv/focusflow-data/backups/db/focusflow-*.dump | head -1)
echo "backup: $F"
cp "$F" /tmp/ff-restore.dump
chmod 644 /tmp/ff-restore.dump
sudo -u postgres dropdb --if-exists focusflow_restore_check
sudo -u postgres createdb focusflow_restore_check
sudo -u postgres pg_restore --no-owner --no-acl -d focusflow_restore_check /tmp/ff-restore.dump
rm -f /tmp/ff-restore.dump

cat > /tmp/ff-count.sql <<'SQL'
SELECT string_agg(relname || '=' || n, ',' ORDER BY relname)
FROM (
  SELECT c.relname,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', c.relname), false, true, '')))[1]::text::int AS n
  FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
  WHERE s.nspname = 'public' AND c.relkind = 'r'
) t;
SQL
chmod 644 /tmp/ff-count.sql
A=$(PGPASSWORD="$(cat ~/.focusflow_dbpass)" psql -h localhost -U focusflow -d focusflow -At -f /tmp/ff-count.sql)
B=$(sudo -u postgres psql -d focusflow_restore_check -At -f /tmp/ff-count.sql)
if [ "$A" = "$B" ]; then
  echo "MATCH: $(echo "$A" | tr ',' '\n' | wc -l) tables have identical row counts"
else
  echo "DIFF"; echo "prod:    $A"; echo "restore: $B"
fi
echo "$B" | tr ',' '\n' | grep -E '^(users|videos|segments|questions|course_videos)='
echo "embedded segments: $(sudo -u postgres psql -d focusflow_restore_check -At -c 'SELECT count(*) FROM segments WHERE embedding IS NOT NULL')"
echo "views: $(sudo -u postgres psql -d focusflow_restore_check -At -c "SELECT count(*) FROM pg_views WHERE schemaname = 'public'")"
rm -f /tmp/ff-count.sql
sudo -u postgres dropdb focusflow_restore_check
echo "restore db dropped"
