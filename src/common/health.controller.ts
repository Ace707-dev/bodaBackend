import { Controller, Get, Header } from '@nestjs/common';
import { MediaService } from '../media/media.service';

@Controller('health')
export class HealthController {
  constructor(private readonly media: MediaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  check() {
    const now = Date.now();
    return {
      status: 'ok',
      timestamp: new Date(now).toISOString(),
      photoUpload: this.media.getUploadAvailability(now),
    };
  }
}
