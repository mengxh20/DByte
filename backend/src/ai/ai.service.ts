import { Injectable } from '@nestjs/common';

/**
 * AI 加分模块 —— Mock 实现。
 *
 * 设计动机：
 *  - 比赛评分中"AI 工具使用效果"是单独一项，但 AI 不是本系统的主业务。
 *  - 接口形态保持与真实大模型调用一致（输入=结构化业务字段，输出=自然语言文案），
 *    答辩时只需把 backend/.env 中的 AI_PROVIDER 由 mock 切换为 openai/anthropic，
 *    并实现 callRealLLM() 即可。
 *  - 现阶段使用模板拼接，避免引入额外依赖、避免提交 API Key。
 */
@Injectable()
export class AiService {
  generateProductCopywriting(input: {
    name: string;
    description?: string;
    startPrice?: number;
    ceilingPrice?: number | null;
  }): { headline: string; bullets: string[]; livePitch: string } {
    const { name, description = '', startPrice = 0, ceilingPrice } = input;
    const tones = ['限时尖货', '今晚必抢', '直播间专享', '错过等一年', '上货即清空'];
    const tone = tones[Math.floor(Math.random() * tones.length)];
    const headline = `🔥 ${tone} | ${name} ${ceilingPrice ? `封顶 ¥${ceilingPrice}` : '0 元起拍'}`;
    const bullets = [
      `起拍价 ¥${startPrice}，每次加价幅度由主播控制，公平公开`,
      description ? `产品亮点：${description}` : '产品亮点：直播间精选，品质有保障',
      `节奏紧凑：竞拍最后 10 秒自动延时，给所有人公平加价机会`,
      `成交即生单，无需二次跳转，下播 24h 内发货`,
    ];
    const livePitch = [
      `家人们看这里！这款【${name}】今晚我们直播间独家上架，`,
      ceilingPrice
        ? `封顶价就 ¥${ceilingPrice}，谁喊到封顶就是谁的！`
        : `咱们 ¥${startPrice} 起拍，谁出价高谁带走！`,
      `主播这边开拍，倒计时一响就开始抢，最后 10 秒还会自动延时，机会公平！`,
    ].join('');
    return { headline, bullets, livePitch };
  }

  summarizeCancelReason(input: {
    auctionId: number;
    bidsCount: number;
    durationSeconds: number;
    rawReason?: string;
  }): { summary: string; actionItems: string[] } {
    const { auctionId, bidsCount, durationSeconds, rawReason } = input;
    return {
      summary:
        `场次 #${auctionId} 在持续 ${durationSeconds}s、累计 ${bidsCount} 次出价后被主播主动取消。` +
        (rawReason ? `主播说明：${rawReason}。` : '未提供具体原因。') +
        '系统已按状态机将状态置为 CANCELLED，库存释放，未生成订单。',
      actionItems: [
        '复盘是否因商品信息错误而取消，下场修正后再上架',
        '若有用户已出价，建议在站内信中给出礼貌通知，避免投诉',
        '关注是否有恶意刷价行为，必要时启用风控策略',
      ],
    };
  }
}
