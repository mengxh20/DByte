# 答辩文档 · 同学 A — 后端核心与数据一致性

> 负责人：同学 A
> 角色：后端核心与数据一致性
> 项目：实时竞拍大师（BDance）
> 对应方案文档章节：§3.3、§6、§7、§8、§11(同学 A)

---

## 1. 我负责什么

按照原始方案文档「同学 A」分工，我交付了以下产物：

| 交付物 | 对应代码 / 文档 |
| --- | --- |
| NestJS 后端项目结构 | `backend/src/`，分模块 controller / service / module |
| Prisma schema 与数据库迁移 | `backend/prisma/schema.prisma` + `npm run db:init` |
| 商品、竞拍、订单 REST API | `products/`、`auctions/`、`orders/` 三个模块 |
| 竞拍状态机 | `backend/src/auctions/state-machine.ts` |
| 出价校验：加价幅度 / 封顶 / 自动延时 | `backend/src/redis/redis.service.ts` Lua 脚本 |
| Redis 幂等键、锁、排行榜 | 同上，Lua 脚本内 + `auction:*:request:*` key |
| 核心出价逻辑单元测试 | `backend/test/state-machine.spec.ts`、`backend/test/bid-atomic.spec.ts` |
| 出价一致性方案说明 | 本文 §3 |

## 2. 数据模型

完整 schema 见 `backend/prisma/schema.prisma`。重点表：

### 2.1 Auction

```prisma
model Auction {
  id                    Int      @id @default(autoincrement())
  productId             Int
  startPrice            Float    @default(0)
  currentPrice          Float    @default(0)
  incrementStep         Float    @default(1)
  ceilingPrice          Float?
  durationSeconds       Int
  extendTriggerSeconds  Int
  extendSeconds         Int
  status                String   // scheduled | running | sold | ended | cancelled
  startedAt             DateTime?
  endsAt                DateTime?
  winnerUserId          Int?
  ...
}
```

**关键设计**：
- `currentPrice` 同时被 Redis 热状态和 DB 维护，Redis 是权威源（写在 Lua 脚本里），DB 只在出价 accepted 后回写一次，做最终持久化。
- `endsAt` 同上，允许 DB 滞后 Redis 几十毫秒，不影响一致性。
- `ceilingPrice` 可空 — 支持「无封顶纯倒计时」模式。

### 2.2 Bid

```prisma
model Bid {
  id           Int    @id @default(autoincrement())
  auctionId    Int
  userId       Int
  requestId    String
  bidAmount    Float
  status       String // accepted | rejected
  rejectReason String?
  createdAt    DateTime @default(now())

  @@unique([auctionId, requestId])      // ⭐️ 幂等兜底
  @@index([auctionId, status])
}
```

**关键设计**：被拒绝的出价也会落盘 — 用于事后审计和「为什么我的出价没成功」客服回查，与方案文档 §3.3「记录关键日志」一致。

### 2.3 Order

```prisma
model Order {
  id           Int   @id @default(autoincrement())
  auctionId    Int   @unique        // ⭐️ 一场竞拍只能有一个订单
  ...
}
```

**关键设计**：`auctionId @unique` 配合 Service 层的 `upsert`，防止「封顶成交 + 倒计时超时」两条路径同时下单（虽然 Auctions 服务里已经用 `isTerminal` 和 Redis 状态做了双判，DB 唯一约束作为最终兜底）。

## 3. 出价一致性方案（核心创新点）

### 3.1 问题

按方案文档 §8，竞拍最核心的难题是：
- N 个用户同时出价，谁先到？
- 如何在并发下保证 currentPrice 单调递增、加价幅度严格遵守？
- 如何在不影响性能的前提下幂等？
- 自动延时与封顶成交可能在同一次出价里同时触发，时序怎么处理？

### 3.2 我们的解法 — 单一 Lua 脚本

`backend/src/redis/redis.service.ts` 中的 `placeBidScript`：

**输入**

| KEYS | 含义 |
| --- | --- |
| KEYS[1] | `auction:{id}:state` (hash) |
| KEYS[2] | `auction:{id}:bids` (sorted set, 排行榜) |
| KEYS[3] | `auction:{id}:request:{rid}` (幂等键) |

