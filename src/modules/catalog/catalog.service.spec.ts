import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CatalogService } from './catalog.service';

describe('CatalogService category management', () => {
  const category = { id: 'category-id', slug: 'original', name: 'Original' };
  let tx: {
    $queryRaw: jest.Mock;
    category: { findFirst: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
    service: { count: jest.Mock; create: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
    providerService: { count: jest.Mock };
  };
  let service: CatalogService;
  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      category: { findFirst: jest.fn().mockResolvedValue(category), create: jest.fn().mockResolvedValue(category), update: jest.fn().mockResolvedValue(category), count: jest.fn().mockResolvedValue(0) },
      service: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({}), findFirst: jest.fn().mockResolvedValue({ id: 'service-id' }), update: jest.fn().mockResolvedValue({}) },
      providerService: { count: jest.fn().mockResolvedValue(0) },
    };
    const prisma = { $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    service = new CatalogService(prisma as unknown as PrismaService);
  });

  describe('catalog list reads', () => {
    it.each(['categories', 'services'] as const)('starts %s page and count reads together and preserves pagination', async (kind) => {
      let resolveItems!: (items: { id: string }[]) => void;
      const itemsPromise = new Promise<{ id: string }[]>((resolve) => { resolveItems = resolve; });
      const findMany = jest.fn().mockReturnValue(itemsPromise);
      const count = jest.fn().mockResolvedValue(21);
      const prisma = { category: { findMany, count }, service: { findMany, count } };
      const catalog = new CatalogService(prisma as unknown as PrismaService);
      const pending = kind === 'categories'
        ? catalog.listCategories({ page: 2, limit: 10 })
        : catalog.listServices({ page: 2, limit: 10 });

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(count).toHaveBeenCalledTimes(1);
      resolveItems([{ id: 'item' }]);
      await expect(pending).resolves.toEqual({
        items: [{ id: 'item' }],
        pagination: { page: 2, limit: 10, total: 21, totalPages: 3 },
      });
    });
  });

  describe('CatalogService category service mappings', () => {
    it('paginates descendant services and counts all provider listings', async () => {
      const categoryFind = jest.fn().mockResolvedValue({ id: 'parent' });
      const categoryTree = jest.fn().mockResolvedValue([{ id: 'parent' }, { id: 'child' }]);
      const findMany = jest.fn().mockResolvedValue([{
        id: 'service-1', name: 'Repair', isActive: false, deletedAt: null,
        category: { id: 'child', name: 'Repairs' }, _count: { providerServices: 2 },
      }]);
      const count = jest.fn().mockResolvedValue(21);
      const prisma = {
        category: { findFirst: categoryFind },
        $queryRaw: categoryTree,
        service: { findMany, count },
        $transaction: jest.fn((queries: Array<Promise<unknown>>) => Promise.all(queries)),
      };
      const catalog = new CatalogService(prisma as unknown as PrismaService);
      const result = await catalog.listCategoryServicesAdmin('parent', { page: 2, limit: 20 });
      expect(result).toEqual({
        items: [{ id: 'service-1', name: 'Repair', isActive: false, deletedAt: null, category: { id: 'child', name: 'Repairs' }, listingCount: 2 }],
        pagination: { page: 2, limit: 20, total: 21, totalPages: 2 },
      });
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { categoryId: { in: ['parent', 'child'] }, deletedAt: null },
        skip: 20,
        take: 20,
        select: expect.objectContaining({
          _count: { select: { providerServices: true } },
        }),
      }));
      categoryFind.mockResolvedValue(null);
      await expect(catalog.listCategoryServicesAdmin('missing', {})).rejects.toBeInstanceOf(NotFoundException);
      expect(categoryTree).toHaveBeenCalledTimes(1);
    });

    it('soft-deletes a service only when it has no provider listings', async () => {
      await service.deleteService('service-id');
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(tx.providerService.count).toHaveBeenCalledWith({ where: { serviceId: 'service-id' } });
      expect(tx.service.update).toHaveBeenCalledWith({ where: { id: 'service-id' }, data: { deletedAt: expect.any(Date), isActive: false } });
      tx.service.update.mockClear();
      tx.providerService.count.mockResolvedValue(1);
      await expect(service.deleteService('service-id')).rejects.toBeInstanceOf(ConflictException);
      expect(tx.service.update).not.toHaveBeenCalled();
      tx.service.findFirst.mockResolvedValue(null);
      await expect(service.deleteService('missing')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('validates and trims new service names and reports duplicate slugs', async () => {
      await service.createService({ categoryId: 'category-id', name: ' Repairs ' });
      expect(tx.service.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'Repairs', slug: 'repairs' }) }));
      await expect(service.createService({ categoryId: 'category-id', name: '  ' })).rejects.toBeInstanceOf(BadRequestException);
      tx.service.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' }));
      await expect(service.createService({ categoryId: 'category-id', name: 'Repairs' })).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('creates a category, rejects blank names and reports duplicate slugs', async () => {
    await service.createCategory({ name: ' Repairs ' });
    expect(tx.category.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'Repairs', slug: 'repairs' }) }));
    await expect(service.createCategory({ name: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    tx.category.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' }));
    await expect(service.createCategory({ name: 'Repairs' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('renames without changing a supplied slug', async () => {
    await service.updateCategory(category.id, { name: 'Changed', slug: category.slug });
    expect(tx.category.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'Changed', slug: 'original' }) }));
  });

  it('soft-deletes empty categories but rejects services, subcategories and missing categories', async () => {
    await service.deleteCategory(category.id);
    expect(tx.category.update).toHaveBeenCalledWith({ where: { id: category.id }, data: { deletedAt: expect.any(Date), isActive: false } });
    tx.category.update.mockClear();
    tx.service.count.mockResolvedValue(1);
    await expect(service.deleteCategory(category.id)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.category.update).not.toHaveBeenCalled();
    tx.service.count.mockResolvedValue(0);
    tx.category.count.mockResolvedValue(1);
    await expect(service.deleteCategory(category.id)).rejects.toBeInstanceOf(ConflictException);
    tx.category.findFirst.mockResolvedValue(null);
    await expect(service.deleteCategory(category.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('locks and validates the category before assigning a service or child', async () => {
    tx.category.findFirst.mockResolvedValue(null);
    await expect(service.createService({ categoryId: 'missing', name: 'Repair' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateService('service-id', { categoryId: 'missing' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createCategory({ parentId: 'missing', name: 'Child' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.service.create).not.toHaveBeenCalled();
    expect(tx.service.update).not.toHaveBeenCalled();
    expect(tx.category.create).not.toHaveBeenCalled();
  });
});
