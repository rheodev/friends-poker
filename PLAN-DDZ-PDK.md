# 斗地主 & 跑得快实施方案

- 状态：已完成（自动化测试通过，待 Cocos 构建与浏览器/真机手测）
- 日期：2026-12-23
- 本文只写斗地主（`ddz`）和跑得快（`pdk`）的新增内容。房间、登录、重连、部署等沿用 `PLAN.md` 与 `PLAN-HOLDEM.md`

## 1. 范围与默认规则

### 1.1 范围
- **一期要做**：好友房新增「斗地主（经典三人叫分）」与「跑得快（经典三人 16 张）」，建房时 4 玩法可选，支持完整出牌、智能提示、点击/滑动连选、牌型特效、断线重连与离线托管、零和计分与战绩结算。
- **一期不做**：中途切换玩法、明牌、加倍/超级加倍、抢地主变体、癞子玩法、15 张/4 人跑得快、防作弊记牌器。

炸金花和德州扑克的规则、协议和界面保持不变。

### 1.2 斗地主（`ddz`）规则

| 项目 | 规则 |
|---|---|
| 人数 / 牌组 | 固定 3 人；54 张（含大小王），每人发 17 张，留 3 张底牌 |
| 叫分规则 | 首局随机首叫，之后顺时针轮转；可选 `不叫(0) / 1 / 2 / 3 分`，须严格大于当前最高叫分；叫 3 分立即定地主 |
| 流局处理 | 3 人均不叫则重新洗牌发牌，**不计入局数**；连续流局达 3 次时，首叫者强制以 1 分坐地主 |
| 底牌与先手 | 定地主后公开 3 张底牌并加入地主手牌（地主 20 张），地主先出 |
| 牌面大小 | `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2 < 小王 < 大王`（顺子/连对/飞机仅限 `3..A`） |
| 合法牌型（14 种） | 单张、对子、三张、三带一、三带二（对子）、顺子（≥5）、连对（≥3对）、飞机不带（≥2连）、飞机带单、飞机带对、四带二单、四带二对、炸弹、王炸 |
| 倍数与春天 | 初始 1 倍；每出一个炸弹或王炸 ×2；春天（地主赢且两农民均未出过牌）或反春天（农民赢且地主仅出过第一手牌）×2；封顶 64 倍 |
| 零和计分 | 基础分 `unit = 叫分 × 倍数`（再乘房间 `baseStake`）；地主胜：地主 `+2*unit`、两农民各 `-unit`；农民胜取反，总和恒为 0 |
| 超时与托管 | 叫分超时自动不叫；出牌超时：领出自动出最小单张，跟出自动不出；离线超 60s 转入托管（轮到时 1.5s 自动行动），重连解除 |

### 1.3 跑得快（`pdk`）规则

| 项目 | 规则 |
|---|---|
| 人数 / 牌组 | 固定 3 人；48 张（去掉 ♥2、♣2、♦2、♠A），每人 16 张，无底牌、无叫分 |
| 先手规则 | 每局持有 **♠3** 的玩家先出，且**首手必须包含 ♠3** |
| 牌面大小 | `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2`（顺子/连对/飞机仅限 `3..A`） |
| 合法牌型（7 种） | 单张、对子、顺子（≥5）、连对（≥2对）、三带二（任意 2 张杂牌）、飞机带翅膀（k连三张 + 2k 张任意牌）、炸弹（纯 4 张，不可带牌） |
| 尾牌少带特例 | 三张（不带或带 1 张）与飞机少带翅膀，仅允许作为最后一手领出全部出完时使用 |
| 有牌必出 | 跟出时只要存在任何合法压牌（含炸弹），不允许「不出」；仅无牌可管时允许「要不起」 |
| 报单顶大 | 当下家仅剩 1 张牌时，若出单张（领出或跟出），必须出自己手中最大点数的单张 |
| 零和计分 | 赢家出完后，输家剩 1 张不扣分，剩 2–15 张按张数扣分，剩 16 张未出牌（全关）双倍扣 `32` 分；炸弹现结：每打出 1 个炸弹，出牌者 `+20`、其余两家各 `-10`（均乘 `baseStake`），总和恒为 0 |
| 超时与托管 | 超时领出：首手出含 ♠3 的最小合法牌，其余出最小单张（报单时出最大单张）；超时跟出：有牌可管出最小合法压牌，否则不出；离线托管同斗地主 |

## 2. 规则核心 `packages/core`

> 注意：`packages/core/src/*` 会同步到 `client/assets/scripts/shared/`，客户端 `lib` 为 `ES2019`，禁止使用 ES2020+ 数组/对象方法。

| 文件 | 内容 |
|---|---|
| `src/protocol.ts` | 扩展 `Rank` (15/16)、`GameType` (`ddz`/`pdk`)、`Phase` (`BIDDING`/`PLAYING`)、`encodeCard/decodeCard` (52/53)、`ErrorCode`、`PublicState`、`PublicPlayer`、`SettleMessage.meta` |
| `src/cards.ts` | 新增 `shuffleDeck`、`createDdzDeck` (54张)、`createPdkDeck` (48张) |
| `src/climbing.ts` | 通用权重 `cardWeight`、排序、分组、精确牌权校验与移除 |
| `src/ddz-evaluate.ts` | 14 种牌型多义识别、压牌判断、智能提示 |
| `src/ddz.ts` | 斗地主纯函数状态机（叫分、流局重发、出牌、不出、春天/炸弹结算、托管动作） |
| `src/pdk-evaluate.ts` | 7 种牌型识别、尾牌少带、♠3 约束、报单顶大、智能提示 |
| `src/pdk.ts` | 跑得快纯函数状态机（♠3 首出、有牌必出、报单顶大、全关/炸弹现结、托管动作） |
| `src/index.ts` | 统一导出新模块 |

