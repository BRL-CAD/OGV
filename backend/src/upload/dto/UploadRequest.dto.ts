import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { MAX_EXPIRY_HOURS } from '../../config/expiry-policy';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class UploadRequestDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  description: string;

  @IsIn(['architecture', 'art', 'design', 'engineering', 'manufacturing', 'medical', 'music'])
  category: string;

  @IsIn(['unknown', 'cc0', 'cc-by', 'cc-by-sa', 'mit', 'gpl', 'apache', 'bsd', 'mpl'])
  license: string;

  @Type(() => Number)
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_EXPIRY_HOURS)
  expiresIn?: number;
}
