# 部署

服务器需要已安装 Docker Compose 和 Caddy（系统安装）。Caddy 负责 HTTPS 和网页，游戏服务在容器里只监听 `127.0.0.1:2567`。

## 首次部署

1. 本机打包：`pnpm pack:deploy`（需要 Cocos Creator 3.8.8），产物在 `release/friends-poker-deploy`。
2. 上传到服务器的 `/opt/friends-poker`（Caddy 用户需要能读取网页目录）。
3. 域名解析到服务器，放行 80 和 443 端口（中国大陆主机需 ICP 备案）。
4. `cd /opt/friends-poker/deploy && cp .env.example .env`，填入 `PUBLIC_ORIGIN`。
5. `docker compose up -d --build`
6. 把 `deploy/Caddyfile` 的内容粘贴到 `/etc/caddy/Caddyfile`，改成自己的域名，然后 `sudo systemctl reload caddy`。

## 更新

本机重新 `pnpm pack:deploy`，上传覆盖（保留服务器上的 `deploy/.env`），然后 `docker compose up -d --build`。网页文件更新后立即生效，不需要重载 Caddy。

发布会中断进行中的对局，请在无人游戏时进行。

## 备份

每天执行一次，例如 `crontab -e`：

```
0 4 * * * /opt/friends-poker/deploy/backup.sh >> /var/log/fgf-backup.log 2>&1
```

## 恢复

```
docker compose stop server
docker compose run --rm --no-deps -v "$PWD/backups:/restore:ro" server \
  sh -c 'cp /restore/game-YYYY-MM-DD.db /data/game.db && rm -f /data/game.db-wal /data/game.db-shm'
docker compose start server
```
