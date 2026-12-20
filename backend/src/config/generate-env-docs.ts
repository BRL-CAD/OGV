import * as fs from 'fs';
import * as path from 'path';
import { generateEnvSample } from './env.validation';

const envSamplePath = path.resolve(__dirname, '..', '..', '.env.sample');
fs.writeFileSync(envSamplePath, generateEnvSample(), 'utf8');
