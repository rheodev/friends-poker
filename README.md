# friends-poker（好友牌局）

面向熟人聚会的开源 H5 好友房扑克合集。兼容手机浏览器、电脑浏览器和微信内打开。

手机端默认强制横屏。点击大厅右上角或牌桌设置中的方向按钮，可依次切换「强制横屏 → 强制竖屏 → 跟随系统」，并自动记住选择。「跟随系统」按浏览器窗口方向显示，手机锁定竖屏时不会强制旋转。

支持在同一套房间、登录、断线重连与战绩结算系统中建房切换 5 种玩法：**炸金花**、**无限注德州扑克**、**斗地主**、**跑得快**、**牛牛**。

> 本项目仅使用娱乐积分记账，**不涉及**充值、兑换、转赠、抽水、公开匹配、机器人补位或语音/文字聊天。

## 界面预览

<p align="center">
  <img src="docs/screenshots/lobby.png" alt="游戏大厅" width="100%" />
  <br /><sub><b>游戏大厅</b></sub>
</p>

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/zjh.png" alt="炸金花" width="100%" /><br /><sub><b>炸金花</b></sub></td>
    <td align="center" width="50%"><img src="docs/screenshots/holdem.png" alt="德州扑克" width="100%" /><br /><sub><b>德州扑克</b></sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/ddz.png" alt="斗地主" width="100%" /><br /><sub><b>斗地主</b></sub></td>
    <td align="center" width="50%"><img src="docs/screenshots/pdk.png" alt="跑得快" width="100%" /><br /><sub><b>跑得快</b></sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/nn.png" alt="抢庄牛牛" width="100%" /><br /><sub><b>抢庄牛牛</b></sub></td>
    <td width="50%"></td>
  </tr>
</table>

## 支持玩法

