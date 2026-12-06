import * as fs from 'fs';
import * as path from 'path';
import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  validateSync,
} from 'class-validator';

export type EnvVarType = 'string' | 'number' | 'boolean';

export interface EnvVarDefinition {
  key: keyof ValidatedEnv;
  type: EnvVarType;
  required: boolean;
  defaultValue?: string | number | boolean;
  description: string;
  example: string;
}

export class EnvironmentVariables {
  @IsString()
  @IsNotEmpty({ message: 'DATABASE_URL must be a non-empty PostgreSQL URL' })
  @Matches(/^postgres(ql)?:\/\//i, {
    message: 'DATABASE_URL must start with postgres:// or postgresql://',
  })
  DATABASE_URL!: string;

  @IsString()
  @IsNotEmpty({ message: 'CLOUDINARY_CLOUD_NAME is required' })
  CLOUDINARY_CLOUD_NAME!: string;

  @IsString()
  @IsNotEmpty({ message: 'CLOUDINARY_API_KEY is required' })
  CLOUDINARY_API_KEY!: string;

  @IsString()
  @IsNotEmpty({ message: 'CLOUDINARY_API_SECRET is required' })
  CLOUDINARY_API_SECRET!: string;

  @IsOptional()
  @IsInt({ message: 'PORT must be an integer' })
  @Min(1, { message: 'PORT must be between 1 and 65535' })
  @Max(65535, { message: 'PORT must be between 1 and 65535' })
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  UPLOAD_BASE_PATH: string = './uploads';

  @IsString()
  @IsNotEmpty()
  UPLOAD_API_PATH: string = './uploads/upload-api';

  @IsString()
  @IsNotEmpty()
  RAW_FILES_PATH: string = './uploads/upload-api/raw';

  @IsString()
  @IsNotEmpty()
  CONVERTED_TO_OBJ_PATH: string = './uploads/upload-api/converted-to-obj';

  @IsString()
  @IsNotEmpty()
  THUMBNAIL_PATH: string = './uploads/upload-api/thumbnails';

  @IsString()
  @IsNotEmpty()
  CONVERSION_API_PATH: string = './uploads/conversion-api';

  @IsString()
  @IsNotEmpty()
  CONVERTER_INPUT_PATH: string = './uploads/conversion-api/inputs';

  @IsString()
  @IsNotEmpty()
  CONVERTER_OUTPUT_PATH: string = './uploads/conversion-api/outputs';

  @IsString()
  @IsNotEmpty()
  TEMP_FILES_PATH: string = './uploads/temp';
}

export type ValidatedEnv = InstanceType<typeof EnvironmentVariables>;

export const ENV_SCHEMA: readonly EnvVarDefinition[] = [
  {
    key: 'DATABASE_URL',
    type: 'string',
    required: true,
    description: 'PostgreSQL connection string used by Prisma',
    example: 'postgresql://your_db_user:your_secure_password@localhost:5434/your_db_name',
  },
  {
    key: 'CLOUDINARY_CLOUD_NAME',
    type: 'string',
    required: true,
    description: 'Cloudinary cloud name for media/model storage',
    example: 'your_cloudinary_cloud_name',
  },
  {
    key: 'CLOUDINARY_API_KEY',
    type: 'string',
    required: true,
    description: 'Cloudinary API key',
    example: 'your_cloudinary_api_key',
  },
  {
    key: 'CLOUDINARY_API_SECRET',
    type: 'string',
    required: true,
    description: 'Cloudinary API secret',
    example: 'your_cloudinary_api_secret',
  },
  {
    key: 'PORT',
    type: 'number',
    required: false,
    defaultValue: 3000,
    description: 'HTTP port the NestJS server listens on (1-65535)',
    example: '3000',
  },
  {
    key: 'UPLOAD_BASE_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads',
    description: 'Base storage directory for uploads',
    example: './uploads',
  },
  {
    key: 'UPLOAD_API_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/upload-api',
    description: 'Root directory for model upload API files',
    example: './uploads/upload-api',
  },
  {
    key: 'RAW_FILES_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/upload-api/raw',
    description: 'Local directory for raw uploaded 3D models',
    example: './uploads/upload-api/raw',
  },
  {
    key: 'CONVERTED_TO_OBJ_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/upload-api/converted-to-obj',
    description: 'Local directory for converted OBJ files',
    example: './uploads/upload-api/converted-to-obj',
  },
  {
    key: 'THUMBNAIL_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/upload-api/thumbnails',
    description: 'Local directory for generated model thumbnails',
    example: './uploads/upload-api/thumbnails',
  },
  {
    key: 'CONVERSION_API_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/conversion-api',
    description: 'Root directory for standalone conversion API files',
    example: './uploads/conversion-api',
  },
  {
    key: 'CONVERTER_INPUT_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/conversion-api/inputs',
    description: 'Local directory used as converter input',
    example: './uploads/conversion-api/inputs',
  },
  {
    key: 'CONVERTER_OUTPUT_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/conversion-api/outputs',
    description: 'Local directory used as converter output',
    example: './uploads/conversion-api/outputs',
  },
  {
    key: 'TEMP_FILES_PATH',
    type: 'string',
    required: false,
    defaultValue: './uploads/temp',
    description: 'Local directory for temporary files',
    example: './uploads/temp',
  },
];

