import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { BidsService } from './bids.service';
import { PlaceBidDto } from './dto';
import { PrismaService } from '../prisma/prisma.service';

@Controller('bids')
export class BidsController {
  constructor(
    private readonly bids: BidsService,
    private readonly prisma: PrismaService,
  ) {}

  // REST 端点：与 WebSocket bid:place 等价。压测脚本默认走这里。
  @Post()
  place(@Body() dto: PlaceBidDto) {
    return this.bids.placeBid(dto);
  }

  @Get('auction/:auctionId')
  listByAuction(@Param('auctionId', ParseIntPipe) auctionId: number) {
    return this.prisma.bid.findMany({
      where: { auctionId },
      orderBy: { id: 'desc' },
      take: 50,
      include: { user: true },
    });
  }
}
