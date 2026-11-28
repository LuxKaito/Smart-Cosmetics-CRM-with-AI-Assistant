import { HttpStatus } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';

/**
 * Khuôn phản hồi REST của BFF. Frontend đọc ba trường `success`, `message`, `data`;
 * các trường còn lại phục vụ tra soát.
 */
export class ResponseDto<T> {
  @ApiProperty({ type: Boolean })
  success = true;

  @ApiProperty({ type: String })
  message: string = HTTP_MESSAGE.OK;

  @ApiProperty()
  data?: T;

  @ApiProperty()
  processID?: string;

  @ApiProperty({ type: Number })
  statusCode: number = HttpStatus.OK;

  @ApiProperty()
  duration?: string;

  constructor(data: Partial<ResponseDto<T>>) {
    Object.assign(this, data);
  }
}

/** Phần `data` của một phản hồi lỗi. */
export class ErrorDataDto {
  @ApiProperty({ type: String })
  code: string;

  @ApiProperty({ required: false })
  details?: unknown;
}