function coerceEnvValue(
  def: EnvVarDefinition,
  raw: unknown
): string | number | boolean | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return def.defaultValue;
  }

  if (def.type === 'number') {
    if (typeof raw === 'number') {
      return raw;
    }
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!/^-?\d+(\.\d+)?$/.test(text)) {
      return Number.NaN;
    }
    return Number(text);
  }

  if (def.type === 'boolean') {
    if (typeof raw === 'boolean') {
      return raw;
    }
    const text = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (text === 'true' || text === '1') {
      return true;
    }
    if (text === 'false' || text === '0') {
      return false;
    }
    return raw as boolean;
  }

  return typeof raw === 'string' ? raw.trim() : JSON.stringify(raw);
}

export function parseEnvValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"')) {
    let result = '';
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '\\' && i + 1 < trimmed.length) {
        const next = trimmed[++i];
        if (next === 'n') result += '\n';
        else if (next === 'r') result += '\r';
        else if (next === 't') result += '\t';
        else result += next;
      } else if (ch === '"') {
        return result;
      } else {
        result += ch;
      }
    }
  }

  if (trimmed.length >= 2 && trimmed.startsWith("'")) {
    const closingIdx = trimmed.indexOf("'", 1);
    if (closingIdx !== -1) {
      return trimmed.slice(1, closingIdx);
    }
  }

  return trimmed.replace(/\s+#.*$/, '').trim();
}

export function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const cleaned = content.replace(/^\uFEFF/, '');

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trimStart() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    result[key] = parseEnvValue(line.slice(eqIndex + 1));
  }

  return result;
}

export function loadEnvFile(
  envFilePath?: string,
  targetEnv: Record<string, string | undefined> = process.env
): string | undefined {
  const candidates = envFilePath
    ? [path.resolve(envFilePath)]
    : Array.from(
        new Set([
          path.resolve(process.cwd(), '.env'),
          path.resolve(__dirname, '..', '..', '.env'),
          path.resolve(__dirname, '..', '..', '..', '.env'),
        ])
      );

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      continue;
    }

    const parsed = parseEnvContent(fs.readFileSync(candidate, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (targetEnv[key] === undefined) {
        targetEnv[key] = value;
      }
    }
    return candidate;
  }

  return undefined;
}

export function validateEnv(rawEnv: Record<string, unknown> = process.env): ValidatedEnv {
  const normalized: Record<string, unknown> = {};
  for (const def of ENV_SCHEMA) {
    normalized[def.key] = coerceEnvValue(def, rawEnv[def.key]);
  }

  const instance = plainToInstance(EnvironmentVariables, normalized);
  const errors = validateSync(instance, {
    skipMissingProperties: false,
    whitelist: true,
  });

  if (errors.length > 0) {
    const details = errors
      .map((err) => {
        const constraints = err.constraints
          ? Object.values(err.constraints).join('; ')
          : 'invalid value';
        return `  - ${err.property}: ${constraints}`;
      })
      .join('\n');
    throw new Error(
      `Environment configuration validation failed:\n${details}\nSee backend/.env.sample for required variables.`
    );
  }

  return instance;
}

export function getRequiredEnv(
  key: keyof ValidatedEnv,
  rawEnv: Record<string, unknown> = process.env
): string {
  const value = rawEnv[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Missing required environment variable: ${String(key)}. Check your .env file against .env.sample.`
    );
  }
  return value.trim();
}

export function generateEnvSample(): string {
  const lines = ['# Auto-generated from backend/src/config/env.validation.ts', ''];
  for (const def of ENV_SCHEMA) {
    const requirement = def.required
      ? 'Required'
      : `Optional (default: ${String(def.defaultValue)})`;
    lines.push(`# ${def.description} [${def.type}, ${requirement}]`);
    lines.push(`${def.key}="${def.example}"`);
  }
  return `${lines.join('\n')}\n`;
}

export function generateEnvMarkdown(): string {
  const rows = [
    '| Variable | Type | Required | Default | Description |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const def of ENV_SCHEMA) {
    const defVal = def.defaultValue !== undefined ? `\`${String(def.defaultValue)}\`` : '-';
    rows.push(
      `| \`${def.key}\` | \`${def.type}\` | ${def.required ? 'Yes' : 'No'} | ${defVal} | ${def.description} |`
    );
  }
  return `${rows.join('\n')}\n`;
}
