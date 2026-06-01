# 答辩文档 · 同学 B — 实时通信、压测与工程化

> 负责人：同学 B
> 角色：实时通信 / 压测 / 工程化
> 项目：实时竞拍大师（BDance）
> 对应方案文档章节：§9、§11(同学 B)、§4.3

---

## 1. 我负责什么

按方案文档「同学 B」分工：

| 交付物 | 对应代码 / 文档 |
| --- | --- |
| Socket.IO Gateway | `backend/src/realtime/realtime.gateway.ts` |
| WebSocket 事件协议 | 同上 + `frontend/src/lib/socket.ts` + 本文 §3 |
| 直播间房间隔离 / 加入/退出 / 广播 | Gateway 内 `room=auction:{id}` |
| 断线重连后的状态同步 | Gateway `auction:snapshot:request` + AuctionsService.snapshot |
| k6 压测脚本 | `loadtest/bid-loadtest.js`、`loadtest/ws-loadtest.js` |
| Docker Compose 工程化 | `docker-compose.yml`、`backend/Dockerfile`、`frontend/Dockerfile` |
| 压测说明 | `loadtest/README.md`、本文 §4 |

## 2. WebSocket 事件协议（对齐方案 §9）

| 方向 | 事件 | 载荷 | 说明 |
| --- | --- | --- | --- |
| C→S | `auction:join` | `{auctionId, userId}` | 加房间，自动回放 `auction:snapshot` |
| C→S | `auction:leave` | `{auctionId}` | 离开 + connections 计数 -1 |
| C→S | `bid:place` | `{auctionId, userId, bidAmount, requestId}` | 与 REST `POST /api/bids` 完全等价 |
| C→S | `auction:snapshot:request` | `{auctionId}` | 主动拉快照，断线重连用 |
| S→C | `auction:snapshot` | 完整快照 | join / 主播 start 后会广播 |
| S→C | `bid:accepted` | `{auctionId, userId, bidAmount, requestId, endsAt, extended}` | 所有人收到 |
| S→C | `bid:rejected` | `{auctionId, targetUserId, reason, code, currentPrice}` | 仅出价者本人在前端过滤显示 |
| S→C | `bid:outbid` | `{auctionId, outbidUserId, newLeaderUserId, currentPrice}` | 被超越提醒 |
| S→C | `auction:extended` | `{auctionId, endsAt}` | 自动延时 |
| S→C | `auction:sold` | `{auctionId, winnerUserId, finalPrice, order}` | 封顶或倒计时有出价 |
| S→C | `auction:ended` | `{auctionId}` | 流拍 |
| S→C | `auction:cancelled` | `{auctionId, reason}` | 主播取消 |
| S→C | `ranking:updated` | `{auctionId, ranking: [{userId, amount}]}` | Top 10 |
| S→C | `presence:updated` | `{auctionId, connections}` | 在线人数 |

**完整快照字段**（`AuctionsService.snapshot`）：

```ts
{
  auction: { id, productId, currentPrice, endsAt, status, ... },
  product: { id, name, imageUrl, description },
  hotState: { status, currentPrice, endsAt, incrementStep, ceilingPrice, topUserId },
  ranking: [ { userId, amount, nickname, avatar } ],
  connections: number,
  serverTime: number  // 用于客户端校准倒计时
}
```

## 3. 房间隔离的实现

`RealtimeGateway` 内所有广播都走：

```ts
this.server.to(`auction:${auctionId}`).emit(event, payload);
```

每场竞拍是一个独立的 Socket.IO room：

- 多场直播间互不干扰（事件不会串扰到错误的房间）
- 单进程 Node.js 即可支持几十场并发直播
- 加 `@socket.io/redis-adapter` 即可水平扩展到多实例（生产化路径，本项目未引入避免演示依赖）

### 3.1 在线人数

`Redis INCR auction:{id}:connections` 在 `auction:join` 时 +1，`auction:leave` 与 `handleDisconnect`（断网） 时 -1。`presence:updated` 广播给整个房间。

