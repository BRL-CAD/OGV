import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
  registerDecorator,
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
  secret?: boolean;
  group?: 'cloudinary';
}

export const DEFAULT_ENV_FILE_PATH = path.resolve(__dirname, '..', '..', '.env');

function isValidPostgresUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return false;
  }

  if (!parsed.hostname) {
    return false;
  }

  let dbName: string;
  try {
    dbName = decodeURIComponent(parsed.pathname).replace(/^\/+/, '').trim();
  } catch {
    return false;
  }

  return dbName.length > 0;
}

function IsPostgresUrl() {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isPostgresUrl',
      target: object.constructor,
      propertyName,
      validator: {
        validate(value: unknown) {
          return isValidPostgresUrl(value);
        },
        defaultMessage() {
          return 'DATABASE_URL must be a valid postgres:// or postgresql:// URL with a host and database name';
        },
      },
    });
  };
}

function hasAnyCloudinaryValue(envObj: EnvironmentVariables): boolean {
  return [
    envObj.CLOUDINARY_CLOUD_NAME,
    envObj.CLOUDINARY_API_KEY,
    envObj.CLOUDINARY_API_SECRET,
  ].some((value) => typeof value === 'string' && value.length > 0);
}

export class EnvironmentVariables {
  @IsString()
  @IsNotEmpty({ message: 'DATABASE_URL is required' })
  @IsPostgresUrl()
  DATABASE_URL!: string;

  @ValidateIf((obj: EnvironmentVariables) => hasAnyCloudinaryValue(obj))
  @IsString({
    message: 'CLOUDINARY_CLOUD_NAME is required when any CLOUDINARY_* variable is set',
  })
  @IsNotEmpty({
    message: 'CLOUDINARY_CLOUD_NAME is required when any CLOUDINARY_* variable is set',
  })
  CLOUDINARY_CLOUD_NAME?: string;

  @ValidateIf((obj: EnvironmentVariables) => hasAnyCloudinaryValue(obj))
  @IsString({
    message: 'CLOUDINARY_API_KEY is required when any CLOUDINARY_* variable is set',
  })
  @IsNotEmpty({
    message: 'CLOUDINARY_API_KEY is required when any CLOUDINARY_* variable is set',
  })
  CLOUDINARY_API_KEY?: string;

  @ValidateIf((obj: EnvironmentVariables) => hasAnyCloudinaryValue(obj))
  @IsString({
    message: 'CLOUDINARY_API_SECRET is required when any CLOUDINARY_* variable is set',
  })
  @IsNotEmpty({
    message: 'CLOUDINARY_API_SECRET is required when any CLOUDINARY_* variable is set',
  })
  CLOUDINARY_API_SECRET?: string;

  @IsOptional()
  @IsInt({ message: 'PORT must be an integer' })
  @Min(1, { message: 'PORT must be between 1 and 65535' })
  @Max(65535, { message: 'PORT must be between 1 and 65535' })
  PORT!: number;

  @IsString()
  @IsNotEmpty()
  UPLOAD_BASE_PATH!: string;

  @IsString()
  @IsNotEmpty()
  UPLOAD_API_PATH!: string;

  @IsString()
  @IsNotEmpty()
  RAW_FILES_PATH!: string;

  @IsString()
  @IsNotEmpty()
  CONVERTED_TO_OBJ_PATH!: string;

  @IsString()
  @IsNotEmpty()
  THUMBNAIL_PATH!: string;

  @IsString()
  @IsNotEmpty()
  CONVERSION_API_PATH!: string;

  @IsString()
  @IsNotEmpty()
  CONVERTER_INPUT_PATH!: string;

  @IsString()
  @IsNotEmpty()
  CONVERTER_OUTPUT_PATH!: string;

  @IsString()
  @IsNotEmpty()
  TEMP_FILES_PATH!: string;
}

export type ValidatedEnv = InstanceType<typeof EnvironmentVariables>;

