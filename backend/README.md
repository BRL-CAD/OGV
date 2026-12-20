**OGV Backend**

This is the backend service for the Online Geometry Viewer (OGV) project. It handles file uploads, 3D model conversion using BRL-CAD, and provides REST API endpoints for the frontend application.

## Table of Contents
  - [Install dependencies](#install-dependencies)
  - [Environment variables](#environment-variables)
  - [Database (Prisma + Postgres)](#database-prisma--postgres)
  - [Run the backend](#run-the-backend)
- [API](#api)
- [Development Rules & Guidelines](#development-rules--guidelines)
- [Project setup (existing)](#project-setup)
- [Compile and run the project](#compile-and-run-the-project)

### Install dependencies

```bash
cd backend
yarn install
```

### Environment variables

```bash
cd backend
cp .env.sample .env
```

Required settings are `DATABASE_URL`, `PUBLIC_BASE_URL`, `FRONTEND_ORIGIN`, and `ARCHIVE_ROOT`.
The two public URLs must be HTTP(S) origins without paths. `STORAGE_ROOT` defaults
to `./storage`; `PORT` defaults to 3000. Startup validates configuration through
@nestjs/config. The old per-directory settings are replaced by STORAGE_ROOT.

### Database (Prisma + Postgres)

With Postgres running and `DATABASE_URL` configured:

```bash
cd backend
npx prisma migrate deploy
npx prisma generate
```

### Run the backend

```bash
cd backend
yarn start:dev
```

> 📖 **For complete setup instructions, environment configuration, and database setup, see the [main README](../README.md)**

### Key Features:
- **File Upload & Storage**: Stores models and WebP thumbnails in isolated directories on local disk
- **Geometry Conversion**: Converts CAD files to web-compatible formats using BRL-CAD
- **Database Management**: PostgreSQL database with Prisma ORM
- **API Endpoints**: RESTful API for model management and conversion
- **File Expiration**: Blocks expired downloads and archives expired assets weekly

## Storage and lifecycle

```text
storage/
  tmp/<request-uuid>/       private inputs and processing outputs
  models/<upload-uuid>/
    original.<ext>
    converted.obj
    thumbnail.webp
archive/                   separate ARCHIVE_ROOT mount
  .ogv-archive             operator-provisioned mount marker
  <upload-uuid>/           verified expired model assets
  .incoming/               copies awaiting verification and publication
  .receipts/               verification records for interrupted source deletion
```

The tmp and models directories must share a filesystem. ARCHIVE_ROOT must be outside STORAGE_ROOT and can reside on another disk or an NFS mount. A complete upload directory is
published with one rename after creating its database row with status `processing`.
After publication, a conditional database update changes the status to `active`
and sets createdAt to the activation time so processing does not shorten the
model's lifetime. Normal failures mark processing rows cleanup_pending, remove their files, then mark the rows failed. Failed rows are retained for statistics. If activation committed but its acknowledgement was lost, active files
are preserved. Request completion or failure removes its temp workspace.
Thumbnails are decoded and
re-encoded to WebP, at most 1024 by 1024 pixels. Model format validation uses the
extension allowlist, without MIME validation. Each uploaded file is limited to
20 MiB; upload and conversion endpoints allow 100 requests per 10 minutes per IP.

URL columns contain `/files/<id>/<kind>` routes. API responses prepend
PUBLIC_BASE_URL. File paths are built by the server, never from database URLs
or original user filenames. Range and HEAD requests are supported. File
responses use `nosniff` and `private, no-store`; originals are attachments.

File serving and model lookup return 410 for expired or archived models, including elapsed active timestamps, and 404 for missing rows. The hourly expiration job changes status to `expired`. Every Sunday
at 00:00 UTC, the weekly cleanup job moves folders for expired rows from models/
to ARCHIVE_ROOT/ and marks processing rows older than one hour cleanup_pending before deleting their files and marking them failed.
Conditional status updates prevent cleanup from claiming an upload that has
already become active, and prevent activation after cleanup has claimed it.
The same weekly job removes abandoned temp directories older than one hour,
while retaining workspaces used by live requests. Database rows are retained.
After a successful move, the row changes from `expired` to `archived` and is excluded
from future weekly scans. If the database update fails after a move, the next run
recognizes the existing archive and retries the update. Rows without any published
or archived folder become `failed`. Archive failures are retried on a later weekly run. Archived assets remain on disk
and cannot be downloaded through the API. Repeated runs leave existing archives intact.
A database outage prevents model archiving, while temporary workspace cleanup can still run.
Back up PostgreSQL together with active storage and ARCHIVE_ROOT.

Provision the archive mount and create its `.ogv-archive` marker before enabling
archiving. The application checks this marker and never creates it automatically.
For example, after mounting the archive disk, run `touch /mnt/ogv-archive/.ogv-archive`
and set `ARCHIVE_ROOT=/mnt/ogv-archive`. The database stores relative API paths and requires no changes
when the archive mount location changes. Migrate existing archived folders and
verification receipts together when relocating the archive.

Archiving copies into `.incoming/`, compares file names, counts, sizes, and SHA-256
checksums, then publishes with a rename within the archive filesystem. It verifies
the published archive before deleting the source and marking the row archived.
Verification receipts allow a retry to finish interrupted source deletion.

Conversion limits default to two concurrent gcv processes, twenty queued runs,
five output formats per request, and a five-minute overall request deadline.
Configure `GCV_CONCURRENCY`, `GCV_MAX_QUEUE`, and `CONVERSION_REQUEST_TIMEOUT_MS`.
A full queue returns 503. Disconnects cancel queued work and kill running gcv.
Workspace deletion waits for processing and ZIP writers to finish stopping.
Before accepting multipart data, the backend checks free space with statfs and
returns 507 below `MIN_FREE_DISK_MB` (default 256). Conversion outputs are capped
at `MAX_CONVERSION_OUTPUT_MB` (default 100) and ZIPs at `MAX_CONVERSION_ZIP_MB`
(default 250). prlimit enforces the per-file size limit at the OS level. Outputs are also monitored while gcv runs and checked again on exit.
Capacity checks reserve the minimum free space, each remaining conversion output,
and ZIP capacity for multiple formats. Space is checked again when queued work
starts and before ZIP creation. ZIP output is limited during streaming.
Exceeding either size limit returns 413.

When running outside Docker, install BRL-CAD's `gcv` and Linux `prlimit`
(from `util-linux`) on PATH. The runner uses `prlimit` to enforce output size limits.

Historical Cloudinary records are excluded from local archive processing based on
their original file URL. Their rows remain available for a separate migration decision.

## API

- `GET /` — API identifier.
- `POST /upload/model` — multipart `file`, `thumbnailImage`, `title`, `description`,
  `category`, `license`, `expiresIn`. The server reads the IP from the request.
  `expiresIn` optionally accepts a positive integer duration in hours. The backend
  enforces the policy in `src/config/expiry-policy.ts`. License `unknown` has a
  default and maximum of 1 hour. Every other supported license has a default and
  maximum of 24 hours. Omitted expiry uses the license default. Values above the
  license maximum or invalid durations return 400.
- `POST /converter/upload` — multipart `file` and `outputFormat`; accepts a single
  format or a JSON array. Returns a file or ZIP. The request workspace remains
  until the download finishes, including interrupted downloads.
- `GET /model` — active local models, newest first, with absolute asset URLs.
- `GET /model/:id` — active local model or 404.
- `GET /files/:uploadId/:kind` — `original`, `converted`, or `thumbnail`; access
  requires an active, unexpired local model.

The manual expiration endpoints have been removed. Invalid UUIDs and file kinds
return 400; unavailable assets return 404. Body validation rejects unknown fields.

## Database baseline

The baseline migration creates the existing UploadModel schema without changing
its columns. For a new database, run `yarn prisma migrate deploy`. For a database
which already has this table and matches schema.prisma, first back it up, then mark
the baseline as applied instead of running CREATE TABLE again:

```sh
yarn prisma migrate resolve --applied 20261205000000_baseline
yarn prisma migrate deploy
```

## Deployment

`STORAGE_ROOT` (`/data/storage` in Docker) must be mounted on a persistent volume.
Uploads stored in the container filesystem are lost when the container is replaced
during a rebuild or redeploy. Keep the storage directory private and serve downloads
through the API.

## Verification

```sh
yarn build
yarn test --runInBand
yarn test:e2e --runInBand
```

HTTP tests open temporary localhost ports and use temporary storage roots, real
Sharp image processing, and the installed gcv binary. Fault-injection tests use a
mocked database. To run the PostgreSQL suite, point `TEST_DATABASE_URL` at a
running PostgreSQL test database and run from `backend/`:

```sh
TEST_DATABASE_URL=postgresql://ogv_test:ogv_test@localhost:55434/ogv_test yarn test:e2e --runInBand
```

The PostgreSQL suite skips unless TEST_DATABASE_URL is explicitly set. It creates
and drops only a randomly named test schema, applies the migration twice to verify
idempotency, and tests real row creation and expiration. It never uses the configured
application database implicitly.


## Development Rules & Guidelines

### Code Standards:
- **TypeScript**: Use TypeScript for all services, controllers, and DTOs
- **NestJS Patterns**: Follow NestJS decorators and dependency injection
- **Error Handling**: Use proper HTTP exceptions and status codes
- **Validation**: Use class-validator for DTO validation
- **Naming**: Use camelCase for methods, PascalCase for classes
- **File Organization**: Follow NestJS module structure and naming conventions
- **Environment Variables**: Use proper environment configuration with validation
- **Utilities**: Create reusable utility functions in `/src/utils/`
- **Types**: Define proper TypeScript interfaces and types
- **Constants**: Use constants for magic numbers and strings

### API Design:
- **RESTful**: Follow REST conventions for endpoints
- **Response Format**: Consistent JSON response structure
- **Error Responses**: Standardized error response format
- **Status Codes**: Use appropriate HTTP status codes
- **Documentation**: Document all endpoints and DTOs

### Database Guidelines:
- **Prisma**: Use Prisma for all database operations
- **Migrations**: Create migrations for schema changes
- **Relations**: Define proper model relationships
- **Validation**: Validate data before database operations

### File Handling:
- **Upload Validation**: Validate file types and sizes
- **Storage**: Use StorageProvider for file storage under STORAGE_ROOT
- **Cleanup**: Clean request workspaces and archive expired or abandoned processing assets weekly
- **Security**: Validate and sanitize uploaded files

### NestJS Development Guidelines:
- **Module Structure**: Organize code into logical modules (controllers, services, DTOs)
- **Dependency Injection**: Use constructor injection for services
- **Decorators**: Use appropriate decorators (@Controller, @Service, @Injectable)
- **Guards**: Implement authentication and authorization guards
- **Interceptors**: Use interceptors for logging, transformation, and caching
- **Pipes**: Use pipes for validation and transformation
- **Filters**: Implement exception filters for error handling

### Database Development Guidelines:
- **Prisma Schema**: Keep schema organized and well-documented
- **Migrations**: Create migrations for all schema changes
- **Relations**: Define proper model relationships
- **Queries**: Use Prisma client for all database operations
- **Transactions**: Use transactions for complex operations
- **Indexing**: Add proper database indexes for performance

### API Response Standards:
- **Success Response**: Consistent structure for successful responses
- **Error Response**: Standardized error response format
- **Status Codes**: Use appropriate HTTP status codes
- **Pagination**: Implement pagination for list endpoints
- **Filtering**: Add filtering and sorting capabilities
- **Documentation**: Document all endpoints with Swagger/OpenAPI

#### Example API Response Structure:
```typescript
// Success Response
{
  success: true,
  data: T,
  message?: string,
  meta?: {
    pagination?: PaginationMeta,
    timestamp: string
  }
}

// Error Response
{
  success: false,
  error: string,
  statusCode: number,
  timestamp: string,
  path: string
}
```

#### Example Service Structure:
```typescript
// service.ts
@Injectable()
export class ModelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService
  ) {}

  async getAllUploads(): Promise<ApiResponse<UploadModel[]>> {
    try {
      const models = await this.prisma.uploadModel.findMany({
        where: { status: 'active' },
        orderBy: { createdAt: 'desc' }
      });
      
      return {
        success: true,
        data: models
      };
    } catch (error) {
      return {
        success: false,
        error: 'Failed to fetch models'
      };
    }
  }
}
```

#### Example Controller Structure:
```typescript
// controller.ts
@Controller('model')
export class ModelController {
  constructor(private readonly modelService: ModelService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  async getAllUploads() {
    const result = await this.modelService.getAllUploads();
    
    if (!result.success) {
      throw new HttpException(
        { success: false, error: result.error },
        HttpStatus.INTERNAL_SERVER_ERROR
      );
    }
    
    return result;
  }
}
```

#### Example DTO Structure:
```typescript
// dto.ts
export class CreateModelDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsString()
  @IsIn(['active', 'inactive'])
  status: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expiresIn?: number;
}
```

### Backend Development Workflow:
1. **Create Module**: Start with module structure (controller, service, DTOs)
2. **Define DTOs**: Create Data Transfer Objects with validation
3. **Implement Service**: Add business logic in service layer
4. **Create Controller**: Implement API endpoints in controller
5. **Add Validation**: Use class-validator for input validation
6. **Error Handling**: Implement proper error handling and HTTP exceptions
7. **Documentation**: Document endpoints and add Swagger decorators

### Environment Configuration:
- **Environment Variables**: Use proper environment configuration
- **Validation**: Validate environment variables on startup
- **Secrets**: Never commit secrets to version control
- **Configuration**: Use configuration service

### Utilities Guidelines:
- **Utility Functions**: Create reusable utility functions in `/src/utils/`
- **Pure Functions**: Keep utilities pure (no side effects)
- **TypeScript**: Use proper TypeScript typing for all utilities
- **Documentation**: Document utility functions with JSDoc if the function is too complex
- **Naming**: Use descriptive names for utility functions

### Types Guidelines:
- **Interface Definition**: Define clear interfaces for all data structures
- **Type Exports**: Export types from `/src/types/index.ts`
- **Generic Types**: Use generics for reusable type definitions
- **Union Types**: Use union types for variant data
- **Type Guards**: Create type guard functions for runtime type checking

### Constants Guidelines:
- **Magic Numbers**: Replace magic numbers with named constants
- **String Constants**: Use constants for repeated strings
- **Configuration**: Use constants for configuration values
- **Enums**: Use enums for related constants
- **Export**: Export constants from `/src/constants/index.ts`

## Project setup

```bash
$ yarn install
```

> 📖 **For complete setup instructions, environment configuration, and database setup, see the [main README](../README.md)**

## Compile and run the project

```bash
# development
$ yarn run start

# watch mode
$ yarn run start:dev

# production mode
$ yarn run start:prod
```