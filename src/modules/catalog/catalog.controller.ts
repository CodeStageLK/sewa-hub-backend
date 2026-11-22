import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseBoolPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../../decorators/permissions.decorator';
import { Public } from '../../decorators/public.decorator';
import { AdminCategoryQueryDto, AdminServiceQueryDto, CreateCategoryDto, CreateServiceDto, PaginationDto, ServiceQueryDto, UpdateCategoryDto, UpdateServiceDto } from './catalog.dto';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('categories')
  @Public()
  listCategories(@Query() query: PaginationDto) { return this.catalog.listCategories(query); }

  @Get('categories/:idOrSlug')
  @Public()
  getCategory(@Param('idOrSlug') idOrSlug: string) { return this.catalog.getCategory(idOrSlug); }

  @Get('services')
  @Public()
  listServices(@Query() query: ServiceQueryDto) { return this.catalog.listServices(query); }

  @Get('services/:idOrSlug')
  @Public()
  getService(@Param('idOrSlug') idOrSlug: string) { return this.catalog.getService(idOrSlug); }

  @Post('admin/categories')
  @ApiBearerAuth()
  @Permissions('categories.manage')
  createCategory(@Body() input: CreateCategoryDto) { return this.catalog.createCategory(input); }

  @Patch('admin/categories/:id')
  @ApiBearerAuth()
  @Permissions('categories.manage')
  updateCategory(@Param('id') id: string, @Body() input: UpdateCategoryDto) { return this.catalog.updateCategory(id, input); }

  @Delete('admin/categories/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Soft-delete a service category with no assigned services or non-deleted subcategories' })
  @ApiNoContentResponse({ description: 'Category deleted.' })
  @ApiConflictResponse({ description: 'Category has assigned services or subcategories.' })
  @Permissions('categories.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCategory(@Param('id', ParseUUIDPipe) id: string) { await this.catalog.deleteCategory(id); }

  @Patch('admin/categories/:id/status')
  @ApiBearerAuth()
  @Permissions('categories.manage')
  setCategoryStatus(@Param('id') id: string, @Query('active', ParseBoolPipe) active: boolean) {
    return this.catalog.updateCategory(id, { isActive: active });
  }

  @Post('admin/services')
  @ApiBearerAuth()
  @Permissions('services.manage')
  createService(@Body() input: CreateServiceDto) { return this.catalog.createService(input); }

  @Delete('admin/services/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Soft-delete a service with no provider listings' })
  @ApiNoContentResponse({ description: 'Service deleted.' })
  @ApiConflictResponse({ description: 'Service has provider listings.' })
  @Permissions('services.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteService(@Param('id', ParseUUIDPipe) id: string) { await this.catalog.deleteService(id); }

  @Patch('admin/services/:id')
  @ApiBearerAuth()
  @Permissions('services.manage')
  updateService(@Param('id') id: string, @Body() input: UpdateServiceDto) { return this.catalog.updateService(id, input); }

  @Patch('admin/services/:id/status')
  @ApiBearerAuth()
  @Permissions('services.manage')
  setServiceStatus(@Param('id') id: string, @Query('active', ParseBoolPipe) active: boolean) {
    return this.catalog.updateService(id, { isActive: active, categoryId: '' });
  }

  @Get('admin/categories')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List categories with directly assigned serviceCount and non-deleted childCount' })
  @Permissions('categories.manage')
  adminCategories(@Query() query: AdminCategoryQueryDto) { return this.catalog.listCategoriesAdmin(query); }

  @Get('admin/categories/:id/services')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List services in a category and its subcategories with provider listing counts' })
  @Permissions('categories.manage')
  adminCategoryServices(@Param('id', ParseUUIDPipe) id: string, @Query() query: PaginationDto) {
    return this.catalog.listCategoryServicesAdmin(id, query);
  }

  @Get('admin/services')
  @ApiBearerAuth()
  @Permissions('services.manage')
  adminServices(@Query() query: AdminServiceQueryDto) { return this.catalog.listServices(query); }
}
