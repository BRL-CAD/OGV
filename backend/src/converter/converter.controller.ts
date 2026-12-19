import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Response } from 'express';
import { ConverterService } from './converter.service';
import { ConversionRequestDto } from './dto';
import { stagedMulterOptions } from '../storage/multer.config';
import { WorkspaceInterceptor, WorkspaceRequest } from '../storage/workspace.interceptor';

@Controller('converter')
export class ConverterController {
  constructor(private readonly converterService: ConverterService) {}

  @Post('upload')
  @UseGuards(ThrottlerGuard)
  @UseInterceptors(WorkspaceInterceptor, FileInterceptor('file', stagedMulterOptions(false)))
  async uploadFile(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
    body: ConversionRequestDto,
    @Req() request: WorkspaceRequest,
    @Res() response: Response
  ) {
    if (!file) throw new BadRequestException('A model file is required');
    request.workspaceProcessing = true;
    const result = await this.converterService.convertToMultipleFormats(
      file,
      body.outputFormat,
      request.workspace.path,
      request.conversion
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // Keep the workspace alive until streaming ends, including interrupted downloads.
    await new Promise<void>((resolve, reject) => {
      response.download(result.filePath, result.filename, (error) => {
        if (error && !response.headersSent && !response.destroyed) reject(error);
        else resolve();
      });
    });
  }
}
