import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { entities } from './entities';
import { AuthModule } from './auth';
import { AccessModule } from './access';
import { BanksModule } from './banks';
import { PracticeModule } from './practice';
import { ExamsModule } from './exams';
import { ReviewModule } from './review';
import { StatsModule } from './stats';
import { AiModule } from './ai';
import { KbModule } from './kb';
import { CasesModule } from './cases';
import { EssaysModule } from './essays';
import { CardsModule } from './cards';
import { PointsModule } from './points';
import { ScanModule } from './scan';
import { UncertainModule } from './uncertain';
import { StudyPostsModule } from './study-posts';
import { StudyPlanModule } from './study-plan';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => {
        const file = cfg.get('DB_FILE', 'data/exam.sqlite');
        mkdirSync(dirname(file), { recursive: true });
        return {
          type: 'better-sqlite3' as const,
          database: file,
          entities,
          synchronize: true, // 开发期自动建表；生产建议迁移脚本（见 docs/ARCHITECTURE.md）
        };
      },
    }),
    AuthModule,
    AccessModule,
    BanksModule,
    PracticeModule,
    ExamsModule,
    ReviewModule,
    StatsModule,
    AiModule,
    KbModule,
    CasesModule,
    EssaysModule,
    CardsModule,
    PointsModule,
    ScanModule,
    UncertainModule,
    StudyPostsModule,
    StudyPlanModule,
  ],
})
export class AppModule {}
