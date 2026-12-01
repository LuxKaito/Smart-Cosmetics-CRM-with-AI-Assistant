import { Body, Controller, HttpStatus, Inject, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import {
  MEDIA_UPLOAD_FOLDERS,
  UploadMediaBodyDto,
  UploadMediaResponseDto,
} from '@common/interfaces/gateway/media/media.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { UploadFileTcpRequest, UploadFileTcpResponse } from '@common/interfaces/tcp/media';
import { UploadErrorInterceptor } from '../interceptors/upload-error.interceptor';
import { BusinessError } from '../utils/business-error';

/** REST chỉ nhận ảnh; PDF hoá đơn do dịch vụ order gửi thẳng tới media qua TCP. */
const IMAGE_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];

/** Dạng tệp mà FileInterceptor (multer, lưu trong bộ nhớ) gắn vào request. */
interface UploadedImage {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@ApiTags('Media')
@Controller('media')
export class MediaController {
  constructor(@Inject(TCP_SERVICES.MEDIA_SERVICE) private readonly mediaClient: TcpClient) {}

  @Post('upload')
  @Authorization({ secured: true })
  @Permissions([PERMISSION.MEDIA_UPLOAD])
  // Giới hạn kích thước và số tệp lấy từ MulterModule.registerAsync trong MediaModule.
  @UseInterceptors(UploadErrorInterceptor, FileInterceptor('file'))
  @ApiOperation({ summary: 'Tải một ảnh lên (JPG, PNG, WEBP, GIF; tối đa 10 MB). Trả về URL và mã tệp.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        folder: { type: 'string', enum: [...MEDIA_UPLOAD_FOLDERS], default: 'uploads' },
      },
    },
  })
  @ApiOkResponse({ type: UploadMediaResponseDto })
  upload(
    @UploadedFile() file: UploadedImage | undefined,
    @Body() body: UploadMediaBodyDto,
    @ProcessId() processId: string,
  ) {
    if (!file?.buffer?.length) throw new BusinessError(ERROR_CODE.MEDIA_FILE_REQUIRED, HttpStatus.BAD_REQUEST);
    // Kiểm sớm theo MIME trình duyệt khai để báo lỗi rõ; media còn kiểm lại bằng nội dung tệp.
    if (!IMAGE_MIME_TYPES.includes(file.mimetype)) {
      throw new BusinessError(ERROR_CODE.MEDIA_IMAGE_ONLY, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }

    return this.mediaClient
      .send<UploadFileTcpResponse, UploadFileTcpRequest>(TCP_REQUEST_MESSAGE.MEDIA.UPLOAD_FILE, {
        data: {
          fileName: file.originalname,
          contentBase64: file.buffer.toString('base64'),
          mimeType: file.mimetype,
          folder: body?.folder ?? 'uploads',
        },
        processId,
      })
      .pipe(map((response) => new ResponseDto<UploadMediaResponseDto>({ data: response.data })));
  }
}
