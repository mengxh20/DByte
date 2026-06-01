import { Inject, Logger, forwardRef } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuctionsService } from '../auctions/auctions.service';
import { BidsService } from '../bids/bids.service';
import { RedisService } from '../redis/redis.service';
import { PlaceBidDto } from '../bids/dto';

/**
 * WebSocket Gateway —— 直播间房间隔离 + 事件协议入口。
 *
 * 客户端事件:
 *   auction:join   {auctionId, userId}    -> 加入房间，回放 snapshot
 *   auction:leave  {auctionId}            -> 离开房间
 *   bid:place      {PlaceBidDto}          -> 出价（与 REST /api/bids 等价）
 *   auction:snapshot:request {auctionId}  -> 断线重连后请求最新快照
 *
 * 服务端事件:
 *   auction:snapshot, bid:accepted, bid:rejected, bid:outbid,
 *   auction:extended, auction:sold, auction:ended, auction:cancelled,
 *   ranking:updated, presence:updated
 */
@WebSocketGateway({
  cors: { origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',') },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server: Server;

  // socketId -> {auctionId, userId} 用于断线时清理 presence
  private socketMeta = new Map<string, { auctionId: number; userId: number }>();
  // auctionId -> Map<userId, currentBest>，用于 outbid 推送
  private leaderByAuction = new Map<number, number>();

  constructor(
    @Inject(forwardRef(() => AuctionsService))
    private readonly auctions: AuctionsService,
    @Inject(forwardRef(() => BidsService))
    private readonly bids: BidsService,
    private readonly redis: RedisService,
  ) {}

  handleConnection(client: Socket) {
    this.logger.debug(`socket connected: ${client.id}`);
  }

  async handleDisconnect(client: Socket) {
    const meta = this.socketMeta.get(client.id);
    if (meta) {
      const left = await this.redis.decrementConnections(meta.auctionId);
      this.server.to(roomOf(meta.auctionId)).emit('presence:updated', {
        auctionId: meta.auctionId,
        connections: left,
      });
      this.socketMeta.delete(client.id);
    }
  }

  // ====== 客户端事件 ======

  @SubscribeMessage('auction:join')
  async onJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { auctionId: number; userId: number },
  ) {
    const room = roomOf(body.auctionId);
    await client.join(room);
    this.socketMeta.set(client.id, body);
    const connections = await this.redis.incrementConnections(body.auctionId);
    this.server.to(room).emit('presence:updated', {
      auctionId: body.auctionId,
      connections,
    });
    const snap = await this.auctions.snapshot(body.auctionId);
    client.emit('auction:snapshot', snap);
    return { ok: true, connections };
  }

  @SubscribeMessage('auction:leave')
  async onLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { auctionId: number },
  ) {
    const room = roomOf(body.auctionId);
    await client.leave(room);
    const meta = this.socketMeta.get(client.id);
    if (meta) {
      const left = await this.redis.decrementConnections(meta.auctionId);
      this.server.to(room).emit('presence:updated', {
        auctionId: meta.auctionId,
        connections: left,
      });
      this.socketMeta.delete(client.id);
    }
    return { ok: true };
  }

  @SubscribeMessage('auction:snapshot:request')
  async onSnapshotRequest(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { auctionId: number },
  ) {
    const snap = await this.auctions.snapshot(body.auctionId);
    client.emit('auction:snapshot', snap);
    return { ok: true };
  }

  @SubscribeMessage('bid:place')
  async onBidPlace(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: PlaceBidDto,
  ) {
    return this.bids.placeBid(body);
  }

  // ====== 服务端主动广播 API ======

  async broadcastSnapshot(auctionId: number) {
    const snap = await this.auctions.snapshot(auctionId);
    this.server.to(roomOf(auctionId)).emit('auction:snapshot', snap);
  }

  broadcastBidAccepted(
    auctionId: number,
    data: {
      userId: number;
      bidAmount: number;
      requestId: string;
      endsAt: number | null;
      extended: boolean;
    },
  ) {
    // 通知出价者本人 accepted
    this.server.to(roomOf(auctionId)).emit('bid:accepted', { auctionId, ...data });
    // outbid: 通知此前的领先者被超越
    const prevLeader = this.leaderByAuction.get(auctionId);
    if (prevLeader && prevLeader !== data.userId) {
      this.server.to(roomOf(auctionId)).emit('bid:outbid', {
        auctionId,
        outbidUserId: prevLeader,
        newLeaderUserId: data.userId,
        currentPrice: data.bidAmount,
      });
    }
    this.leaderByAuction.set(auctionId, data.userId);
  }

  async broadcastRanking(auctionId: number) {
    const top = await this.redis.readTopRanking(auctionId, 10);
    this.server.to(roomOf(auctionId)).emit('ranking:updated', {
      auctionId,
      ranking: top,
    });
  }

  broadcastExtended(auctionId: number, newEndsAt: number) {
    this.server.to(roomOf(auctionId)).emit('auction:extended', {
      auctionId,
      endsAt: newEndsAt,
    });
  }

  broadcastSold(
    auctionId: number,
    data: { winnerUserId: number; finalPrice: number; order: any },
  ) {
    this.server.to(roomOf(auctionId)).emit('auction:sold', { auctionId, ...data });
    this.leaderByAuction.delete(auctionId);
  }

  broadcastEnded(auctionId: number) {
    this.server.to(roomOf(auctionId)).emit('auction:ended', { auctionId });
    this.leaderByAuction.delete(auctionId);
  }

  broadcastCancelled(auctionId: number, reason: string) {
    this.server.to(roomOf(auctionId)).emit('auction:cancelled', { auctionId, reason });
    this.leaderByAuction.delete(auctionId);
  }

  emitToUser(auctionId: number, userId: number, event: string, payload: any) {
    // 简单方案：targeted message 通过 房间 + 客户端在前端过滤
    // 这里直接广播给整个房间，前端按 userId 判断是否展示
    this.server.to(roomOf(auctionId)).emit(event, { ...payload, targetUserId: userId, auctionId });
  }
}

function roomOf(auctionId: number) {
  return `auction:${auctionId}`;
}
