# 压测脚本说明

本目录提供两个 k6 脚本，覆盖比赛"高并发出价"演示需要的两条主要链路：

## 1. `bid-loadtest.js` — REST 出价压测

模拟 N 个虚拟用户通过 HTTP `/api/bids` 端点同时出价，验证 Redis Lua 原子脚本在
高并发下的一致性。

**用法**

```bash
brew install k6                              # 一次性安装
cd backend
npm run start:dev                            # 终端 1：启动后端
curl -X POST http://localhost:4000/api/auctions/1/start  # 终端 2：开拍
k6 run -e AUCTION_ID=1 -e VUS=500 -e DURATION=30s ../loadtest/bid-loadtest.js
```

**关键指标**

| 指标 | 含义 | 目标 |
| --- | --- | --- |
| `bid_accepted` | 被接受的出价 | 单调递增 |
| `bid_rejected` | 因加价幅度不足被拒 | 大多数（说明竞拍激烈） |
| `bid_duplicate` | 幂等命中 | 0 或极少（VU 唯一） |
| `http_req_duration p(95)` | 端到端延迟 95 分位 | < 400ms |

## 2. `ws-loadtest.js` — WebSocket 出价压测

模拟 N 个 WebSocket 客户端加入同一直播间，并持续高频出价。

**用法**

```bash
k6 run -e AUCTION_ID=1 -e VUS=300 -e DURATION=20s ws-loadtest.js
```

## 复现建议

| 规模 | 推荐参数 | 验证点 |
| --- | --- | --- |
| 100 并发 | `VUS=100 DURATION=15s` | 系统稳定运行，价格单调递增 |
| 500 并发 | `VUS=500 DURATION=30s` | 端到端延迟 p95 < 400ms，无重复成交 |
| 1000 并发 | `VUS=1000 DURATION=30s` | 用于答辩高光时刻，演示横向扩展空间 |

> 注意：默认 `REDIS_MODE=mock` 时所有 Redis 操作走 ioredis-mock（进程内），
> 单进程性能上限受 Node.js 事件循环限制。若要更激进地展示压测能力，将
> `backend/.env` 切换为 `REDIS_MODE=real` 并启动 `docker compose up redis`。
