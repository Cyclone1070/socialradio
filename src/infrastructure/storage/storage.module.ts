import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageService } from './storage.service';
import { ModelImageLoader } from '../llm/model-image-loader.service';

@Module({
  imports: [ConfigModule],
  providers: [StorageService, ModelImageLoader],
  exports: [StorageService, ModelImageLoader],
})
export class StorageModule {}
