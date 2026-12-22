#!/bin/sh
# 生成数据库副本到 deploy/backups，保留 14 天。
set -eu
cd "$(dirname "$0")"
mkdir -p backups
file="backups/game-$(date +%F).db"
docker compose exec -T server sqlite3 /data/game.db ".backup /data/backup.tmp"
docker compose cp server:/data/backup.tmp "$file"
docker compose exec -T server sh -c 'sqlite3 /data/backup.tmp "PRAGMA integrity_check" | grep -qx ok && rm /data/backup.tmp'
find backups -name 'game-*.db' -mtime +13 -delete
echo "$file"
