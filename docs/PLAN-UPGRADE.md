# 玩法升级实施方案

- 状态：已实施并验收
- 日期：2026-12-24
- 本文只写这次升级新增的内容。房间、登录、重连、部署等沿用 `PLAN.md`、`PLAN-HOLDEM.md`、`PLAN-DDZ-PDK.md`

## 1. 范围

**要做：**

| 玩法 | 内容 |
|---|---|
| 通用 | 底分增加 10，局数增加 30 |
| 炸金花 | 封顶档位、最大轮数可调 |
| 德州 | 盲注、带入可调；全下后发两次 |
| 斗地主 | 抢地主模式、加倍、明牌、封顶倍数可调 |

**不做：** 跑得快的规则变体、炸金花喜钱和必闷、德州前注和 straddle、斗地主癞子、中途修改房间规则。

**兼容要求：** 所有新选项的默认值都等于现在的行为。旧客户端不传新字段时，建出的房间与现在完全一样，现有测试不需要修改。

## 2. 建房选项

| 玩法 | 请求字段 | 可选值 | 默认 |
|---|---|---|---|
| 通用 | `baseStake` | 1 / 2 / 5 / 10 | 1 |
| 通用 | `totalHands` | 5 / 10 / 20 / 30 | 必填（大厅默认 10） |
| 通用 | `turnSeconds` | 10 / 20 / 30 | 20（不变） |
| 炸金花 | `maxLevel` | 8 / 16 / 32 | 8 |
| 炸金花 | `maxRound` | 10 / 20 / 30 | 20 |
| 德州 | `bigBlind` | 2 / 4 / 10（小盲为一半） | 2 |
| 德州 | `buyInBB` | 50 / 100 / 200（带入 = 大盲 × 该值） | 100 |
| 德州 | `runTwice` | 开 / 关 | 关 |
| 斗地主 | `ddzMode` | `'score'` 叫分 / `'rob'` 抢地主 | `'score'` |
| 斗地主 | `ddzDouble` | 开 / 关 | 关 |
| 斗地主 | `ddzShow` | 开 / 关 | 关 |
| 斗地主 | `ddzCap` | 64 / 256 / 0（0 表示不封顶） | 64 |

- 服务端只接受当前玩法对应的字段。其他玩法的字段会被忽略，并按默认值保存。
- 所有选项写入 `room.config`（JSON），数据库表结构不变。

## 3. 规则

### 3.1 炸金花

- 档位从 1 开始翻倍，直到封顶值：
  - 封顶 8：1 / 2 / 4 / 8（与现在一致）
  - 封顶 16：1 / 2 / 4 / 8 / 16
  - 封顶 32：1 / 2 / 4 / 8 / 16 / 32
- 跟注、加注、比牌的计算方式不变。最贵的一次操作是封顶 32 时、已看牌的玩家发起比牌：32 × 4 × 底分。
- 第 `maxRound` 轮结束后，剩余玩家统一开牌（原来固定为第 20 轮）。
- 比牌仍然从第 2 轮开始可用。

### 3.2 德州：盲注和带入

| 项目 | 规则 |
|---|---|
| 盲注 | 小盲 = `bigBlind / 2`，大盲 = `bigBlind` |
| 带入 | `buyIn = bigBlind × buyInBB` |
| 补码 | 筹码为 0 时，下一局开始前补到 `buyIn` |
| 最小加注幅度 | 每轮重置为 `bigBlind` |
| 积分 | 筹码净输赢 × 底分（不变） |

每局结算后满足：`剩余筹码 = buyIn × (1 + 补码次数) + 积分 ÷ 底分`。

默认设置为盲注 1/2、带入 100 个大盲 = 200 筹码，与现在一致。

### 3.3 德州：发两次

开启 `runTwice` 后：

