import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { entities, PracticeSession, QuestionBank, StudyPost, User } from './entities';
import { CreateStudyPostDto, StudyPostsService } from './study-posts';
import { CreateStudyPosts20261110140000 } from './migrations/20261110140000-CreateStudyPosts';

describe('账号级备考岗位 - study posts', () => {
  let svc: StudyPostsService;
  let ds: DataSource;
  let userId: number;
  let otherId: number;
  let bankId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([StudyPost]),
      ],
      providers: [StudyPostsService],
    }).compile();
    svc = moduleRef.get(StudyPostsService);
    ds = moduleRef.get(DataSource);
    const users = ds.getRepository(User);
    userId = (await users.save(users.create({ username: 'post-u1', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'post-u2', password: 'x' }))).id;
    bankId = (await ds.getRepository(QuestionBank).save({ name: '历史题库', subject: '系统架构设计师', ownerId: userId })).id;
    await ds.getRepository(PracticeSession).save({ userId, bankId, totalCount: 3, correctCount: 2, score: 67 });
  });

  afterAll(async () => { await ds.destroy(); });

  test('添加时 trim，列表只返回当前账号；重复添加保持幂等', async () => {
    const created = await svc.add(userId, plainToInstance(CreateStudyPostDto, { subject: '  系统架构设计师  ' }));
    expect(created.subject).toBe('系统架构设计师');
    await svc.add(userId, { subject: '软件设计师' });
    await svc.add(otherId, { subject: '前线部署工程师（FDE）' });
    const duplicate = await svc.add(userId, { subject: '系统架构设计师' });
    expect(duplicate.id).toBe(created.id);
    expect((await svc.list(userId)).map(p => p.subject)).toEqual(['系统架构设计师', '软件设计师']);
    expect((await svc.list(otherId)).map(p => p.subject)).toEqual(['前线部署工程师（FDE）']);
    expect(await ds.getRepository(StudyPost).countBy({ userId, subject: '系统架构设计师' })).toBe(1);
  });

  test('跨账号删除返回 404，原记录仍存在', async () => {
    const owned = (await svc.list(userId))[0];
    await expect(svc.remove(otherId, owned.id)).rejects.toThrow('备考岗位不存在');
    expect(await ds.getRepository(StudyPost).countBy({ id: owned.id, userId })).toBe(1);
  });

  test('删除入口不删除题库、练习历史或其他岗位', async () => {
    const owned = (await svc.list(userId))[0];
    const beforeSessions = await ds.getRepository(PracticeSession).countBy({ userId });
    await svc.remove(userId, owned.id);
    expect((await svc.list(userId)).map(p => p.subject)).toEqual(['软件设计师']);
    expect(await ds.getRepository(QuestionBank).countBy({ id: bankId })).toBe(1);
    expect(await ds.getRepository(PracticeSession).countBy({ userId })).toBe(beforeSessions);
  });

  test('DTO 拒绝空白、超长和非字符串岗位', async () => {
    await expect(validate(plainToInstance(CreateStudyPostDto, { subject: '  软件设计师  ' }))).resolves.toHaveLength(0);
    for (const subject of ['   ', '岗'.repeat(51), 123]) {
      await expect(validate(plainToInstance(CreateStudyPostDto, { subject }))).resolves.not.toHaveLength(0);
    }
  });
});

describe('备考岗位表迁移', () => {
  test('空库可升级并回滚，重复执行不产生额外迁移', async () => {
    const ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', migrations: [CreateStudyPosts20261110140000] });
    await ds.initialize();
    try {
      expect(await ds.runMigrations()).toHaveLength(1);
      expect(await ds.createQueryRunner().hasTable('study_posts')).toBe(true);
      expect(await ds.runMigrations()).toHaveLength(0);
      await ds.undoLastMigration();
      expect(await ds.createQueryRunner().hasTable('study_posts')).toBe(false);
    } finally { await ds.destroy(); }
  });

  test('已有数据升级保留原表记录', async () => {
    const ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', migrations: [CreateStudyPosts20261110140000] });
    await ds.initialize();
    try {
      await ds.query('CREATE TABLE users (id integer PRIMARY KEY, username varchar NOT NULL)');
      await ds.query('INSERT INTO users (id, username) VALUES (1, ?)', ['existing-user']);
      await ds.runMigrations();
      expect(await ds.query('SELECT username FROM users WHERE id = 1')).toEqual([{ username: 'existing-user' }]);
      expect(await ds.createQueryRunner().hasTable('study_posts')).toBe(true);
    } finally { await ds.destroy(); }
  });
});
