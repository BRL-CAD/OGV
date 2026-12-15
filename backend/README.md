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

Required settings are `DATABASE_URL`, `PUBLIC_BASE_URL`, and `FRONTEND_ORIGIN`.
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
  archived/<upload-uuid>/   expired model assets retained by the weekly job
```

The tmp, models, and archived directories must share a filesystem. A complete upload directory is
published with one rename after creating its database row with status `processing`.
After publication, a conditional database update changes the status to `active`
and sets createdAt to the activation time so processing does not shorten the
model's lifetime. Normal failures mark processing rows expired and remove their
files. If activation committed but its acknowledgement was lost, active files
are preserved. Request completion or failure removes its temp workspace.
Thumbnails are decoded and
re-encoded to WebP, at most 1024 by 1024 pixels. Model format validation uses the
extension allowlist, without MIME validation. Each uploaded file is limited to
20 MiB; upload and conversion endpoints allow 100 requests per 10 minutes per IP.

URL columns contain `/files/<id>/<kind>` routes. API responses prepend
PUBLIC_BASE_URL. File paths are built by the server, never from database URLs
or original user filenames. Range and HEAD requests are supported. File
responses use `nosniff` and `private, no-store`; originals are attachments.

File serving and model lookup reject inactive models and elapsed expiry timestamps
immediately. The hourly expiration job changes status to `expired`. Every Sunday
at 00:00 UTC, the weekly cleanup job moves folders for expired rows from models/
to archived/ and marks processing rows older than one hour expired before archiving their files.
Conditional status updates prevent cleanup from claiming an upload that has
already become active, and prevent activation after cleanup has claimed it.
The same weekly job removes abandoned temp directories older than one hour,
while retaining workspaces used by live requests. Database rows are retained.
After a successful move, the row changes from `expired` to `archived` and is excluded
from future weekly scans. If the database update fails after a move, the next run
recognizes the existing archive and retries the update. Rows without any published
or archived folder remain `expired`. Archive failures are retried on a later weekly run. Archived assets remain on disk
and cannot be downloaded through the API. Repeated runs leave existing archives intact.
A database outage prevents model archiving, while temporary workspace cleanup can still run.
Back up PostgreSQL together with the models and archived directories.

## API

- `GET /` — API identifier.
- `POST /upload/model` — multipart `file`, `thumbnailImage`, `title`, `description`,
  `category`, `license`, `expiresIn`. The server reads the IP from the request.
  `expiresIn` accepts a positive integer duration in hours.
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

See ../compose.yaml for a PostgreSQL service and a backend with a named storage
volume mounted at /data/storage. Supply a database password and the public backend
and frontend origins in the shell or Compose env file. Do not mount the storage
root as a public static directory: every download must pass through FilesController.

```sh
POSTGRES_PASSWORD=change-me PUBLIC_BASE_URL=http://localhost:3000 FRONTEND_ORIGIN=http://localhost:3001 docker compose -f ../compose.yaml up --build -d
```

The existing Docker base image and BRL-CAD release are preserved. The image builds
for Linux x86_64, matching the bundled BRL-CAD binary. Files persist in the named
volume when containers are recreated; removing that volume deletes stored data.

## Verification

```sh
yarn build
yarn test --runInBand
yarn test:e2e --runInBand
```

HTTP tests open temporary localhost ports and use temporary storage roots, real
Sharp image processing, and the installed gcv binary. Fault-injection tests use a
mocked database. To run the PostgreSQL suite with Docker Compose:

```sh
# From the repository root:
docker compose -p ogv-storage-tests -f compose.test.yaml up -d --wait
cd backend
TEST_DATABASE_URL=postgresql://ogv_test:ogv_test@localhost:55434/ogv_test yarn test:e2e --runInBand
# When finished, from the repository root:
docker compose -p ogv-storage-tests -f compose.test.yaml down
```

The PostgreSQL suite skips unless TEST_DATABASE_URL is explicitly set. It creates
and drops only a randomly named test schema, applies the migration twice to verify
idempotency, and tests real row creation and expiration. It never uses the configured
application database implicitly. The Compose test service uses temporary storage;
its database disappears when the test container is removed.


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

  @IsInt()
  @Min(1)
  @Max(365)
  expiresIn: number;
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