1. 有人全下，并且已经没有人能继续行动（即现有的 `reveal` 时刻）时，如果公共牌还没发满 5 张，就记下当前已发的张数 `splitFrom`。
2. 之后每轮同时发出两组公共牌。两组共享 `splitFrom` 之前已经发出的牌，之后的牌各自来自牌堆中不重叠的位置。
3. 摊牌时，每个底池（主池和每个边池）分成两半：第一组公共牌决定 `ceil(金额 / 2)` 的归属，第二组决定 `floor(金额 / 2)` 的归属。同一组内平分时，余数仍按现有规则，给庄家下一位起顺时针的第一个赢家。
4. 在河牌之后才全下（`splitFrom = 5`）或者以"只剩一人"结束的局，不发两次。

**例：** 翻牌后 A 和 B 全下，主池 201。第一组公共牌 A 赢，A 得 101；第二组公共牌 B 赢，B 得 100。

### 3.4 斗地主：抢地主（`ddzMode = 'rob'`）

本局底分固定为 1（不再有 1/2/3 分），每抢一次，倍数 ×2。

1. **叫地主**：从首叫者开始顺时针，每人选择"叫地主"或"不叫"。第一个叫地主的人记为叫主 C，然后进入抢地主。
2. **抢地主**：C 之后、尚未表态的玩家按顺时针依次选择"抢"或"不抢"。已经选择"不叫"的玩家没有抢的权利。
3. **叫主再抢**：如果第 2 步中有人抢，C 最后还有一次"抢"或"不抢"的机会。
4. **定地主**：最后一个抢的人当地主；如果没有人抢，C 当地主。
5. **流局**：三人都不叫时，按现有规则重新发牌。连续第 3 次流局时，首叫者强制当地主，倍数 ×1。

最多抢 3 次，即 ×8。

**例：** A 叫地主，B 抢，C 不抢，A 再抢，A 当地主，抢了 2 次，倍数 ×4。

### 3.5 斗地主：加倍（`ddzDouble`）

- 地主亮出底牌后，进入加倍阶段。三人同时选择不加倍（×1）、加倍（×2）或超级加倍（×4），限时 5 秒。
- 三人都选完后立即开始出牌；超时、离线或托管的玩家按不加倍处理。
- 每人的选择对所有人公开。

### 3.6 斗地主：明牌（`ddzShow`）

- 只有地主可以明牌，并且只能在自己的第一次出牌之前。
- 明牌后倍数 ×2，地主剩余的手牌对所有人公开，直到本局结束。
- 明牌不消耗回合，也不重置倒计时。

### 3.7 斗地主：结算与封顶

每个农民和地主单独计算倍数：

```text
农民 i 的倍数 = min(封顶, 2^炸弹数 × 春天(1|2) × 抢地主倍数 × 明牌(1|2) × 地主加倍 × 农民 i 加倍)
农民 i 的输赢 = ∓ 叫分 × 农民 i 的倍数 × 底分
地主的输赢    = -(两个农民输赢之和)
```

- 叫分模式下，"叫分"等于 1/2/3，抢地主倍数为 1；抢地主模式下，"叫分"固定为 1。
- `ddzCap = 0` 时不封顶。按牌数推算，最坏情况仍在 int32 范围内（见第 8 节测试）。
- 总和恒为 0。所有新选项都关闭时，结果与现在完全一致（两个农民的倍数相同，地主 = 2 × unit）。

**例：** 抢地主模式下，A 叫地主后又抢回（×4），没有炸弹。A 加倍，B 超级加倍，C 不加倍，最后地主 A 赢，底分为 1。

| 玩家 | 倍数 | 输赢 |
|---|---|---|
| B | 4 × 2 × 4 = 32 | −32 |
| C | 4 × 2 × 1 = 8 | −8 |
| A（地主） | — | +40 |

如果封顶 64，并且又打出了 2 个炸弹，那么 B 的倍数是 32 × 4 = 128，按封顶算 64；C 的倍数是 8 × 4 = 32。

### 3.8 斗地主：托管和超时

| 阶段 | 自动动作 |
|---|---|
| 叫地主 / 抢地主 | 不叫 / 不抢 |
| 加倍 | 不加倍 |
| 明牌 | 不明牌 |
| 出牌 | 不变 |

## 4. 规则核心 `packages/core`

