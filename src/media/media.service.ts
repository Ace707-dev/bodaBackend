import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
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

@Injectable()
export class MediaService {
  private galleryCache?: { urls: string[]; expiresAt: number };
  private galleryRequest?: Promise<string[]>;

  constructor(
    private readonly r2: R2Service,
    private readonly config: ConfigService,
  ) {}

  /**
   * Punto de control central: nadie sube fotos fuera de la ventana del
   * evento, sin importar lo que diga el frontend. Esto se valida SIEMPRE
   * en el backend (ver PROJECT.md sección 6, punto 3).
   */
  private assertUploadWindowIsOpen(): void {
    const openAt = new Date(this.config.get<string>('UPLOAD_WINDOW_OPEN_AT')!);
    const closeAtRaw = this.config.get<string>('UPLOAD_WINDOW_CLOSE_AT');
    const now = new Date();

    if (now < openAt) {
      throw new ForbiddenException(
        `La galería aún no está abierta para subir fotos. Abre el ${openAt.toISOString()}.`,
      );
    }

    if (closeAtRaw) {
      const closeAt = new Date(closeAtRaw);
      if (now > closeAt) {
        throw new ForbiddenException('La ventana para subir fotos ya cerró.');
      }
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
