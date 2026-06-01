import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { BID_CODE, bidReason, PlaceBidDto } from './dto';
import { AuctionsService } from '../auctions/auctions.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface BidResult {
  accepted: boolean;
  code: number;
  reason: string;
  currentPrice: number;
  endsAt: number | null;
  extended: boolean;
  sold: boolean;
  bidId?: number;
}

@Injectable()
export class BidsService {
  private readonly logger = new Logger(BidsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => AuctionsService))
    private readonly auctions: AuctionsService,
    @Inject(forwardRef(() => RealtimeGateway))
    private readonly gateway: RealtimeGateway,
  ) {}

  /**
   * 单一出价入口。
   *
   * 流程：
   * 1. Redis Lua 原子脚本完成幂等 + 校验 + 状态变更（currentPrice / endsAt / sold）
   * 2. 根据脚本结果回写 MySQL（bids 表）
   * 3. 若 sold=1，调用 AuctionsService.finalizeOnCeilingHit 生成订单
   * 4. 若 extended=1，重新调度倒计时
   * 5. 广播 bid:accepted / bid:rejected / auction:extended / auction:sold / ranking:updated
   *
   * 注意：原子脚本保证同一秒内并发出价只有一个能成功更新 currentPrice，
   * 其余请求会因 bidAmount < currentPrice + step 被拒绝（code=3），
   * 从而保证所有用户看到的"最高价"全局一致。
   */
  async placeBid(dto: PlaceBidDto): Promise<BidResult> {
    const lua = await this.redis.placeBidAtomic({
      auctionId: dto.auctionId,
      userId: dto.userId,
      bidAmount: dto.bidAmount,
      requestId: dto.requestId,
    });

    // 持久化 bid 记录
    const status = lua.code === BID_CODE.ACCEPTED ? 'accepted' : 'rejected';
    const reason = lua.code === BID_CODE.ACCEPTED ? null : bidReason(lua.code);
    let bidRow = null;
    try {
      bidRow = await this.prisma.bid.create({
        data: {
          auctionId: dto.auctionId,
          userId: dto.userId,
          requestId: dto.requestId,
          bidAmount: dto.bidAmount,
          status,
          rejectReason: reason,
        },
      });
    } catch (e: any) {
      // unique (auctionId, requestId) 冲突 = 重复请求
      if (e?.code === 'P2002') {
        return {
          accepted: false,
          code: BID_CODE.DUPLICATE,
          reason: 'duplicate_request',
          currentPrice: lua.currentPrice,
          endsAt: lua.endsAt || null,
          extended: false,
          sold: lua.sold,
        };
      }
      throw e;
    }

    const result: BidResult = {
      accepted: lua.code === BID_CODE.ACCEPTED,
      code: lua.code,
      reason: bidReason(lua.code),
      currentPrice: lua.currentPrice,
      endsAt: lua.endsAt || null,
      extended: lua.extended,
      sold: lua.sold,
      bidId: bidRow?.id,
    };

    if (!result.accepted) {
      // 拒绝的出价也需要单点反馈（让发起者知道为什么被拒）
      this.gateway.emitToUser(dto.auctionId, dto.userId, 'bid:rejected', {
        requestId: dto.requestId,
        reason: result.reason,
        code: result.code,
        currentPrice: result.currentPrice,
      });
      return result;
    }

    // 同步 DB 中 currentPrice & endsAt (允许稍微滞后，Redis 是权威源)
    await this.prisma.auction
      .update({
        where: { id: dto.auctionId },
        data: {
          currentPrice: result.currentPrice,
          endsAt: result.endsAt ? new Date(result.endsAt) : undefined,
        },
      })
      .catch((e) => this.logger.warn(`update auction failed: ${e?.message}`));

    // 广播接受事件
    this.gateway.broadcastBidAccepted(dto.auctionId, {
      userId: dto.userId,
      bidAmount: result.currentPrice,
      requestId: dto.requestId,
      endsAt: result.endsAt,
      extended: result.extended,
    });

    // 排行榜更新
    await this.gateway.broadcastRanking(dto.auctionId);

    if (result.extended) {
      this.gateway.broadcastExtended(dto.auctionId, result.endsAt!);
      this.auctions.scheduleEnd(dto.auctionId, result.endsAt!);
    }

    if (result.sold) {
      const ret = await this.auctions.finalizeOnCeilingHit(
        dto.auctionId,
        dto.userId,
        result.currentPrice,
      );
      if (ret) {
        this.gateway.broadcastSold(dto.auctionId, {
          winnerUserId: dto.userId,
          finalPrice: result.currentPrice,
          order: ret.order,
        });
      }
    }

    return result;
  }
}
