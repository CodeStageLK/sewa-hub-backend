import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/common/configure-app';
import { PrismaService } from '../src/database/prisma.service';
import { PasswordService } from '../src/modules/auth/password.service';

const databaseUrl = process.env.ADMIN_USERS_TEST_DATABASE_URL;
const confirmedBranch = process.env.ADMIN_USERS_TEST_BRANCH;
const describeIfConfigured = databaseUrl && confirmedBranch?.startsWith('auth-migration-test-') ? describe : describe.skip;

describeIfConfigured('admin user management on an isolated database', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const suffix = randomUUID();
  const password = randomBytes(24).toString('base64url');
  const adminEmail = `integration-admin-${suffix}@example.test`;
  const superEmail = `integration-super-${suffix}@example.test`;
  const dualEmail = `integration-dual-${suffix}@example.test`;
  let adminId: string;
  let superId: string;
  let dualId: string;

  beforeAll(async () => {
    if (!databaseUrl || !process.env.DATABASE_URL || new URL(databaseUrl).hostname === new URL(process.env.DATABASE_URL).hostname) {
      throw new Error('An isolated test database distinct from the configured database is required.');
    }
    Object.assign(process.env, {
      DATABASE_URL: databaseUrl,
      DATABASE_URL_UNPOOLED: databaseUrl,
      NODE_ENV: 'test',
    });
    const { AppModule } = await import('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const hash = await new PasswordService().hash(password);
    const admin = await prisma.user.create({ data: {
      email: adminEmail, normalizedEmail: adminEmail, passwordHash: hash, status: 'ACTIVE', isEmailVerified: true,
      roles: { create: { role: { connect: { code: 'ADMIN' } } } },
    } });
    adminId = admin.id;
    const superAdmin = await prisma.user.create({ data: {
      email: superEmail, normalizedEmail: superEmail, passwordHash: hash, status: 'ACTIVE', isEmailVerified: true,
      roles: { create: { role: { connect: { code: 'SUPER_ADMIN' } } } },
    } });
    superId = superAdmin.id;
    const dual = await prisma.user.create({ data: {
      email: dualEmail, normalizedEmail: dualEmail, passwordHash: hash, status: 'ACTIVE', isEmailVerified: true,
      customerProfile: { create: { firstName: 'Test', lastName: 'Customer' } },
      providerProfile: { create: { providerType: 'INDIVIDUAL', displayName: 'Test Provider' } },
      roles: { create: [{ role: { connect: { code: 'CUSTOMER' } } }, { role: { connect: { code: 'INDIVIDUAL_PROVIDER' } } }] },
    } });
    dualId = dual.id;
  }, 90_000);

  afterAll(async () => {
    if (prisma && (adminId || superId || dualId)) {
      const ids = [adminId, superId, dualId].filter(Boolean);
      await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    if (app) await app.close();
  }, 30_000);

  it('authenticates, enforces role restrictions, updates roles, and revokes deleted users', async () => {
    const adminLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: adminEmail, password, clientType: 'WEB' }).expect(200);
    const dualLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: dualEmail, password, clientType: 'WEB' }).expect(200);
    const superLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: superEmail, password, clientType: 'WEB' }).expect(200);
    const adminToken = adminLogin.body.accessToken as string;
    const dualToken = dualLogin.body.accessToken as string;
    const superToken = superLogin.body.accessToken as string;
    await request(app.getHttpServer()).get('/api/v1/admin/users').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/users').set('Authorization', `Bearer ${dualToken}`).expect(403);
    const listing = await request(app.getHttpServer()).get('/api/v1/admin/users').query({ search: dualEmail }).set('Authorization', `Bearer ${adminToken}`).expect(200);
    expect(listing.body.items[0].roles).toEqual(expect.arrayContaining(['CUSTOMER', 'INDIVIDUAL_PROVIDER']));
    await request(app.getHttpServer()).patch(`/api/v1/admin/users/${dualId}`).set('Authorization', `Bearer ${adminToken}`).send({ roles: ['ADMIN'] }).expect(403);
    await request(app.getHttpServer()).patch(`/api/v1/admin/users/${dualId}`).set('Authorization', `Bearer ${adminToken}`).send({ firstName: null }).expect(400);
    await request(app.getHttpServer()).patch(`/api/v1/admin/users/${dualId}`).set('Authorization', `Bearer ${adminToken}`).send({ roles: ['CUSTOMER'] }).expect(200);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${dualToken}`).expect(401);
    const relogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: dualEmail, password, clientType: 'WEB' }).expect(200);
    const refreshedToken = relogin.body.accessToken as string;
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${refreshedToken}`).expect(200);
    expect(me.body.providerProfile).toBeNull();
    await request(app.getHttpServer()).delete(`/api/v1/admin/users/${dualId}`).set('Authorization', `Bearer ${adminToken}`).expect(204);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${refreshedToken}`).expect(401);
    expect(await prisma.user.findUnique({ where: { id: dualId }, select: { deletedAt: true } })).toEqual({ deletedAt: expect.any(Date) });
    await request(app.getHttpServer()).delete(`/api/v1/admin/users/${adminId}`).set('Authorization', `Bearer ${adminToken}`).expect(403);
    await request(app.getHttpServer()).delete(`/api/v1/admin/users/${adminId}`).set('Authorization', `Bearer ${superToken}`).expect(204);
  }, 90_000);
});