> 客户端 `lib` 为 ES2019，同步到客户端的代码不能使用 ES2020 及以上的数组和对象方法。

### 4.1 `protocol.ts`

```ts
export const LEVELS = [1, 2, 4, 8];   // 保留，作为默认值
export const MAX_ROUND = 20;          // 保留，作为默认值
export function zjhLevels(maxLevel: number): number[]; // 8 → [1,2,4,8]

export type DdzMode = 'score' | 'rob';
export type Phase = ... | 'DOUBLING';
```

- `PublicState` 和 `PublicPlayer` 的新增字段见第 5.3 节。
- `SettleMessage` 新增可选字段 `runs?: { board: Card[]; pots: { amount: number; winners: number[] }[] }[]`。
- `SettleMeta` 新增 `multipliers?: Record<number, number>`、`doubles?: Record<number, number>`、`robCount?: number`、`shown?: boolean`。
- 新增错误码：`INVALID_DOUBLE`。

### 4.2 `hand.ts`（炸金花）

```ts
export function createHand(options: {
  seats: number[]; dealerSeat: number; deck: Card[]; rule235: boolean;
  turnSeq?: number;
  maxLevel?: number;   // 默认 8
  maxRound?: number;   // 默认 20
}): HandState;
```

- `HandState` 新增 `maxLevel` 和 `maxRound`。
- `raise` 的校验改为 `zjhLevels(state.maxLevel).includes(level)`。
- `advance` 中的 `MAX_ROUND` 改为 `state.maxRound`。

### 4.3 `holdem.ts`

```ts
export const HOLDEM = { stack: 200, smallBlind: 1, bigBlind: 2 } as const; // 保留，作为默认值

export function createHoldem(options: {
  players: { seat: number; stack: number }[];
  dealerSeat: number;
  deck: Card[];
  turnSeq?: number;
  bigBlind?: number;    // 默认 2，小盲 = bigBlind / 2
  runTwice?: boolean;   // 默认 false
}): HoldemApplied;
```

`HoldemState` 新增字段：

| 字段 | 说明 |
|---|---|
| `smallBlind`、`bigBlind` | 本局盲注 |
| `runTwice` | 本局是否允许发两次 |
| `runout2: Card[]` | 第二组预定的 5 张公共牌，取 `deck` 中第一组之后的 5 张；**不得**发给客户端 |
| `board2: Card[]` | 第二组已公开的公共牌；没有发两次时为空 |
| `splitFrom: number` | 分开发牌时已发的张数；没有发两次时为 -1 |

改动点：

- `progress`：产生 `reveal` 事件时，如果 `runTwice` 为真且 `board.length < 5`，就设置 `splitFrom = board.length` 和 `board2 = board.slice()`。
- `advanceStreet`：当 `splitFrom >= 0` 时，第二组同时发牌，下标 `i` 的牌取 `runout2[i]`。`street` 事件新增可选字段 `cards2`。最小加注幅度重置为 `state.bigBlind`。
- `finish`：分层逻辑不变。当 `splitFrom >= 0` 时，每一层分别按两组公共牌评估，按第 3.3 节的规则拆分。`pots[i].winners` 取两组赢家的并集，用于兼容旧界面。`HoldemResult` 新增 `runs`。

### 4.4 `ddz.ts`

```ts
export function createDdz(options: {
  seats: number[]; firstBidderSeat: number; deck: Card[];
  turnSeq?: number; redealCount?: number;
  mode?: DdzMode;          // 默认 'score'
  double?: boolean;        // 默认 false
  show?: boolean;          // 默认 false
  cap?: number;            // 默认 64，0 表示不封顶
}): DdzApplied;

export function applyDdzRob(state: DdzState, seat: number, want: boolean): DdzApplied;
export function applyDdzDouble(state: DdzState, seat: number, factor: 1 | 2 | 4): DdzApplied;
export function finishDdzDoubling(state: DdzState): DdzApplied;   // 超时：未选的人按 ×1
export function applyDdzShow(state: DdzState, seat: number): DdzApplied;
export function ddzPairMultiplier(state: DdzState, farmerSeat: number): number;
```

