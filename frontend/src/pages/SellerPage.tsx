import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

export function SellerPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [auctions, setAuctions] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);

  // 创建商品表单
  const [pName, setPName] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pImage, setPImage] = useState('🎁');

  // 创建竞拍表单
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [startPrice, setStartPrice] = useState(0);
  const [incrementStep, setIncrementStep] = useState(10);
  const [ceilingPrice, setCeilingPrice] = useState<number | ''>(500);
  const [durationSeconds, setDurationSeconds] = useState(60);
  const [extendTriggerSeconds, setExtendTriggerSeconds] = useState(10);
  const [extendSeconds, setExtendSeconds] = useState(10);

  // AI 文案
  const [aiCopy, setAiCopy] = useState<any | null>(null);

  async function refresh() {
    const [p, a, o] = await Promise.all([
      api.listProducts(),
      api.listAuctions(),
      api.listOrders(),
    ]);
    setProducts(p);
    setAuctions(a);
    setOrders(o);
    if (!selectedProductId && p.length) setSelectedProductId(p[0].id);
  }

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, []);

  async function onCreateProduct() {
    if (!pName.trim()) return;
    await api.createProduct({
      sellerId: 1,
      name: pName,
      description: pDesc,
      imageUrl: pImage,
    });
    setPName('');
    setPDesc('');
    refresh();
  }

  async function onAICopy() {
    if (!pName.trim()) return;
    const r = await api.aiCopywriting({
      name: pName,
      description: pDesc,
      startPrice,
      ceilingPrice: ceilingPrice === '' ? null : ceilingPrice,
    });
    setAiCopy(r);
  }

  async function onCreateAuction() {
    if (!selectedProductId) return;
    const a = await api.createAuction({
      productId: selectedProductId,
      startPrice,
      incrementStep,
      ceilingPrice: ceilingPrice === '' ? undefined : ceilingPrice,
      durationSeconds,
      extendTriggerSeconds,
      extendSeconds,
    });
    refresh();
    alert(`已创建竞拍 #${a.id}，可以点击"开始竞拍"`);
  }

  async function onStart(id: number) {
    await api.startAuction(id);
    refresh();
  }

  async function onCancel(id: number) {
    const reason = window.prompt('取消原因？', '商品信息错误');
    if (reason === null) return;
    await api.cancelAuction(id, reason);
    refresh();
  }

  return (
    <div className="seller-shell">
      <div className="seller-header">
        <h2>🎙️ 主播端控制台</h2>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ color: '#888892', fontSize: 13 }}>当前主播: #1 阿伟</span>
          <Link to="/" className="btn btn-ghost">返回首页</Link>
        </div>
      </div>
      <div className="seller-body">
        <aside className="seller-sidebar">
          <div className="section-title">1. 创建商品</div>
          <label className="label">商品名称</label>
          <input className="input" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="例如：限量版联名T恤" />
          <label className="label">商品描述</label>
          <textarea className="textarea" value={pDesc} onChange={(e) => setPDesc(e.target.value)} placeholder="一句话亮点" />
          <label className="label">展示图 / Emoji</label>
          <input className="input" value={pImage} onChange={(e) => setPImage(e.target.value)} />
          <div className="btn-row">
            <button className="btn btn-primary" onClick={onCreateProduct}>创建商品</button>
            <button className="btn btn-secondary" onClick={onAICopy}>🤖 AI 生成文案</button>
          </div>
          {aiCopy && (
            <div className="copy-card">
              <h4>{aiCopy.headline}</h4>
              <ul>
                {aiCopy.bullets.map((b: string, i: number) => <li key={i}>{b}</li>)}
              </ul>
              <div style={{ fontSize: 12, color: '#b1b1b9', marginTop: 6 }}>
                <strong>主播口播：</strong>{aiCopy.livePitch}
              </div>
            </div>
          )}

          <div className="section-title">2. 配置并开拍</div>
          <label className="label">选择商品</label>
          <select className="select" value={selectedProductId ?? ''} onChange={(e) => setSelectedProductId(Number(e.target.value))}>
            {products.map((p) => (
              <option key={p.id} value={p.id}>#{p.id} {p.name}</option>
            ))}
          </select>
          <div className="field-row">
            <div>
              <label className="label">起拍价</label>
              <input className="input" type="number" value={startPrice} onChange={(e) => setStartPrice(Number(e.target.value))} />
            </div>
            <div>
              <label className="label">加价幅度</label>
              <input className="input" type="number" value={incrementStep} onChange={(e) => setIncrementStep(Number(e.target.value))} />
            </div>
          </div>
          <div className="field-row">
            <div>
              <label className="label">封顶价(可空)</label>
              <input className="input" type="number" value={ceilingPrice} onChange={(e) => setCeilingPrice(e.target.value === '' ? '' : Number(e.target.value))} />
            </div>
            <div>
              <label className="label">总时长(秒)</label>
              <input className="input" type="number" value={durationSeconds} onChange={(e) => setDurationSeconds(Number(e.target.value))} />
            </div>
          </div>
          <div className="field-row">
            <div>
              <label className="label">延时触发窗口(秒)</label>
              <input className="input" type="number" value={extendTriggerSeconds} onChange={(e) => setExtendTriggerSeconds(Number(e.target.value))} />
            </div>
            <div>
              <label className="label">每次延时(秒)</label>
              <input className="input" type="number" value={extendSeconds} onChange={(e) => setExtendSeconds(Number(e.target.value))} />
            </div>
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={onCreateAuction}>创建竞拍</button>
        </aside>

        <main className="seller-main">
          <div className="section-title">竞拍场次（自动 3 秒刷新）</div>
          {auctions.length === 0 && <div className="empty">还没有竞拍场次，先在左侧创建</div>}
          {auctions.map((a) => (
            <div key={a.id} className="auction-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong style={{ fontSize: 16, color: '#fff' }}>
                    #{a.id} {a.product?.name}
                  </strong>
                  <span className={`badge ${a.status}`}>{a.status.toUpperCase()}</span>
                </div>
                <Link to={`/live/${a.id}`} className="btn btn-ghost">打开用户端 ↗</Link>
              </div>
              <div className="kv" style={{ marginTop: 12 }}>
                <span>当前价</span><span>¥{a.currentPrice}</span>
                <span>起拍价</span><span>¥{a.startPrice}</span>
                <span>加价幅度</span><span>¥{a.incrementStep}</span>
                <span>封顶价</span><span>{a.ceilingPrice ? `¥${a.ceilingPrice}` : '—'}</span>
                <span>总时长</span><span>{a.durationSeconds}s</span>
                <span>延时窗口/时长</span><span>{a.extendTriggerSeconds}s / {a.extendSeconds}s</span>
                <span>开始时间</span><span>{a.startedAt ? new Date(a.startedAt).toLocaleString() : '—'}</span>
                <span>结束时间</span><span>{a.endsAt ? new Date(a.endsAt).toLocaleString() : '—'}</span>
                {a.winnerUserId && (<><span>中标用户</span><span>用户 #{a.winnerUserId}</span></>)}
              </div>
              <div className="btn-row">
                {a.status === 'scheduled' && (
                  <button className="btn btn-primary" onClick={() => onStart(a.id)}>开始竞拍</button>
                )}
                {(a.status === 'scheduled' || a.status === 'running') && (
                  <button className="btn btn-secondary" onClick={() => onCancel(a.id)}>取消竞拍</button>
                )}
              </div>
            </div>
          ))}

          <div className="section-title">商品列表</div>
          {products.length === 0 && <div className="empty">还没有商品</div>}
          {products.map((p) => (
            <div key={p.id} className="product-card">
              <div className="product-card-title">#{p.id} {p.image_url || ''} {p.name}</div>
              <div className="product-card-meta">状态: {p.status}</div>
              {p.description && <div className="product-card-meta">{p.description}</div>}
            </div>
          ))}

          <div className="section-title">订单 ({orders.length})</div>
          {orders.length === 0 && <div className="empty">尚无成交订单</div>}
          {orders.map((o) => (
            <div key={o.id} className="product-card">
              <div className="product-card-title">
                订单 #{o.id} - {o.auction?.product?.name} - ¥{o.finalPrice}
              </div>
              <div className="product-card-meta">
                买家 #{o.buyer?.id} {o.buyer?.nickname} · 卖家 #{o.seller?.id} · {new Date(o.createdAt).toLocaleString()}
              </div>
            </div>
          ))}
        </main>
      </div>
    </div>
  );
}
