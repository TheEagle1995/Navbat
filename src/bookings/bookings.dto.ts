import { BookingSource, BookingStatus } from '@prisma/client';
import { IsEnum, IsIn, IsInt, Max, Min, IsISO8601, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';

export class CreateOnlineBookingDto {
  @IsUUID() barberId!: string;
  @IsUUID() serviceId!: string;
  @IsISO8601({ strict: true }) startsAt!: string;
}

export class RescheduleDto {
  @IsISO8601({ strict: true }) startsAt!: string;
}

export class CreateManualBookingDto {
  /** Optional: a quick booking can be just a service and a time. */
  @IsOptional() @IsString() @MaxLength(80) customerName?: string;
  @IsOptional() @IsString() @MaxLength(25) phone?: string;
  @IsUUID() serviceId!: string;
  @IsISO8601({ strict: true }) startsAt!: string;
  @IsIn(['MANUAL', 'WALK_IN'] satisfies BookingSource[]) source!: 'MANUAL' | 'WALK_IN';
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class WalkInDto {
  @IsUUID() serviceId!: string;
  @IsOptional() @IsString() @MaxLength(80) customerName?: string;
  @IsOptional() @IsString() @MaxLength(25) phone?: string;
}

export class SetStatusDto {
  @IsEnum(BookingStatus) status!: BookingStatus;
}

export class CreateReviewDto {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}
