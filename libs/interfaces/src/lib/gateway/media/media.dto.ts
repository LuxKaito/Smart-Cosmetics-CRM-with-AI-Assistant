import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

/** Thư mục mà REST /media/upload cho phép ghi. Thư mục "invoices" chỉ dịch vụ order ghi qua TCP. */
export const MEDIA_UPLOAD_FOLDERS = ['products', 'content', 'banners', 'brands', 'uploads'] as const;

export type MediaUploadFolder = (typeof MEDIA_UPLOAD_FOLDERS)[number];

/** Các trường chữ đi kèm tệp trong form multipart của POST /media/upload. */
export class UploadMediaBodyDto {
  @ApiPropertyOptional({ enum: MEDIA_UPLOAD_FOLDERS, default: 'uploads', description: 'Thư mục lưu ảnh' })
  @IsOptional()
  @IsString()
  @IsIn(MEDIA_UPLOAD_FOLDERS)
  folder?: MediaUploadFolder;
}

export class UploadMediaResponseDto {
  @ApiProperty({ example: 'http://localhost:3300/api/v1/files/products/son-moi-3f9a1c.jpg' })
  url: string;

  @ApiProperty({ example: 'products/son-moi-3f9a1c.jpg', description: 'Mã tệp, dùng để xoá về sau' })
  publicId: string;
}
