// 简单的 fetch 封装，省去第三方依赖。
const BASE = '';

async function http<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} ${url}: ${text}`);
  }
  if (res.status === 204) return null as T;
  return (await res.json()) as T;
}

export const api = {
  // users
  listUsers: () => http<any[]>('/api/users'),
  createGuest: (nickname?: string) =>
    http<any>('/api/users/guest', { method: 'POST', body: JSON.stringify({ nickname }) }),

  // products
  listProducts: () => http<any[]>('/api/products'),
  createProduct: (data: { sellerId: number; name: string; description?: string; imageUrl?: string }) =>
    http<any>('/api/products', { method: 'POST', body: JSON.stringify(data) }),

  // auctions
  listAuctions: () => http<any[]>('/api/auctions'),
  getAuction: (id: number) => http<any>(`/api/auctions/${id}`),
  snapshot: (id: number) => http<any>(`/api/auctions/${id}/snapshot`),
  createAuction: (data: any) =>
    http<any>('/api/auctions', { method: 'POST', body: JSON.stringify(data) }),
  startAuction: (id: number) =>
    http<any>(`/api/auctions/${id}/start`, { method: 'POST' }),
  cancelAuction: (id: number, reason?: string) =>
    http<any>(`/api/auctions/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // bids
  placeBid: (data: { auctionId: number; userId: number; bidAmount: number; requestId: string }) =>
    http<any>('/api/bids', { method: 'POST', body: JSON.stringify(data) }),
  listBids: (auctionId: number) => http<any[]>(`/api/bids/auction/${auctionId}`),

  // orders
  listOrders: () => http<any[]>('/api/orders'),

  // ai
  aiCopywriting: (data: any) =>
    http<any>('/api/ai/product/copywriting', { method: 'POST', body: JSON.stringify(data) }),
};

export function randomReqId() {
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
