import 'reflect-metadata';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const port = Number(process.env.PORT || 3000);
  // bodyParser 关闭后自定义 JSON/urlencoded 限额：默认 express 100kb 会拒掉扫描入库的大识别结果（413）
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(port);
  console.log(`\n 琳煦垚考试测评系统 后端已启动: http://localhost:${port}/api`);
  console.log(` 数据库: ${process.env.DB_FILE || 'data/exam.sqlite'}\n`);
}
mkdirSync(dirname(process.env.DB_FILE || 'data/exam.sqlite'), { recursive: true });
bootstrap();
