#!/usr/bin/env bash
# 在主機上執行：更新程式、測試、建置、重啟服務。
#   bash /srv/focusflow/deploy/deploy.sh
# 資料庫結構變更（db/migrations/*.sql）需另外手動套用。
set -euo pipefail
umask 022                          # 前端建置檔要讓 nginx 讀得到

cd /srv/focusflow
git pull --ff-only

cd backend
.venv/bin/pip install -q -r requirements-worker.txt -r requirements-dev.txt
if [ -f ~/.focusflow_testpass ]; then
  TEST_DATABASE_URL="postgresql://focusflow_test:$(cat ~/.focusflow_testpass)@localhost:5432/focusflow_test" \
    .venv/bin/python -m pytest -q -p no:warnings
fi

cd ../frontend
npm ci --silent
npm run build

sudo systemctl restart focusflow-api focusflow-worker
sleep 2
systemctl is-active focusflow-api focusflow-worker
curl -fsS http://127.0.0.1:8000/api/health && echo
