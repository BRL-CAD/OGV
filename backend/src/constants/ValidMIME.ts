import * as fs from 'fs';
import { InputFormats, ValidImageFormats } from './formats';

const GENERIC_BINARY_MIME = 'application/octet-stream';
const GENERIC_TEXT_MIME = 'text/plain';

/**
 * Browsers and OS file pickers frequently report generic MIME types
 * (especially application/octet-stream or text/plain) for 3D CAD assets.
 * Keep per-format canonical MIMEs alongside accepted browser fallbacks so
 * legitimate CAD uploads succeed while unrelated active content is blocked.
 */
export const ValidModelMimeTypes: Record<string, readonly string[]> = {
  obj: ['model/obj', GENERIC_TEXT_MIME, GENERIC_BINARY_MIME],
  stl: [
    'model/stl',
    'application/sla',
    'application/vnd.ms-pki.stl',
    'model/x.stl-ascii',
    'model/x.stl-binary',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  ply: ['model/ply', 'application/ply', GENERIC_TEXT_MIME, GENERIC_BINARY_MIME],
  vrml: ['model/vrml', 'x-world/x-vrml', GENERIC_TEXT_MIME, GENERIC_BINARY_MIME],
  '3mf': [
    'model/3mf',
    'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
    'application/vnd.ms-3mfdocument',
    'model/vnd.assetimport',
    'application/zip',
    'application/x-zip-compressed',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  asc: [GENERIC_TEXT_MIME, 'model/vnd.brlcad+asc', 'application/pgp-keys', GENERIC_BINARY_MIME],
  x: ['model/x', 'model/vnd.assetimport', GENERIC_TEXT_MIME, GENERIC_BINARY_MIME],
  x3d: [
    'model/x3d+xml',
    'model/vnd.assetimport',
    'application/xml',
    'text/xml',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  '3ds': [
    'image/x-3ds',
    'application/x-3ds',
    'model/vnd.assetimport',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  dae: [
    'model/vnd.collada+xml',
    'model/vnd.assetimport',
    'application/xml',
    'text/xml',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  fbx: [
    'application/x-fbx',
    'model/fbx',
    'model/vnd.assetimport',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  json: [
    'application/json',
    'text/json',
    'model/vnd.assetimport',
    GENERIC_TEXT_MIME,
    GENERIC_BINARY_MIME,
  ],
  assbin: ['model/vnd.assetimport', GENERIC_BINARY_MIME, GENERIC_TEXT_MIME],
  g: ['model/vnd.brlcad+binary', 'application/x-brlcad', GENERIC_TEXT_MIME, GENERIC_BINARY_MIME],
};

export const ValidImageMimeTypes: Record<string, readonly string[]> = {
  jpg: ['image/jpeg', 'image/jpg'],
  jpeg: ['image/jpeg', 'image/jpg'],
  png: ['image/png'],
  gif: ['image/gif'],
  bmp: ['image/bmp', 'image/x-ms-bmp'],
  tiff: ['image/tiff'],
  ico: ['image/x-icon', 'image/vnd.microsoft.icon'],
  webp: ['image/webp'],
};

export const MIME_Types: Record<string, string> = Object.fromEntries(
  Object.entries(ValidModelMimeTypes).map(([ext, mimes]) => [ext, mimes[0]])
);

export interface FileValidationInput {
  originalname: string;
  mimetype?: string;
  buffer?: Buffer;
  path?: string;
}

export interface FileValidationResult {
  valid: boolean;
  extension: string;
  category?: 'model' | 'image';
  reason?: string;
}

export function extractFileExtension(filename: string): string {
  const parts = filename.split('.');
  if (parts.length < 2) {
    return '';
  }
  return (parts.pop() || '').toLowerCase();
}

export function normalizeMimeType(mimeType?: string): string {
  if (!mimeType) {
    return '';
  }
  return mimeType.split(';')[0].trim().toLowerCase();
}

export function isValidModelMimeType(ext: string, mimeType?: string): boolean {
  if (!InputFormats.includes(ext)) {
    return false;
  }
  const normalized = normalizeMimeType(mimeType);
  if (!normalized) {
    return true;
  }
  const allowed = ValidModelMimeTypes[ext] || [];
  return allowed.includes(normalized);
}

export function isValidImageMimeType(ext: string, mimeType?: string): boolean {
  if (!ValidImageFormats.includes(ext)) {
    return false;
  }
  const normalized = normalizeMimeType(mimeType);
  if (!normalized) {
    return false;
  }
  const allowed = ValidImageMimeTypes[ext] || [];
  return allowed.includes(normalized);
}

function readHeaderBytes(file: FileValidationInput, maxBytes = 512): Buffer | null {
  if (file.buffer && file.buffer.length > 0) {
    return file.buffer.subarray(0, maxBytes);
  }
  if (file.path && fs.existsSync(file.path)) {
    const fd = fs.openSync(file.path, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  }
  return null;
}

function matchesHeaderBytes(buf: Buffer, expected: readonly number[], offset = 0): boolean {
  if (buf.length < offset + expected.length) {
    return false;
  }
  return expected.every((byte, idx) => buf[offset + idx] === byte);
}

function isValidBrlcadHeader(header: Buffer): boolean {
  const isV5 =
    header.length >= 8 &&
    header[0] === 0x76 &&
    header[7] === 0x35 &&
    (header[1] & 0x03) === 0x01 &&
    (header[1] & 0xe0) === 0x00 &&
    (header[2] & 0xe7) === 0x00 &&
    (header[3] & 0xe7) === 0x00 &&
    header[4] === 0x00 &&
    header[5] === 0x00 &&
    header[6] === 0x01;
  const isV4 = header.length >= 4 && header[0] === 0x49 && header[2] === 0x76 && header[3] === 0x34;
  return isV5 || isV4;
}

function decodeUtf16Be(buf: Buffer): string {
  const evenLen = buf.length - (buf.length % 2);
  const copy = Buffer.from(buf.subarray(0, evenLen));
  copy.swap16();
  return copy.toString('utf16le');
}

function decodeUtf16Le(buf: Buffer): string {
  const evenLen = buf.length - (buf.length % 2);
  return buf.subarray(0, evenLen).toString('utf16le');
}

function decodeHeaderText(header: Buffer): string {
  if (matchesHeaderBytes(header, [0xef, 0xbb, 0xbf])) {
    return header.subarray(3).toString('utf8');
  }
  if (matchesHeaderBytes(header, [0xff, 0xfe])) {
    return decodeUtf16Le(header.subarray(2));
  }
  if (matchesHeaderBytes(header, [0xfe, 0xff])) {
    return decodeUtf16Be(header.subarray(2));
  }
  if (header.length >= 4 && header[0] === 0x3c && header[1] === 0x00 && header[3] === 0x00) {
    return decodeUtf16Le(header);
  }
  if (header.length >= 4 && header[0] === 0x00 && header[1] === 0x3c && header[2] === 0x00) {
    return decodeUtf16Be(header);
  }
  const text = header.toString('utf8');
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function findDoctypeEnd(rest: string): number {
  let quote: '"' | "'" | null = null;
  let bracketDepth = 0;

  for (let i = 9; i < rest.length; i++) {
    const ch = rest[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (bracketDepth > 0 && rest.startsWith('<!--', i)) {
      const commentEnd = rest.indexOf('-->', i + 4);
      if (commentEnd === -1) return -1;
      i = commentEnd + 2;
    } else if (bracketDepth > 0 && rest.startsWith('<?', i)) {
      const piEnd = rest.indexOf('?>', i + 2);
      if (piEnd === -1) return -1;
      i = piEnd + 1;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === '>' && bracketDepth === 0) {
      return i + 1;
    }
  }

  return -1;
}

function stripXmlProlog(text: string): string {
  let rest = text.trimStart();
  while (true) {
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end === -1) break;
      rest = rest.slice(end + 3).trimStart();
    } else if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end === -1) break;
      rest = rest.slice(end + 2).trimStart();
    } else if (rest.startsWith('<!doctype')) {
      const end = findDoctypeEnd(rest);
      if (end === -1) break;
      rest = rest.slice(end).trimStart();
    } else {
      break;
    }
  }
  return rest;
}

function isDisallowedModelPayload(
  header: Buffer,
  decodedTrimmed: string,
  allowZipContainer: boolean
): boolean {
  if (matchesHeaderBytes(header, [0x7f, 0x45, 0x4c, 0x46])) {
    return true;
  }
  if (!allowZipContainer && matchesHeaderBytes(header, [0x50, 0x4b, 0x03, 0x04])) {
    return true;
  }
  if (
    matchesHeaderBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    matchesHeaderBytes(header, [0xff, 0xd8, 0xff]) ||
    header.toString('ascii', 0, 6) === 'GIF87a' ||
    header.toString('ascii', 0, 6) === 'GIF89a'
  ) {
    return true;
  }

  const lower = decodedTrimmed.toLowerCase();
  return (
    decodedTrimmed.startsWith('%PDF-') ||
    decodedTrimmed.startsWith('#!') ||
    lower.startsWith('<?php') ||
    lower.startsWith('<!doctype html') ||
    lower.startsWith('<html') ||
    lower.startsWith('<script')
  );
}

export function hasValidContentSignature(ext: string, header: Buffer | null): boolean {
  if (!header) {
    return true;
  }
  if (header.length === 0) {
    return false;
  }

  const trimmedText = decodeHeaderText(header).trimStart();
  const isImage = ValidImageFormats.includes(ext);
  if (!isImage && isDisallowedModelPayload(header, trimmedText, ext === '3mf')) {
    return false;
  }

  const lowerText = trimmedText.toLowerCase();

  switch (ext) {
    case '3mf':
      return matchesHeaderBytes(header, [0x50, 0x4b, 0x03, 0x04]);
    case 'dae':
      return stripXmlProlog(lowerText).startsWith('<collada');
    case 'x3d':
      return (
        stripXmlProlog(lowerText).startsWith('<x3d') ||
        lowerText.startsWith('#vrml') ||
        lowerText.startsWith('#x3d')
      );
    case 'json':
      return trimmedText.startsWith('{') || trimmedText.startsWith('[');
    case 'ply':
      return /^ply(?:\r?\n|\s|$)/i.test(trimmedText);
    case 'vrml':
      return lowerText.startsWith('#vrml');
    case 'x':
      return header.toString('ascii', 0, 4) === 'xof ';
    case '3ds':
      return matchesHeaderBytes(header, [0x4d, 0x4d]);
    case 'fbx':
      return (
        header.toString('ascii', 0, 18) === 'Kaydara FBX Binary' ||
        lowerText.startsWith(';') ||
        lowerText.startsWith('fbxheaderextension')
      );
    case 'assbin':
      return header.toString('ascii', 0, 19) === 'ASSIMP.binary-dump.';
    case 'asc':
      return !trimmedText.startsWith('-----BEGIN PGP') && !header.includes(0x00);
    case 'g':
      return isValidBrlcadHeader(header);
    case 'png':
      return matchesHeaderBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg':
    case 'jpeg':
      return matchesHeaderBytes(header, [0xff, 0xd8, 0xff]);
    case 'gif':
      return (
        header.toString('ascii', 0, 6) === 'GIF87a' || header.toString('ascii', 0, 6) === 'GIF89a'
      );
    case 'bmp':
      return header.toString('ascii', 0, 2) === 'BM';
    case 'webp':
      return (
        header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
      );
    case 'tiff':
      return (
        matchesHeaderBytes(header, [0x49, 0x49, 0x2a, 0x00]) ||
        matchesHeaderBytes(header, [0x4d, 0x4d, 0x00, 0x2a])
      );
    case 'ico':
      return matchesHeaderBytes(header, [0x00, 0x00, 0x01, 0x00]);
    default:
      return true;
  }
}

export function validateUploadedFile(
  file: FileValidationInput,
  options: { allowImages?: boolean; verifyContent?: boolean } = {}
): FileValidationResult {
  const { allowImages = false, verifyContent = false } = options;
  const ext = extractFileExtension(file.originalname || '');

  if (InputFormats.includes(ext)) {
    if (!isValidModelMimeType(ext, file.mimetype)) {
      return {
        valid: false,
        extension: ext,
        reason: `Unsupported MIME type '${file.mimetype || 'unknown'}' for .${ext} model file`,
      };
    }
    const maxHeaderBytes = ext === 'dae' || ext === 'x3d' ? 65536 : 512;
    if (verifyContent && !hasValidContentSignature(ext, readHeaderBytes(file, maxHeaderBytes))) {
      return {
        valid: false,
        extension: ext,
        reason: `File signature does not match .${ext} model format`,
      };
    }
    return { valid: true, extension: ext, category: 'model' };
  }

  if (allowImages && ValidImageFormats.includes(ext)) {
    if (!isValidImageMimeType(ext, file.mimetype)) {
      return {
        valid: false,
        extension: ext,
        reason: `Unsupported MIME type '${file.mimetype || 'unknown'}' for .${ext} image file`,
      };
    }
    if (verifyContent && !hasValidContentSignature(ext, readHeaderBytes(file))) {
      return {
        valid: false,
        extension: ext,
        reason: `File signature does not match .${ext} image format`,
      };
    }
    return { valid: true, extension: ext, category: 'image' };
  }

  return {
    valid: false,
    extension: ext,
    reason: `Unsupported file extension '.${ext || 'none'}'`,
  };
}