`DdzState` 新增字段：

| 字段 | 说明 |
|---|---|
| `mode`、`doubleEnabled`、`showEnabled`、`cap` | 本局规则 |
| `stage` | 新增 `'doubling'` |
| `callerSeat` | 抢地主模式下的叫主，没有时为 -1 |
| `robCount` | 抢的次数 |
| `robStep` | `'call' \| 'rob' \| 'final'` |
| `shown` | 地主是否已明牌 |
| 玩家 `robAct` | -1 未表态，0 不叫，1 叫地主，2 抢，3 不抢 |
| 玩家 `double` | 0 未选，1 / 2 / 4 |

改动点：

- `applyDdzBid` 只在 `mode === 'score'` 时可用，否则抛出 `INVALID_ACTION`。
- `assignLandlord`：`doubleEnabled` 为真时，进入 `stage = 'doubling'`、`turnSeat = -1`；否则直接进入 `'playing'`。
- `applyDdzShow` 的条件：`showEnabled`、`stage === 'playing'`、`seat === landlordSeat`、`turnSeat === seat`、地主 `playCount === 0`、尚未明牌。明牌不修改 `turnSeq`。
- `ddzCurrentMultiplier` 改为返回公共倍数：`min(cap, 2^炸弹数 × 抢地主倍数 × 明牌 × 地主加倍)`。
- 结算按第 3.7 节计算。`DdzResult` 新增 `multipliers`（农民座位 → 倍数）；原有的 `multiplier` 改为两个农民倍数中的较大值，以保持兼容。
- `autoDdzAction` 增加 `{ type: 'rob'; want: false }` 和 `{ type: 'double'; factor: 1 }`。
- 新增事件：`rob`、`double`、`show`。

## 5. 协议

### 5.1 HTTP

`POST /api/rooms` 在 `roomBody` 中新增第 2 节的字段，全部可选，都有默认值。`totalHands` 增加 30，`baseStake` 增加 10。

### 5.2 客户端消息

| 玩法 | 消息 | 参数 | 可用条件 |
|---|---|---|---|
| 斗地主 | `rob` | `turnSeq, want: boolean` | 抢地主模式，轮到自己叫或抢 |
| 斗地主 | `double` | `factor: 1 \| 2 \| 4` | `DOUBLING` 阶段，自己尚未选择；不需要 `turnSeq` |
| 斗地主 | `show` | `turnSeq` | 见第 4.4 节 |

在叫分模式的房间发送 `rob`，或在抢地主模式的房间发送 `bid`，都返回 `INVALID_ACTION`。

### 5.3 公共状态

| 范围 | 新增字段 | Schema 类型 |
|---|---|---|
| 房间 | `maxLevel, maxRound` | `uint8` |
| 房间 | `bigBlind` | `uint16` |
| 房间 | `buyIn` | `int32` |
| 房间 | `runTwice, ddzDouble, ddzShow` | `boolean` |
| 房间 | `ddzMode` | `string` |
| 房间 | `ddzCap, robCount` | `uint16` / `uint8` |
| 当前局 | `board2` | `uint8` 数组 |
| 当前局 | `multiplier` | 由 `uint16` 改为 `uint32`，以容纳不封顶 |
| 玩家 | `robAct, double` | `int8` |
| 玩家 | `open` | `uint8` 数组，只有明牌的地主才有值 |

- `syncState` 对 `board2` 和 `open` 使用 `syncUint8Array` 做差量同步。
- 公共状态仍然不出现 `cards | suit | rank | hands | runout` 字段，现有的泄露检查继续有效。`runout2` 只存在于服务端。
- 非当前玩法的字段使用默认值，例如炸金花房间中 `bigBlind = 0`。
- `DOUBLING` 阶段也发送 `deadline`，客户端用它显示 5 秒倒计时。

## 6. 服务端 `server`

