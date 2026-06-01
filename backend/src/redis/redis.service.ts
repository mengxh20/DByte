import { Injectable, OnModuleDestroy, Logger } from '@nestjs/common';
import IORedis, { Redis } from 'ioredis';
// ioredis-mock 兼容 ioredis 的 API，可在零依赖环境跑通排行榜/原子脚本
// 生产环境通过 REDIS_MODE=real + REDIS_URL 切到真实 Redis
import RedisMock from 'ioredis-mock';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  public readonly client: Redis;

  constructor() {
    const mode = process.env.REDIS_MODE || 'mock';
    if (mode === 'real') {
      this.client = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379');
      this.logger.log(`Using real Redis at ${process.env.REDIS_URL}`);
    } else {
      this.client = new (RedisMock as any)();
      this.logger.log('Using ioredis-mock (in-memory Redis)');
    }
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }

  // ============================================================
  // 出价原子脚本（Redis Lua）
  // ============================================================
  //
  // 输入:
  //   KEYS[1] = auction:{id}:state            (hash)  存放 status / currentPrice / endsAt 等
  //   KEYS[2] = auction:{id}:bids             (zset)  排行榜：member = userId, score = bidAmount
  //   KEYS[3] = auction:{id}:request:{rid}    (key)   幂等键
  //
  // ARGV:
  //   [1] userId
  //   [2] bidAmount
  //   [3] now (毫秒时间戳)
  //   [4] requestId
  //   [5] idempotentTtlSeconds
  //
  // 返回值:
  //   { code, currentPrice, endsAt, extended, sold }
  //   code: 0 成功 / 1 重复请求 / 2 竞拍不在运行 / 3 出价不满足加价幅度 / 4 已结束 / 5 达到封顶
  //
  // 状态变更：
  //   - 校验幂等键，若已存在直接返回 1
  //   - 校验 hash 中 status === "running" 且 endsAt > now
  //   - 校验 bidAmount >= currentPrice + incrementStep
  //   - 通过则更新 currentPrice / topUser / topRequestId，设置幂等键
  //   - 若 bidAmount >= ceilingPrice 则 status -> "sold"，返回 sold=1
  //   - 若 endsAt - now <= extendTriggerSeconds*1000 则 endsAt += extendSeconds*1000，返回 extended=1
  //   - 更新 zset bids，score = bidAmount
  // ============================================================
  private readonly placeBidScript = `
local stateKey = KEYS[1]
local zsetKey = KEYS[2]
local reqKey = KEYS[3]
local userId = ARGV[1]
local bidAmount = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local requestId = ARGV[4]
local idemTtl = tonumber(ARGV[5])

-- 幂等校验
if redis.call('EXISTS', reqKey) == 1 then
  return {1, '', '', 0, 0}
end

local status = redis.call('HGET', stateKey, 'status')
if not status or status ~= 'running' then
  return {2, '', '', 0, 0}
end

local endsAt = tonumber(redis.call('HGET', stateKey, 'endsAt') or '0')
if endsAt > 0 and endsAt <= now then
  return {4, '', '', 0, 0}
end

local currentPrice = tonumber(redis.call('HGET', stateKey, 'currentPrice') or '0')
local incrementStep = tonumber(redis.call('HGET', stateKey, 'incrementStep') or '1')
local ceiling = tonumber(redis.call('HGET', stateKey, 'ceilingPrice') or '-1')
local extendTrigger = tonumber(redis.call('HGET', stateKey, 'extendTriggerSeconds') or '0')
local extendSeconds = tonumber(redis.call('HGET', stateKey, 'extendSeconds') or '0')

if bidAmount < currentPrice + incrementStep then
  return {3, tostring(currentPrice), tostring(endsAt), 0, 0}
end

local finalAmount = bidAmount
local sold = 0
if ceiling > 0 and bidAmount >= ceiling then
  finalAmount = ceiling
  sold = 1
end

local extended = 0
local newEndsAt = endsAt
if sold == 0 and extendTrigger > 0 and extendSeconds > 0 and (endsAt - now) <= extendTrigger * 1000 then
  newEndsAt = endsAt + extendSeconds * 1000
  extended = 1
end

redis.call('HSET', stateKey,
  'currentPrice', tostring(finalAmount),
  'topUserId', userId,
  'topRequestId', requestId,
  'endsAt', tostring(newEndsAt))
if sold == 1 then
  redis.call('HSET', stateKey, 'status', 'sold')
end
redis.call('ZADD', zsetKey, finalAmount, userId)
redis.call('SET', reqKey, '1', 'EX', idemTtl)

return {0, tostring(finalAmount), tostring(newEndsAt), extended, sold}
  `.trim();

  async placeBidAtomic(args: {
    auctionId: number;
    userId: number;
    bidAmount: number;
    requestId: string;
    nowMs?: number;
    idempotentTtlSeconds?: number;
  }): Promise<{
    code: number;
    currentPrice: number;
    endsAt: number;
    extended: boolean;
    sold: boolean;
  }> {
    const now = args.nowMs ?? Date.now();
    const ttl = args.idempotentTtlSeconds ?? 3600;
    const stateKey = `auction:${args.auctionId}:state`;
    const zsetKey = `auction:${args.auctionId}:bids`;
    const reqKey = `auction:${args.auctionId}:request:${args.requestId}`;
    const result = (await this.client.eval(
      this.placeBidScript,
      3,
      stateKey,
      zsetKey,
      reqKey,
      String(args.userId),
      String(args.bidAmount),
      String(now),
      args.requestId,
      String(ttl),
    )) as [number, string, string, number, number];
    return {
      code: result[0],
      currentPrice: Number(result[1] || 0),
      endsAt: Number(result[2] || 0),
      extended: result[3] === 1,
      sold: result[4] === 1,
    };
  }

  // 初始化某场竞拍的 Redis 热状态
  async initAuctionState(auction: {
    id: number;
    status: string;
    currentPrice: number;
    incrementStep: number;
    ceilingPrice: number | null;
    extendTriggerSeconds: number;
    extendSeconds: number;
    endsAt: Date | null;
  }) {
    const stateKey = `auction:${auction.id}:state`;
    const zsetKey = `auction:${auction.id}:bids`;
    await this.client.del(stateKey, zsetKey);
    await this.client.hset(stateKey, {
      status: auction.status,
      currentPrice: String(auction.currentPrice),
      incrementStep: String(auction.incrementStep),
      ceilingPrice: String(auction.ceilingPrice ?? -1),
      extendTriggerSeconds: String(auction.extendTriggerSeconds),
      extendSeconds: String(auction.extendSeconds),
      endsAt: String(auction.endsAt ? auction.endsAt.getTime() : 0),
      topUserId: '',
      topRequestId: '',
    });
  }

  async finalizeAuctionState(auctionId: number, finalStatus: string) {
    const stateKey = `auction:${auctionId}:state`;
    await this.client.hset(stateKey, 'status', finalStatus);
  }

  async readState(auctionId: number) {
    const stateKey = `auction:${auctionId}:state`;
    const state = await this.client.hgetall(stateKey);
    if (!state || Object.keys(state).length === 0) return null;
    return {
      status: state.status,
      currentPrice: Number(state.currentPrice || 0),
      endsAt: Number(state.endsAt || 0),
      incrementStep: Number(state.incrementStep || 1),
      ceilingPrice: Number(state.ceilingPrice || -1),
      topUserId: state.topUserId ? Number(state.topUserId) : null,
    };
  }

  async readTopRanking(auctionId: number, limit = 5): Promise<Array<{ userId: number; amount: number }>> {
    const zsetKey = `auction:${auctionId}:bids`;
    const raw = await this.client.zrevrange(zsetKey, 0, limit - 1, 'WITHSCORES');
    const result: Array<{ userId: number; amount: number }> = [];
    for (let i = 0; i < raw.length; i += 2) {
      result.push({ userId: Number(raw[i]), amount: Number(raw[i + 1]) });
    }
    return result;
  }

  async incrementConnections(auctionId: number) {
    return this.client.incr(`auction:${auctionId}:connections`);
  }
  async decrementConnections(auctionId: number) {
    const v = await this.client.decr(`auction:${auctionId}:connections`);
    if (v < 0) await this.client.set(`auction:${auctionId}:connections`, 0);
    return Math.max(0, v);
  }
  async getConnections(auctionId: number) {
    const v = await this.client.get(`auction:${auctionId}:connections`);
    return Number(v || 0);
  }
}
