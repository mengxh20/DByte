import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, randomReqId } from '../lib/api';
import { getSocket } from '../lib/socket';
import { useCountdown } from '../hooks/useCountdown';
import { ToastStack, useToasts } from '../components/Toasts';

interface RankingItem {
  userId: number;
  amount: number;
  nickname?: string;
  avatar?: string;
}

export function LiveRoomPage() {
  const { auctionId } = useParams<{ auctionId: string }>();
  const aid = Number(auctionId);
  const [users, setUsers] = useState<any[]>([]);
  const [me, setMe] = useState<number>(2);
  const [snapshot, setSnapshot] = useState<any | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [currentPrice, setCurrentPrice] = useState(0);
  const [leaderId, setLeaderId] = useState<number | null>(null);
  const [ranking, setRanking] = useState<RankingItem[]>([]);
  const [connections, setConnections] = useState(0);
  const [status, setStatus] = useState<string>('scheduled');
  const [connected, setConnected] = useState(false);
  const { toasts, push } = useToasts();
  const meRef = useRef(me);
  meRef.current = me;

  const { formatted, remaining, isFinished } = useCountdown(endsAt);
  const isWarn = remaining > 0 && remaining < 10_000;
  const isDanger = remaining > 0 && remaining < 5_000;

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  function applySnapshot(snap: any) {
    if (!snap) return;
    setSnapshot(snap);
    setStatus(snap.auction.status);
    setCurrentPrice(snap.hotState?.currentPrice ?? snap.auction.currentPrice);
    setEndsAt(snap.hotState?.endsAt && snap.hotState.endsAt > 0 ? snap.hotState.endsAt : (snap.auction.endsAt ? new Date(snap.auction.endsAt).getTime() : null));
    setLeaderId(snap.hotState?.topUserId ?? null);
    setRanking(snap.ranking ?? []);
    setConnections(snap.connections ?? 0);
  }

  // 拉取用户列表
  useEffect(() => {
    api.listUsers().then((list) => {
      setUsers(list);
      const buyers = list.filter((u) => u.role === 'buyer');
      if (buyers.length) setMe(buyers[0].id);
    });
  }, []);

  // 初始化 snapshot
  useEffect(() => {
    api.snapshot(aid).then(applySnapshot).catch(() => undefined);
  }, [aid]);

  // 接 WebSocket
  useEffect(() => {
    const socket = getSocket();

    function onConnect() {
      setConnected(true);
      socket.emit('auction:join', { auctionId: aid, userId: meRef.current });
    }
    function onDisconnect() {
      setConnected(false);
    }
    function onSnap(snap: any) {
      if (snap?.auction?.id === aid) applySnapshot(snap);
    }
    function onBidAccepted(p: any) {
      if (p.auctionId !== aid) return;
      setCurrentPrice(p.bidAmount);
      setEndsAt(p.endsAt);
      setLeaderId(p.userId);
      if (p.userId === meRef.current) {
        push('success', `✅ 出价 ¥${p.bidAmount} 成功，你正在领先！`);
      }
    }
    function onBidRejected(p: any) {
      if (p.auctionId !== aid) return;
      if (p.targetUserId !== meRef.current) return;
      const reasonText = {
        bid_too_low: `出价过低，当前最高 ¥${p.currentPrice}`,
        auction_not_running: '竞拍未开始',
        auction_already_ended: '竞拍已结束',
        duplicate_request: '请求重复，已忽略',
      }[p.reason as string] || `出价失败: ${p.reason}`;
      push('danger', `❌ ${reasonText}`);
    }
    function onOutbid(p: any) {
      if (p.auctionId !== aid) return;
      if (p.outbidUserId === meRef.current) {
        push('warn', `⚠️ 你被超越了！最高价 ¥${p.currentPrice}`);
      }
    }
    function onExtended(p: any) {
      if (p.auctionId !== aid) return;
      setEndsAt(p.endsAt);
      push('info', '⏱️ 出价激烈，自动延时！');
    }
    function onSold(p: any) {
      if (p.auctionId !== aid) return;
      setStatus('sold');
      setLeaderId(p.winnerUserId);
      const winnerName = userMap.get(p.winnerUserId)?.nickname || `用户#${p.winnerUserId}`;
      if (p.winnerUserId === meRef.current) {
        push('success', `🎉 恭喜你以 ¥${p.finalPrice} 中标！订单已生成`, 5000);
      } else {
        push('info', `🏁 由 ${winnerName} 以 ¥${p.finalPrice} 拿下`, 5000);
      }
    }
    function onEnded(p: any) {
      if (p.auctionId !== aid) return;
      setStatus('ended');
      push('info', '🏁 倒计时结束（无人出价 / 流拍）', 5000);
    }
    function onCancelled(p: any) {
      if (p.auctionId !== aid) return;
      setStatus('cancelled');
      push('danger', `主播已取消竞拍：${p.reason}`, 5000);
    }
    function onRanking(p: any) {
      if (p.auctionId !== aid) return;
      setRanking((curr) => {
        // 把 ranking 的 userId/amount 与本地 userMap 合并
        return p.ranking.map((r: any) => ({
          ...r,
          nickname: userMap.get(r.userId)?.nickname,
          avatar: userMap.get(r.userId)?.avatar,
        }));
      });
    }
    function onPresence(p: any) {
      if (p.auctionId !== aid) return;
      setConnections(p.connections);
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('auction:snapshot', onSnap);
    socket.on('bid:accepted', onBidAccepted);
    socket.on('bid:rejected', onBidRejected);
    socket.on('bid:outbid', onOutbid);
    socket.on('auction:extended', onExtended);
    socket.on('auction:sold', onSold);
    socket.on('auction:ended', onEnded);
    socket.on('auction:cancelled', onCancelled);
    socket.on('ranking:updated', onRanking);
    socket.on('presence:updated', onPresence);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      socket.emit('auction:leave', { auctionId: aid });
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('auction:snapshot', onSnap);
      socket.off('bid:accepted', onBidAccepted);
      socket.off('bid:rejected', onBidRejected);
      socket.off('bid:outbid', onOutbid);
      socket.off('auction:extended', onExtended);
      socket.off('auction:sold', onSold);
      socket.off('auction:ended', onEnded);
      socket.off('auction:cancelled', onCancelled);
      socket.off('ranking:updated', onRanking);
      socket.off('presence:updated', onPresence);
    };
  }, [aid, userMap, push]);

  // 切换身份时，重新 join
  useEffect(() => {
    const socket = getSocket();
    if (socket.connected) {
      socket.emit('auction:join', { auctionId: aid, userId: me });
    }
  }, [me, aid]);

  function placeBid(delta?: number) {
    const step = snapshot?.auction?.incrementStep ?? 10;
    const amount = currentPrice + (delta ?? step);
    const reqId = randomReqId();
    getSocket().emit('bid:place', {
      auctionId: aid,
      userId: me,
      bidAmount: amount,
      requestId: reqId,
    });
  }

  function placeRawBid(amount: number) {
    const reqId = randomReqId();
    getSocket().emit('bid:place', {
      auctionId: aid,
      userId: me,
      bidAmount: amount,
      requestId: reqId,
    });
  }

  const productName = snapshot?.product?.name ?? '加载中...';
  const productDesc = snapshot?.product?.description ?? '';
  const productEmoji = snapshot?.product?.imageUrl || '🎁';
  const isRunning = status === 'running';
  const isTerminal = ['sold', 'ended', 'cancelled'].includes(status);

  return (
    <div className="live-shell">
      <ToastStack toasts={toasts} />

      <div className="identity-bar">
        <Link to="/" style={{ color: '#fff', textDecoration: 'none' }}>← 首页</Link>
        <span>当前身份：</span>
        <select value={me} onChange={(e) => setMe(Number(e.target.value))}>
          {users.filter((u) => u.role === 'buyer').map((u) => (
            <option key={u.id} value={u.id}>{u.avatar} #{u.id} {u.nickname}</option>
          ))}
        </select>
        <span className={`connection-pill ${connected ? 'online' : 'offline'}`}>
          {connected ? '已连接' : '重连中…'}
        </span>
      </div>

      <div className="live-stage">
        {productEmoji}
        <div className="viewers">👥 {connections} 人在线</div>
        <div className={`timer ${isDanger ? 'danger' : isWarn ? 'warn' : ''}`}>{formatted}</div>
      </div>

      <div className="live-body">
        <div className="product-title">
          {productName}
          <span className={`badge ${status}`} style={{ marginLeft: 8 }}>{status.toUpperCase()}</span>
        </div>
        {productDesc && <div className="product-desc">{productDesc}</div>}

        <div className="price-block">
          <div className="price-label">当前最高价</div>
          <div className="price-value">¥{currentPrice.toFixed(2)}</div>
          <div className="price-leader">
            领先用户：{leaderId ? (userMap.get(leaderId)?.nickname || `#${leaderId}`) : '暂无出价'}
            {leaderId === me && '（这就是你 🎯）'}
          </div>
        </div>

        <div className="bid-actions">
          <button className="bid-quick-btn" onClick={() => placeBid()} disabled={!isRunning}>
            +¥{snapshot?.auction?.incrementStep ?? 10}
          </button>
          <button className="bid-quick-btn" onClick={() => placeBid((snapshot?.auction?.incrementStep ?? 10) * 5)} disabled={!isRunning}>
            +¥{(snapshot?.auction?.incrementStep ?? 10) * 5}
          </button>
          <button className="bid-quick-btn" onClick={() => placeBid((snapshot?.auction?.incrementStep ?? 10) * 10)} disabled={!isRunning}>
            +¥{(snapshot?.auction?.incrementStep ?? 10) * 10}
          </button>
        </div>
        <button className="bid-primary" disabled={!isRunning} onClick={() => placeBid()}>
          {isTerminal ? '本场已结束' : isRunning ? '🔥 一键出价' : '等待开拍'}
        </button>

        <div className="ranking" style={{ marginTop: 20 }}>
          <div className="ranking-title">🏆 实时排行榜 Top 5</div>
          {ranking.length === 0 && (
            <div className="empty" style={{ padding: 16 }}>暂无出价，争做第一个吃螃蟹的人 🦀</div>
          )}
          {ranking.slice(0, 5).map((r, i) => (
            <div key={`${r.userId}-${i}`} className="ranking-row">
              <span className="ranking-rank">#{i + 1}</span>
              <span className="ranking-name">
                {(r.avatar || userMap.get(r.userId)?.avatar || '👤')} {(r.nickname || userMap.get(r.userId)?.nickname || `用户${r.userId}`)}
                {r.userId === me && ' (我)'}
              </span>
              <span className="ranking-amount">¥{r.amount}</span>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 16, fontSize: 12, color: '#888892', textAlign: 'center' }}>
          竞拍规则：起拍价 ¥{snapshot?.auction?.startPrice ?? 0} · 每次至少 +¥{snapshot?.auction?.incrementStep ?? 0}
          {snapshot?.auction?.ceilingPrice ? ` · 封顶 ¥${snapshot.auction.ceilingPrice}` : ''}
          · 最后 {snapshot?.auction?.extendTriggerSeconds ?? 0}s 出价自动延时 +{snapshot?.auction?.extendSeconds ?? 0}s
        </div>
      </div>
    </div>
  );
}
