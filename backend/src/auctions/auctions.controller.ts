import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { AuctionsService } from './auctions.service';
import { CreateAuctionDto } from './dto';

@Controller('auctions')
export class AuctionsController {
  constructor(private readonly auctions: AuctionsService) {}

  @Get()
  list() {
    return this.auctions.list();
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.auctions.detail(id);
  }

  @Get(':id/snapshot')
  snapshot(@Param('id', ParseIntPipe) id: number) {
    return this.auctions.snapshot(id);
  }

  @Post()
  create(@Body() dto: CreateAuctionDto) {
    return this.auctions.create(dto);
  }

  @Post(':id/start')
  start(@Param('id', ParseIntPipe) id: number) {
    return this.auctions.start(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body('reason') reason?: string) {
    return this.auctions.cancel(id, reason);
  }
}
