import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.users.getOrThrow(id);
  }

  // 演示用：模拟登录 = 创建临时游客
  @Post('guest')
  createGuest(@Body('nickname') nickname: string) {
    return this.users.createGuest(nickname || `游客-${Math.floor(Math.random() * 9000 + 1000)}`);
  }
}
