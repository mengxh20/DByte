// WebSocket 房间隔离压测脚本：模拟 N 个用户同时连接同一个直播间出价
// 用法:
//   k6 run -e AUCTION_ID=1 -e VUS=300 -e DURATION=20s loadtest/ws-loadtest.js

import ws from 'k6/ws';
import { Counter } from 'k6/metrics';
import { sleep } from 'k6';

const WS_URL = __ENV.WS_URL || 'ws://localhost:4000/socket.io/?EIO=4&transport=websocket';
const AUCTION_ID = Number(__ENV.AUCTION_ID || 1);
const VUS = Number(__ENV.VUS || 100);
const DURATION = __ENV.DURATION || '15s';

export const options = {
  scenarios: {
    realtimeBidding: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
};

const acceptedCounter = new Counter('ws_bid_accepted');
const rejectedCounter = new Counter('ws_bid_rejected');

export default function () {
  const userId = ((__VU - 1) % 4) + 2;
  const url = WS_URL;
  const res = ws.connect(url, {}, function (socket) {
    socket.on('open', function () {
      // Socket.IO 协议握手包
      socket.send('40');
      // join 房间
      setTimeout(() => {
        socket.send(`42["auction:join",{"auctionId":${AUCTION_ID},"userId":${userId}}]`);
      }, 50);
      // 持续 10 秒内连续出价
      const start = Date.now();
      const interval = setInterval(() => {
        if (Date.now() - start > 10000) {
          clearInterval(interval);
          socket.close();
          return;
        }
        const reqId = `vu${__VU}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const amount = Math.floor(Math.random() * 1000) + 1;
        socket.send(
          `42["bid:place",{"auctionId":${AUCTION_ID},"userId":${userId},"bidAmount":${amount},"requestId":"${reqId}"}]`,
        );
      }, 200);
    });

    socket.on('message', function (msg) {
      if (typeof msg === 'string') {
        if (msg.includes('bid:accepted')) acceptedCounter.add(1);
        else if (msg.includes('bid:rejected')) rejectedCounter.add(1);
      }
    });

    socket.setTimeout(function () {
      socket.close();
    }, 12000);
  });
  sleep(0.1);
}
