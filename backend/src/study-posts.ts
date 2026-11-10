import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Repository } from 'typeorm';
import { CurrentUser, JwtAuthGuard } from './common';
import { StudyPost } from './entities';

export class CreateStudyPostDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  subject!: string;
}

@Injectable()
export class StudyPostsService {
  constructor(@InjectRepository(StudyPost) private posts: Repository<StudyPost>) {}

  list(userId: number) {
    return this.posts.find({ where: { userId }, order: { id: 'ASC' } });
  }

  /** 同一账号重复添加幂等；岗位名称只做首尾空白归一化，不改动题库归属 */
  async add(userId: number, dto: CreateStudyPostDto) {
    const subject = dto.subject.trim();
    await this.posts.createQueryBuilder().insert().into(StudyPost)
      .values({ userId, subject }).orIgnore().execute();
    return this.posts.findOneByOrFail({ userId, subject });
  }

  /** 私域配置按 id + userId 双重限定；只删除备考入口，不触碰任何学习资产或历史 */
  async remove(userId: number, id: number) {
    const post = await this.posts.findOneBy({ id, userId });
    if (!post) throw new NotFoundException('备考岗位不存在');
    await this.posts.delete({ id, userId });
    return { ok: true };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('study-posts')
export class StudyPostsController {
  constructor(private svc: StudyPostsService) {}
  @Get() list(@CurrentUser() u: any) { return this.svc.list(u.id); }
  @Post() add(@CurrentUser() u: any, @Body() dto: CreateStudyPostDto) { return this.svc.add(u.id, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(u.id, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([StudyPost])],
  controllers: [StudyPostsController],
  providers: [StudyPostsService],
  exports: [StudyPostsService],
})
export class StudyPostsModule {}
