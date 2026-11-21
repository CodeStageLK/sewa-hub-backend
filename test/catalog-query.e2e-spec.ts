import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CatalogController } from '../src/modules/catalog/catalog.controller';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { PERMISSIONS_KEY } from '../src/decorators/permissions.decorator';

describe('catalog HTTP query handling', () => {
  let app: INestApplication;
  const catalog = {
    listCategoriesAdmin: jest.fn().mockResolvedValue({ items: [] }),
    listServices: jest.fn().mockResolvedValue({ items: [] }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CatalogController], providers: [{ provide: CatalogService, useValue: catalog }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterAll(async () => { await app.close(); });

  it('transforms pagination and filters for admin category and service queries', async () => {
    await request(app.getHttpServer()).get('/admin/categories?page=2&limit=20&active=false').expect(200);
    expect(catalog.listCategoriesAdmin).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20, active: false }));
    await request(app.getHttpServer()).get('/admin/services?page=3&limit=10&active=true&categoryId=abc').expect(200);
    expect(catalog.listServices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3, limit: 10, active: true, categoryId: 'abc' }));
    await request(app.getHttpServer()).get('/services?page=2&limit=10&categoryId=abc').expect(200);
    expect(catalog.listServices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 10, categoryId: 'abc' }));
    await request(app.getHttpServer()).get('/admin/categories?limit=101').expect(400);
    await request(app.getHttpServer()).get('/admin/categories?active=invalid').expect(400);
  });

  it('requires category management permission on the admin list and deletion routes', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, CatalogController.prototype.adminCategories)).toEqual(['categories.manage']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, CatalogController.prototype.deleteCategory)).toEqual(['categories.manage']);
  });
});
