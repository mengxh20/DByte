/* eslint-disable */
// 简单 seed 脚本：内置几个用户便于演示。
// 通过 CommonJS 实现，避免 ts-node 依赖。
const { PrismaClient } = require('@prisma/client');

async function main() {
  const prisma = new PrismaClient();
  const usersData = [
    { id: 1, nickname: '主播-阿伟', role: 'seller', avatar: '🎙️' },
    { id: 2, nickname: '买家-小红', role: 'buyer', avatar: '🛍️' },
    { id: 3, nickname: '买家-小绿', role: 'buyer', avatar: '🌿' },
    { id: 4, nickname: '买家-小蓝', role: 'buyer', avatar: '💎' },
    { id: 5, nickname: '买家-小黄', role: 'buyer', avatar: '🌟' },
  ];
  for (const u of usersData) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: { nickname: u.nickname, role: u.role, avatar: u.avatar },
      create: u,
    });
  }
  console.log('[seed] users ready:', usersData.length);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
