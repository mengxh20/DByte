import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.product.findMany({
      orderBy: { id: 'desc' },
      include: {
        auctions: { orderBy: { id: 'desc' }, take: 1 },
      },
    });
  }

  async detail(id: number) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: { auctions: true, seller: true },
    });
    if (!p) throw new NotFoundException(`product ${id} not found`);
    return p;
  }

  create(dto: CreateProductDto) {
    return this.prisma.product.create({
      data: {
        sellerId: dto.sellerId,
        name: dto.name,
        imageUrl: dto.imageUrl,
        description: dto.description,
      },
    });
  }
}
