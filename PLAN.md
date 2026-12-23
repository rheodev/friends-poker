# 好友房扑克开发方案（炸金花 / 德州扑克）

- 状态：已实现
- 日期：2026-12-22

## 1. 目标与范围

| 项目 | 决定 |
|---|---|
| 平台 | H5 网页，竖屏优先，兼容电脑浏览器和微信内打开 |
| 玩法 | 好友房建房可选：炸金花 / 无限注德州扑克（2–6 人） |
| 客户端 | Cocos Creator 3.8 LTS，TypeScript |
| 服务端 | Node.js 22，Colyseus，TypeScript |
| 存储 | SQLite |
| 筹码 | 熟人娱乐积分（德州带入 200 筹码，筹码归零下局自动补码，累计净输赢计入积分） |

**第一版不做：** 公开匹配、机器人补位、充值、兑换、转赠、抽水、语音、聊天文字、战绩回放。

## 2. 游戏规则

### 2.1 牌型

使用 52 张牌，不含大小王，每人 3 张。

| 等级 | 牌型 | 同牌型比较方式 |
|---|---|---|
| 6 | 豹子 | 比点数，AAA 最大 |
| 5 | 同花顺 | 比最大牌，QKA 最大，A23 最小 |
| 4 | 同花 | 从大到小逐张比较 |
| 3 | 顺子 | 比最大牌，QKA 最大，A23 最小 |
| 2 | 对子 | 先比对子，再比单牌 |
| 1 | 单张 | 从大到小逐张比较 |

- A23 按最大牌为 3 计算。KA2 不是顺子。
- 花色不参与大小比较。
- 两人比牌且牌力相同时，主动比牌的一方输。

### 2.2 235 规则（建房时可选，默认关闭）

- 235 指三张花色不全相同的 2、3、5。同花的 235 按同花计算。
- 两人比牌时，235 只能赢豹子，对其他牌型仍是最小的单张。
- 多人统一开牌时，235、豹子、对子会循环相克，因此按固定顺序判定：
  1. 先按普通牌型找出最大牌。
  2. 如果最大牌是豹子，且有人持 235，则 235 获胜。
  3. 否则最大牌获胜。

### 2.3 下注

- 底注：每人 1 分，发牌时自动扣除。
- 档位：1 / 2 / 4 / 8，开局为 1，只能往上加。

| 操作 | 未看牌 | 已看牌 |
|---|---|---|
| 跟注 | 档位 × 1 | 档位 × 2 |
| 加注 | 新档位 × 1 | 新档位 × 2 |
| 比牌 | 档位 × 2 | 档位 × 4 |

例：当前档位为 4，已看牌的玩家跟注付 8 分，比牌付 16 分。

- 比牌不改变当前档位。
- 档位到 8 后不能再加注。
- 积分从 0 开始，允许为负，因此没有全下和边池。

### 2.4 行动

- 首局随机选庄，之后由上一局赢家坐庄。
- 庄家的下一位先行动，按顺时针轮转。
- 轮到自己时，可以跟注、加注、比牌或弃牌。
- 看牌在下注阶段随时可用，不占用回合，也不重置倒计时。
- 每次操作限时 20 秒，超时自动弃牌。
- 行动权回到或越过本局首位行动者的座位时，轮数加 1。首位行动者弃牌后，仍以其座位计轮。
- 比牌从第 2 轮起可用。未看牌也可以发起比牌或被比牌。

### 2.5 结束与结算

| 情况 | 处理 |
|---|---|
| 只剩一名未出局玩家 | 该玩家赢得底池，不公开手牌 |
| 第 20 轮结束 | 剩余玩家免费统一开牌，公开这些玩家的手牌 |
| 统一开牌平局 | 平分底池，余数归从庄家下一位起顺时针的第一个赢家 |

- 比牌时，双方手牌只发给参与比牌的两人，其他人只看到胜负。
- 平局后的下一局庄家，同样取从庄家下一位起顺时针的第一个赢家。
- 如果下一局庄家已离线，顺延给下一位在线玩家。

### 2.6 无限注德州扑克（建房可选）

详见 [PLAN-HOLDEM.md](PLAN-HOLDEM.md)，要点如下：

