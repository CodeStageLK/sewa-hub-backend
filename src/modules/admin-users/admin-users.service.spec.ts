import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { AdminUsersService } from './admin-users.service';

describe('AdminUsersService', () => {
  const actor = { id: 'admin', roles: ['ADMIN'] } as AuthPrincipal;
  const user = {
    id: 'customer', email: 'user@example.test', status: UserStatus.ACTIVE, isEmailVerified: true,
    createdAt: new Date(), customerProfile: { firstName: 'First', lastName: 'Last' }, providerProfile: null,
    roles: [{ role: { code: 'CUSTOMER' } }],
  };
  const tx = {
    user: { findFirst: jest.fn(), update: jest.fn() },
    userRole: { deleteMany: jest.fn(), createMany: jest.fn() },
    role: { findMany: jest.fn() },
    providerProfile: { updateMany: jest.fn() },
    userSession: { updateMany: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    authToken: { updateMany: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn() };
  const service = new AdminUsersService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (callback: (transaction: typeof tx) => unknown) => callback(tx));
    tx.user.findFirst.mockResolvedValue(user);
    tx.user.update.mockResolvedValue(user);
  });

  it('prevents ordinary admins from granting administrator privileges', async () => {
    await expect(service.update('customer', { roles: ['ADMIN'] }, actor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.userRole.createMany).not.toHaveBeenCalled();
  });

  it('requires a matching profile for provider roles', async () => {
    await expect(service.update('customer', { roles: ['CUSTOMER', 'INDIVIDUAL_PROVIDER'] }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks a changed email unverified and revokes sessions and outstanding tokens', async () => {
    await service.update('customer', { email: 'new@example.test' }, actor);
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'new@example.test', isEmailVerified: false, status: 'PENDING' }) }));
    expect(tx.userSession.updateMany).toHaveBeenCalled();
    expect(tx.refreshToken.updateMany).toHaveBeenCalled();
    expect(tx.authToken.updateMany).toHaveBeenCalled();
  });

  it('soft-deletes the user and provider profile and revokes credentials', async () => {
    await service.remove('customer', actor);
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'DEACTIVATED', deletedAt: expect.any(Date) }) }));
    expect(tx.providerProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ isActive: false, deletedAt: expect.any(Date) }) }));
    expect(tx.authToken.updateMany).toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it('prevents self-deletion and protects super-administrators', async () => {
    await expect(service.remove('admin', actor)).rejects.toBeInstanceOf(ForbiddenException);
    tx.user.findFirst.mockResolvedValue({ ...user, roles: [{ role: { code: 'SUPER_ADMIN' } }] });
    await expect(service.remove('customer', { ...actor, roles: ['SUPER_ADMIN'] })).rejects.toBeInstanceOf(ForbiddenException);
  });
});
