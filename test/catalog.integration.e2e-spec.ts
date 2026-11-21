import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { CatalogService } from '../src/modules/catalog/catalog.service';

const databaseUrl = process.env.CATEGORY_TEST_DATABASE_URL;
const branch = process.env.CATEGORY_TEST_BRANCH;
const describeIfConfigured = databaseUrl && branch?.startsWith('category-test-') ? describe : describe.skip;

describeIfConfigured('category management on an isolated database', () => {
  let prisma: PrismaService;
  let catalog: CatalogService;
  const suffix = randomUUID();
  const categoryIds: string[] = [];

  beforeAll(async () => {
    if (!databaseUrl || !process.env.DATABASE_URL || new URL(databaseUrl).hostname === new URL(process.env.DATABASE_URL).hostname) {
      throw new Error('An isolated test database distinct from the configured database is required.');
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }));
    await prisma.$connect();
    catalog = new CatalogService(prisma);
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.service.deleteMany({ where: { categoryId: { in: categoryIds } } });
    await prisma.category.deleteMany({ where: { id: { in: categoryIds }, parentId: { not: null } } });
    await prisma.category.deleteMany({ where: { id: { in: categoryIds } } });
    await prisma.$disconnect();
  }, 30_000);

  async function createCategory(name: string, parentId?: string) {
    const category = await catalog.createCategory({ name: `${name}-${suffix}`, parentId });
    categoryIds.push(category.id);
    return category;
  }

  it('counts all tagged services and protects services and subcategories', async () => {
    const category = await createCategory('assigned');
    const service = await catalog.createService({ categoryId: category.id, name: `service-${suffix}`, isActive: false });
    await prisma.service.update({ where: { id: service.id }, data: { deletedAt: new Date() } });
    const list = await catalog.listCategoriesAdmin({ search: category.slug });
    expect(list.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: category.id, serviceCount: 1 })]));
    await expect(catalog.deleteCategory(category.id)).rejects.toBeInstanceOf(ConflictException);
    const parent = await createCategory('parent');
    await createCategory('child', parent.id);
    const parents = await catalog.listCategoriesAdmin({ search: parent.slug });
    expect(parents.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: parent.id, childCount: 1 })]));
    await expect(catalog.deleteCategory(parent.id)).rejects.toBeInstanceOf(ConflictException);
  }, 30_000);

  it('preserves public slugs on rename and soft-deletes an empty category', async () => {
    const category = await createCategory('empty');
    const renamed = await catalog.updateCategory(category.id, { name: 'Renamed', slug: category.slug });
    expect(renamed.slug).toBe(category.slug);
    await catalog.deleteCategory(category.id);
    expect(await prisma.category.findUnique({ where: { id: category.id } })).toEqual(expect.objectContaining({ isActive: false, deletedAt: expect.any(Date) }));
  }, 30_000);

  it('does not allow concurrent service assignment and category deletion to both succeed', async () => {
    for (let index = 0; index < 3; index += 1) {
      const category = await createCategory(`race-${index}`);
      const [deletion, assignment] = await Promise.allSettled([
        catalog.deleteCategory(category.id),
        catalog.createService({ categoryId: category.id, name: `race-service-${index}-${suffix}` }),
      ]);
      expect([deletion.status, assignment.status].sort()).toEqual(['fulfilled', 'rejected']);
      const record = await prisma.category.findUniqueOrThrow({ where: { id: category.id }, include: { _count: { select: { services: true } } } });
      expect(Boolean(record.deletedAt) && record._count.services > 0).toBe(false);
    }
  }, 60_000);
});