### 3.2 断线重连

- Socket.IO client 默认开启 `reconnection: true`
- `connect` 回调里再次 `socket.emit('auction:join', {auctionId, userId})`
- Server 收到 join 后立即 emit `auction:snapshot` — 包含 hotState（来自 Redis 权威源）+ DB 基础信息 + Top10 排行榜
- Client 用 snapshot 完整覆盖本地状态，倒计时以 `endsAt` 为准（避免客户端时钟漂移）

### 3.3 出价单点反馈

`bid:rejected` 是单点的（只有出价者本人需要看到「你的出价为什么被拒」）。Gateway 内部做了简化：广播给整个房间，但 payload 带 `targetUserId`，前端按 `targetUserId === me` 过滤。**为什么不用 `socket.to(userSocketId)`**：避免维护「userId → 多个 socketId」的映射（用户可能同时多端登录），简化实现的同时不产生功能差异（只有本人能看到 reason）。

## 4. k6 压测

### 4.1 脚本

- `loadtest/bid-loadtest.js` — REST `/api/bids` 出价压测（默认 200 VUs / 20s）
- `loadtest/ws-loadtest.js` — WebSocket `bid:place` 出价压测（默认 100 VUs / 15s）

### 4.2 用法

```bash
brew install k6
cd backend && npm run start:dev      # 终端 1
# 终端 2 — 先在前端创建商品+竞拍，记下 auctionId
curl -X POST http://localhost:4000/api/auctions/1/start
k6 run -e AUCTION_ID=1 -e VUS=500 -e DURATION=30s loadtest/bid-loadtest.js
```

### 4.3 推荐档位

| 档位 | 配置 | 验证点 |
| --- | --- | --- |
| 100 并发 | `VUS=100 DURATION=15s` | 系统稳定，价格单调递增 |
| 500 并发 | `VUS=500 DURATION=30s` | p95 < 400ms |
| 1000 并发 | `VUS=1000 DURATION=30s` | 答辩高光时刻 |

### 4.4 关键指标

| 指标 | 含义 | 目标 |
| --- | --- | --- |
| `bid_accepted` | 被接受的出价 | 单调递增 |
| `bid_rejected` | 因加价幅度不足被拒 | 大多数（说明竞拍激烈） |
| `bid_duplicate` | 幂等命中 | 0（每个 VU 唯一 reqId） |
| `http_req_duration p(95)` | 端到端延迟 95 分位 | < 400ms |

### 4.5 我们的实测（小规模）

为了避免依赖外部 k6 安装，联调阶段我用纯 Node fetch 跑了 50 并发：

```
accepted=4 rejected_low=46 duplicate=0 total=50
final currentPrice candidates: [126, 131, 186, 198]
最终 hotState.currentPrice = 198，与 max(accepted) 完全一致 ✅
排行榜 Top3 = 小蓝¥198 / 小红¥186 / 小绿¥131 ✅
```

> 注意：默认 `REDIS_MODE=mock` 时 Redis 操作走 ioredis-mock（同进程），单进程性能上限受 Node.js 事件循环限制。要更激进地展示压测能力，把 `backend/.env` 切到 `REDIS_MODE=real` + `docker compose up redis`。

## 5. Docker Compose 工程化

`docker-compose.yml` 包含 4 个 service：

```yaml
mysql      mysql:8.0   3306   healthcheck: mysqladmin ping
redis      redis:7-alpine 6379 healthcheck: redis-cli ping
backend    build ./backend   4000   depends_on: mysql healthy + redis healthy
frontend   build ./frontend  5173   depends_on: backend
```

`backend.command` 已配置：先 `prisma db push --skip-generate`，再 `node prisma/seed.cjs`，再 `node dist/main.js`，**一条命令拉起整个生产化栈**。

`backend.env`：
```
REDIS_MODE=real
REDIS_URL=redis://redis:6379
DATABASE_URL=mysql://root:bdance123@mysql:3306/bdance
```