- **基本设置**：2–6 人、10/20 局、小盲 1 / 大盲 2、初始带入 200；筹码归零后在下一局开始前自动补至 200，补码不计入积分；积分始终等于累计净输赢（满足 `剩余筹码 = 200 × (1 + 补码次数) + 积分`）。
- **庄位与行动**：首局随机选庄，之后顺时针轮转给下一位在线玩家；两人局庄家下小盲且翻牌前先行动、翻牌后大盲先行动；三人及以上大盲下一位翻牌前先行动、庄家下一位翻牌后先行动。行动限时 20 秒，能过牌则过牌，否则弃牌。
- **下注与加注**：最小加注幅度每轮重置为 2，之后等于最近一次足额加注幅度；不足额全下不改变最小加注幅度，未达该幅度不重开已行动者的加注权。
- **结算与边池**：退回未跟注的超出部分后，按未弃牌玩家总下注额分层计算主池与边池；全下无人可继续下注时立即亮牌并逐轮发完公共牌；平分余数归庄家下一位起顺时针首个赢家。
- **协议扩展**：`POST /api/rooms` 支持 `game: 'zjh' | 'holdem' | 'ddz' | 'pdk'`，`GET /api/rooms/:code` 返回 `{ roomId, game }`；德州房间接受 `check / call / raise(amount) / fold`，服务端推送带 `handNo` 的 `hand` 与全下亮牌 `reveal`，公共状态新增 `game / board / currentBet / minRaise` 及玩家 `stack / streetBet / acted`。

### 2.7 斗地主 & 跑得快（建房可选）

详见 [PLAN-DDZ-PDK.md](PLAN-DDZ-PDK.md)，要点如下：

- **斗地主（`ddz`）**：固定 3 人、54 张含大小王、每人 17 张留 3 张底牌；`不叫 / 1 / 2 / 3 分` 叫地主（连续 3 次全不叫强制首叫 1 分坐地主）；炸弹/王炸与春天/反春天翻倍，封顶 64 倍；零和计分，离线超 60 秒进入托管自动行动，重连解除。
- **跑得快（`pdk`）**：固定 3 人、48 张（去 ♥2/♣2/♦2/♠A）、每人 16 张；每局持 ♠3 者先出且首手必含 ♠3；支持 2 连对、三带二、飞机带翅膀、尾牌少带（仅限领出最后一手出完）；有牌必出，下家报单出单须顶最大；剩 1 张不扣分、16 张全关双倍、炸弹现结 ±10/家；离线托管与重连同斗地主。

## 3. 房间规则

| 项目 | 规则 |
|---|---|
| 房号 | 6 位数字，在活跃房间中唯一 |
| 建房选项 | 局数 10 / 20，235 规则开 / 关 |
| 首局 | 其他玩家都准备后，由房主开始 |
| 后续局 | 结算展示 8 秒后自动开始 |
| 人数不足 | 在线玩家少于 2 人（斗地主、跑得快为 3 人）时暂停，人数恢复后继续 |
| 三人局补位 | 斗地主、跑得快暂停时，房主可移出离线玩家，由新玩家补位；被移出者的积分计入总结算，有空座时可带原积分返回 |
| 房间出错 | 只关闭出错的房间，已完成的局保留 |
| 中途加入 | 有空座即可加入，本局旁观，下一局参与，积分从 0 开始 |
| 房主离线 | 座位保留期结束后，转给座位顺序的下一位在线玩家 |
| 提前结束 | 房主发起，当前局打完后进入总结算 |
| 全员离线 | 10 分钟后关闭房间，并保存已完成的局 |

## 4. 系统架构

```text
Cocos H5 ──HTTPS / WSS──> Caddy ──> Node.js（Colyseus）──> SQLite
```

- 单进程运行，不使用 Redis 和微服务。
- 服务端负责洗牌、发牌、计时、校验和结算。
- 客户端只发送操作意图并展示结果，不计算胜负。

### 4.1 目录

```text
friedGoldenFlower/
├── packages/core/
│   ├── src/
│   │   ├── cards.ts        牌的定义、洗牌
│   │   ├── evaluate.ts     牌型识别
│   │   ├── compare.ts      两人比牌、多人开牌
│   │   ├── hand.ts         单局状态机
│   │   └── protocol.ts     消息、错误码和公共类型
│   └── test/
├── server/
│   ├── src/
│   │   ├── index.ts        启动入口
│   │   ├── http.ts         登录和房间接口
│   │   ├── auth.ts         token 校验
│   │   ├── room/           房间、公共状态、计时、重连
│   │   └── db/             建表和读写
│   └── test/
├── client/
│   └── assets/
│       ├── main.scene      唯一入口场景
│       ├── scripts/
│       │   ├── net/        连接、重连、消息
│       │   ├── views/      大厅、牌桌、结算
│       │   ├── widgets/    座位、扑克牌、筹码、按钮
│       │   └── shared/     从 core 同步，不手动修改
│       └── res/            图片和音效
├── scripts/sync-shared.mjs
├── deploy/
│   ├── docker-compose.yml
│   ├── Caddyfile
│   └── backup.sh
├── package.json
└── pnpm-workspace.yaml
```

