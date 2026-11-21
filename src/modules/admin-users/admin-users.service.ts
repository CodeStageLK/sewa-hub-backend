import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { ListUsersDto, UpdateUserDto } from './admin-users.dto';

const userSelect = {
  id: true, email: true, status: true, isEmailVerified: true, createdAt: true,
  customerProfile: { select: { firstName: true, lastName: true } },
  providerProfile: { select: { providerType: true, displayName: true } },
  roles: { select: { role: { select: { code: true } } } },
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function present(user: UserRecord) {
  return { ...user, roles: user.roles.map(({ role }) => role.code) };
}

@Injectable()
export class AdminUsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListUsersDto) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.search?.trim() ? { email: { contains: query.search.trim(), mode: 'insensitive' } } : {}),
    };
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ where, select: userSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.user.count({ where }),
    ]);
    return { items: users.map(present), total, page: query.page, limit: query.limit };
  }

  async update(id: string, input: UpdateUserDto, actor: AuthPrincipal) {
    if (actor.id === id) throw new ForbiddenException('You cannot edit your own account here.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.findFirst({ where: { id, deletedAt: null }, select: userSelect });
        if (!user) throw new NotFoundException('User not found.');
        const oldRoles = user.roles.map(({ role }) => role.code);
        this.assertManageable(actor, oldRoles, input.roles);
        if ((input.firstName !== undefined || input.lastName !== undefined) && !user.customerProfile) {
          throw new BadRequestException('This user has no customer profile.');
        }
        if ([input.firstName, input.lastName].some((value) => value !== undefined && !value.trim())) {
          throw new BadRequestException('Names cannot be blank.');
        }
        if (input.roles?.includes('CUSTOMER') && !user.customerProfile) throw new BadRequestException('A customer profile is required for the customer role.');
        if (input.roles?.includes('INDIVIDUAL_PROVIDER') && user.providerProfile?.providerType !== 'INDIVIDUAL') throw new BadRequestException('A matching individual provider profile is required.');
        if (input.roles?.includes('BUSINESS_PROVIDER') && user.providerProfile?.providerType !== 'BUSINESS') throw new BadRequestException('A matching business provider profile is required.');
        const email = input.email?.trim().toLowerCase();
        const emailChanged = email !== undefined && email !== user.email?.toLowerCase();
        if (emailChanged && input.status === UserStatus.ACTIVE) throw new BadRequestException('The new email must be verified before activation.');
        if (input.status === UserStatus.ACTIVE && !user.isEmailVerified) throw new BadRequestException('The email must be verified before activation.');
        if (input.roles) {
          const roles = await tx.role.findMany({ where: { code: { in: input.roles } }, select: { id: true } });
          if (roles.length !== input.roles.length) throw new BadRequestException('A requested role is unavailable.');
          await tx.userRole.deleteMany({ where: { userId: id } });
          await tx.userRole.createMany({ data: roles.map((role) => ({ userId: id, roleId: role.id, grantedBy: actor.id })) });
          if (user.providerProfile && !input.roles.includes(user.providerProfile.providerType === 'BUSINESS' ? 'BUSINESS_PROVIDER' : 'INDIVIDUAL_PROVIDER')) {
            await tx.providerProfile.updateMany({ where: { userId: id }, data: { isActive: false } });
          }
        }
        const updated = await tx.user.update({
          where: { id },
          data: {
            ...(emailChanged ? { email, normalizedEmail: email, isEmailVerified: false } : {}),
            ...(input.status !== undefined ? { status: input.status } : emailChanged && user.status === UserStatus.ACTIVE ? { status: UserStatus.PENDING } : {}),
            ...(user.customerProfile && (input.firstName !== undefined || input.lastName !== undefined) ? {
              customerProfile: { update: {
                ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
                ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
              } },
            } : {}),
          },
          select: userSelect,
        });
        if (emailChanged || (input.status !== undefined && input.status !== UserStatus.ACTIVE) || input.roles) {
          await this.revoke(tx, id, emailChanged);
        }
        await tx.auditLog.create({ data: { actorId: actor.id, action: 'admin.user.updated', entityType: 'user', entityId: id, metadata: { fields: Object.keys(input) } } });
        return present(updated);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('That email address is already in use.');
      throw error;
    }
  }

  async remove(id: string, actor: AuthPrincipal) {
    if (actor.id === id) throw new ForbiddenException('You cannot delete your own account.');
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id, deletedAt: null }, select: userSelect });
      if (!user) throw new NotFoundException('User not found.');
      this.assertManageable(actor, user.roles.map(({ role }) => role.code));
      const now = new Date();
      await tx.user.update({ where: { id }, data: { deletedAt: now, status: UserStatus.DEACTIVATED } });
      await tx.providerProfile.updateMany({ where: { userId: id }, data: { isActive: false, deletedAt: now } });
      await this.revoke(tx, id, true);
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'admin.user.deleted', entityType: 'user', entityId: id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 });
  }

  private assertManageable(actor: AuthPrincipal, existing: string[], desired?: string[]) {
    if (existing.includes('SUPER_ADMIN')) throw new ForbiddenException('Super-administrator accounts cannot be changed here.');
    if (!actor.roles.includes('SUPER_ADMIN') && [...existing, ...(desired ?? [])].some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN')) {
      throw new ForbiddenException('Only super-administrators can manage administrator roles or accounts.');
    }
    if (desired?.includes('SUPER_ADMIN')) throw new ForbiddenException('Super-administrator roles cannot be granted here.');
  }

  private async revoke(tx: Prisma.TransactionClient, id: string, invalidateAuthTokens: boolean) {
    const now = new Date();
    await tx.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
    await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
    if (invalidateAuthTokens) await tx.authToken.updateMany({ where: { userId: id, consumedAt: null }, data: { consumedAt: now } });
  }
}
