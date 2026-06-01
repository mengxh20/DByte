import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.order.findMany({
      orderBy: { id: 'desc' },
      include: { buyer: true, seller: true, auction: { include: { product: true } } },
    });
  }

  async detail(id: number) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: { buyer: true, seller: true, auction: { include: { product: true } } },
    });
    if (!order) throw new NotFoundException(`order ${id} not found`);
    return order;
  }

  async createForAuction(
    auction: { id: number; productId: number },
    buyerUserId: number,
    finalPrice: number,
  ) {
    const product = await this.prisma.product.findUnique({ where: { id: auction.productId } });
    if (!product) throw new NotFoundException('product not found');
    // 使用 upsert 防重：unique(auctionId)
    return this.prisma.order.upsert({
      where: { auctionId: auction.id },
      update: {},
      create: {
        auctionId: auction.id,
        productId: auction.productId,
        buyerUserId,
        sellerId: product.sellerId,
        finalPrice,
        status: 'created',
      },
    });
  }
}
