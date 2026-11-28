import { Controller, Get, Inject, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { GetFileTcpRequest, GetFileTcpResponse } from '@common/interfaces/tcp/media';

/** Express 5 trả tham số wildcard thành mảng các đoạn đường dẫn; ghép lại thành mã tệp "thư mục/tên.đuôi". */
const toPublicId = (value: string | string[]): string => (Array.isArray(value) ? value.join('/') : String(value ?? ''));

@ApiTags('Files')
@Controller('files')
export class FilesController {
  constructor(@Inject(TCP_SERVICES.MEDIA_SERVICE) private readonly mediaClient: TcpClient) {}

  /**
   * Phát tệp mà media lưu trên Cloudflare R2 (bucket riêng tư, trình duyệt không vào thẳng bucket).
   * BFF lấy nội dung qua TCP chứ không đọc ổ đĩa: trong container hai dịch vụ không chung ổ đĩa.
   */
  @Get('*publicId')
  @Authorization({ secured: false })
  @ApiOperation({ summary: 'Phát một tệp theo mã tệp (ví dụ products/son-moi-3f9a1c.jpg)' })
  @ApiParam({ name: 'publicId', description: 'Mã tệp, có thể chứa dấu gạch chéo' })
  @ApiProduces('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf')
  getFile(
    @Param('publicId') publicIdParam: string | string[],
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const publicId = toPublicId(publicIdParam);
    return this.mediaClient
      .send<GetFileTcpResponse, GetFileTcpRequest>(TCP_REQUEST_MESSAGE.MEDIA.GET_FILE, {
        data: { publicId },
        processId,
      })
      .pipe(
        map(({ data }) => {
          const file = data as GetFileTcpResponse;
          response.set({
            // Mã tệp chứa chuỗi ngẫu nhiên và nội dung không bao giờ đổi, nên cho trình duyệt giữ lâu.
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Last-Modified': new Date(file.modifiedAt).toUTCString(),
            // Tệp do người dùng tải lên: cấm trình duyệt đoán kiểu (media đã kiểm loại tệp bằng nội dung khi nhận).
            'X-Content-Type-Options': 'nosniff',
          });
          if (file.mimeType.startsWith('image/')) {
            // Ảnh mở trực tiếp không được chạy mã lệnh. Không áp cho PDF: trình xem PDF của trình duyệt
            // không chạy được trong tài liệu bị sandbox, hoá đơn sẽ hiện trang trắng.
            response.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
          }
          return new StreamableFile(Buffer.from(file.contentBase64, 'base64') as Uint8Array, {
            type: file.mimeType,
            length: file.size,
            disposition: `inline; filename="${publicId.split('/').pop()}"`,
          });
        }),
      );
  }
}
