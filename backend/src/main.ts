import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { IoAdapter } from '@nestjs/platform-socket.io';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { cors: false });
  app.enableCors({
    origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(','),
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
  app.setGlobalPrefix('api');
  app.useWebSocketAdapter(new IoAdapter(app));

  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  Logger.log(`🚀 BDance backend running on http://localhost:${port}`, 'Bootstrap');
  Logger.log(`🔌 Socket.IO listening on ws://localhost:${port}`, 'Bootstrap');
}

bootstrap();
