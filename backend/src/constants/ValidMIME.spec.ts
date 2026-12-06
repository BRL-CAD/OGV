import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  extractFileExtension,
  hasValidContentSignature,
  isValidImageMimeType,
  isValidModelMimeType,
  normalizeMimeType,
  ValidModelMimeTypes,
  validateUploadedFile,
} from './ValidMIME';
import { InputFormats } from './formats';
import { multerConfig as converterMulterConfig } from '../converter/config/multer.config';
import { multerConfig as uploadMulterConfig } from '../upload/config/multer.config';

const REPRESENTATIVE_SAMPLES: Record<string, Buffer> = {
  obj: Buffer.from('# cube\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'),
  stl: Buffer.concat([
    Buffer.from('BRL-CAD binary STL header'.padEnd(80, '\0')),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
  ]),
  ply: Buffer.from('ply\nformat ascii 1.0\nelement vertex 3\nend_header\n'),
  vrml: Buffer.from('#VRML V2.0 utf8\nShape { geometry Box {} }\n'),
  '3mf': Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
  asc: Buffer.from('title {Untitled BRL-CAD Database}\nunits mm\n'),
  x: Buffer.from('xof 0302txt 0032\nHeader { 1; 0; 1; }\n'),
  x3d: Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<X3D profile="Interchange"/>\n'),
  '3ds': Buffer.from([0x4d, 0x4d, 0x10, 0x00, 0x00, 0x00, 0x02, 0x00]),
  dae: Buffer.from('<?xml version="1.0" encoding="utf-8"?>\n<COLLADA version="1.4.1"/>\n'),
  fbx: Buffer.from('Kaydara FBX Binary  \x00\x1a\x00'),
  json: Buffer.from('{"meshes": [], "vertices": []}'),
  assbin: Buffer.from('ASSIMP.binary-dump.\x00\x01\x00\x00\x00'),
  g: Buffer.from([0x76, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01, 0x35]),
};