| 文件 | 改动 |
|---|---|
| `http.ts` | 扩展 `roomBody` 的校验，组装 `config` |
| `db/index.ts` | `createRoom` 的 config 类型增加新字段 |
| `room/game-room.ts` | `CreateOptions` 增加新字段并传给各个 Table；`DDZ_COMMANDS` 增加 `rob / double / show` |
| `room/base-table.ts` | `GamePublicFields`、`PlayerPublicFields` 增加可选字段；`publicState` 补默认值；`Timings` 增加 `doubling`（默认 5000）；`DOUBLING` 阶段输出 `deadline` |
| `room/schema.ts` | 新字段；`multiplier` 改为 `uint32` |
| `room/table.ts` | `TableOptions` 增加 `maxLevel`、`maxRound`，传给 `createHand` |
| `room/holdem-table.ts` | `HoldemTableOptions` 增加 `bigBlind`、`buyInBB`、`runTwice`；所有 `HOLDEM.stack` 改为 `this.buyIn`；`settleMessage` 带上 `runs` |
| `room/ddz-table.ts` | 见下文 |

### 6.1 `DdzTable` 流程

```text
DEALING ──> BIDDING（叫分或抢地主）──> DEALING（亮底牌 1.2 秒）──> DOUBLING（5 秒，可选）──> PLAYING
```

- `isTurnPhase()` 不包含 `DOUBLING`。`DOUBLING` 使用单独的计时器：三人都选完时提前结束；超时调用 `finishDdzDoubling`。
- 进入 `DOUBLING` 时，处于托管状态的玩家立即自动选择 ×1。
- 明牌后和地主每次出牌后，`open` 随公共状态同步。不需要新的私发消息。
- `record()` 中，`pot` 记为地主的输赢绝对值（未乘底分），`meta` 补上 `multipliers / doubles / robCount / shown`。
- 断线重连：`DOUBLING` 阶段补发手牌，倒计时直接读公共状态里的 `deadline`。

## 7. 客户端 `client`

| 文件 | 改动 |
|---|---|
| `net/session.ts` | `RoomConfig` 增加新字段；`createRoom` 只发送当前玩法的字段 |
| `views/lobby.ts` | 按玩法显示专属选项（见 7.1） |
| `views/table.ts` | `LEVELS` 改为 `zjhLevels(state.maxLevel)`（第 422、445、690、1771、2303、2320 行附近）；牌桌顶部显示 `第 x/maxRound 轮` |
| `views/holdem.ts` | 第二组公共牌放在第一组下方，缩小显示；结算按两组分别标出赢家；加注滑杆的步长和最小值读取 `bigBlind` |
| `views/ddz.ts` | 叫地主和抢地主按钮；加倍面板（3 个按钮 + 倒计时）；地主第一次出牌前显示明牌按钮；显示地主的公开手牌；倍数标签显示公共倍数，农民另外显示自己的倍数 |
| `views/climbing.ts` | 必要时为明牌手牌的显示增加钩子 |
| `widgets/sound.ts` | 抢地主和加倍复用现有的 `bid` 音效 |
| `shared/` | 运行 `pnpm sync:shared` 生成，不手动修改 |

### 7.1 大厅建房卡片

- 通用的三行（局数、底分、限时）不变，只增加新的取值。
- 每个玩法最多增加 2 行选项，开关类选项和现有的 235 开关一样放在标题右侧：

| 玩法 | 新增行 | 标题右侧开关 |
|---|---|---|
| 炸金花 | 封顶 8/16/32、轮数 10/20/30 | 235（已有） |
| 德州 | 盲注 1/2·2/4·5/10、带入 50/100/200 BB | 发两次 |
| 斗地主 | 叫法 叫分/抢地主、封顶 64/256/不封顶 | 加倍、明牌 |
| 跑得快 | 无 | 无 |

- 卡片高度随行数变化。横屏和竖屏都要截图确认没有溢出或遮挡。
- 上次的选择按玩法分别保存在本机。

### 7.2 注意事项

- 改动前，先截取四种玩法默认设置下的横屏和竖屏画面，改动后对比，确认默认房间的画面没有变化。

## 8. 测试

### 8.1 core

