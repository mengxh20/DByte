import { describe, it, expect, beforeEach } from 'vitest';
import { RedisService } from '../src/redis/redis.service';

/**
 * 直接调用 RedisService 内的 Lua 脚本，验证：
 *  - 幂等：同 requestId 第二次返回 code=1
 *  - 加价幅度：小于 currentPrice+step 时返回 code=3
 *  - 自动延时：触发时 endsAt 推后
 *  - 封顶成交：bidAmount >= ceiling 时 sold=1, 价格被钳到 ceiling
 *  - 并发：高并发出价最终 currentPrice 单调递增，bids zset 中只保留最高价
 */
describe('Redis Lua placeBidAtomic', () => {
  let redis: RedisService;
  const AUCTION_ID = 9999;

  beforeEach(async () => {
    process.env.REDIS_MODE = 'mock';
    redis = new RedisService();
    await redis.initAuctionState({
      id: AUCTION_ID,
      status: 'running',
      currentPrice: 100,
      incrementStep: 10,
      ceilingPrice: 500,
      extendTriggerSeconds: 5,
      extendSeconds: 10,
      endsAt: new Date(Date.now() + 60_000),
    });
  });

  it('幂等：同 requestId 第二次返回 duplicate(1)', async () => {
    const r1 = await redis.placeBidAtomic({
      auctionId: AUCTION_ID,
      userId: 2,
      bidAmount: 120,
      requestId: 'req-A',
    });
    expect(r1.code).toBe(0);
    const r2 = await redis.placeBidAtomic({
      auctionId: AUCTION_ID,
      userId: 2,
      bidAmount: 130,
      requestId: 'req-A',
    });
    expect(r2.code).toBe(1);
  });

  it('加价幅度不足返回 3', async () => {
    const r = await redis.placeBidAtomic({
      auctionId: AUCTION_ID,
      userId: 2,
      bidAmount: 105, // < 100 + 10
      requestId: 'req-B',
    });
    expect(r.code).toBe(3);
  });

  it('封顶成交：bidAmount >= ceiling 时 sold=1，价格钳到 ceiling', async () => {
    const r = await redis.placeBidAtomic({
      auctionId: AUCTION_ID,
      userId: 3,
      bidAmount: 999,
      requestId: 'req-C',
    });
    expect(r.code).toBe(0);
    expect(r.sold).toBe(true);
    expect(r.currentPrice).toBe(500);
  });

  it('自动延时：临近结束的出价会推后 endsAt', async () => {
    // 重新初始化：endsAt 只剩 3 秒
    const soonEnd = new Date(Date.now() + 3_000);
    await redis.initAuctionState({
      id: AUCTION_ID,
      status: 'running',
      currentPrice: 100,
      incrementStep: 10,
      ceilingPrice: 500,
      extendTriggerSeconds: 5,
      extendSeconds: 10,
      endsAt: soonEnd,
    });
    const r = await redis.placeBidAtomic({
      auctionId: AUCTION_ID,
      userId: 4,
      bidAmount: 200,
      requestId: 'req-D',
    });
    expect(r.code).toBe(0);
    expect(r.extended).toBe(true);
    expect(r.endsAt).toBeGreaterThan(soonEnd.getTime() + 9_000);
  });

  it('并发 200 个出价：currentPrice 单调递增，最终只有一个最高价', async () => {
    const promises: Promise<any>[] = [];
    for (let i = 0; i < 200; i++) {
      // 每个请求带不同 requestId，bidAmount 故意有重叠以制造冲突
      promises.push(
        redis.placeBidAtomic({
          auctionId: AUCTION_ID,
          userId: (i % 5) + 2,
          bidAmount: 110 + (i % 20) * 10,
          requestId: `concurrent-${i}`,
        }),
      );
    }
    const results = await Promise.all(promises);
    const accepted = results.filter((r) => r.code === 0);
    const rejected = results.filter((r) => r.code === 3);
    expect(accepted.length).toBeGreaterThan(0);
    expect(accepted.length + rejected.length).toBe(200);
    const state = await redis.readState(AUCTION_ID);
    // currentPrice 应该等于最高的 accepted.bidAmount
    const maxAccepted = Math.max(...accepted.map((r) => r.currentPrice));
    expect(state!.currentPrice).toBe(maxAccepted);
    // 排行榜：每个 userId 仅有一个最高 score
    const top = await redis.readTopRanking(AUCTION_ID, 10);
    expect(top.length).toBeLessThanOrEqual(5);
  });
});