| ARGV | 含义 |
| --- | --- |
| ARGV[1..5] | userId / bidAmount / now(ms) / requestId / idemTtl |

**输出**：`{code, currentPrice, endsAt, extended, sold}`，其中 code 为：

| code | 含义 |
| --- | --- |
| 0 | accepted |
| 1 | duplicate（幂等命中） |
| 2 | auction not running |
| 3 | bid too low（不满足加价幅度） |
| 4 | already ended |

**脚本流程**：

```
EXISTS reqKey?  -> 1, duplicate
HGET status     -> 必须 == "running"，否则 2
HGET endsAt     -> 必须 > now，否则 4
HGET currentPrice + incrementStep -> bidAmount 必须 >=，否则 3

钳价：bidAmount >= ceiling 时 finalAmount = ceiling, sold=1
延时：未 sold 且 endsAt - now <= extendTrigger * 1000，则 endsAt += extendSeconds * 1000, extended=1

HSET currentPrice/topUserId/topRequestId/endsAt（必要时 status=sold）
ZADD bids member=userId score=finalAmount
SET reqKey 1 EX idemTtl

return {0, finalAmount, endsAt, extended, sold}
```

### 3.3 为什么这套方案靠谱

1. **真原子**：Lua 脚本在 Redis 单实例内独占执行，不存在 race。
2. **一次网络往返**：Service 层只需要一次 `EVAL`，比 WATCH/MULTI 乐观锁省去多次往返和重试循环。
3. **延时与封顶解耦**：脚本内严格按 `if sold then ... else if extend then ...` 顺序，封顶优先级高于延时（封顶后不再延时）。
4. **幂等不依赖 DB**：DB `@@unique` 是兜底，Redis 是第一道关。每个出价请求要求客户端生成 6+ 字符 `requestId`，DTO 层用 `class-validator` 校验。
5. **可观测**：所有 reject 也落 DB，便于回查。

### 3.4 与 BidsService 协作

`backend/src/bids/bids.service.ts` 的 `placeBid` 是唯一出价入口：

```ts
async placeBid(dto: PlaceBidDto): Promise<BidResult> {
  const lua = await this.redis.placeBidAtomic({...});
  // 1. 写 DB（包括 rejected）
  // 2. 同步 currentPrice / endsAt 到 DB（accepted 时）
  // 3. broadcastBidAccepted / broadcastRanking
  // 4. if extended: broadcastExtended + scheduleEnd
  // 5. if sold:    finalizeOnCeilingHit -> 生成订单 -> broadcastSold
}
```

REST `POST /api/bids` 与 WS `bid:place` 都通过同一个 `placeBid` — **保证 REST 压测与真实用户体验完全一致**。

## 4. 状态机

`backend/src/auctions/state-machine.ts`：

```ts
const TRANSITIONS = {
  scheduled: ['running', 'cancelled'],
  running:   ['sold', 'ended', 'cancelled'],
  sold: [], ended: [], cancelled: [],
};
export function assertTransit(from, to) {
  if (!TRANSITIONS[from]?.includes(to)) throw new Error(...);
}
```

每个状态变更（`start / cancel / finalizeOnTimeout / finalizeOnCeilingHit`）入口都先调 `assertTransit`，把非法迁移拦在 Service 层最外侧。

**单测**：5 个 case 覆盖所有迁移路径，包括「终态不能再迁移」。

## 5. 测试

```bash
cd backend
npm test
```

**结果**：

```
✓ test/state-machine.spec.ts (5 tests)
✓ test/bid-atomic.spec.ts    (5 tests)

Test Files  2 passed (2)
     Tests  10 passed (10)
  Duration  579ms
```

详细列表：

| spec | 验证什么 |
| --- | --- |
| state-machine.scheduled→running/cancelled | 合法迁移 |
| state-machine.scheduled→sold/ended | 非法迁移被拒 |
| state-machine.running→sold/ended/cancelled | 三个终态 |
| state-machine.terminal 不能再迁移 | sold/ended/cancelled 任意外向迁移都被拒 |
| state-machine.assertTransit 非法时抛错 | 直接 assert 抛错 |
| lua.同 requestId 第二次返回 duplicate(1) | 幂等 |
| lua.加价幅度不足返回 3 | 拒绝低出价 |
| lua.封顶时 sold=1 + 价格钳到 ceiling | 封顶规则 |
| lua.最后 5s 出价触发 extended | 自动延时 |
| lua.200 并发出价 currentPrice 单调递增 | 高并发一致性 |

