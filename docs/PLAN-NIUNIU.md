# 抢庄牛牛实施方案

- 状态：已完成
- 日期：2026-12-29
- 本文只写抢庄牛牛（`nn`）的新增内容。房间、登录、重连、部署等沿用 `PLAN.md`、`PLAN-HOLDEM.md` 与 `PLAN-DDZ-PDK.md`

## 1. 范围与默认规则

### 1.1 范围
- 好友房支持明牌抢庄、闲家下注、自动凑牛、亮牌比牌、断线重连与离线托管、零和计分与战绩结算。不支持看牌抢庄、手动摆牛、推注、封顶或癞子。
- 共用建房选项：5 / 10 / 20 / 30 局（大厅默认 10）、底分 1 / 2 / 5 / 10（默认 1）、行动限时 10 / 20 / 30 秒（默认 20）。
- 专属选项：倍数 `nnMode`，经典（`classic`，默认）或疯狂（`crazy`）。

### 1.2 规则

| 项目 | 规则 |
|---|---|
| 人数 / 牌组 | 2–6 人；52 张（无大小王），每人 5 张 |
| 流程 | 发 4 张（各自可看）→ 同时抢庄 → 闲家同时下注 → 补发第 5 张 → 自动亮牌（停 1.5 秒）→ 结算（停 5 秒） |
| 抢庄 | 可选 不抢 / ×1 / ×2 / ×3 / ×4；倍数最高者当庄，并列时随机；无人抢则在本局所有玩家中随机选庄，按 ×1 |
| 下注 | 仅闲家：×1 / ×2 / ×3 / ×5 |
| 点数 | A = 1，2–10 按牌面，J / Q / K = 10 |
| 凑牛 | 任选 3 张点数和为 10 的倍数，余下 2 张点数和的个位即牛几，个位为 0 即牛牛；凑不出为无牛。服务端自动选出最大组合，玩家不需要摆牌 |
| 特殊牌型（经典 / 疯狂） | 五小牛 ×8 / ×20（5 张均小于 5 且点数和 ≤ 10）> 炸弹牛 ×6 / ×15（含 4 张同点）> 五花牛 ×5 / ×12（5 张均为 J/Q/K）> 牛牛；同时满足多种时取最大 |
| 牛型倍数：经典 | 无牛–牛6 ×1，牛7–牛8 ×2，牛9 ×3，牛牛 ×4 |
| 牛型倍数：疯狂 | 无牛 ×1，牛 n ×n，牛牛 ×10 |
| 同牌型比较 | 先比最大单张（K > Q > J > 10 > … > 2 > A），再比该张花色（♠ > ♥ > ♣ > ♦）；不会平局。炸弹牛先比四张的点数 |
| 结算 | 每个闲家单独与庄家比：`输赢 = 底分 × 抢庄倍数 × 该闲家下注倍数 × 赢家牌型倍数`；庄家得分为所有闲家得分之和的相反数，总和为零，不封顶 |
| 超时 | 抢庄、下注均为同时行动、共用一个倒计时（时长 = 行动限时）；全员选完立即进入下一阶段。超时：不抢、下注 ×1。亮牌无需操作 |
| 托管 | 离线 5 秒后按超时规则代打当前及后续操作，保留 60 秒重连保护；单局连续两次超时也开启托管，重连或本局结束解除 |
| 中途加入 | 进房即坐下观战，下一局开始时参与 |

首局庄家由抢庄决定，不轮庄；每局重新抢庄。

## 2. 规则核心 `packages/core`

> 注意：`packages/core/src/*` 会同步到 `client/assets/scripts/shared/`，客户端 `lib` 为 `ES2019`，禁止使用 ES2020+ 数组/对象方法。

| 文件 | 内容 |
|---|---|
| `src/protocol.ts` | `GameType` 增加 `'nn'`；`isGameType`；`RoomRules.nnMode: 'classic' \| 'crazy'`、`DEFAULT_RULES.nnMode = 'classic'`、`GAME_RULES.nn = ['nnMode']`；`PublicState.nnMode`；`SettleMeta` 增加 `banker`、`robMultiplier`、`bets`、`hands`（各座位牌型与倍数） |
| `src/cards.ts` | `createNnDeck()`，复用 52 张标准牌组 |
| `src/nn-evaluate.ts` | `evaluateNn(cards, mode)` → `{ type, niu, multiplier, split: [Card[], Card[]], top }`；`compareNn(a, b)`；`NN_ROB_CHOICES`、`NN_BET_CHOICES`、牌型名称表 |
| `src/nn.ts` | 纯函数状态机：`createNn`（发 4 张）、`applyNnRob`、`applyNnBet`、`dealNnFifth`、`applyNnShow`、`autoNnAction`、`settleNn`（返回 `deltas` 与公开手牌） |
| `src/index.ts` | 导出新模块 |

## 3. 协议与状态同步

### 3.1 HTTP
- `POST /api/rooms`：`game` 支持 `'nn'`，接收 `nnMode`（默认 `classic`），非 `zjh` 玩法照旧 `rule235 = false`。
- `GET /api/rooms/:code`：返回准确 `game`。
- SQLite 表结构不变。

### 3.2 WebSocket
- 客户端 → 服务端 `NN_COMMANDS`（同时行动，参照斗地主 `double`，不带 `turnSeq`，由阶段校验防止过期操作）：
  - `rob { score: 0 | 1 | 2 | 3 | 4 }`（仅 `BIDDING`）
  - `bet { factor: 1 | 2 | 3 | 5 }`（仅 `BETTING`，庄家不可下注）
