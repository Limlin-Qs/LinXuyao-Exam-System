import 'reflect-metadata';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const port = Number(process.env.PORT || 3000);
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(port);
  console.log(`\n 琳煦垚考试测评系统 后端已启动: http://localhost:${port}/api`);
  console.log(` 数据库: ${process.env.DB_FILE || 'data/exam.sqlite'}\n`);
}
mkdirSync(dirname(process.env.DB_FILE || 'data/exam.sqlite'), { recursive: true });
bootstrap();
