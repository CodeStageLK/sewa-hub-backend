import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateCategoryDto, CreateServiceDto, PaginationDto, UpdateCategoryDto, UpdateServiceDto } from './catalog.dto';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  private slug(value: string): string {
    return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  async listCategories(query: PaginationDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.CategoryWhereInput = {
      isActive: true,
      deletedAt: null,
      ...(query.search ? { OR: [
        { name: { contains: query.search, mode: 'insensitive' } },
        { nameSi: { contains: query.search, mode: 'insensitive' } },
        { nameTa: { contains: query.search, mode: 'insensitive' } },
      ] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.category.findMany({ where, include: { children: { where: { isActive: true, deletedAt: null } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.category.count({ where }),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async listCategoriesAdmin(query: PaginationDto & { active?: boolean }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.CategoryWhereInput = {
      ...(typeof query.active === 'boolean' ? { isActive: query.active } : {}),
      deletedAt: null,
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.category.findMany({ where, include: { _count: { select: { services: true, children: { where: { deletedAt: null } } } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.category.count({ where }),
    ]);
    return { items: items.map(({ _count, ...category }) => ({ ...category, serviceCount: _count.services, childCount: _count.children })), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async listCategoryServicesAdmin(categoryId: string, query: PaginationDto) {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Category not found.');

    const descendants = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE category_tree AS (
        SELECT id FROM categories WHERE id = ${categoryId}::uuid AND deleted_at IS NULL
        UNION
        SELECT child.id FROM categories child
        JOIN category_tree parent ON child.parent_id = parent.id
        WHERE child.deleted_at IS NULL
      )
      SELECT id FROM category_tree
    `;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.ServiceWhereInput = { categoryId: { in: descendants.map(({ id }) => id) }, deletedAt: null };
    const [services, total] = await this.prisma.$transaction([
      this.prisma.service.findMany({
        where,
        select: {
          id: true, name: true, isActive: true, deletedAt: true,
          category: { select: { id: true, name: true } },
          _count: { select: { providerServices: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.service.count({ where }),
    ]);
    return {
      items: services.map(({ _count, ...service }) => ({ ...service, listingCount: _count.providerServices })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getCategory(idOrSlug: string) {
    const category = await this.prisma.category.findFirst({
      where: { isActive: true, deletedAt: null, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      include: { parent: true, children: { where: { isActive: true, deletedAt: null } }, services: { where: { isActive: true, deletedAt: null }, orderBy: { name: 'asc' } } },
    });
    if (!category) throw new NotFoundException('Category not found.');
    return category;
  }

  async createCategory(input: CreateCategoryDto) {
    const name = input.name.trim();
    const slug = input.slug ? this.slug(input.slug) : this.slug(name);
    if (!name || !slug) throw new BadRequestException('A name and valid category slug are required.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (input.parentId) await this.lockCategory(tx, input.parentId, 'Parent category is invalid.');
        return tx.category.create({ data: {
          parentId: input.parentId, slug, name, nameSi: input.nameSi, nameTa: input.nameTa,
          description: input.description, sortOrder: input.sortOrder ?? 0, isActive: input.isActive ?? true,
        } });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      this.rethrowCategoryConflict(error);
    }
  }

  async updateCategory(id: string, input: UpdateCategoryDto) {
    if (input.name !== undefined && !input.name.trim()) throw new BadRequestException('Category name cannot be blank.');
    const slug = input.slug || input.name ? this.slug(input.slug ?? input.name ?? '') : undefined;
    if (slug === '') throw new BadRequestException('A valid category slug is required.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (input.parentId === id) throw new BadRequestException('A category cannot be its own parent.');
        if (input.parentId) await this.lockCategory(tx, input.parentId, 'Parent category is invalid.');
        await this.lockCategory(tx, id, 'Category not found.', true);
        return tx.category.update({ where: { id }, data: {
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(slug !== undefined ? { slug } : {}),
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.nameSi !== undefined ? { nameSi: input.nameSi } : {}),
          ...(input.nameTa !== undefined ? { nameTa: input.nameTa } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        } });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      this.rethrowCategoryConflict(error);
    }
  }

  async deleteCategory(id: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockCategory(tx, id, 'Category not found.', true);
      const [serviceCount, childCount] = await Promise.all([
        tx.service.count({ where: { categoryId: id } }),
        tx.category.count({ where: { parentId: id, deletedAt: null } }),
      ]);
      if (serviceCount) throw new ConflictException('This category cannot be deleted while services are assigned to it.');
      if (childCount) throw new ConflictException('This category cannot be deleted while it has subcategories.');
      await tx.category.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  private async lockCategory(tx: Prisma.TransactionClient, id: string, message: string, notFound = false) {
    await tx.$queryRaw`SELECT id FROM categories WHERE id = ${id}::uuid FOR UPDATE`;
    const category = await tx.category.findFirst({ where: { id, deletedAt: null } });
    if (!category) {
      if (notFound) throw new NotFoundException(message);
      throw new BadRequestException(message);
    }
    return category;
  }

  private rethrowCategoryConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('A category with this URL already exists, including deleted categories.');
    }
    throw error;
  }

  async listServices(query: PaginationDto & { categoryId?: string; active?: boolean }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const isAdmin = typeof query.active === 'boolean';
    const where: Prisma.ServiceWhereInput = {
      ...(isAdmin ? { isActive: query.active } : { isActive: true }),
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.search ? { OR: [{ name: { contains: query.search, mode: 'insensitive' } }, { description: { contains: query.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.service.findMany({ where, include: { category: true }, orderBy: { name: 'asc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.service.count({ where }),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async getService(idOrSlug: string) {
    const service = await this.prisma.service.findFirst({
      where: { deletedAt: null, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      include: { category: true },
    });
    if (!service || !service.isActive) throw new NotFoundException('Service not found.');
    return service;
  }

  async createService(input: CreateServiceDto) {
    const name = input.name.trim();
    const slug = input.slug ? this.slug(input.slug) : this.slug(name);
    if (!name || !slug) throw new BadRequestException('A name and valid service slug are required.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockCategory(tx, input.categoryId, 'Category is invalid.');
        return tx.service.create({ data: {
          categoryId: input.categoryId, slug, name, description: input.description,
          pricingType: input.pricingType, priceFrom: input.priceFrom ? new Prisma.Decimal(input.priceFrom) : null,
          priceTo: input.priceTo ? new Prisma.Decimal(input.priceTo) : null, currency: input.currency ?? 'LKR',
          isActive: input.isActive ?? true,
        } });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A service with this URL already exists, including deleted services.');
      }
      throw error;
    }
  }

  async deleteService(id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM services WHERE id = ${id}::uuid FOR UPDATE`;
      const service = await tx.service.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
      if (!service) throw new NotFoundException('Service not found.');
      const listingCount = await tx.providerService.count({ where: { serviceId: id } });
      if (listingCount) throw new ConflictException('This service cannot be deleted while provider listings are assigned to it.');
      await tx.service.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  async updateService(id: string, input: UpdateServiceDto) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.service.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundException('Service not found.');
      if (input.categoryId) await this.lockCategory(tx, input.categoryId, 'Category is invalid.');
      return tx.service.update({ where: { id }, data: {
      ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      ...(input.slug || input.name ? { slug: this.slug(input.slug ?? input.name ?? '') } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.pricingType !== undefined ? { pricingType: input.pricingType } : {}),
      ...(input.priceFrom !== undefined ? { priceFrom: input.priceFrom ? new Prisma.Decimal(input.priceFrom) : null } : {}),
      ...(input.priceTo !== undefined ? { priceTo: input.priceTo ? new Prisma.Decimal(input.priceTo) : null } : {}),
      ...(input.currency !== undefined ? { currency: input.currency } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      } });
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  async deactivateService(id: string) {
    await this.prisma.service.update({ where: { id }, data: { isActive: false } });
  }
}