## 3. 协议与状态同步

### 3.1 HTTP
- `POST /api/rooms`：`game` 支持 `'zjh' | 'holdem' | 'ddz' | 'pdk'`，非 `zjh` 玩法自动 `rule235 = false`。
- `GET /api/rooms/:code`：返回准确 `game`。
- SQLite 表结构不变。

### 3.2 WebSocket
- 客户端 → 服务端：
  - `DDZ_COMMANDS`：`bid { turnSeq, score }`、`play { turnSeq, cards }`、`pass { turnSeq }`
  - `PDK_COMMANDS`：`play { turnSeq, cards }`、`pass { turnSeq }`
- 服务端 → 客户端：
  - `hand`（私发）：`{ handNo, cards }`（发牌、拿底牌、出牌后、重连）
  - `redeal`（广播，DDZ 专用）：`{ handNo, count }`
  - `settle`（广播）：扩展可选 `meta`
  - `link.ts` 白名单增加 `'redeal'`

### 3.3 公共状态 Schema
保持无 `"cards" | "suit" | "rank" | "hands" | "runout"` 字段泄露：
- `RoomState` 新增：`lastPlay: uint8[]`、`lastPlaySeat: int8`、`landlordSeat: int8`、`bid: uint8`、`multiplier: uint16`
- `PlayerSchema` 新增：`cardCount: uint8`、`bid: int8`、`passed: boolean`、`lastPlayed: uint8[]`、`trustee: boolean`
- `RoomState.board` 复用：Hold'em 公共牌 / DDZ 公开底牌

## 4. 服务端 `server`

- `room/base-table.ts`：新增可覆写钩子 `minPlayers()`、`maxSeats()`、`isTurnPhase()`；可选计时项 `trustee` / `kittyReveal` / `redeal`；扩展公共字段默认值。
- `room/schema.ts`：新增字段并使用 `syncUint8Array` 差量同步。
- `room/ddz-table.ts`、`room/pdk-table.ts`：固定 3 人、发牌/叫分/亮底牌/出牌/重发/托管/重连/入库结算。
- `room/game-room.ts`：路由 4 种玩法及对应 Zod 命令表。

## 5. 客户端 `client`

- `net/session.ts`、`net/link.ts`：4 玩法类型校验与 `redeal` 白名单。
- `widgets/pieces.ts`：大小王矢量绘制；`cornerOnly` 小牌左上角布局。
- `widgets/sound.ts`：新增 `play / pass / bid / bomb / rocket / plane / alert` 合成音效。
- `views/lobby.ts`：单行 4 等分玩法切换与专属牌扇。
- `views/App.ts`：按 `game` 挂载 `TableView` / `HoldemView` / `DdzView` / `PdkView`。
- `views/table.ts`：轻量抽离保护钩子，保持炸金花和德州零变化。
- `views/climbing.ts`：3 人逆时针布局、自适应单/双排手牌、滑动连选、出牌区、提示、报单警报、特殊牌型特效。
- `views/ddz.ts`、`views/pdk.ts`：各自规则栏、底牌区、叫分按钮、有牌必出与报单顶大提示。

## 6. 测试与验收

- `packages/core/test/ddz.test.ts`：14 种牌型、多义拆解、叫分/流局/强制地主、春天/反春天、炸弹封顶、提示与托管。
- `packages/core/test/pdk.test.ts`：48 张牌组、7 种牌型、尾牌少带、♠3 首出、有牌必出、报单顶大、全关与炸弹现结。
- `server/test/ddz-bots.test.ts` & `server/test/pdk-bots.test.ts`：各 3,000 局压测（零卡死、零和、零泄露）+ 托管/重连/人数上限场景。
- `server/test/e2e.test.ts`：扩展真实网络 3 人 DDZ 5 局与 3 人 PDK 5 局。
- `pnpm typecheck`、`tsc -p client/tsconfig.json --noEmit --skipLibCheck`、全量测试与 `.meta` 文件校验。

## 7. 里程碑

- [x] **S1 规则核心**：`packages/core` 扩展与单测
- [x] **S2 服务端底座扩展**：`BaseTable`、`schema.ts`、`http.ts`、`db/index.ts`
- [x] **S3 斗地主/跑得快服务端**：`DdzTable`、`PdkTable`、`game-room.ts` 及压测/E2E
- [x] **S4 客户端共享层与大厅**：`sync:shared`、`pieces.ts`、`sound.ts`、`session.ts`、`link.ts`、`lobby.ts`、`App.ts`
- [x] **S5 牌桌基类与 `ClimbingView`**：`TableView` 轻量钩子与 `ClimbingView`
- [x] **S6 `DdzView` & `PdkView`**：斗地主与跑得快专属视图
- [x] **S7 整体验收与文档**：类型检查、全量测试、`.meta`、更新 `PLAN.md`