200 并发用例是核心 — 我们一次性 `Promise.all` 200 个 `placeBidAtomic`，每个 reqId 唯一、bidAmount 在 110~310 之间随机制造冲突。结果：

- `accepted + rejected = 200`（无丢失）
- `state.currentPrice === max(accepted.currentPrice)`（无错乱）
- `ranking.length <= 5`（zset 去重，每个 userId 只保留最高出价）

## 6. 端到端冒烟（联调实测）

启动后端后我跑了一轮 curl，结果都符合预期：

| 请求 | 返回 | 验证点 |
| --- | --- | --- |
| `POST /api/bids` user2 bid=50 reqA | `accepted:true currentPrice:50` | 基础 |
| `POST /api/bids` user3 bid=100 reqB | `accepted:true currentPrice:100` | 加价 |
| `POST /api/bids` user3 bid=150 **reqB**（同 reqId） | `accepted:false reason:duplicate_request` | 幂等 |
| `POST /api/bids` user2 bid=105 reqC | `accepted:false reason:bid_too_low` | 加价幅度 |
| `POST /api/bids` user4 bid=500 reqD（超封顶 300） | `accepted:true currentPrice:300 sold:true` | 钳价 + 成交 |
| `GET /api/orders` | 出现 1 条 buyerUserId:4 finalPrice:300 | 订单生成 |

完整命令在 README §3 与「答辩文档-总体方案 §6」。

## 7. AI 协作记录

| 任务 | AI 起草 | 我做了什么 |
| --- | --- | --- |
| Prisma schema | 基础字段由 AI 起草 | 加 `@@unique([auctionId, requestId])` 与 `Order.auctionId @unique` 兜底 |
| Lua 脚本 | AI 起草第一版 | Review 后修正：(1) `sold` 优先级高于 `extended`；(2) `finalAmount` 必须在 sold 分支里钳到 ceiling 后再写 HSET；(3) 返回值统一为字符串再由 TS 层 Number()，避免 Lua number 精度问题 |
| State machine | AI 起草 transitions table | 增加 `assertTransit` 显式抛错与 `isTerminal` 工具 |
| 单测并发用例 | AI 起草 50 并发版本 | 我加到 200 并发并加上 `state.currentPrice === max(accepted.currentPrice)` 这个关键断言 |
| BidsService | AI 起草调用顺序 | 修正：DB 写入失败（P2002）时不再调用广播；订单生成必须 `upsert` 而非 `create` |

## 8. 答辩 Q&A 储备

> Q: 为什么不直接用 MySQL `SELECT ... FOR UPDATE`？

行锁会阻塞同竞拍下所有出价请求，并且每次出价都要走完整 SQL parse/plan/exec，吞吐量数量级低于 Redis Lua。Lua 脚本在 ioredis-mock 下 200 并发 < 110ms 完成全部，DB 只是补写。

> Q: Lua 脚本的 `finalAmount` 为什么要重新赋值而不是直接用 `bidAmount`？

封顶钳价场景：用户出价 500、ceiling=300 时，DB 和排行榜里都应该记录 300 而不是 500。如果直接用 bidAmount，排行榜 score 就会大于 currentPrice，前端 Top 1 显示成 ¥500 但当前价显示 ¥300，立即穿帮。

> Q: `Bid` 表的 `requestId` 为什么不用 UUID？

UUID 是 36 字符，前端生成要带 polyfill。我们用 `req-{timestamp}-{base36 8 char}` 共 20+ 字符，碰撞概率在 demo 量级下完全够用，前端 0 依赖。

> Q: 怎么扩展到多 Redis 实例？

Lua 脚本里所有 KEYS 都带 `{auction:{id}:...}` 前缀，天然支持 Redis Cluster 的 hash slot 路由 — 同一场竞拍的 state/zset/reqKey 都会落同一 slot，脚本能跨 key 操作。
