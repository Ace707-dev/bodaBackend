import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { R2Service } from './r2.service';
import { RequestUploadUrlDto, RequestUploadUrlsDto, UploadPhotoDto } from './dto/request-upload-url.dto';

const CONTENT_TYPE_EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};
const UPLOAD_URL_TTL_SECONDS = 300;
const GALLERY_CACHE_TTL_MS = 60_000;
type UploadPhase = 'scheduled' | 'open' | 'closed' | 'unavailable';

@Injectable()
export class MediaService {
  private galleryCache?: { urls: string[]; expiresAt: number };
  private galleryRequest?: Promise<string[]>;

  constructor(
    private readonly r2: R2Service,
    private readonly config: ConfigService,
  ) {}

  getUploadAvailability(now = Date.now()): { phase: UploadPhase; opensAt: string | null } {
    const openAt = Date.parse(this.config.get<string>('UPLOAD_WINDOW_OPEN_AT') ?? '');
    const closeAtRaw = this.config.get<string>('UPLOAD_WINDOW_CLOSE_AT');
    const closeAt = closeAtRaw ? Date.parse(closeAtRaw) : undefined;

    if (!Number.isFinite(openAt) || (closeAt !== undefined && (!Number.isFinite(closeAt) || closeAt <= openAt))) {
      return { phase: 'unavailable', opensAt: null };
    }

    const opensAt = new Date(openAt).toISOString();
    if (now < openAt) return { phase: 'scheduled', opensAt };
    if (closeAt !== undefined && now >= closeAt) return { phase: 'closed', opensAt };
    return { phase: 'open', opensAt };
  }

  private assertUploadWindowIsOpen(): void {
    const { phase, opensAt } = this.getUploadAvailability();
    if (phase === 'scheduled') {
      throw new ForbiddenException(
        `La galería aún no está abierta para subir fotos. Abre el ${opensAt}.`,
      );
    }
    if (phase === 'closed') {
      throw new ForbiddenException('La ventana para subir fotos ya cerró.');
    }
    if (phase === 'unavailable') {
      throw new ServiceUnavailableException('La subida de fotos no está disponible en este momento.');
    }
  }

  async requestUploadUrl(dto: RequestUploadUrlDto) {
    this.assertUploadWindowIsOpen();
    return this.signPhoto(dto, this.guestSegment(dto.guestName));
  }

  async requestUploadUrls(dto: RequestUploadUrlsDto) {
    this.assertUploadWindowIsOpen();
    const guestSegment = this.guestSegment(dto.guestName);
    const uploads = await Promise.all(dto.files.map((photo) => this.signPhoto(photo, guestSegment)));
    return { uploads };
  }

  private guestSegment(guestName: string): string {
    return guestName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40);
  }

  private async signPhoto(photo: UploadPhotoDto, guestSegment: string) {
    const extension = CONTENT_TYPE_EXTENSION[photo.contentType];
    if (!extension) {
      throw new BadRequestException('Tipo de archivo no soportado.');
    }

    const objectKey = `photos/${guestSegment}-${randomUUID()}-${Date.now()}.${extension}`;

    const uploadUrl = await this.r2.getUploadPresignedUrl(
      objectKey,
      photo.contentType,
      photo.sizeBytes,
      UPLOAD_URL_TTL_SECONDS,
    );

    return {
      uploadUrl,
      objectKey,
      // El frontend hace PUT directo a esta URL con el binario del archivo.
      // El backend nunca ve esos bytes.
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    };
  }

  async listGallery(): Promise<string[]> {
    if (this.galleryCache && this.galleryCache.expiresAt > Date.now()) {
      return this.galleryCache.urls;
    }

    if (!this.galleryRequest) {
      this.galleryRequest = this.r2.listPhotos()
        .then((urls) => {
          this.galleryCache = { urls, expiresAt: Date.now() + GALLERY_CACHE_TTL_MS };
          return urls;
        })
        .finally(() => {
          this.galleryRequest = undefined;
        });
    }

    return this.galleryRequest;
  }
}
