# 部署

## 首次部署

1. 本机构建网页：`pnpm build:client`（需要 Cocos Creator 3.8.8）。
2. 把项目（含 `client/build/web-mobile`）传到装有 Docker Compose 的云主机。
3. 域名解析到主机，放行 80 和 443 端口（中国大陆主机需 ICP 备案）。
4. `cd deploy && cp .env.example .env`，填入域名。
5. `docker compose up -d --build`

发布会中断进行中的对局，请在无人游戏时进行。

## 备份

每天执行一次，例如 `crontab -e`：

```
0 4 * * * /path/to/deploy/backup.sh >> /var/log/fgf-backup.log 2>&1
```

## 恢复

```
docker compose stop server
docker compose run --rm --no-deps -v "$PWD/backups:/restore:ro" server \
  sh -c 'cp /restore/game-YYYY-MM-DD.db /data/game.db && rm -f /data/game.db-wal /data/game.db-shm'
docker compose start server
```
