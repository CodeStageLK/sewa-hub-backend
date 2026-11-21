import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../decorators/current-user.decorator';
import { Permissions } from '../../decorators/permissions.decorator';
import { Roles } from '../../decorators/roles.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { ListUsersDto, UpdateUserDto } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

@ApiTags('admin users')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Permissions('users.manage')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get() list(@Query() query: ListUsersDto) { return this.users.list(query); }
  @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateUserDto, @CurrentUser() actor: AuthPrincipal) { return this.users.update(id, input, actor); }
  @Delete(':id') @HttpCode(HttpStatus.NO_CONTENT) async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthPrincipal) { await this.users.remove(id, actor); }
}
