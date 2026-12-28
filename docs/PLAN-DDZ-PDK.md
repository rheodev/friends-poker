# 斗地主 & 跑得快实施方案

- 初版状态：已完成（自动化测试通过，待 Cocos 构建与浏览器/真机手测）
- 日期：2026-12-23
- 本文只写斗地主（`ddz`）和跑得快（`pdk`）的新增内容。房间、登录、重连、部署等沿用 `PLAN.md` 与 `PLAN-HOLDEM.md`
- 第 1 节描述当前规则。后续章节保留初版实施记录；房间选项升级及验收项见 [PLAN-UPGRADE.md](PLAN-UPGRADE.md)。

## 1. 范围与默认规则

### 1.1 范围
- 好友房支持完整出牌、智能提示、点击/滑动连选、牌型特效、断线重连与离线托管、零和计分与战绩结算。不支持中途切换玩法、癞子、15 张/4 人跑得快或防作弊记牌器。
- 两种玩法共用建房选项：5 / 10 / 20 / 30 局（大厅默认 10）、底分 1 / 2 / 5 / 10（默认 1）、行动限时 10 / 20 / 30 秒（默认 20）。跑得快没有额外的规则选项。

### 1.2 斗地主（`ddz`）规则

| 项目 | 规则 |
|---|---|
| 人数 / 牌组 | 固定 3 人；54 张（含大小王），每人发 17 张，留 3 张底牌 |
| 叫分（`ddzMode: 'score'`，默认） | 从首叫者开始顺时针叫分；可选 `不叫(0) / 1 / 2 / 3 分`，非零叫分须严格大于当前最高分；叫 3 分立即定地主，否则由最高分者当地主 |
| 抢地主（`ddzMode: 'rob'`） | 结算叫分固定为 1。从首叫者开始顺时针依次叫或不叫；有人叫后，只有尚未表态的其他玩家能依次抢或不抢。若有人抢，最初叫主最后可再抢一次。最后抢的人当地主；无人抢则叫主当地主。每抢一次 ×2，最多抢三次（×8） |
| 流局处理 | 两种模式均在三人全不叫时重发且不额外计局；连续第 3 次全不叫时，首叫者以 1 分强制当地主，抢地主倍数为 ×1 |
| 底牌与先手 | 定地主后公开 3 张底牌并加入地主手牌（共 20 张）；可选加倍阶段结束后，由地主先出 |
| 加倍（`ddzDouble`，默认关闭） | 亮底牌约 1.2 秒后，三人同时有 5 秒选择不加倍（×1）、加倍（×2）或超级加倍（×4）；选择公开且不可更改。离线或托管者自动选 ×1，超时未选也按 ×1；三人选齐或到时立即转出牌 |
| 明牌（`ddzShow`，默认关闭） | 可选加倍阶段结束后，地主只可在自己的首次出牌前明牌一次，倍数 ×2；剩余手牌公开至本局结束，不消耗回合、不重置倒计时 |
| 牌面大小 | `3 < 4 < 5 < 6 < 7 < 8 < 9 < 10 < J < Q < K < A < 2 < 小王 < 大王`（顺子/连对/飞机仅限 `3..A`） |
| 合法牌型（14 种） | 单张、对子、三张、三带一、三带二（对子）、顺子（≥5）、连对（≥3对）、飞机不带（≥2连）、飞机带单、飞机带对、四带二单、四带二对、炸弹、王炸 |
| 倍数与春天 | 每出一个炸弹或王炸 ×2；春天（地主赢且两名农民均未出过牌）或反春天（农民赢且地主只出过一手牌）×2 |
| 封顶（`ddzCap`） | 地主与每名农民分别计算倍数，各自封顶 64（默认）或 256；`0` 表示不封顶 |
| 超时与托管 | 叫分或叫地主超时自动不叫，抢地主超时自动不抢，不会自动明牌；出牌超时：领出出最小单张，跟出不出；离线超 60 秒转入托管（轮到时 1.5 秒自动行动），重连解除；跟出时要不起，限时缩短为 5 秒 |

两种模式均在首局随机选首叫者，之后每局顺时针轮转；同一局流局重发时不换首叫者。

结算时，每对地主和农民各算一笔：`原始倍数 = 2^(炸弹与王炸总数 + 抢地主次数) × 春天倍数 × 明牌倍数 × 地主加倍 × 该农民加倍`。未触发的倍数按 ×1；叫分模式没有抢地主次数。每对先将倍数按所选上限封顶，再计算 `该农民输赢的绝对值 = 叫分 × 该对倍数 × 底分`。地主赢时两名农民各扣自己的分，农民赢时各加自己的分；地主得分为两名农民得分之和的相反数，总和为零。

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
| 零和计分 | 赢家出完后，输家剩 1 张不扣分，剩 2–15 张按张数扣分，剩 16 张未出牌（全关）双倍扣 `32` 分；炸弹现结：每打出 1 个炸弹，出牌者 `+20`、其余两家各 `-10`；余牌和炸弹的分值均乘 `baseStake`，总和恒为 0 |
| 超时与托管 | 超时领出：首手出含 ♠3 的最小合法牌，其余出最小单张（报单时出最大单张）；超时跟出：有牌可管出最小合法压牌，否则不出；离线托管同斗地主；跟出时要不起，限时缩短为 5 秒 |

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
  - 升级选项另有 `rob { turnSeq, want }`（抢地主模式中叫或抢）、`double { factor }`（仅加倍阶段，不带 `turnSeq`）、`show { turnSeq }`（仅地主首次出牌前）；见 [升级协议](PLAN-UPGRADE.md#52-客户端消息)。
  - `PDK_COMMANDS`：`play { turnSeq, cards }`、`pass { turnSeq }`
- 服务端 → 客户端：
  - `hand`（私发）：`{ handNo, cards }`（发牌、拿底牌、出牌后、重连）
  - `redeal`（广播，DDZ 专用）：`{ handNo, count }`
  - `settle`（广播）：扩展可选 `meta`
  - `link.ts` 白名单增加 `'redeal'`

### 3.3 公共状态 Schema
保持无 `"cards" | "suit" | "rank" | "hands" | "runout"` 字段泄露：
- `RoomState`：`lastPlay: uint8[]`、`lastPlaySeat: int8`、`landlordSeat: int8`、`bid: uint8`、`multiplier: uint32`；斗地主另用 `ddzMode`、`ddzDouble`、`ddzShow`、`ddzCap`、`robCount`。
- `PlayerSchema`：`cardCount: uint8`、`bid: int8`、`passed: boolean`、`lastPlayed: uint8[]`、`trustee: boolean`；斗地主另用 `robAct`、`double`。
- `RoomState.board` 复用：Hold'em 公共牌 / DDZ 公开底牌。启用明牌并已明牌后，地主剩余手牌编码同步到 `PlayerSchema.open`；其他手牌仍私发。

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