切换演示模式只需要改 `backend/.env`，不需要改一行代码 — 这是 §3 选择 `ioredis-mock` 的初衷。

### 5.1 演示路径 vs 生产路径

| 模式 | 启动命令 | 何时用 |
| --- | --- | --- |
| 演示 | `cd backend && npm install && npm run db:init && npm run start:dev` + `cd frontend && npm install && npm run dev` | 答辩、Demo |
| 生产 | `docker compose up --build` | 需要展示工程完整度 / 多机部署演练 |

## 6. AI 协作记录

| 任务 | AI 起草 | 我做了什么 |
| --- | --- | --- |
| Gateway 事件名定义 | 全由 AI 起草 | 对照方案 §9.1/9.2 增补 `bid:outbid` 和 `presence:updated` |
| Gateway 断线/重连 | AI 起草 handleDisconnect 框架 | 加 socketMeta 表跟踪 (socketId → {auctionId,userId})，避免重复减计数 |
| k6 脚本 | AI 起草 v1（每次 reqId 重用） | 修正 reqId 必须每迭代唯一，否则全是 duplicate；增加 `e2e_ms` Trend 单独跟踪端到端延迟 |
| docker-compose | AI 起草 services | 加 healthcheck 与 `depends_on.condition`，避免 backend 启动时 mysql 未就绪 |
| Dockerfile | AI 起草 | Node 版本钉到 20-alpine（线上常见 LTS） |

## 7. 答辩 Q&A 储备

> Q: 为什么不用 SSE/原生 WebSocket？

直播竞拍是**双向**（出价请求 + 多类型广播），原生 WebSocket 需要自己造房间/广播框架。Socket.IO 自带 rooms、reconnection、ack 回调，少写至少 200 行重复代码；横向扩展也只需要加一个 redis-adapter。

> Q: 房间隔离能撑多少场？

单进程 Node + ioredis-mock 受事件循环限制，建议 1 进程 < 100 场并发直播间；切真 Redis + 多 Nest 实例 + redis-adapter，理论上可线性扩展。本项目预留扩展位（Lua KEYS 全部带 hash tag 适配 Redis Cluster），代码 0 改动。

> Q: 为什么 `bid:rejected` 不用 ack 回调返回？

WebSocket 的 ack 在 socket.io 里是 fire-and-forget 的 callback，调试和测试都不方便。统一走 event 协议，前端只需要一处事件分发，无需关心是 ack 还是 broadcast，REST 与 WS 也能共享前端 toast 逻辑。

> Q: 倒计时与服务端怎么对齐？

snapshot 里带 `serverTime: number`。如果未来要做更严的对齐，前端可以在 join 后计算 `clientOffset = clientNow - serverTime`，所有倒计时基于 `endsAt + clientOffset`。当前演示中误差在 ±100ms 内可接受。

> Q: 主播取消时已有出价的用户怎么办？

`auction:cancelled` 事件带 `reason`，前端弹 toast。订单不生成。后续要做退款的话，预留 OrdersService 入口即可，无核心改动。

> Q: 压测时怎么避免演示窗口被卡死？

k6 跑在终端，与浏览器无关。前端窗口最多收到广播洪水 — 我们在 `RealtimeGateway.broadcastBidAccepted` 里没做合并/节流，因为方案文档要求"实时反馈领先 / 被超越"，节流会损失体验。生产化方案：可以加 `ranking:updated` 每 200ms 合并一次，但 demo 阶段省略。

## 8. 文档与材料

- [`loadtest/README.md`](../loadtest/README.md) — k6 完整说明
- [`docker-compose.yml`](../docker-compose.yml) — 生产化栈
- [`backend/Dockerfile`](../backend/Dockerfile)、[`frontend/Dockerfile`](../frontend/Dockerfile) — 容器化
- 本文档 §2 — 事件协议参考（前后端必读）
