import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsISO8601,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class RegisterBarberDto {
  @IsString() @Length(2, 60) displayName!: string;
  @IsOptional() @IsString() @Length(2, 80) shopName?: string;
  @IsOptional() @IsString() @Length(2, 60) city?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
}

export class UpdateBarberProfileDto {
  @IsOptional() @IsString() @Length(2, 60) displayName?: string;
  @IsOptional() @IsString() @MaxLength(500) bio?: string;
  @IsOptional() @IsIn([5, 10, 15, 20, 30]) slotStepMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(60) bufferMin?: number;
  @IsOptional() @IsBoolean() smsFallback?: boolean;
  /** Daily Telegram summary time (local minutes); null turns it off. */
  @IsOptional() @IsInt() @Min(0) @Max(1439) digestMin?: number | null;
  @IsOptional() @IsBoolean() notifyNew?: boolean;
  @IsOptional() @IsBoolean() notifyCancel?: boolean;
}

export class RangeDto {
  @IsInt() @Min(0) @Max(1440) startMin!: number;
  @IsInt() @Min(0) @Max(1440) endMin!: number;
}

export class DayHoursDto {
  @IsInt() @Min(1) @Max(7) weekday!: number;
  @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => RangeDto) ranges!: RangeDto[];
}

export class PutWorkingHoursDto {
  @IsArray() @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => DayHoursDto) days!: DayHoursDto[];
}

export class CreateTimeOffDto {
  @IsISO8601({ strict: true }) startsAt!: string;
  @IsISO8601({ strict: true }) endsAt!: string;
  @IsOptional() @IsString() @MaxLength(100) reason?: string;
}

export class CreateServiceDto {
  @IsString() @Length(2, 60) name!: string;
  @IsInt() @Min(5) @Max(480) durationMin!: number;
  @IsInt() @Min(0) @Max(100_000_000) priceUzs!: number;
}

export class UpdateServiceDto {
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsInt() @Min(5) @Max(480) durationMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) priceUzs?: number;
}