### 4.2 主要依赖

| 用途 | 选择 |
|---|---|
| 房间与状态同步 | Colyseus |
| 数据库 | better-sqlite3 |
| 消息校验 | zod |
| 测试 | vitest |
| 反向代理和证书 | Caddy |

Colyseus 的服务端和客户端 SDK 必须锁定为已验证的配套版本。

## 5. 核心模块

`core` 不依赖网络、数据库和系统时间，随机数由外部传入。

```ts
type Suit = 0 | 1 | 2 | 3;
type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
type Card = { suit: Suit; rank: Rank };
type HandCards = [Card, Card, Card];

type RandomInt = (maxExclusive: number) => number;

type Action =
  | { type: 'look' }
  | { type: 'call' }
  | { type: 'raise'; level: number }
  | { type: 'compare'; targetSeat: number }
  | { type: 'fold' };

function shuffle(randomInt: RandomInt): Card[];
function evaluate(cards: HandCards): { category: number; ranks: number[] };
function duel(challenger: HandCards, target: HandCards, rule235: boolean): 'challenger' | 'target';
function showdown(hands: Map<number, HandCards>, rule235: boolean): number[];
function applyAction(state: HandState, seat: number, action: Action): { state: HandState; events: HandEvent[] };
```

- `showdown` 返回获胜座位，平局时有多个。
- `applyAction` 遇到非法操作时抛出带错误码的异常，不修改原状态。
- 超时由服务端触发，按 `fold` 处理。

### 5.1 状态机

```text
WAITING ──开始──> DEALING ──> BETTING ⇄ COMPARING
                                 │          │
                                 └────┬─────┘
                                      v
                                  SETTLING ──还有下一局──> DEALING
                                      │
                                      └──局数打满或房主结束──> ENDED
```

`COMPARING` 只用于播放比牌动画，约 2.5 秒。此时暂停接受操作，动画结束后再开始下一位的倒计时。

## 6. 接口与协议

### 6.1 HTTP

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /api/guest` | `nickname, avatar` | `playerId, token` |
| `POST /api/rooms` | `hands, rule235`，可选 `requestId`：同一玩家 5 分钟内重复提交时返回同一房间 | `code, roomId` |
| `GET /api/rooms/:code` | 无 | `roomId` |
| `GET /healthz` | 无 | 服务状态 |

除创建游客和健康检查外，其余请求都要携带 token。加入 Colyseus 房间时再次校验 token。

### 6.2 客户端消息

| 消息 | 参数 | 可用条件 |
|---|---|---|
| `ready` | `value` | 首局开始前 |
| `start` | 无 | 房主，至少 2 人且其他人都已准备 |
| `end` | 无 | 房主 |
| `look` | 无 | 下注阶段，未出局且未看牌 |
| `call` | `turnSeq` | 自己的回合 |
| `raise` | `turnSeq, level` | 自己的回合，新档位高于当前档位 |
| `compare` | `turnSeq, targetSeat` | 自己的回合，第 2 轮起，对方未出局 |
| `fold` | `turnSeq` | 自己的回合 |
| `emoji` | `id` | 在房间内，每 2 秒最多 1 次 |

`turnSeq` 每次行动权变化时加 1。序号不一致的操作会被丢弃，用来处理重复点击和网络延迟。

### 6.3 服务端消息

| 消息 | 接收者 | 内容 |
|---|---|---|
| `hand` | 本人 | 自己的 3 张牌，看牌后才发送 |
| `compareResult` | 比牌双方 | 双方手牌和胜负 |
| `compared` | 所有人 | 双方座位和胜负，不含手牌 |
| `settle` | 所有人 | 赢家、积分变化、统一开牌时的手牌 |
| `finalResult` | 所有人 | 总排名 |
| `emoji` | 所有人 | 座位、表情编号 |
| `error` | 操作者 | 错误码 |

### 6.4 公共状态

| 范围 | 字段 |
|---|---|
| 房间 | `code, phase, hostSeat, handNo, totalHands, rule235` |
| 当前局 | `dealerSeat, turnSeat, turnSeq, deadline, round, level, pot` |
| 玩家 | `playerId, seat, nickname, avatar, online, ready, looked, status, bet, score` |

- `status`：`spectating`、`active`、`folded`、`lost`。
- `deadline` 是服务端时间戳，下注和结算阶段有效，客户端用服务端时间差校准倒计时。
- **手牌不得写入公共状态。** 测试会检查这一点。

### 6.5 错误码

`UNAUTHORIZED`、`ROOM_NOT_FOUND`、`ROOM_FULL`、`NOT_HOST`、`NOT_READY`、`NOT_YOUR_TURN`、`STALE_ACTION`、`INVALID_LEVEL`、`INVALID_TARGET`、`COMPARE_TOO_EARLY`、`INVALID_ACTION`、`RATE_LIMITED`

## 7. 数据库

```sql
CREATE TABLE player (
  id          TEXT PRIMARY KEY,
  nickname    TEXT NOT NULL,
  avatar      INTEGER NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);

