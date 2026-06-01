/**
 * 竞拍状态机定义。
 *
 * DRAFT     -> SCHEDULED (省略 draft 阶段，本项目入库即 SCHEDULED)
 * SCHEDULED -> RUNNING   (主播开始竞拍)
 * SCHEDULED -> CANCELLED (主播取消)
 * RUNNING   -> SOLD      (达到封顶价)
 * RUNNING   -> ENDED     (倒计时结束)
 * RUNNING   -> CANCELLED (主播取消)
 */
export type AuctionStatus = 'scheduled' | 'running' | 'sold' | 'ended' | 'cancelled';

const TRANSITIONS: Record<AuctionStatus, AuctionStatus[]> = {
  scheduled: ['running', 'cancelled'],
  running: ['sold', 'ended', 'cancelled'],
  sold: [],
  ended: [],
  cancelled: [],
};

export function canTransit(from: AuctionStatus, to: AuctionStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransit(from: AuctionStatus, to: AuctionStatus) {
  if (!canTransit(from, to)) {
    throw new Error(`Illegal auction transition: ${from} -> ${to}`);
  }
}

export const TERMINAL_STATUSES: AuctionStatus[] = ['sold', 'ended', 'cancelled'];

export function isTerminal(status: AuctionStatus) {
  return TERMINAL_STATUSES.includes(status);
}