// Single source of truth for env variable metadata and default values.
export const ENV_SCHEMA: readonly EnvVarDefinition[] = [
  {
    key: 'DATABASE_URL',
    type: 'string',
    required: true,
    secret: true,
    description: 'PostgreSQL connection string used by Prisma',
    example: 'postgresql://your_db_user:your_secure_password@localhost:5434/your_db_name',
  },
  {
    key: 'CLOUDINARY_CLOUD_NAME',
    type: 'string',
    required: false,
    secret: true,
    group: 'cloudinary',
    description:
      'Cloudinary cloud name for media/model storage (all three CLOUDINARY_* vars must be set together if any is set)',
    example: 'your_cloudinary_cloud_name',
  },
  {
    key: 'CLOUDINARY_API_KEY',
    type: 'string',
    required: false,
    secret: true,
    group: 'cloudinary',
    description:
      'Cloudinary API key (all three CLOUDINARY_* vars must be set together if any is set)',
    example: 'your_cloudinary_api_key',
  },
  {
    key: 'CLOUDINARY_API_SECRET',
    type: 'string',
    required: false,
    secret: true,
    group: 'cloudinary',
    description:
      'Cloudinary API secret (all three CLOUDINARY_* vars must be set together if any is set)',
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

let cachedConfig: ValidatedEnv | null = null;

function normalizeEnvValue(
  def: EnvVarDefinition,
  raw: unknown
): string | number | boolean | undefined {
  if (raw === undefined || raw === null) {
    return def.required ? '' : def.defaultValue;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return def.required ? '' : def.defaultValue;
    }

    if (def.type === 'number') {
      if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
        return Number.NaN;
      }
      return Number(trimmed);
    }

    if (def.type === 'boolean') {
      const lower = trimmed.toLowerCase();
      if (lower === 'true' || lower === '1') {
        return true;
      }
      if (lower === 'false' || lower === '0') {
        return false;
      }
      return undefined;
    }

    return trimmed;
  }

  if (def.type === 'number') {
    return typeof raw === 'number' ? raw : Number.NaN;
  }

  if (def.type === 'boolean') {
    return typeof raw === 'boolean' ? raw : undefined;
  }

  return typeof raw === 'object' ? JSON.stringify(raw) : undefined;
}

export function loadEnvFile(
  envFilePath: string = DEFAULT_ENV_FILE_PATH,
  targetEnv: Record<string, string | undefined> = process.env
): string | undefined {
  const resolvedPath = path.resolve(envFilePath);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    return undefined;
  }

  const parsed = dotenv.parse(fs.readFileSync(resolvedPath, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (targetEnv[key] === undefined) {
      targetEnv[key] = value;
    }
  }
  return resolvedPath;
}

export function validateEnv(rawEnv: Record<string, unknown> = process.env): ValidatedEnv {
  const normalized: Record<string, unknown> = {};
  for (const def of ENV_SCHEMA) {
    normalized[def.key] = normalizeEnvValue(def, rawEnv[def.key]);
  }

  const instance = plainToInstance(EnvironmentVariables, normalized);
  const errors = validateSync(instance, {
    skipMissingProperties: false,
    whitelist: true,
  });

  if (errors.length > 0) {
    // Only emit property names and static constraint messages so secret values never leak.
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

export function getConfig(): ValidatedEnv {
  if (!cachedConfig) {
    cachedConfig = validateEnv(process.env);
  }
  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}

export function generateEnvSample(): string {
  const lines = [
    '# Auto-generated from backend/src/config/env.validation.ts via `yarn env:generate`',
    '',
  ];
  for (const def of ENV_SCHEMA) {
    let requirement: string;
    if (def.required) {
      requirement = 'Required';
    } else if (def.group === 'cloudinary') {
      requirement = 'Optional (all-or-nothing with CLOUDINARY_* vars)';
    } else {
      requirement = `Optional (default: ${String(def.defaultValue)})`;
    }
    lines.push(`# ${def.description} [${def.type}, ${requirement}]`);
    if (def.secret) {
      lines.push(`# Example: ${def.example}`);
      lines.push(`${def.key}=""`);
    } else {
      lines.push(`${def.key}="${def.example}"`);
    }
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
    const reqLabel = def.required ? 'Yes' : def.group === 'cloudinary' ? 'All-or-nothing' : 'No';
    rows.push(
      `| \`${def.key}\` | \`${def.type}\` | ${reqLabel} | ${defVal} | ${def.description} |`
    );
  }
  return `${rows.join('\n')}\n`;
}
