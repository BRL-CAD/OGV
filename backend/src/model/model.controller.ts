import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ModelService } from './model.service';

@Controller('model')
export class ModelController {
  constructor(private readonly modelService: ModelService) {}

  @Get()
  getAllUploads() {
    return this.modelService.getAllUploads();
  }

  @Get(':id')
  getUploadById(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.modelService.getUploadById(id);
  }
}
