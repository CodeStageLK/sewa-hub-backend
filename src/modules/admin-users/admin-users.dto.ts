import { UserStatus } from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsEmail, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

export const USER_ROLES = ['CUSTOMER', 'INDIVIDUAL_PROVIDER', 'BUSINESS_PROVIDER', 'ADMIN', 'SUPER_ADMIN'] as const;

export class ListUsersDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiPropertyOptional({ description: 'Case-insensitive email search' }) @IsOptional() @IsString() @MaxLength(320) search?: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ format: 'email' }) @ValidateIf((_object: unknown, value: unknown) => value !== undefined) @IsEmail() @MaxLength(320) email?: string;
  @ApiPropertyOptional({ enum: UserStatus }) @ValidateIf((_object: unknown, value: unknown) => value !== undefined) @IsEnum(UserStatus) status?: UserStatus;
  @ApiPropertyOptional() @ValidateIf((_object: unknown, value: unknown) => value !== undefined) @IsString() @MinLength(1) @MaxLength(120) firstName?: string;
  @ApiPropertyOptional() @ValidateIf((_object: unknown, value: unknown) => value !== undefined) @IsString() @MinLength(1) @MaxLength(120) lastName?: string;
  @ApiPropertyOptional({ enum: USER_ROLES, isArray: true }) @ValidateIf((_object: unknown, value: unknown) => value !== undefined) @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(USER_ROLES, { each: true }) roles?: string[];
}
