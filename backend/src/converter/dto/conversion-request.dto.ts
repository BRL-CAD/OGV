import { Transform } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsIn } from 'class-validator';
import { OutputFormats } from '../../constants';

export class ConversionRequestDto {
  @Transform(({ value }: { value: unknown }) => {
    let formats: unknown = value;
    if (typeof value === 'string') {
      try {
        const parsed: unknown = JSON.parse(value);
        formats = Array.isArray(parsed) ? parsed : [value];
      } catch {
        formats = [value];
      }
    }
    return Array.isArray(formats)
      ? formats.map((format: unknown) =>
          typeof format === 'string' ? format.toLowerCase() : format
        )
      : formats;
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(OutputFormats, { each: true })
  outputFormat: string[];
}