- 服务端 → 客户端：
  - `hand`（私发）：`{ handNo, cards }`，发 4 张、补第 5 张、重连时发送
- `settle`（广播）：全部手牌、`deltas` 与 `meta`。保存失败时携带 `saveFailed: true`，积分不变，不展示胜负或播放获胜动画。
- 错误码复用 `INVALID_BID`、`INVALID_AMOUNT`、`INVALID_ACTION`。

### 3.3 阶段
`DEALING`（发 4 张）→ `BIDDING`（抢庄）→ `BANKER`（揭晓各座位抢庄选择、定庄）→ `BETTING`（下注）→ `DEALING`（补第 5 张）→ `PLAYING`（亮牌）→ `SETTLING`。发牌与定庄按人数及并列人数计算动画时间，结束后才开放操作并独立计时。

### 3.4 公共状态
保持无 `"cards" | "suit" | "rank" | "hands" | "runout"` 字段泄露，复用现有字段：
- `RoomState.dealerSeat`：庄家座位（抢庄结束前为 -1）
- `RoomState.nnMode`：新增字段
- `PlayerSchema.acted`：抢庄、下注期间仅公开本阶段是否已提交，换阶段重置；重连后以此恢复操作栏
- `PlayerSchema.bid`：抢庄结束前统一为 -1，定庄后公开抢庄倍数（0 不抢）
- `PlayerSchema.double`：下注结束前统一为 0，补牌时公开下注倍数（庄家为 0）
- `PlayerSchema.open`：亮牌后公开的 5 张牌编码；未亮牌时为空
- `PlayerSchema.status`：本局参与者为 `active`，观战者为 `spectating`
- `PlayerSchema.trustee`：托管标记

## 4. 服务端 `server`

- `room/base-table.ts`：增加可覆写钩子 `hasSharedDeadline()`，让同时行动阶段同步 `deadline`；默认行为保持不变（`DOUBLING` 仍生效）。
- `room/nn-table.ts`：`NnTable extends BaseTable`，`minPlayers = 2`、`maxSeats = 6`；发牌、抢庄、定庄、下注、补牌、亮牌、结算、托管、重连、入库。两个同时阶段各用一个共享倒计时，全员完成即提前推进。
- `room/schema.ts`：`RoomState` 增加 `nnMode: string`。
- `room/game-room.ts`：路由 `NnTable` 与 `NN_COMMANDS`。
- `http.ts`：`game` 枚举与 `nnMode` 参数。

## 5. 客户端 `client`

- `net/session.ts`、`net/link.ts`：`nn` 类型校验，`CHOICES.nnMode`，按玩法保存建房选择。
- `views/lobby.ts`：第 5 张玩法卡「抢庄牛牛 · 2–6 人」；玩法卡改为上 3 下 2 排列，检查横屏和竖屏宽度；选项行「倍数：经典 / 疯狂」；`ruleSummary` 显示当前倍数。
- `views/App.ts`：`game === 'nn'` 时挂载 `NnView`。
- `views/nn.ts`：`NnView extends TableView`，复用炸金花 6 人座位布局：
  - 自己的手牌按「3 张 + 2 张」分组并显示牛几；第 5 张翻牌动画
  - 操作栏按阶段切换：抢庄 5 个按钮、下注 4 个按钮，显示共用倒计时；亮牌阶段无按钮
  - 桌面显示各阶段已完成人数，下注不计庄家，观战者不计入总数；座位显示提交状态、庄家倍数及揭晓后的下注倍数
  - 亮牌后显示对方的牌与牌型角标；结算时闲家看到计分算式，庄家看到胜负场数及净得分
  - 结算时筹码在庄家和闲家之间飞动；牛牛与特殊牌型有特效
  - 规则面板列出当前倍数表
  - 本地战绩按局分页，保留本场收到的最多 30 局结算；点按查看庄闲、手牌、下注、牌型倍数及得分
- `widgets/sound.ts`：抢庄、定庄、亮牌、牛牛音效，尽量复用现有合成音色。

## 6. 测试与验收

- `packages/core/test/nn.test.ts`：全部牌型识别、凑牛选出最大组合、同牌型比单张与花色、炸弹牛比较、两套倍数表、抢庄并列随机、无人抢、结算零和。
- `server/test/nn-bots.test.ts`：2–6 人随机 3,000 局压测（零卡死、零和、零泄露）；超时自动操作、离线托管、断线重连、中途加入观战。
- `server/test/e2e.test.ts`：真实网络 4 人牛牛 5 局。
- `pnpm typecheck`、`tsc -p client/tsconfig.json --noEmit --skipLibCheck`、`pnpm test`、`sync:shared` 后 `.meta` 文件校验。
- `pnpm preview` 浏览器完整打一局并录制操作视频。

## 7. 文档

- `README.md`：玩法表、目录结构、截图（`docs/screenshots/nn.png`）。
- `CHANGELOG.md`：新增条目。
- 本文完成后更新状态与里程碑。

## 8. 里程碑

- [x] **N1 规则核心**：`packages/core` 扩展与单测
- [x] **N2 服务端**：`NnTable`、`base-table` 钩子、`schema.ts`、`game-room.ts`、`http.ts` 及压测
- [x] **N3 客户端共享层与大厅**：`sync:shared`、`session.ts`、`link.ts`、`lobby.ts`、`App.ts`
- [x] **N4 `NnView`**：牌桌视图、动画与音效
- [x] **N5 整体验收与文档**：E2E、类型检查、全量测试、`.meta`、浏览器验收、README 与 CHANGELOG
