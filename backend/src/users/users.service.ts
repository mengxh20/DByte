import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.user.findMany({ orderBy: { id: 'asc' } });
  }

  async getOrThrow(id: number) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException(`user ${id} not found`);
    return u;
  }

  async createGuest(nickname: string) {
    return this.prisma.user.create({
      data: { nickname, role: 'buyer', avatar: '👤' },
    });
  }
}
