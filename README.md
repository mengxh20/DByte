# 🎯 实时竞拍大师 — 直播竞拍全栈系统

> 抖音电商直播竞拍场景的全栈 Demo · React + NestJS + Redis Lua + Socket.IO ·
> 重点打磨「实时竞拍链路」与「高并发出价一致性」。

## 1. 一句话项目特色

- **端到端可运行**：零依赖一条命令跑通 — `npm install` 之后 `npm run db:init && npm run start:dev`，不需要 Docker / 不需要 MySQL / 不需要 Redis 真实服务。
- **核心一致性**：所有出价走 **Redis Lua 原子脚本**，保证「最高价单调递增 + 幂等 + 加价幅度 + 封顶 + 自动延时」五位一体。
- **完整状态机**：`scheduled → running → sold|ended|cancelled`，非法迁移直接抛错并附单测覆盖。
- **房间级实时**：Socket.IO `auction:{id}` 房间隔离，断线重连后通过 `auction:snapshot` 完整恢复。
- **可压测可量化**：内置 k6 脚本，支持 100 / 500 / 1000 并发档位；10 个 Vitest 单测全部通过。
- **AI 加分**：内置商品口播文案生成 mock 接口，主播端一键调用。

## 2. 目录结构

```
BDance/
├── 直播竞拍全栈系统方案与分工.md          # 原始方案与分工文档（题面）
├── README.md                              # 本文件 — 项目入口
├── docker-compose.yml                     # 可选：MySQL + Redis 生产化方案
├── backend/                               # NestJS 后端
│   ├── prisma/schema.prisma               # 数据模型
│   ├── src/
│   │   ├── main.ts                        # 入口
│   │   ├── app.module.ts
│   │   ├── prisma/                        # Prisma DB
│   │   ├── redis/                         # ioredis-mock + Lua 原子出价脚本
│   │   ├── users/ products/ auctions/     # REST API
│   │   ├── bids/                          # 出价核心
│   │   ├── orders/
│   │   ├── realtime/                      # Socket.IO Gateway
│   │   └── ai/                            # AI Mock
│   └── test/                              # Vitest 单测
├── frontend/                              # React + Vite + TS
│   └── src/
│       ├── pages/SellerPage.tsx           # 主播端 PC 控制台
│       ├── pages/LiveRoomPage.tsx         # 用户端 H5 直播间
│       └── lib/                           # api/socket
├── loadtest/                              # k6 压测脚本
└── docs/                                  # 答辩文档
    ├── 答辩文档-总体方案.md
    ├── 答辩文档-同学A-后端核心与数据一致性.md
    ├── 答辩文档-同学B-实时通信压测与工程化.md
    └── 答辩文档-同学C-前端体验与项目材料.md
```

## 3. 快速开始（零依赖路径，推荐）

只需要 Node.js ≥ 20（项目验证版本：v26.0.0、npm 11.12.1）。

### 3.1 启动后端

```bash
cd backend
npm install                  # ≈ 3 分钟，安装一次即可
npm run db:init              # 初始化 SQLite + 5 个种子用户
npm run start:dev            # http://localhost:4000  (REST + Socket.IO)
```

启动成功后日志会显示：
```
🚀 BDance backend running on http://localhost:4000
🔌 Socket.IO listening on ws://localhost:4000
```

### 3.2 启动前端

新开一个终端：

```bash
cd frontend
npm install
npm run dev                  # http://localhost:5173
```

> Vite 已经配好 `/api` 和 `/socket.io` 代理到 4000，前端不用任何环境变量。

### 3.3 浏览器演示

打开 `http://localhost:5173`：
- 进入 **「主播端控制台」** → 创建商品 → 配置竞拍 → 点击「开始竞拍」
- **复制** 用户端链接（如 `http://localhost:5173/live/1`），用两/三个隐身窗口分别打开，每个窗口在顶部下拉选择不同身份（小红 / 小绿 / 小蓝 / 小黄）
- 多窗口并发出价 → 观察：实时价格、排行榜、自己「领先 / 被超越」提示
- 在最后 5 秒出价 → 观察「自动延时」提示与倒计时回跳
- 出价超过封顶价 → 立刻显示「中标」并跳订单

## 4. 生产化路径（Docker，可选）

如果想用真实 MySQL + Redis：

```bash
docker compose up --build
# 等待 mysql/redis healthcheck 通过，后端自动 prisma db push + seed
# 后端 http://localhost:4000，前端 http://localhost:5173
```

`backend/.env` 中 `REDIS_MODE=mock` 改成 `REDIS_MODE=real` 即切换。

## 5. 接口速查

### 5.1 REST（统一前缀 `/api`）

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查 |
| GET | `/users` | 用户列表（含种子用户） |
| POST | `/users/guest` | 创建游客（nickname 可选） |
| GET | `/products` | 商品列表 |
| POST | `/products` | 创建商品 `{sellerId, name, description?, imageUrl?}` |
| GET | `/auctions` | 竞拍列表 |
| GET | `/auctions/:id/snapshot` | 完整快照（断线重连用） |
| POST | `/auctions` | 创建竞拍配置 |
| POST | `/auctions/:id/start` | 主播开始竞拍 |
| POST | `/auctions/:id/cancel` | 主播取消竞拍 |
| POST | `/bids` | 出价（与 WS `bid:place` 等价） |
| GET | `/bids/auction/:auctionId` | 出价历史 |
| GET | `/orders` | 订单列表 |
| POST | `/ai/product/copywriting` | AI 商品文案生成（Mock） |

`POST /api/bids` Body：
```json
{
  "auctionId": 1,
  "userId": 2,
  "bidAmount": 100,
  "requestId": "req-客户端生成-唯一"
}
```

