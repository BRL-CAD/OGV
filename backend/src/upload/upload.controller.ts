import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { UploadService } from './upload.service';
import { UploadRequestDto } from './dto/UploadRequest.dto';
import { stagedMulterOptions } from '../storage/multer.config';
import { WorkspaceInterceptor, WorkspaceRequest } from '../storage/workspace.interceptor';

@Controller('upload')
export class UploadController {
  constructor(private readonly uploadService: UploadService) {}

  @Post('model')
  @UseGuards(ThrottlerGuard)
  @UseInterceptors(
    WorkspaceInterceptor,
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'thumbnailImage', maxCount: 1 },
      ],
      stagedMulterOptions(true)
    )
  )
  async uploadModel(
    @UploadedFiles()
    files: { file?: Express.Multer.File[]; thumbnailImage?: Express.Multer.File[] } | undefined,
    @Body() body: UploadRequestDto,
    @Req() request: WorkspaceRequest
  ) {
    const file = files?.file?.[0];
    const thumbnail = files?.thumbnailImage?.[0];
    if (!file || !thumbnail)
      throw new BadRequestException('Both model and thumbnail image are required');
    request.workspaceProcessing = true;
    return this.uploadService.upload(
      file,
      thumbnail,
      body,
      request.ip ?? request.socket.remoteAddress ?? 'unknown',
      request.workspace.path,
      request.conversion
    );
  }
}
