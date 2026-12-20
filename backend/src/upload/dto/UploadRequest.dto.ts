import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsString, MaxLength, Min, IsOptional } from 'class-validator';
import { SUPPORTED_LICENSES } from '../../config/expiry-policy';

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

  @IsIn(SUPPORTED_LICENSES)
  license: string;

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  expiresIn?: number;
}