describe('ValidMIME validation', () => {
  it('defines MIME mappings for every supported InputFormat without duplicates', () => {
    expect(new Set(InputFormats).size).toBe(InputFormats.length);
    expect(Object.keys(REPRESENTATIVE_SAMPLES).sort()).toEqual([...InputFormats].sort());
    for (const fmt of InputFormats) {
      expect(ValidModelMimeTypes[fmt]).toBeDefined();
      expect(ValidModelMimeTypes[fmt].length).toBeGreaterThan(0);
    }
  });

  it('normalizes MIME parameters and case', () => {
    expect(normalizeMimeType('Text/Plain; charset=utf-8')).toBe('text/plain');
    expect(normalizeMimeType(' APPLICATION/OCTET-STREAM ')).toBe('application/octet-stream');
    expect(normalizeMimeType(undefined)).toBe('');
  });

  it('accepts representative valid payloads for all 14 supported 3D formats when MIME metadata is missing', () => {
    for (const fmt of InputFormats) {
      const sample = REPRESENTATIVE_SAMPLES[fmt];
      for (const missingMime of ['', undefined]) {
        const result = validateUploadedFile(
          {
            originalname: `sample.${fmt}`,
            mimetype: missingMime,
            buffer: sample,
          },
          { allowImages: false, verifyContent: true }
        );
        expect({ fmt, missingMime, valid: result.valid, reason: result.reason }).toEqual({
          fmt,
          missingMime,
          valid: true,
          reason: undefined,
        });
      }
    }
  });

  it('accepts uppercase extensions, BOM-prefixed XML/JSON, ASCII STL, and ASCII FBX samples', () => {
    expect(
      validateUploadedFile(
        {
          originalname: 'BRACKET.STL',
          mimetype: '',
          buffer: Buffer.from('solid bracket\nendsolid bracket\n'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'SCENE.FBX',
          mimetype: 'text/plain',
          buffer: Buffer.from('; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n}\n'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'mesh.dae',
          mimetype: undefined,
          buffer: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<COLLADA/>')]),
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'points.asc',
          mimetype: 'application/pgp-keys',
          buffer: REPRESENTATIVE_SAMPLES.asc,
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);
  });

  it('accepts platform 3MF MIME alias and legal XML prologs before DAE/X3D root tags', () => {
    expect(isValidModelMimeType('3mf', 'application/vnd.ms-3mfdocument')).toBe(true);
    expect(
      validateUploadedFile(
        {
          originalname: 'bracket.3mf',
          mimetype: 'application/vnd.ms-3mfdocument',
          buffer: REPRESENTATIVE_SAMPLES['3mf'],
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'model.dae',
          mimetype: 'model/vnd.collada+xml',
          buffer: Buffer.from('<!-- exported model -->\n<COLLADA version="1.4.1"/>'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'scene.x3d',
          mimetype: 'model/x3d+xml',
          buffer: Buffer.from(
            '<?xml version="1.0" encoding="UTF-8"?>\n<!-- exported model -->\n<!DOCTYPE X3D>\n<X3D profile="Interchange"/>'
          ),
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'spoof.dae',
          mimetype: 'application/xml',
          buffer: Buffer.from('<?xml version="1.0"?>\n<!-- comment -->\n<svg/>'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);
  });

  it('accepts canonical and common browser fallback MIMEs for 3D formats', () => {
    expect(isValidModelMimeType('obj', 'model/obj')).toBe(true);
    expect(isValidModelMimeType('obj', 'text/plain')).toBe(true);
    expect(isValidModelMimeType('stl', 'application/sla')).toBe(true);
    expect(isValidModelMimeType('stl', 'application/octet-stream')).toBe(true);
    expect(isValidModelMimeType('dae', 'application/xml')).toBe(true);
    expect(isValidModelMimeType('3mf', 'application/zip')).toBe(true);
    expect(isValidModelMimeType('g', 'model/vnd.brlcad+binary')).toBe(true);
    expect(isValidModelMimeType('asc', 'model/vnd.brlcad+asc')).toBe(true);
    expect(isValidModelMimeType('dae', 'model/vnd.assetimport')).toBe(true);
    expect(isValidModelMimeType('g', '')).toBe(true);
  });

  it('rejects unrelated active/non-CAD MIMEs and spoofed content headers', () => {
    expect(isValidModelMimeType('stl', 'text/html')).toBe(false);
    expect(isValidModelMimeType('obj', 'application/pdf')).toBe(false);
    expect(isValidModelMimeType('fbx', 'application/x-msdownload')).toBe(false);
    expect(isValidModelMimeType('exe', 'application/octet-stream')).toBe(false);

    expect(
      validateUploadedFile(
        {
          originalname: 'script.obj',
          mimetype: '',
          buffer: Buffer.from('#!/bin/sh\nid\n'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);

    expect(
      validateUploadedFile(
        {
          originalname: 'page.stl',
          mimetype: undefined,
          buffer: Buffer.from('<html><script>alert(1)</script></html>'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);

    expect(
      validateUploadedFile(
        {
          originalname: 'binary.g',
          mimetype: '',
          buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);

    expect(
      validateUploadedFile(
        {
          originalname: 'key.asc',
          mimetype: 'application/pgp-keys',
          buffer: Buffer.from('-----BEGIN PGP PUBLIC KEY BLOCK-----\n'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);

    expect(hasValidContentSignature('ply', Buffer.from('not a ply header'))).toBe(false);
    expect(hasValidContentSignature('vrml', Buffer.from('not vrml'))).toBe(false);
    expect(hasValidContentSignature('x', Buffer.from('invalid x header'))).toBe(false);
    expect(hasValidContentSignature('3ds', Buffer.from('invalid 3ds'))).toBe(false);
    expect(hasValidContentSignature('json', Buffer.from('<html>bad</html>'))).toBe(false);
    expect(hasValidContentSignature('assbin', Buffer.from('not an assbin file'))).toBe(false);
    expect(hasValidContentSignature('fbx', Buffer.from('not an fbx file'))).toBe(false);
    expect(hasValidContentSignature('g', Buffer.from('not a brlcad database'))).toBe(false);
    expect(
      hasValidContentSignature('g', Buffer.from([0x49, 0x01, 0x76, 0x34, 0x00, 0x00, 0x00, 0x00]))
    ).toBe(true);
    expect(hasValidContentSignature('asc', Buffer.from('title\x00binary'))).toBe(false);
  });

  it('validates thumbnail image MIME types and signatures', () => {
    expect(isValidImageMimeType('png', 'image/png')).toBe(true);
    expect(isValidImageMimeType('png', 'application/octet-stream')).toBe(false);
    expect(isValidImageMimeType('png', '')).toBe(false);

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(
      validateUploadedFile(
        {
          originalname: 'thumb.png',
          mimetype: 'image/png',
          buffer: pngHeader,
        },
        { allowImages: true, verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'thumb.png',
          mimetype: 'image/png',
          buffer: Buffer.from('<html>not a png</html>'),
        },
        { allowImages: true, verifyContent: true }
      ).valid
    ).toBe(false);
  });

  it('verifies content signatures from disk paths for container and XML/JSON CAD files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogv-mime-'));
    try {
      const valid3mf = path.join(tmpDir, 'part.3mf');
      fs.writeFileSync(valid3mf, REPRESENTATIVE_SAMPLES['3mf']);
      expect(
        validateUploadedFile(
          {
            originalname: 'part.3mf',
            mimetype: '',
            path: valid3mf,
          },
          { verifyContent: true }
        ).valid
      ).toBe(true);

      const spoofed3mf = path.join(tmpDir, 'fake.3mf');
      fs.writeFileSync(spoofed3mf, Buffer.from('#!/bin/sh\necho bad'));
      expect(
        validateUploadedFile(
          {
            originalname: 'fake.3mf',
            mimetype: 'application/octet-stream',
            path: spoofed3mf,
          },
          { verifyContent: true }
        ).valid
      ).toBe(false);

      expect(hasValidContentSignature('dae', REPRESENTATIVE_SAMPLES.dae)).toBe(true);
      expect(hasValidContentSignature('json', REPRESENTATIVE_SAMPLES.json)).toBe(true);
      expect(extractFileExtension('README')).toBe('');

      const longComment = 'a'.repeat(700);
      const longPrologDae = path.join(tmpDir, 'long-prolog.dae');
      fs.writeFileSync(
        longPrologDae,
        `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${longComment} -->\n<COLLADA version="1.4.1"/>\n`
      );
      expect(
        validateUploadedFile(
          {
            originalname: 'long-prolog.dae',
            mimetype: 'model/vnd.collada+xml',
            path: longPrologDae,
          },
          { verifyContent: true }
        ).valid
      ).toBe(true);

      const doctypeSubsetX3d = path.join(tmpDir, 'subset.x3d');
      fs.writeFileSync(
        doctypeSubsetX3d,
        '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE X3D [<!ENTITY exporter "OGV>]">\n<!-- ]> inside subset -->\n]>\n<X3D profile="Interchange"/>\n'
      );
      expect(
        validateUploadedFile(
          {
            originalname: 'subset.x3d',
            mimetype: 'model/x3d+xml',
            path: doctypeSubsetX3d,
          },
          { verifyContent: true }
        ).valid
      ).toBe(true);

      const utf16Xml = '<?xml version="1.0" encoding="UTF-16"?>\n<X3D profile="Interchange"/>\n';
      const utf16LePath = path.join(tmpDir, 'scene-le.x3d');
      fs.writeFileSync(
        utf16LePath,
        Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16Xml, 'utf16le')])
      );
      expect(
        validateUploadedFile(
          {
            originalname: 'scene-le.x3d',
            mimetype: 'model/x3d+xml',
            path: utf16LePath,
          },
          { verifyContent: true }
        ).valid
      ).toBe(true);

      const utf16BePayload = Buffer.from(
        '<?xml version="1.0" encoding="UTF-16BE"?>\n<COLLADA version="1.4.1"/>\n',
        'utf16le'
      );
      utf16BePayload.swap16();
      const utf16BePath = path.join(tmpDir, 'model-be.dae');
      fs.writeFileSync(utf16BePath, Buffer.concat([Buffer.from([0xfe, 0xff]), utf16BePayload]));
      expect(
        validateUploadedFile(
          {
            originalname: 'model-be.dae',
            mimetype: 'model/vnd.collada+xml',
            path: utf16BePath,
          },
          { verifyContent: true }
        ).valid
      ).toBe(true);

      const bomlessUtf16Le = Buffer.from('<?xml version="1.0"?>\n<COLLADA/>', 'utf16le');
      expect(hasValidContentSignature('dae', bomlessUtf16Le)).toBe(true);

      const spoofedUtf16Html = Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from('<html><script>alert(1)</script></html>', 'utf16le'),
      ]);
      expect(
        validateUploadedFile(
          {
            originalname: 'spoof-utf16.dae',
            mimetype: 'application/xml',
            buffer: spoofedUtf16Html,
          },
          { verifyContent: true }
        ).valid
      ).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('wiring in upload and converter multer fileFilter accepts missing and Busboy text/plain MIMEs while verifyContent blocks spoofed payloads', () => {
    const mockReq = {} as unknown as Request;

    for (const fmt of InputFormats) {
      for (const fallbackMime of ['', 'text/plain']) {
        const cb = jest.fn();
        uploadMulterConfig.fileFilter(
          mockReq,
          { originalname: `asset.${fmt}`, mimetype: fallbackMime } as Express.Multer.File,
          cb
        );
        expect(cb).toHaveBeenCalledWith(null, true);

        const converterCb = jest.fn();
        converterMulterConfig.fileFilter(
          mockReq,
          { originalname: `asset.${fmt}`, mimetype: fallbackMime } as Express.Multer.File,
          converterCb
        );
        expect(converterCb).toHaveBeenCalledWith(null, true);
      }
    }

    expect(
      validateUploadedFile(
        {
          originalname: 'part.3mf',
          mimetype: 'text/plain',
          buffer: REPRESENTATIVE_SAMPLES['3mf'],
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'model.dae',
          mimetype: 'text/plain',
          buffer: REPRESENTATIVE_SAMPLES.dae,
        },
        { verifyContent: true }
      ).valid
    ).toBe(true);

    expect(
      validateUploadedFile(
        {
          originalname: 'spoof.3mf',
          mimetype: 'text/plain',
          buffer: Buffer.from('<html><script>alert(1)</script></html>'),
        },
        { verifyContent: true }
      ).valid
    ).toBe(false);

    const rejectedModelCb = jest.fn();
    converterMulterConfig.fileFilter(
      mockReq,
      { originalname: 'asset.stl', mimetype: 'text/html' } as Express.Multer.File,
      rejectedModelCb
    );
    expect(rejectedModelCb).toHaveBeenCalledWith(null, false);

    const rejectedThumbCb = jest.fn();
    uploadMulterConfig.fileFilter(
      mockReq,
      { originalname: 'thumb.png', mimetype: 'application/octet-stream' } as Express.Multer.File,
      rejectedThumbCb
    );
    expect(rejectedThumbCb).toHaveBeenCalledWith(null, false);

    const rejectedTextThumbCb = jest.fn();
    uploadMulterConfig.fileFilter(
      mockReq,
      { originalname: 'thumb.png', mimetype: 'text/plain' } as Express.Multer.File,
      rejectedTextThumbCb
    );
    expect(rejectedTextThumbCb).toHaveBeenCalledWith(null, false);
  });
});
