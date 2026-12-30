import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';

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
  @IsInt()
  @Min(1)
  expiresIn: number;
}
