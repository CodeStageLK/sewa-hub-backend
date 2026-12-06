import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { ProvidersService } from './providers.service';

describe('provider service assignment', () => {
  it('locks and validates the service before creating a listing', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      service: { findFirst: jest.fn().mockResolvedValue({ id: 'service-id', categoryId: 'category-id' }) },
      providerCategory: { findUnique: jest.fn().mockResolvedValue({ id: 'assignment' }) },
      providerService: { create: jest.fn().mockResolvedValue({ id: 'listing' }) },
    };
    const prisma = { $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    const providers = new ProvidersService(prisma as unknown as PrismaService);
    const principal: AuthPrincipal = {
      id: 'user-id', email: 'test@example.test', isEmailVerified: true, sessionId: 'session-id',
      roles: [], permissions: [], customerProfile: null,
      providerProfile: { id: 'provider-id', providerType: 'INDIVIDUAL', verificationStatus: 'APPROVED', isActive: true },
    };
    await providers.addService(principal, { serviceId: 'service-id' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.service.findFirst).toHaveBeenCalledWith({ where: { id: 'service-id', isActive: true, deletedAt: null } });
    expect(tx.providerService.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ providerProfileId: 'provider-id', serviceId: 'service-id' }) }));
    tx.service.findFirst.mockResolvedValue(null);
    tx.providerService.create.mockClear();
    await expect(providers.addService(principal, { serviceId: 'service-id' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.providerService.create).not.toHaveBeenCalled();
  });

  describe('provider search reads', () => {
    it('starts the page and count reads together and preserves pagination', async () => {
      let resolveItems!: (items: { id: string }[]) => void;
      const itemsPromise = new Promise<{ id: string }[]>((resolve) => { resolveItems = resolve; });
      const findMany = jest.fn().mockReturnValue(itemsPromise);
      const count = jest.fn().mockResolvedValue(21);
      const providers = new ProvidersService({ providerProfile: { findMany, count } } as unknown as PrismaService);
      const pending = providers.search({ page: 2, limit: 10 });

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(count).toHaveBeenCalledTimes(1);
      resolveItems([{ id: 'provider' }]);
      await expect(pending).resolves.toEqual({
        items: [{ id: 'provider' }],
        pagination: { page: 2, limit: 10, total: 21, totalPages: 3 },
      });
    });
  });
});
