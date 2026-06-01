import { Body, Controller, Post } from '@nestjs/common';
import { AiService } from './ai.service';

@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Post('product/copywriting')
  copy(
    @Body()
    body: {
      name: string;
      description?: string;
      startPrice?: number;
      ceilingPrice?: number | null;
    },
  ) {
    return this.ai.generateProductCopywriting(body);
  }

  @Post('auction/cancel-summary')
  cancelSummary(
    @Body()
    body: {
      auctionId: number;
      bidsCount: number;
      durationSeconds: number;
      rawReason?: string;
    },
  ) {
    return this.ai.summarizeCancelReason(body);
  }
}
