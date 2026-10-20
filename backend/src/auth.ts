import { Module, Controller, Post, Get, Body, Injectable, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { User } from './entities';
import { JwtAuthGuard, CurrentUser, JwtStrategy, RolesGuard } from './common';
import { UseGuards } from '@nestjs/common';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    private jwt: JwtService,
  ) {}

  private safe(u: User) {
    return { id: u.id, username: u.username, nickname: u.nickname || u.username, role: u.role, points: u.points ?? 0 };
  }
  private sign(u: User) {
    return this.jwt.sign({ sub: u.id, username: u.username, role: u.role });
  }

  async register(username: string, password: string, nickname?: string) {
    if (!username || !password) throw new BadRequestException('用户名和密码不能为空');
    if (String(password).length < 6) throw new BadRequestException('密码至少 6 位');
    const exists = await this.users.findOneBy({ username });
    if (exists) throw new BadRequestException('用户名已存在');
    const user = await this.users.save(this.users.create({ username, password: bcrypt.hashSync(password, 10), nickname: nickname || username }));
    return { token: this.sign(user), user: this.safe(user) };
  }

  async login(username: string, password: string) {
    const user = await this.users.createQueryBuilder('u').addSelect('u.password').where('u.username = :u', { u: username }).getOne();
    if (!user || !bcrypt.compareSync(password, user.password)) throw new UnauthorizedException('用户名或密码错误');
    if (user.status !== 1) throw new UnauthorizedException('账号已被禁用');
    return { token: this.sign(user), user: this.safe(user) };
  }

  async me(userId: number) {
    const u = await this.users.findOneBy({ id: userId });
    if (!u) throw new UnauthorizedException();
    return this.safe(u);
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}
  @Post('register') register(@Body() b: any) { return this.auth.register(b.username, b.password, b.nickname); }
  @Post('login') login(@Body() b: any) { return this.auth.login(b.username, b.password); }
  @UseGuards(JwtAuthGuard)
  @Get('me') me(@CurrentUser() u: any) { return this.auth.me(u.id); }
}

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({ secret: cfg.get('JWT_SECRET', 'linxunyao-dev-secret-please-change'), signOptions: { expiresIn: '7d' } }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, RolesGuard],
  exports: [JwtModule],
})
export class AuthModule {}
