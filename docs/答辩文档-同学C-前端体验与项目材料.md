# 答辩文档 · 同学 C — 前端体验与项目材料

> 负责人：同学 C
> 角色：前端体验 / 项目材料 / Demo 演示
> 项目：实时竞拍大师（BDance）
> 对应方案文档章节：§3.1、§3.2、§11(同学 C)

---

## 1. 我负责什么

按方案文档「同学 C」分工：

| 交付物 | 对应代码 / 文档 |
| --- | --- |
| React + TypeScript 前端项目 | `frontend/` |
| 主播端 PC 管理后台 | `frontend/src/pages/SellerPage.tsx` |
| 用户端移动 H5 直播间 | `frontend/src/pages/LiveRoomPage.tsx` |
| 实时价格 / 倒计时 / 排行榜 / 出价按钮 | LiveRoomPage 内 |
| 领先 / 被超越 / 延时 / 成交氛围反馈 | `frontend/src/components/Toasts.tsx` + LiveRoomPage 事件订阅 |
| 演示脚本 / README / 项目材料 | `README.md`、`docs/答辩文档-总体方案.md` 协作 |

## 2. 工程基础

```
frontend/
├── index.html
├── vite.config.ts          # /api 与 /socket.io 代理到 4000
├── tsconfig.json           # ESNext + React JSX
└── src/
    ├── main.tsx            # 路由 (Landing / Seller / LiveRoom)
    ├── styles.css          # 全局样式（深色直播氛围）
    ├── lib/
    │   ├── api.ts          # REST 封装
    │   └── socket.ts       # Socket.IO 单例
    ├── hooks/useCountdown.ts
    ├── components/Toasts.tsx
    └── pages/
        ├── LandingPage.tsx
        ├── SellerPage.tsx
        └── LiveRoomPage.tsx
```

**依赖最小化**：react / react-dom / react-router-dom / socket.io-client / @tanstack/react-query（虽然实际上 SellerPage 走的是简单 polling，没用到 React Query；保留依赖，方便后续接 mutation）。

## 3. 主播端 PC 管理后台

`frontend/src/pages/SellerPage.tsx`

### 3.1 布局

- 顶部 64px 头部：标题 + 主播身份 + 返回首页
- 左侧 360px 侧边栏：分两块「1. 创建商品」+「2. 配置并开拍」
- 右侧主区：「竞拍场次 / 商品列表 / 订单列表」3 栏滚动

### 3.2 关键功能

| 区块 | 描述 |
| --- | --- |
| 创建商品 | 名称 + 描述 + Emoji，最小化输入 |
| AI 文案生成 | 调用 `POST /api/ai/product/copywriting`，结果以卡片渲染（headline + bullets + livePitch） |
| 配置竞拍 | 起拍价 / 加价幅度 / 封顶 / 时长 / 延时触发窗口 / 延时时长，6 字段一屏完整 |
| 创建竞拍 | 调用 `POST /api/auctions`，alert 提示场次 ID |
| 开始竞拍 | `POST /api/auctions/:id/start`，状态 badge 从 SCHEDULED 跳 RUNNING |
| 取消竞拍 | `POST /api/auctions/:id/cancel`，弹 `prompt` 收集 reason |
| 竞拍卡片 | 自动每 3s 刷新（避免 demo 期间忘记手动刷新） |
| 订单列表 | 自动 3s 刷新，最新订单置顶 |

### 3.3 状态徽章

5 种状态对应 5 种颜色（CSS `.badge.{running|scheduled|sold|ended|cancelled}`），running 状态带 `pulse` 动画 — 视觉上一眼看出哪场在跑。

## 4. 用户端 H5 直播间

`frontend/src/pages/LiveRoomPage.tsx` — 这是 demo 的主舞台。

### 4.1 移动 H5 布局

