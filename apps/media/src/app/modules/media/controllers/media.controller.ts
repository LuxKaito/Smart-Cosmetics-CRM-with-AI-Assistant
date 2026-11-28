import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  DestroyFileTcpRequest,
  DestroyFileTcpResponse,
  GetFileTcpRequest,
  GetFileTcpResponse,
  UploadFileTcpRequest,
  UploadFileTcpResponse,
} from '@common/interfaces/tcp/media';
import { MediaService } from '../services/media.service';

// Không gắn TcpLoggingInterceptor: interceptor đó in nguyên tham số, tức là cả nội dung tệp dạng base64.
// MediaService tự ghi log mã tệp và kích thước.
@Controller()
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.MEDIA.UPLOAD_FILE)
  async uploadFile(@RequestParams() request: UploadFileTcpRequest): Promise<Response<UploadFileTcpResponse>> {
    return Response.success(await this.mediaService.uploadFile(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.MEDIA.DESTROY_FILE)
  async destroyFile(@RequestParams() request: DestroyFileTcpRequest): Promise<Response<DestroyFileTcpResponse>> {
    return Response.success(await this.mediaService.destroyFile(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.MEDIA.GET_FILE)
  async getFile(@RequestParams() request: GetFileTcpRequest): Promise<Response<GetFileTcpResponse>> {
    return Response.success(await this.mediaService.getFile(request));
  }
}