返回：
```json
{
  "accepted": true,
  "code": 0,              // 0=accepted 1=duplicate 2=not_running 3=too_low 4=ended
  "reason": "accepted",
  "currentPrice": 100,
  "endsAt": 1780306238627,
  "extended": false,
  "sold": false,
  "bidId": 1
}
```

### 5.2 WebSocket（Socket.IO，路径 `/socket.io`）

**Client → Server**

| 事件 | 载荷 |
| --- | --- |
| `auction:join` | `{auctionId, userId}` |
| `auction:leave` | `{auctionId}` |
| `bid:place` | `{auctionId, userId, bidAmount, requestId}` |
| `auction:snapshot:request` | `{auctionId}` |

**Server → Client**

| 事件 | 用途 |
| --- | --- |
| `auction:snapshot` | 完整快照（join / 重连） |
| `bid:accepted` | 出价成功广播 |
| `bid:rejected` | 出价失败（带 reason，仅推给本人） |
| `bid:outbid` | 之前的领先者被超越 |
| `auction:extended` | 自动延时 |
| `auction:sold` | 达到封顶或倒计时结束有人出价 |
| `auction:ended` | 倒计时结束流拍 |
| `auction:cancelled` | 主播取消 |
| `ranking:updated` | 排行榜更新（Top 10） |
| `presence:updated` | 直播间在线人数 |

## 6. Demo 演示脚本

详细的 8 分钟答辩演示节奏见 [`docs/答辩文档-总体方案.md` §6](docs/答辩文档-总体方案.md)。

精简版：

1. **开场 (30s)** 打开首页，介绍三大亮点：Redis Lua 原子出价、状态机、Socket.IO 房间隔离。
2. **主播侧 (1min)** 在主播端控制台创建商品 → 点击「🤖 AI 生成文案」展示 AI 加分模块 → 配置竞拍参数（起拍 10, 加价 5, 封顶 100, 总时长 30s, 延时窗口 5s, 延时 5s）→ 创建并开始。
3. **用户侧 (2min)** 打开两个隐身窗口分别选小红/小绿，连续出价 → 演示「实时价格 / 领先 / 被超越」三个 toast。
4. **延时 (30s)** 在最后 5 秒出价 → 观察倒计时回跳，自动延时 toast。
5. **封顶成交 (30s)** 一次性出价超过封顶 → `auction:sold` 广播，订单页同步出现。
6. **代码 (1min)** 打开 `backend/src/redis/redis.service.ts` 给评委看 Lua 脚本。
7. **测试 (30s)** 跑 `cd backend && npm test` → 10 个 spec 全绿。
8. **压测 (1min)** `k6 run -e AUCTION_ID=X -e VUS=500 -e DURATION=30s loadtest/bid-loadtest.js`。

## 7. 测试

```bash
cd backend
npm test
```

包含两组 spec：

- `state-machine.spec.ts` — 5 个用例，覆盖所有合法/非法迁移
- `bid-atomic.spec.ts` — 5 个用例，覆盖幂等、加价幅度、封顶、延时、200 并发一致性

实测结果：
```
Test Files  2 passed (2)
     Tests  10 passed (10)
  Duration  579ms
```

## 8. 压测

详见 [`loadtest/README.md`](loadtest/README.md)。

```bash
brew install k6
# 终端 1
cd backend && npm run start:dev
# 终端 2：先开拍
curl -X POST http://localhost:4000/api/auctions/1/start
# 终端 2：500 并发出价 30 秒
k6 run -e AUCTION_ID=1 -e VUS=500 -e DURATION=30s loadtest/bid-loadtest.js
```

## 9. 三人分工与答辩材料

| 同学 | 主要职责 | 文档入口 |
| --- | --- | --- |
| **A** | 后端核心 + 数据一致性 + 状态机 + 单测 | [docs/答辩文档-同学A-后端核心与数据一致性.md](docs/答辩文档-同学A-后端核心与数据一致性.md) |
| **B** | WebSocket 实时通信 + k6 压测 + Docker 工程化 | [docs/答辩文档-同学B-实时通信压测与工程化.md](docs/答辩文档-同学B-实时通信压测与工程化.md) |
| **C** | 前端 PC 控制台 + H5 直播间 + 项目材料 / Demo | [docs/答辩文档-同学C-前端体验与项目材料.md](docs/答辩文档-同学C-前端体验与项目材料.md) |
| 总体 | 系统设计、技术亮点、Q&A 准备 | [docs/答辩文档-总体方案.md](docs/答辩文档-总体方案.md) |

## 10. AI 使用说明

详见 [docs/答辩文档-总体方案.md §7](docs/答辩文档-总体方案.md)。简短地：

- **AI 在项目内的位置**：商品文案生成（`POST /api/ai/product/copywriting`）+ 异常摘要（`POST /api/ai/auction/cancel-summary`）。当前为模板 Mock，接口形态与真实大模型调用一致，切换 provider 即可对接 OpenAI / Anthropic。
- **AI 在开发过程中的位置**：详见各人答辩文档中的「AI 协作记录」一节。所有 AI 生成的核心代码均经过人工 Review，重点核对：Redis Lua 脚本、状态机迁移表、出价并发临界区。

## 11. 已知边界与未实现项

按方案文档 §13.3 设计上略过：
- 真实支付（订单状态停留在 `created`）
- 真实视频直播推流（直播区域为渐变 + Emoji 模拟）
- 复杂账号体系（仅做种子用户 + 游客接口）
- 多商家权限隔离 / 风控

这些都不是评分核心，避免功能发散。