- `.live-shell` 最大宽度 480px，居中（在桌面演示时模拟手机壳）
- 顶部 12px 身份切换条：随时换身份（小红 / 小绿 / 小蓝 / 小黄），便于一台机器多角色演示
- 280px 直播舞台：渐变背景 + 大号 Emoji + 「🔴 直播中」标签 + 在线人数 + 倒计时
- 商品标题 + 状态徽章 + 描述
- 价格大区块：当前最高价（40px 巨大字号）+ 领先用户提示
- 三档快捷加价按钮 + 一键出价主按钮
- 实时排行榜（Top 5）
- 底部小字：竞拍规则一行总结

### 4.2 实时反馈（"竞拍氛围"）

LiveRoomPage 订阅了 10 种 Socket 事件，对应 10 种用户体验：

| 事件 | UI 反馈 |
| --- | --- |
| `bid:accepted` 自己 | 绿色 toast「✅ 出价 ¥xx 成功，你正在领先！」 |
| `bid:accepted` 他人 | 价格大区块翻新；排行榜更新；之前的领先者收到 outbid |
| `bid:rejected` 自己 | 红色 toast「❌ 出价过低，当前最高 ¥xx」 |
| `bid:outbid` 自己 | 橙色 toast「⚠️ 你被超越了！」 |
| `auction:extended` | 蓝色 toast「⏱️ 出价激烈，自动延时！」+ 倒计时回跳 |
| `auction:sold` 中标者 | 绿色大 toast「🎉 恭喜你以 ¥xx 中标！」 |
| `auction:sold` 旁观者 | 蓝色 toast「🏁 由 xxx 以 ¥xx 拿下」 |
| `auction:ended` | 蓝色 toast「🏁 倒计时结束（流拍）」 |
| `auction:cancelled` | 红色 toast，含主播给的 reason |
| `presence:updated` | 直播舞台右上角在线人数实时更新 |
| `ranking:updated` | 排行榜按 amount desc 实时刷新 |

### 4.3 倒计时

`frontend/src/hooks/useCountdown.ts` — 自定义 hook，每 250ms 重渲一次，剩余 < 10s 变黄、< 5s 变红 + 闪烁动画。**关键点**：endsAt 来自服务端 snapshot，前端只做展示，避免客户端时钟漂移导致提前/延后结束。

### 4.4 断线重连

- Socket.IO client 默认开 reconnection
- LiveRoomPage 的 `useEffect` 内监听 `connect` 事件 → 重新 `auction:join` → Server 主动推 `auction:snapshot`
- 监听 `auction:snapshot` 后调用 `applySnapshot()` 全量覆盖本地状态
- 右上角「已连接 / 重连中…」彩色 pill 实时显示连接状态

## 5. Demo 演示脚本（同学 C 主讲，8 分钟）

| 时间 | 动作 | 提及的亮点 |
| --- | --- | --- |
| 0:00–0:30 | 打开 `http://localhost:5173`，介绍页面入口 | 项目定位 = 直播竞拍核心一致性 |
| 0:30–1:30 | 主播端创建商品「限量联名 T 恤」→ 点 🤖 AI 文案 → 主播口播自动出现 | AI 加分模块；演示用 Mock 避免 Key 风险 |
| 1:30–2:30 | 配置竞拍（起拍 0 / 加价 10 / 封顶 200 / 总时长 30s / 延时窗口 5s / 延时 5s）→ 创建 → 开拍 | 状态机 SCHEDULED → RUNNING |
| 2:30–4:00 | 隐身窗口 A（小红）+ 隐身窗口 B（小绿）连续出价 | 实时价格、排行榜、领先/被超越 toast |
| 4:00–4:30 | 故意在剩余 4s 时出价 | 倒计时回跳到 9s，"⏱️ 自动延时" toast |
| 4:30–5:00 | 一次性出价 500（超封顶 200） | 立即 "🎉 中标" toast；主播端订单列表新增 |
| 5:00–6:30 | 切到主播端订单列表展示，再回首页 | 端到端闭环 |
| 6:30–8:00 | 让同学 A 接着讲 Lua / 状态机 / 单测 / 压测 | 平稳交棒 |