CREATE TABLE room (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL,
  host_id     TEXT NOT NULL REFERENCES player(id),
  config      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  ended_at    INTEGER
);

CREATE UNIQUE INDEX room_active_code ON room(code) WHERE ended_at IS NULL;

CREATE TABLE hand (
  id           INTEGER PRIMARY KEY,
  room_id      TEXT NOT NULL REFERENCES room(id),
  hand_no      INTEGER NOT NULL,
  dealer_seat  INTEGER NOT NULL,
  pot          INTEGER NOT NULL,
  cards        TEXT NOT NULL,
  actions      TEXT NOT NULL,
  ended_at     INTEGER NOT NULL,
  UNIQUE (room_id, hand_no)
);

CREATE TABLE hand_score (
  hand_id    INTEGER NOT NULL REFERENCES hand(id),
  player_id  TEXT NOT NULL REFERENCES player(id),
  seat       INTEGER NOT NULL,
  delta      INTEGER NOT NULL,
  PRIMARY KEY (hand_id, player_id)
);
```

- `config`、`cards`、`actions` 存 JSON。
- 每局结束后，用一个事务写入 `hand` 和 `hand_score`，成功后再广播结算。
- 每局所有 `delta` 之和必须为 0，否则拒绝写入并记录错误。
- 服务启动时启用外键和 WAL 模式。
- 服务重启后，进行中的局作废，未结束的房间标记为已结束。已完成的局保留。

## 8. 登录与重连

### 8.1 登录

1. 玩家输入昵称并选择头像。
2. 服务端生成随机 token，数据库只存哈希值。
3. 客户端把 token 保存在 `localStorage`，下次自动登录。

清除浏览器数据或更换设备后，会成为新玩家。

### 8.2 重连

1. 断线后标记为离线，座位保留 60 秒，操作倒计时不暂停。
2. 客户端自动重试，页面切回前台时立即检查连接。
3. 重连后同步公共状态，已看牌的玩家补发手牌；结算阶段还会补发本局结果。
4. 超过 60 秒后，如果仍在局中则弃牌，后续局不再参与。
5. 玩家之后用同一 token 回到房间，可以恢复座位和积分，下一局参与。

有积分记录的玩家离线后，座位保留到房间结束，不分配给别人；三人局补位除外（见第 3 节）。同一玩家在新页面进入时，旧连接会被断开。

## 9. 安全

- 洗牌使用 Fisher–Yates 算法和 `crypto.randomInt`。
- 所有消息都做格式校验，再检查身份、阶段、回合和参数。
- 每个连接限制消息频率，每个 IP 限制建号、建房和查询房号的次数。
- 每名玩家最多同时有 5 个未关闭的房间。
- 昵称限制为 1–12 个字符，并按纯文本显示。
- 日志不记录 token 和进行中的手牌。
- 手牌在一局结束后才写入数据库，仅用于处理争议。

## 10. 客户端界面

设计分辨率为 750 × 1334，适配刘海屏。电脑上居中显示。

### 10.1 页面

| 页面 | 内容 |
|---|---|
| 大厅 | 头像、昵称、创建房间、输入房号 |
| 牌桌 | 座位、底池、手牌、操作区 |
| 单局结算 | 直接显示在牌桌上：赢家高亮，各座位显示积分变化 |
| 总结算 | 排名、头像、总积分 |

通过邀请链接打开时，登录后直接进入房间。

### 10.2 牌桌布局

```text
┌──────────────────────┐
│ 房号  3/10    邀请 设置│
│        对手 3        │
│  对手 2      对手 4  │
│        底池          │
│  对手 1      对手 5  │
│                      │
│      自己的三张牌     │
│      头像  积分       │
│ 弃牌 比牌 看牌 加注 跟注│
└──────────────────────┘
```

- 跟注是主按钮，直接显示需要支付的分数。
- 点“加注”后展开可选档位。
- 点“比牌”后，可选对手高亮，再点头像确认。只剩一名对手时直接发起。
- 不可用的按钮置灰。
- 行动者的头像外圈显示倒计时。
- 断线、弃牌和已看牌用图标或明暗变化表示。

### 10.3 动效与声音

| 场景 | 时长 |
|---|---|
| 发牌 | 每张 0.12 秒 |
| 翻牌 | 0.3 秒 |
| 筹码飞入底池 | 0.35 秒 |
| 比牌对决 | 约 2.5 秒 |
| 赢家收池 | 0.8 秒 |

- 重连时跳过历史动画，直接显示最新状态。
- 音效在首次点击后启用，可以关闭。
- 低内存设备，或连续 6 秒明显掉帧时，自动减少桌布层次、粒子和飞行筹码。
- 图片和音效只使用 CC0 或已获授权的素材，并记录来源。

## 11. 测试

### 11.1 规则

穷举 52 选 3 的全部 22,100 种手牌，数量必须一致：

| 牌型 | 数量 |
|---|---:|
| 豹子 | 52 |
| 同花顺 | 48 |
| 同花 | 1,096 |
| 顺子 | 720 |
| 对子 | 3,744 |
| 单张 | 16,440 |

另外覆盖：A23 与 QKA、平局、235 的两人和多人判定、各档位费用、20 轮封顶、平分底池余数。

### 11.2 服务端

- 随机机器人完成 10,000 局，不卡死，每局积分变化之和为 0。
- 检查公共状态和广播，确认未公开的手牌没有泄露。
- 重复点击、过期操作、越权操作和非法参数都被拒绝。
- 覆盖行动中断线、比牌中断线、全员离线和房主离线。

### 11.3 客户端

- 6 个客户端完整打完 10 局。
- 断网、刷新和切后台后都能恢复。
- 真机覆盖 iOS Safari、Android Chrome 和微信内置浏览器。

## 12. 部署

- 1 台 2 核 2 GB 云主机。
- Docker Compose 运行 Caddy 和 Node.js 两个容器。
- Caddy 提供静态文件、HTTPS 证书和 WSS 转发。带内容哈希的文件长期缓存，其余每次校验。
- 引擎只打包用到的模块（`client/settings/v2/packages/engine.json`），使用音频、骨骼动画、遮罩等组件前要先勾选。
- SQLite 使用持久化卷，每天通过 SQLite 备份命令生成副本，保留 14 天。
- 发布会中断进行中的对局，应在无人游戏时进行。
- 使用中国大陆服务器时，域名需要 ICP 备案。

| 环境变量 | 用途 |
|---|---|
| `PORT` | 服务端口 |
| `DATABASE_PATH` | SQLite 文件路径 |
| `PUBLIC_ORIGIN` | 允许访问的网页域名 |

## 13. 里程碑

M1 不依赖 Cocos，可以先做。M0 必须在 M3 前完成。

| 阶段 | 交付内容 | 验收标准 |
|---|---|---|
| M0 联通验证 | Cocos 与 Colyseus 最小示例 | 两个浏览器进入同一房间，状态同步 |
| M1 规则核心 | `packages/core` 和测试 | 22,100 种手牌的统计一致，规则测试通过 |
| M2 服务端 | 登录、房间、对局、存储 | 10,000 局机器人测试通过，手牌无泄露 |
| M3 客户端 | 大厅、牌桌、结算 | 6 人完整打完 10 局 |
| M4 完善体验 | 重连、动效、音效 | 断网、刷新、切后台后都能恢复 |
| M5 上线 | 部署、备份、真机测试 | 三类手机浏览器通过，备份可以恢复 |

## 14. 风险

| 风险 | 处理 |
|---|---|
| Cocos SDK 与 Colyseus 0.18 的配合尚未实测 | M0 先验证并锁定版本，不兼容时换用已验证的配套版本 |
| 微信在后台挂起页面 | 切回前台时主动重连并同步状态 |
| 熟人之间私下串通 | 技术上无法完全避免，第一版不处理 |
| 积分被用于线下结算现金 | 产品不提供充值、兑换、转赠和抽水，并禁止此类用途 |

## 15. 开工前确认

- [ ] 比牌付当前跟注额的 2 倍
- [ ] A23 是最小的顺子
- [ ] 235 默认关闭，且只要求花色不全相同
- [ ] 安装 Cocos Creator 3.8 LTS（M0 前完成）
