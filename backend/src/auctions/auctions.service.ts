import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { OrdersService } from '../orders/orders.service';
import { CreateAuctionDto } from './dto';
import { assertTransit, AuctionStatus, isTerminal } from './state-machine';

@Injectable()
export class AuctionsService {
  private readonly logger = new Logger(AuctionsService.name);
  // 倒计时定时器，用于在 endsAt 自然结束时触发 ENDED
  private timers = new Map<number, NodeJS.Timeout>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly orders: OrdersService,
    @Inject(forwardRef(() => RealtimeGateway))
    private readonly gateway: RealtimeGateway,
  ) {}

  list() {
    return this.prisma.auction.findMany({
      orderBy: { id: 'desc' },
      include: { product: true },
    });
  }

  async detail(id: number) {
    const a = await this.prisma.auction.findUnique({
      where: { id },
      include: { product: true, bids: { orderBy: { id: 'desc' }, take: 20 }, order: true },
    });
    if (!a) throw new NotFoundException(`auction ${id} not found`);
    return a;
  }

  async create(dto: CreateAuctionDto) {
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product) throw new BadRequestException('product not found');
    if (dto.ceilingPrice != null && dto.ceilingPrice < dto.startPrice + dto.incrementStep) {
      throw new BadRequestException('ceilingPrice must be greater than startPrice + incrementStep');
    }
    return this.prisma.auction.create({
      data: {
        productId: dto.productId,
        startPrice: dto.startPrice,
        currentPrice: dto.startPrice,
        incrementStep: dto.incrementStep,
        ceilingPrice: dto.ceilingPrice,
        durationSeconds: dto.durationSeconds,
        extendTriggerSeconds: dto.extendTriggerSeconds,
        extendSeconds: dto.extendSeconds,
        status: 'scheduled',
      },
    });
  }

  async start(id: number) {
    const auction = await this.detail(id);
    assertTransit(auction.status as AuctionStatus, 'running');
    const now = new Date();
    const endsAt = new Date(now.getTime() + auction.durationSeconds * 1000);
    const updated = await this.prisma.auction.update({
      where: { id },
      data: { status: 'running', startedAt: now, endsAt },
    });
    await this.prisma.product.update({
      where: { id: auction.productId },
      data: { status: 'onAuction' },
    });
    await this.redis.initAuctionState({
      id: updated.id,
      status: 'running',
      currentPrice: updated.currentPrice,
      incrementStep: updated.incrementStep,
      ceilingPrice: updated.ceilingPrice ?? null,
      extendTriggerSeconds: updated.extendTriggerSeconds,
      extendSeconds: updated.extendSeconds,
      endsAt: updated.endsAt,
    });
    this.scheduleEnd(updated.id, endsAt.getTime());
    this.gateway.broadcastSnapshot(updated.id).catch((e) => this.logger.error(e));
    this.logger.log(`Auction ${id} started, endsAt=${endsAt.toISOString()}`);
    return updated;
  }

  async cancel(id: number, reason = 'manual cancel') {
    const auction = await this.detail(id);
    if (isTerminal(auction.status as AuctionStatus)) {
      throw new BadRequestException(`auction already ${auction.status}`);
    }
    assertTransit(auction.status as AuctionStatus, 'cancelled');
    const updated = await this.prisma.auction.update({
      where: { id },
      data: { status: 'cancelled' },
    });
    await this.prisma.product.update({
      where: { id: auction.productId },
      data: { status: 'idle' },
    });
    await this.redis.finalizeAuctionState(id, 'cancelled');
    this.clearTimer(id);
    this.gateway.broadcastCancelled(id, reason);
    this.logger.log(`Auction ${id} cancelled (${reason})`);
    return updated;
  }

  /**
   * 由倒计时调度器调用：到点结束竞拍。
   * 若 Redis 中已是 sold（封顶成交），则跳过 ENDED 转换。
   */
  async finalizeOnTimeout(id: number) {
    const state = await this.redis.readState(id);
    if (!state) return;
    if (state.status === 'sold') {
      // 已被封顶成交触发流程，跳过
      this.clearTimer(id);
      return;
    }
    const auction = await this.prisma.auction.findUnique({ where: { id } });
    if (!auction) return;
    if (isTerminal(auction.status as AuctionStatus)) return;

    // 二次校验 endsAt（可能因延时被推后）
    if (state.endsAt > Date.now()) {
      // 延后了，重新调度
      this.scheduleEnd(id, state.endsAt);
      return;
    }

    const winner = state.topUserId;
    const finalPrice = state.currentPrice;
    if (winner) {
      // 有人出价 -> SOLD
      assertTransit(auction.status as AuctionStatus, 'sold');
      const updated = await this.prisma.auction.update({
        where: { id },
        data: { status: 'sold', winnerUserId: winner, currentPrice: finalPrice },
      });
      await this.prisma.product.update({
        where: { id: auction.productId },
        data: { status: 'sold' },
      });
      const order = await this.orders.createForAuction(updated, winner, finalPrice);
      await this.redis.finalizeAuctionState(id, 'sold');
      this.clearTimer(id);
      this.gateway.broadcastSold(id, { winnerUserId: winner, finalPrice, order });
      this.logger.log(`Auction ${id} timed out -> SOLD to user ${winner} at ${finalPrice}`);
    } else {
      // 无人出价 -> ENDED (流拍)
      assertTransit(auction.status as AuctionStatus, 'ended');
      await this.prisma.auction.update({ where: { id }, data: { status: 'ended' } });
      await this.prisma.product.update({
        where: { id: auction.productId },
        data: { status: 'idle' },
      });
      await this.redis.finalizeAuctionState(id, 'ended');
      this.clearTimer(id);
      this.gateway.broadcastEnded(id);
      this.logger.log(`Auction ${id} timed out -> ENDED (no bids)`);
    }
  }

  /**
   * 由 BidsService 在 Lua 脚本判定 sold=1 时调用：立即完成成交、生成订单。
   */
  async finalizeOnCeilingHit(id: number, winnerUserId: number, finalPrice: number) {
    const auction = await this.prisma.auction.findUnique({ where: { id } });
    if (!auction) return null;
    if (isTerminal(auction.status as AuctionStatus)) return null;
    assertTransit(auction.status as AuctionStatus, 'sold');
    const updated = await this.prisma.auction.update({
      where: { id },
      data: { status: 'sold', winnerUserId, currentPrice: finalPrice },
    });
    await this.prisma.product.update({
      where: { id: auction.productId },
      data: { status: 'sold' },
    });
    const order = await this.orders.createForAuction(updated, winnerUserId, finalPrice);
    await this.redis.finalizeAuctionState(id, 'sold');
    this.clearTimer(id);
    this.logger.log(`Auction ${id} sold (ceiling) to user ${winnerUserId} at ${finalPrice}`);
    return { auction: updated, order };
  }

  /**
   * 根据 endsAt 调度 finalizeOnTimeout。每场竞拍只保留一个定时器。
   */
  scheduleEnd(id: number, endsAtMs: number) {
    this.clearTimer(id);
    const delay = Math.max(50, endsAtMs - Date.now());
    const t = setTimeout(() => {
      this.finalizeOnTimeout(id).catch((e) => this.logger.error(e));
    }, delay);
    this.timers.set(id, t);
  }

  clearTimer(id: number) {
    const t = this.timers.get(id);
    if (t) {
      clearTimeout(t);
      this.timers.delete(id);
    }
  }

  /**
   * 用于断线重连快照：把 Redis 热状态、DB 基础信息、Top 排行榜整合返回
   */
  async snapshot(id: number) {
    const auction = await this.prisma.auction.findUnique({
      where: { id },
      include: { product: true },
    });
    if (!auction) return null;
    const state = await this.redis.readState(id);
    const top = await this.redis.readTopRanking(id, 5);
    const connections = await this.redis.getConnections(id);
    // 给前端解析排行榜昵称
    const userIds = top.map((t) => t.userId);
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } } })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    return {
      auction,
      product: auction.product,
      hotState: state,
      ranking: top.map((t) => ({
        userId: t.userId,
        amount: t.amount,
        nickname: userMap.get(t.userId)?.nickname ?? `用户${t.userId}`,
        avatar: userMap.get(t.userId)?.avatar ?? '👤',
      })),
      connections,
      serverTime: Date.now(),
    };
  }
}
