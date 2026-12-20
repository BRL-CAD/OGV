import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageConfig } from './storage.config';
import {
  DEFAULT_ENV_FILE_PATH,
  ENV_SCHEMA,
  generateEnvMarkdown,
  generateEnvSample,
  getConfig,
  loadEnvFile,
  resetConfigForTests,
  validateEnv,
} from './env.validation';

describe('Environment validation & documentation generator', () => {
  const validEnv = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5434/ogv',
    CLOUDINARY_CLOUD_NAME: 'demo-cloud',
    CLOUDINARY_API_KEY: 'demo-key',
    CLOUDINARY_API_SECRET: 'demo-secret',
  };

  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    resetConfigForTests();
  });

  afterAll(() => {
    process.env = originalEnv;
    resetConfigForTests();
  });

  it('validates required env vars and populates typed defaults from ENV_SCHEMA', () => {
    const validated = validateEnv(validEnv);
    expect(validated.DATABASE_URL).toBe(validEnv.DATABASE_URL);
    expect(validated.PORT).toBe(3000);
    expect(validated.UPLOAD_BASE_PATH).toBe('./uploads');
    expect(validated.RAW_FILES_PATH).toBe('./uploads/upload-api/raw');
    expect(validated.TEMP_FILES_PATH).toBe('./uploads/temp');
  });

  it('caches validated config in getConfig(), feeds StorageConfig, and resets cleanly', () => {
    process.env.DATABASE_URL = validEnv.DATABASE_URL;
    process.env.PORT = '4100';
    process.env.RAW_FILES_PATH = './custom/raw';
    process.env.UPLOAD_BASE_PATH = './custom/base';

    const first = getConfig();
    process.env.PORT = '9999';
    const second = getConfig();

    expect(second).toBe(first);
    expect(second.PORT).toBe(4100);
    expect(StorageConfig.RAW_FILES_PATH).toBe('./custom/raw');
    expect(StorageConfig.UPLOAD_BASE_PATH).toBe('./custom/base');

    resetConfigForTests();
    const third = getConfig();
    expect(third).not.toBe(first);
    expect(third.PORT).toBe(9999);
  });

  it('treats missing, empty, and whitespace-only optional vars identically using defaults', () => {
    for (const emptyVal of [undefined, '', '   \t  ']) {
      const env: Record<string, unknown> = {
        DATABASE_URL: validEnv.DATABASE_URL,
      };
      if (emptyVal !== undefined) {
        env.PORT = emptyVal;
        env.RAW_FILES_PATH = emptyVal;
        env.TEMP_FILES_PATH = emptyVal;
      }

      const validated = validateEnv(env);
      expect(validated.PORT).toBe(3000);
      expect(validated.RAW_FILES_PATH).toBe('./uploads/upload-api/raw');
      expect(validated.TEMP_FILES_PATH).toBe('./uploads/temp');
    }
  });

  it('rejects missing, empty, and whitespace-only DATABASE_URL', () => {
    for (const badValue of [undefined, '', '   \t  ']) {
      const env: Record<string, unknown> = {};
      if (badValue !== undefined) {
        env.DATABASE_URL = badValue;
      }
      expect(() => validateEnv(env)).toThrow(/DATABASE_URL/);
    }
  });

  it('rejects malformed DATABASE_URL values missing protocol, host, or database name', () => {
    for (const badUrl of [
      'http://localhost:5434/ogv',
      'postgresql://',
      'postgresql://user:password@',
      'postgresql://localhost:5434',
      'postgresql://localhost:5434/',
      'postgresql://localhost:5434/   ',
      'postgres://:5434/ogv',
    ]) {
      expect(() => validateEnv({ DATABASE_URL: badUrl })).toThrow(/DATABASE_URL/);
    }
  });

  it('accepts valid postgres:// and postgresql:// URLs and trims surrounding whitespace', () => {
    const validated = validateEnv({
      DATABASE_URL: '  postgres://user:pass@localhost:5432/mydb?schema=public  ',
    });
    expect(validated.DATABASE_URL).toBe('postgres://user:pass@localhost:5432/mydb?schema=public');
  });

  it('validates PORT bounds and rejects non-integers', () => {
    expect(validateEnv({ DATABASE_URL: validEnv.DATABASE_URL, PORT: '1' }).PORT).toBe(1);
    expect(validateEnv({ DATABASE_URL: validEnv.DATABASE_URL, PORT: '65535' }).PORT).toBe(65535);
    expect(validateEnv({ DATABASE_URL: validEnv.DATABASE_URL, PORT: ' 8080 ' }).PORT).toBe(8080);

    for (const badPort of ['0', '65536', '3000.5', '-1', 'abc']) {
      expect(() => validateEnv({ DATABASE_URL: validEnv.DATABASE_URL, PORT: badPort })).toThrow(
        /PORT/
      );
    }
  });

  it('supports custom storage paths across all StorageConfig keys', () => {
    const validated = validateEnv({
      DATABASE_URL: validEnv.DATABASE_URL,
      UPLOAD_BASE_PATH: '  /data/ogv  ',
      UPLOAD_API_PATH: '/data/ogv/upload',
      RAW_FILES_PATH: '/data/ogv/raw',
      CONVERTED_TO_OBJ_PATH: '/data/ogv/obj',
      THUMBNAIL_PATH: '/data/ogv/thumbs',
      CONVERSION_API_PATH: '/data/ogv/conv',
      CONVERTER_INPUT_PATH: '/data/ogv/in',
      CONVERTER_OUTPUT_PATH: '/data/ogv/out',
      TEMP_FILES_PATH: '/data/ogv/tmp',
    });
    expect(validated.UPLOAD_BASE_PATH).toBe('/data/ogv');
    expect(validated.CONVERTER_INPUT_PATH).toBe('/data/ogv/in');
    expect(validated.CONVERTER_OUTPUT_PATH).toBe('/data/ogv/out');
    expect(validated.TEMP_FILES_PATH).toBe('/data/ogv/tmp');
  });

  describe('Cloudinary all-or-nothing validation', () => {
    it('passes when all three CLOUDINARY_* variables are omitted, empty, or whitespace', () => {
      expect(() => validateEnv({ DATABASE_URL: validEnv.DATABASE_URL })).not.toThrow();
      expect(() =>
        validateEnv({
          DATABASE_URL: validEnv.DATABASE_URL,
          CLOUDINARY_CLOUD_NAME: '',
          CLOUDINARY_API_KEY: '   ',
          CLOUDINARY_API_SECRET: '',
        })
      ).not.toThrow();
    });

    it('passes when all three CLOUDINARY_* variables are provided', () => {
      const validated = validateEnv(validEnv);
      expect(validated.CLOUDINARY_CLOUD_NAME).toBe(validEnv.CLOUDINARY_CLOUD_NAME);
      expect(validated.CLOUDINARY_API_KEY).toBe(validEnv.CLOUDINARY_API_KEY);
      expect(validated.CLOUDINARY_API_SECRET).toBe(validEnv.CLOUDINARY_API_SECRET);
    });

    it('fails when only a subset of CLOUDINARY_* variables is set', () => {
      expect(() =>
        validateEnv({
          DATABASE_URL: validEnv.DATABASE_URL,
          CLOUDINARY_CLOUD_NAME: 'demo-cloud',
        })
      ).toThrow(/CLOUDINARY_API_KEY[\s\S]*CLOUDINARY_API_SECRET/);

      expect(() =>
        validateEnv({
          DATABASE_URL: validEnv.DATABASE_URL,
          CLOUDINARY_CLOUD_NAME: 'demo-cloud',
          CLOUDINARY_API_KEY: '   ',
          CLOUDINARY_API_SECRET: 'demo-secret',
        })
      ).toThrow(/CLOUDINARY_API_KEY/);

      expect(() =>
        validateEnv({
          DATABASE_URL: validEnv.DATABASE_URL,
          CLOUDINARY_API_SECRET: 'demo-secret',
        })
      ).toThrow(/CLOUDINARY_CLOUD_NAME[\s\S]*CLOUDINARY_API_KEY/);
    });
  });

  it('never leaks secret values in thrown validation errors', () => {
    const dbSecret = 'SUPER_SECRET_DB_TOKEN_98765';
    const apiKeySecret = 'SUPER_SECRET_API_KEY_54321';
    const apiSecret = 'SUPER_SECRET_API_SECRET_11223';

    try {
      validateEnv({
        DATABASE_URL: `postgresql://user:${dbSecret}@`,
        CLOUDINARY_CLOUD_NAME: '   ',
        CLOUDINARY_API_KEY: apiKeySecret,
        CLOUDINARY_API_SECRET: apiSecret,
      });
      throw new Error('Expected validateEnv to throw');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('CLOUDINARY_CLOUD_NAME');
      expect(message).not.toContain(dbSecret);
      expect(message).not.toContain(apiKeySecret);
      expect(message).not.toContain(apiSecret);
    }

    try {
      validateEnv({
        DATABASE_URL: `http://user:${dbSecret}@localhost:5434/ogv`,
        CLOUDINARY_API_KEY: apiKeySecret,
        CLOUDINARY_API_SECRET: apiSecret,
        PORT: '0',
      });
      throw new Error('Expected validateEnv to throw');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).not.toContain(dbSecret);
      expect(message).not.toContain(apiKeySecret);
      expect(message).not.toContain(apiSecret);
    }
  });

  it('generates .env.sample matching the committed backend/.env.sample with empty secrets', () => {
    const sample = generateEnvSample();
    const md = generateEnvMarkdown();
    for (const def of ENV_SCHEMA) {
      expect(sample).toContain(`${def.key}=`);
      expect(md).toContain(`\`${def.key}\``);
    }

    expect(sample).toContain('DATABASE_URL=""');
    expect(sample).toContain('CLOUDINARY_CLOUD_NAME=""');
    expect(sample).toContain('CLOUDINARY_API_KEY=""');
    expect(sample).toContain('CLOUDINARY_API_SECRET=""');

    const committedSamplePath = path.resolve(__dirname, '..', '..', '.env.sample');
    const committedSample = fs.readFileSync(committedSamplePath, 'utf8').replace(/\r\n/g, '\n');
    expect(committedSample).toBe(sample);
  });

  describe('loadEnvFile', () => {
    it('resolves DEFAULT_ENV_FILE_PATH deterministically to backend/.env', () => {
      const expectedPath = path.resolve(__dirname, '..', '..', '.env');
      expect(DEFAULT_ENV_FILE_PATH).toBe(expectedPath);
    });

    it('uses dotenv semantics for inline comments, Windows backslashes, and multiline quotes', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogv-env-test-'));
      const envPath = path.join(tmpDir, '.env');
      fs.writeFileSync(
        envPath,
        [
          '# Comment line',
          `DATABASE_URL="${validEnv.DATABASE_URL}"`,
          'PORT=4500#HTTP port',
          'RAW_FILES_PATH="C:\\models\\incoming"',
          'TEMP_FILES_PATH="line1',
          'line2"',
        ].join('\r\n'),
        'utf8'
      );

      const targetEnv: Record<string, string | undefined> = {};

      try {
        const loadedPath = loadEnvFile(envPath, targetEnv);
        expect(loadedPath).toBe(envPath);
        expect(targetEnv.DATABASE_URL).toBe(validEnv.DATABASE_URL);
        expect(targetEnv.PORT).toBe('4500');
        expect(targetEnv.RAW_FILES_PATH).toBe('C:\\models\\incoming');
        expect(targetEnv.TEMP_FILES_PATH).toBe('line1\nline2');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('gives real environment variables precedence over values from .env', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogv-env-precedence-'));
      const envPath = path.join(tmpDir, '.env');
      fs.writeFileSync(
        envPath,
        [`DATABASE_URL="${validEnv.DATABASE_URL}"`, 'PORT=4500', 'RAW_FILES_PATH=./from-file'].join(
          '\n'
        ),
        'utf8'
      );

      const targetEnv: Record<string, string | undefined> = {
        PORT: '5500',
      };

      try {
        loadEnvFile(envPath, targetEnv);
        expect(targetEnv.PORT).toBe('5500');
        expect(targetEnv.RAW_FILES_PATH).toBe('./from-file');

        const validated = validateEnv(targetEnv);
        expect(validated.PORT).toBe(5500);
        expect(validated.RAW_FILES_PATH).toBe('./from-file');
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
