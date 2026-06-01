// 用法:
//   1. 启动后端：cd backend && npm run start:dev
//   2. 启动一场竞拍，记下 auctionId（通过 /api/auctions/{id}/start）
//   3. 安装 k6：brew install k6
//   4. 跑压测：
//       k6 run -e AUCTION_ID=1 -e VUS=500 -e DURATION=30s loadtest/bid-loadtest.js
//
// 评估指标：
//   - http_req_duration: p95 < 300ms
//   - bid_accepted_rate / bid_rejected_rate
//   - 后端日志里出价单调递增、无重复成交

import http from 'k6/http';
import { check } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const AUCTION_ID = Number(__ENV.AUCTION_ID || 1);
const VUS = Number(__ENV.VUS || 200);
const DURATION = __ENV.DURATION || '20s';

export const options = {
  scenarios: {
    bidStorm: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<400'],
  },
};

const acceptedCounter = new Counter('bid_accepted');
const rejectedCounter = new Counter('bid_rejected');
const duplicateCounter = new Counter('bid_duplicate');
const acceptedRate = new Rate('bid_accepted_rate');
const e2eLatency = new Trend('bid_e2e_ms');

export default function () {
  const userId = ((__VU - 1) % 4) + 2; // seed 中 buyer id = 2..5
  // 给每个 VU 在每次迭代里使用唯一 requestId
  const requestId = `vu${__VU}-iter${__ITER}-${Date.now()}`;
  // 出价金额随机递增，制造冲突
  const bidAmount = Math.floor(Math.random() * 5000) + 1;

  const t0 = Date.now();
  const res = http.post(
    `${BASE_URL}/api/bids`,
    JSON.stringify({
      auctionId: AUCTION_ID,
      userId,
      bidAmount,
      requestId,
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  e2eLatency.add(Date.now() - t0);

  check(res, { 'status 201/200': (r) => r.status === 200 || r.status === 201 });

  if (res.status >= 200 && res.status < 300) {
    const body = res.json();
    if (body.accepted) {
      acceptedCounter.add(1);
      acceptedRate.add(1);
    } else if (body.reason === 'duplicate_request') {
      duplicateCounter.add(1);
      acceptedRate.add(0);
    } else {
      rejectedCounter.add(1);
      acceptedRate.add(0);
    }
  } else {
    rejectedCounter.add(1);
    acceptedRate.add(0);
  }
}
