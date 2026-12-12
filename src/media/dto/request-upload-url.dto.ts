import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsObject, IsString,
  Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

// Solo fotos — decisión explícita del proyecto (ver PROJECT.md sección 2 y 3).
const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

export class UploadPhotoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  // Nombre de archivo simple, sin rutas ni caracteres raros — evita path traversal
  // al construir la key de R2.
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message: 'fileName solo puede contener letras, números, puntos, guiones y guiones bajos',
  })
  fileName: string;

  @IsString()
  @IsIn(ALLOWED_CONTENT_TYPES, {
    message: `contentType debe ser una de: ${ALLOWED_CONTENT_TYPES.join(', ')}`,
  })
  contentType: string;

  @IsInt()
  @Min(1)
  @Max(5_000_000, { message: 'La foto debe pesar como máximo 5 MB' })
  sizeBytes: number;
}

export class RequestUploadUrlDto extends UploadPhotoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  // Nombre o identificador del invitado que sube la foto — solo para
  // organizar la key en el bucket, no se persiste en ninguna base de datos.
  guestName: string;
}

export class RequestUploadUrlsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  guestName: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => UploadPhotoDto)
  files: UploadPhotoDto[];
}
