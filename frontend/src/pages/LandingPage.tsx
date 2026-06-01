import { Link } from 'react-router-dom';

export function LandingPage() {
  return (
    <div className="landing">
      <div className="landing-card">
        <h1>🎯 实时竞拍大师</h1>
        <p className="subtitle">
          抖音电商直播竞拍全栈 Demo · React + NestJS + Redis Lua + Socket.IO ·
          高并发出价一致性保障
        </p>
        <div className="landing-actions">
          <Link to="/seller" className="btn btn-primary">
            🎙️ 进入主播端控制台
          </Link>
          <Link to="/live/1" className="btn btn-secondary">
            🛍️ 进入用户端直播间（默认进入 #1 场次）
          </Link>
        </div>
        <p style={{ marginTop: 32, color: '#888892', fontSize: 13 }}>
          建议演示流程：先在主播端创建商品 → 配置竞拍 → 开始竞拍 → 在另一个浏览器
          / 隐身窗口打开用户端直播间链接，多人同时出价，观察排行榜、自动延时、封顶成交。
        </p>
      </div>
    </div>
  );
}