## 6. AI 协作记录

| 任务 | AI 起草 | 我做了什么 |
| --- | --- | --- |
| Vite + React + Router 脚手架 | AI 起草 main.tsx | 加 BrowserRouter + 三页路由；QueryClientProvider 预留 |
| 全局样式 | AI 起草深色风格 | 调整为直播间氛围（pulse / slideIn / 渐变直播舞台），统一颜色变量 |
| useCountdown hook | AI 起草 | 改成 250ms 间隔避免 1Hz 视觉卡顿；加 isFinished 字段 |
| Toasts | AI 起草 stack | 加 maxAlive 上限，避免出价雨刷屏 |
| SellerPage | AI 起草表单 | 加 AI 文案按钮、自动 3s 刷新、状态徽章 pulse 动画 |
| LiveRoomPage | AI 起草 socket 订阅骨架 | 加身份切换（一窗口多角色 demo 必备）、断线 pill、ranking 与 userMap 合并、bid:rejected 按 targetUserId 过滤 |
| README | AI 起草大纲 | 全文重写 — 加入零依赖路径、接口速查、Demo 脚本、AI 使用说明、Q&A |
| 答辩文档 | 协作起草 | 总体方案、ABC 三人各一份，统一格式 |

## 7. 答辩 Q&A 储备

> Q: 为什么不用 Ant Design？

主播端是 PC 端但只有 6 个表单字段 + 3 个列表，引入 Ant Design 会增加 600KB+ 体积；用户端是 H5，AntD 移动端在直播场景下样式不够定制。手写 CSS 不到 350 行就完成 2 套页面 + 完整氛围动画。

> Q: 为什么不用 Zustand？

LiveRoomPage 的状态全是局部的（每个直播间一份），useState + useRef 足够。Zustand 适合跨页面共享，但本项目没有这种需求。SellerPage 和 LiveRoom 之间无状态共享。

> Q: TanStack Query 看起来没用？

依赖保留是为了后续如果要把"自动 3s 刷新"换成 `useQuery({ refetchInterval: 3000 })`，零成本切换。当前 demo 阶段简化为 setInterval。

> Q: 排行榜的昵称从哪里来？

snapshot 里已经合并好了（`AuctionsService.snapshot` 内部 `findMany users where id in (...)`）。`ranking:updated` 事件只有 `userId/amount`，前端用本地 `userMap` 二次合并。**为什么不让后端每次广播都附昵称**：广播载荷越轻越好，能复用 userMap 就尽量复用。

> Q: 演示时网络断开会怎样？

- WebSocket 自动重连（最多 ∞ 次，退避 800ms 起）
- "已连接 / 重连中…" pill 实时显示状态
- 重连后立即 `auction:join` → 收到 `auction:snapshot` → 完整覆盖本地状态
- 倒计时以 server endsAt 为准，断网期间客户端继续走表，重连后被 snapshot 校准

> Q: 多窗口同身份会有问题吗？

后端 `bid:accepted/rejected` 是按 房间 + targetUserId 区分的，同身份多窗口都会收到自己出价的反馈。在线人数是按 socket connection 算的，多窗口会算多个人，符合演示直觉（每个浏览器实例视为一个观众）。

> Q: 移动端真机怎么调？

`npm run dev` 已经 `--host 0.0.0.0`，手机连同一 WiFi 访问 `http://<电脑 IP>:5173/live/<auctionId>` 即可。`vite.config.ts` 的 `/socket.io` proxy 在 dev 环境会把 WS 转回后端的 4000。

## 8. 文档清单（我负责的部分）

- [`README.md`](../README.md) — 项目根入口
- [`docs/答辩文档-总体方案.md`](答辩文档-总体方案.md) — 与同学 A、B 协作
- 本文 §5 — Demo 脚本
- 本文 §4 — 用户端实时反馈对照表（前后端联调必看）