| 文件 | 新增用例 |
|---|---|
| `core.test.ts` | `zjhLevels` 的三种封顶；封顶 32 时可以加注到 32、不能加注到 64；`maxRound = 10` 时第 10 轮结束后开牌 |
| `holdem.test.ts` | 盲注 2/4 和 5/10 下的下盲注、最小加注、短码全下；翻牌前、翻牌后、转牌后全下的发两次；拆分奇数底池；带边池时两组赢家不同；河牌全下不拆分；`runout2` 与第一组公共牌和底牌都不重复 |
| `ddz.test.ts` | 抢地主的所有分支（无人抢、一人抢、二人抢、叫主再抢、不叫的人不能抢、三人不叫流局、强制地主）；加倍的三种选择与超时；明牌的各个条件；第 3.7 节示例逐项核对；三种封顶；不封顶时最坏情况不超出 int32；新选项都关闭时结果与旧版一致 |

### 8.2 server

- `table.test.ts`：建房参数能透传到公共状态；旧格式请求得到默认值；非法组合返回 400。
- `holdem-bots.test.ts`：随机盲注、带入和发两次各跑 1,000 局，检查总和为 0、第 3.2 节的筹码等式、手牌和 `runout2` 不泄露。
- `ddz-bots.test.ts`：随机组合 `mode / double / show / cap` 跑 3,000 局，检查不卡死、总和为 0、手牌不泄露，并覆盖托管和重连。
- `e2e.test.ts`：增加抢地主 + 加倍 + 明牌的真实网络对局 3 局，以及德州发两次 3 局。

### 8.3 检查命令

```bash
pnpm sync:shared
pnpm test
pnpm typecheck
npx tsc -p client/tsconfig.json --noEmit --skipLibCheck
```

### 8.4 手动验证

Cocos 构建后在浏览器中检查：

- 大厅四种玩法的选项（横屏和竖屏）
- 炸金花封顶 32 时的加注菜单
- 德州 5/10 盲注和发两次的完整一局
- 斗地主抢地主 → 加倍 → 明牌 → 结算

按要求录制操作视频。

验收结果：

- 使用升级前提交 `0848ca0` 重建旧版，与新版在 Chrome 的 1280×720、412×892 视口对照。四种玩法各比对默认大厅和开局前的等待牌桌，共 16 组；新增建房选项按预期显示，等待牌桌未发现布局回归。没有对未留档的旧版进行中牌局作逐帧比较。
- 炸金花在底分 10、30 局、10 轮的房间核对了封顶 32 的五档菜单和二次确认；德州在 5/10 盲注、500 带入下实际全下发两次，两个牌面各分 500；斗地主打完了抢地主、加倍、明牌到按农民分别结算的一局。修正了德州横屏摊牌时顶座手牌遮住底池的问题，并用重建后的 H5 复验。
- 全量测试 14 个文件、159 项通过；服务端及客户端类型检查、共享同步和 Cocos H5 构建通过。
- 本地验收产物位于 `client/build/upgrade-acceptance/`：`before/`、`after/` 和 `compare/` 为截图及对照，`video/` 为三条 MP4 操作录屏。

## 9. 里程碑

- [x] **U0 准备**：从升级前提交重建并补采默认大厅和等待牌桌基线
- [x] **U1 通用 + 炸金花**：底分 10、30 局、`maxLevel`、`maxRound`，已验证建房选项和 32 档加注
- [x] **U2 德州盲注与带入**：已验证默认设置和 5/10 盲注、500 带入
- [x] **U3 德州发两次**：已验证双牌面、独立赢家与底池拆分结算
- [x] **U4 斗地主抢地主**：core、命令、界面；已补齐抢地主分支和网络对局测试
- [x] **U5 斗地主加倍、明牌、封顶**：core、`DOUBLING` 阶段、界面、结算展示；已通过自动化测试和 Cocos 横竖屏试玩
- [x] **U6 验收与文档**：全量测试、浏览器实战、录屏完成；已更新 `PLAN.md`、`PLAN-HOLDEM.md`、`PLAN-DDZ-PDK.md`、`README.md`

每个里程碑完成后，运行对应的测试和类型检查，通过后再进入下一个。
