#!/usr/bin/env bash
# 正式資料庫每日備份（手冊 NFR-11）：由 systemd 計時器 focusflow-backup.timer 每天 03:00（台灣時間）執行。
#   手動執行：bash /srv/focusflow/deploy/backup.sh
#
# - pg_dump 自訂格式（-Fc，已壓縮，可用 pg_restore 選擇性還原），寫完先用 pg_restore --list 確認檔案可讀
# - 先寫到 .partial，確認無誤才改名，避免留下寫到一半的備份
# - 保留最近 BACKUP_KEEP_DAYS 天（預設 14）
# - 注意：備份和資料庫在同一顆磁碟，只能防誤刪、壞資料，不能防整台主機遺失（見 docs/deployment.md）
set -euo pipefail
umask 077                                   # 備份含個資與密碼雜湊，只有部署帳號能讀

BACKUP_DIR="${BACKUP_DIR:-/srv/focusflow-data/backups/db}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
DB_NAME="${DB_NAME:-focusflow}"
DB_USER="${DB_USER:-focusflow}"

mkdir -p "$BACKUP_DIR"
stamp="$(TZ=Asia/Taipei date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/${DB_NAME}-${stamp}.dump"

PGPASSWORD="$(cat ~/.focusflow_dbpass)" pg_dump -h localhost -U "$DB_USER" -d "$DB_NAME" -Fc -f "$target.partial"
pg_restore --list "$target.partial" > /dev/null          # 檔案損壞時這裡會失敗，不會留下壞備份
mv "$target.partial" "$target"

find "$BACKUP_DIR" -maxdepth 1 -name "${DB_NAME}-*.dump" -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -name "*.partial" -mmin +60 -delete      # 之前中斷留下的暫存檔

echo "backup ok: $target ($(du -h "$target" | cut -f1)); kept: $(ls "$BACKUP_DIR"/${DB_NAME}-*.dump | wc -l) file(s)"
