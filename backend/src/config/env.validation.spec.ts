import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageConfig as StorageConfigValues } from './storage.config';
import {
  ENV_SCHEMA,
  generateEnvMarkdown,
  generateEnvSample,
  getRequiredEnv,
  loadEnvFile,
  validateEnv,
} from './env.validation';

describe('Environment validation & documentation generator', () => {
  const validEnv = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5434/ogv',
    CLOUDINARY_CLOUD_NAME: 'demo-cloud',
    CLOUDINARY_API_KEY: 'demo-key',
    CLOUDINARY_API_SECRET: 'demo-secret',
  };

  it('validates required env vars and populates typed defaults', () => {
    const validated = validateEnv(validEnv);
    expect(validated.DATABASE_URL).toBe(validEnv.DATABASE_URL);
    expect(validated.PORT).toBe(3000);
    expect(validated.UPLOAD_BASE_PATH).toBe('./uploads');
    expect(validated.TEMP_FILES_PATH).toBe('./uploads/temp');
    expect(StorageConfigValues.UPLOAD_BASE_PATH).toBe('./uploads');
  });

  it('parses custom valid PORT integer', () => {
    const validated = validateEnv({ ...validEnv, PORT: '8080' });
    expect(validated.PORT).toBe(8080);
  });

  it('throws aggregated error when required vars or types are invalid', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: 'http://not-postgres',
        PORT: 'not-a-number',
      })
    ).toThrow(/Environment configuration validation failed/);

    try {
      validateEnv({ DATABASE_URL: 'http://not-postgres', PORT: 'abc' });
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toContain('DATABASE_URL');
      expect(msg).toContain('CLOUDINARY_CLOUD_NAME');
      expect(msg).toContain('CLOUDINARY_API_KEY');
      expect(msg).toContain('CLOUDINARY_API_SECRET');
      expect(msg).toContain('PORT');
    }
  });

  it('getRequiredEnv fails fast with explicit variable name', () => {
    expect(() => getRequiredEnv('DATABASE_URL', {})).toThrow(
      /Missing required environment variable: DATABASE_URL/
    );
  });

  it('generates .env.sample and Markdown docs covering every ENV_SCHEMA entry', () => {
    const sample = generateEnvSample();
    const md = generateEnvMarkdown();
    for (const def of ENV_SCHEMA) {
      expect(sample).toContain(`${def.key}=`);
      expect(md).toContain(`\`${def.key}\``);
    }
  });

  describe('loadEnvFile', () => {
    it('loads variables from .env without overwriting existing environment values', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogv-env-test-'));
      const envPath = path.join(tmpDir, '.env');
      fs.writeFileSync(
        envPath,
        [
          '# Comment line',
          `DATABASE_URL="${validEnv.DATABASE_URL}"`,
          `CLOUDINARY_CLOUD_NAME='${validEnv.CLOUDINARY_CLOUD_NAME}'`,
          `export CLOUDINARY_API_KEY=${validEnv.CLOUDINARY_API_KEY} # inline comment`,
          `CLOUDINARY_API_SECRET=${validEnv.CLOUDINARY_API_SECRET}`,
          'PORT=4500',
        ].join('\r\n'),
        'utf8'
      );

      const targetEnv: Record<string, string | undefined> = {
        PORT: '5500',
      };

      try {
        const loadedPath = loadEnvFile(envPath, targetEnv);
        expect(loadedPath).toBe(envPath);
        expect(targetEnv.DATABASE_URL).toBe(validEnv.DATABASE_URL);
        expect(targetEnv.CLOUDINARY_CLOUD_NAME).toBe(validEnv.CLOUDINARY_CLOUD_NAME);
        expect(targetEnv.CLOUDINARY_API_KEY).toBe(validEnv.CLOUDINARY_API_KEY);
        expect(targetEnv.CLOUDINARY_API_SECRET).toBe(validEnv.CLOUDINARY_API_SECRET);
        expect(targetEnv.PORT).toBe('5500');

        const validated = validateEnv(targetEnv);
        expect(validated.PORT).toBe(5500);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('returns undefined when the target .env file does not exist', () => {
      const missingPath = path.join(os.tmpdir(), 'ogv-nonexistent-env-dir', '.env');
      const targetEnv: Record<string, string | undefined> = {};
      expect(loadEnvFile(missingPath, targetEnv)).toBeUndefined();
      expect(targetEnv).toEqual({});
    });
  });
});