| 玩法 | 人数 | 核心规则 |
|---|---|---|
| **炸金花** *(Fried Golden Flower)* | 2–6 人 | 52 张无大小王，每人 3 张；档位从 1 起翻倍，封顶 8 / 16 / 32（默认 8）；10 / 20 / 30 轮后开牌（默认 20）；235 默认关闭 |
| **无限注德州扑克** *(No-Limit Texas Hold'em)* | 2–6 人 | 盲注 1/2、2/4 或 5/10（默认 1/2）；带入 50 / 100 / 200 个大盲（默认 100），归零下局补回带入额；筹码净输赢乘底分计入积分；可开启全下后发两次（默认关闭） |
| **斗地主** *(Dou Di Zhu)* | 3 人 | 54 张含大小王；默认经典叫分，也可选抢地主；炸弹/王炸与春天翻倍，农民与地主逐对结算，封顶 64 / 256 倍或不封顶（默认 64）；加倍和明牌默认关闭，支持离线托管 |
| **跑得快** *(Pao De Kuai)* | 3 人 | 经典 16 张（48 张牌），黑桃 3 先手、有牌必出、报单顶大、炸弹现结、全关双倍，支持离线托管 |
| **牛牛** *(Niu Niu)* | 2–6 人 | 固定坐庄（首局默认随机，可选房主；庄倍 ×1，有牛或特殊牌型连庄，无牛顺时针换庄）：闲家全部下注后发 5 张，点按手牌开牌，发完 5 秒后自动开牌。抢庄牛牛：看 4 张抢庄（不抢或 ×1–×4），下注后补第 5 张自动开牌。闲家下注 ×1 / ×2 / ×3 / ×5，各阶段结束后统一揭晓倍数。五花牛 / 炸弹牛 / 五小牛：经典 ×5 / ×6 / ×8，疯狂 ×12 / ×15 / ×20。离线 5 秒自动托管，支持逐局查看战绩 |

五种玩法建房均可选 **5 / 10 / 20 / 30 局**（大厅默认 10）、**底分 1 / 2 / 5 / 10**（默认 1）、**行动限时 10 / 20 / 30 秒**（默认 20）。跑得快没有额外的规则选项。

更多规则细节见 [PLAN.md](docs/PLAN.md)、[PLAN-HOLDEM.md](docs/PLAN-HOLDEM.md)、[PLAN-DDZ-PDK.md](docs/PLAN-DDZ-PDK.md) 与 [PLAN-NIUNIU.md](docs/PLAN-NIUNIU.md)；房间规则升级见 [PLAN-UPGRADE.md](docs/PLAN-UPGRADE.md)。

## 技术栈

- **客户端**：Cocos Creator 3.8 LTS（`web-mobile` H5）、TypeScript
- **服务端**：Node.js ≥ 22、Colyseus 0.18、Express 5、TypeScript（`tsx`）
- **共享逻辑**：`@fgf/core`（牌型评估、出牌/比牌规则、协议定义），通过脚本同步至客户端
- **数据库**：SQLite（`better-sqlite3`）
- **测试**：Vitest、`tsc --noEmit`
- **部署**：Docker Compose + 服务器自带的 Caddy 2（自动申请 HTTPS 证书）

## 目录结构

```text
friends-poker/
├── packages/core/       # @fgf/core 共享游戏规则、牌型计算与协议
├── server/              # @fgf/server Colyseus + Express 服务端与 SQLite 存储
├── client/              # Cocos Creator 3.8 H5 客户端工程
├── scripts/
│   ├── sync-shared.mjs  # 同步 packages/core 与 Colyseus SDK 到 Cocos 工程
│   └── build-client.mjs # 调用 Cocos Creator 命令行构建 web-mobile 并注入预加载
├── deploy/              # Docker Compose、Caddyfile、备份脚本与部署说明
└── docs/
    ├── PLAN.md          # 总体方案与炸金花规则
    ├── PLAN-HOLDEM.md   # 德州扑克实施方案
    ├── PLAN-DDZ-PDK.md  # 斗地主 & 跑得快实施方案
    ├── PLAN-NIUNIU.md   # 抢庄牛牛实施方案
    └── PLAN-UPGRADE.md  # 房间选项与玩法升级方案
```

## 快速开始

### 环境要求

- Node.js `>= 22`
- pnpm
- Cocos Creator `3.8.x`（仅构建或预览客户端时需要）

### 一键预览（电脑和手机）

首次运行先执行 `pnpm install`。在项目根目录运行：

```bash
pnpm preview
```

命令会先构建 H5 客户端，再启动游戏服务（2567）和预览页面（8123），无需另开终端运行 `pnpm start`。电脑打开 http://localhost:8123，手机连接同一 Wi-Fi 后打开终端打印的局域网地址。请在可信网络中使用。

按 `Ctrl+C` 同时停止两个服务。修改客户端代码后重新运行 `pnpm preview` 即可更新。

### 公网穿透预览（ngrok）

如果已安装并登录 `ngrok`，可通过单端口 `8124`（`preview` 默认端口 `8123 + 1`）同时托管 H5 客户端与游戏服务，并自动执行 `ngrok http 8124 --url https://<域名前缀>.ngrok-free.dev`：

```bash
pnpm preview:ngrok
```

默认生成随机域名前缀；如需指定已绑定的 ngrok 域名，可传参或设置环境变量：

```bash
pnpm preview:ngrok -- https://your-domain.ngrok-free.dev
# 或
NGROK_URL=https://your-domain.ngrok-free.dev pnpm preview:ngrok
```

按 `Ctrl+C` 同时停止游戏服务和 `ngrok`。

### 安装与启动服务端

```bash
pnpm install
pnpm start
```

服务端默认监听 `2567` 端口，数据库文件默认创建在 `server/game.db`。

常用环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `2567` | 服务端监听端口 |
| `DATABASE_PATH` | `game.db` | SQLite 数据库文件路径 |
| `PUBLIC_ORIGIN` | - | 允许访问的网页来源（CORS） |

### 同步共享代码

修改了 `packages/core/src` 后，在打开 Cocos Creator 前执行：

```bash
pnpm sync:shared
```

该脚本会将共享源码复制到 `client/assets/scripts/shared/`，并保留原有的 `.meta` 文件以维持资源 UUID 稳定。

### 构建 H5 客户端

```bash
pnpm build:client
```

默认使用 `/Applications/CocosCreator.app/Contents/MacOS/CocosCreator`，如安装在其他路径，可通过环境变量指定：

```bash
COCOS_CREATOR=/path/to/CocosCreator pnpm build:client
```

构建产物位于 `client/build/web-mobile`。

### 测试与类型检查

```bash
pnpm test
pnpm typecheck
```

## 部署

完整步骤与备份/恢复方法见 [deploy/README.md](deploy/README.md)，简明流程如下：

服务器需要已安装 Docker Compose 和 Caddy（系统安装）。

1. 本机打包：`pnpm pack:deploy`，产物在 `release/friends-poker-deploy`
2. 上传到服务器的 `/opt/friends-poker`，将域名解析到服务器并放行 `80` / `443` 端口
3. 启动游戏服务：

```bash
cd /opt/friends-poker/deploy
cp .env.example .env
# 编辑 .env，填入 PUBLIC_ORIGIN
docker compose up -d --build
```

4. 把 `deploy/Caddyfile` 粘贴到 `/etc/caddy/Caddyfile`，改成自己的域名，然后 `sudo systemctl reload caddy`

`deploy/.env.example` 配置项：

| 变量 | 说明 |
|---|---|
| `PUBLIC_ORIGIN` | 允许访问的完整网页来源（如 `https://game.example.com`） |
| `PORT` | 可选，游戏服务在本机监听的端口，默认 `2567` |

## 开源协议

- 本项目采用 [MIT License](LICENSE) 开源。
- 仅供学习交流与熟人线下/线上娱乐使用，严禁用于任何形式的赌博或违法违规用途。
