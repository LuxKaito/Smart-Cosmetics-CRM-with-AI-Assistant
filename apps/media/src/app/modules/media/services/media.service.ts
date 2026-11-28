import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  DestroyFileTcpRequest,
  DestroyFileTcpResponse,
  GetFileTcpRequest,
  GetFileTcpResponse,
  UploadFileTcpRequest,
  UploadFileTcpResponse,
} from '@common/interfaces/tcp/media';
import { rpcError } from '@common/utils/rpc.util';
import { FILE_STORAGE, FileStorage } from '../storage/file-storage.interface';
import { normalizeFolder } from '../utils/file-path.util';
import { checkUpload, UploadCheckError } from '../utils/file-type.util';

const STATUS_BY_CHECK_ERROR: Record<UploadCheckError, HttpStatus> = {
  MEDIA_FILE_REQUIRED: HttpStatus.BAD_REQUEST,
  MEDIA_FILE_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  MEDIA_FILE_TYPE_NOT_ALLOWED: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly maxFileBytes: number;

  constructor(
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    configService: ConfigService,
  ) {
    this.maxFileBytes = configService.get<number>('MEDIA_CONFIG.MAX_FILE_BYTES') as number;
  }

  async uploadFile(request: UploadFileTcpRequest): Promise<UploadFileTcpResponse> {
    if (typeof request?.contentBase64 !== 'string' || typeof request?.mimeType !== 'string') {
      throw rpcError(ERROR_CODE.MEDIA_FILE_REQUIRED, HttpStatus.BAD_REQUEST);
    }
    const folder = normalizeFolder(request.folder);
    if (!folder) throw rpcError(ERROR_CODE.MEDIA_INVALID_PATH, HttpStatus.BAD_REQUEST);

    // Base64 dài hơn tệp gốc 4/3 lần: chặn theo độ dài chuỗi trước để không giải mã một thân quá lớn.
    if (request.contentBase64.length > Math.ceil((this.maxFileBytes * 4) / 3) + 4) {
      throw rpcError(ERROR_CODE.MEDIA_FILE_TOO_LARGE, HttpStatus.PAYLOAD_TOO_LARGE);
    }
    const content = Buffer.from(request.contentBase64, 'base64');
    const checked = checkUpload({ content, mimeType: request.mimeType, maxBytes: this.maxFileBytes });
    if (checked.ok === false) throw rpcError(ERROR_CODE[checked.error], STATUS_BY_CHECK_ERROR[checked.error]);

    try {
      const stored = await this.storage.store({
        folder,
        fileName: String(request.fileName ?? ''),
        content,
        type: checked.type,
      });
      this.logger.log(`Đã lưu ${stored.publicId} (${content.length} byte, ${this.storage.driver})`);
      return stored;
    } catch (error) {
      if (error instanceof RpcException) throw error;
      this.logger.error(`Lưu tệp thất bại: ${(error as Error)?.message}`);
      throw rpcError(ERROR_CODE.MEDIA_UPLOAD_FAILED, HttpStatus.BAD_GATEWAY);
    }
  }

  async destroyFile(request: DestroyFileTcpRequest): Promise<DestroyFileTcpResponse> {
    const publicId = MediaService.publicIdOf(request);
    try {
      const deleted = await this.storage.destroy(publicId);
      this.logger.log(`Xoá ${publicId}: ${deleted ? 'đã xoá' : 'tệp không còn'}`);
      return { publicId, deleted };
    } catch (error) {
      if (error instanceof RpcException) throw error;
      this.logger.error(`Xoá tệp ${publicId} thất bại: ${(error as Error)?.message}`);
      throw rpcError(ERROR_CODE.MEDIA_DELETE_FAILED, HttpStatus.BAD_GATEWAY);
    }
  }

  async getFile(request: GetFileTcpRequest): Promise<GetFileTcpResponse> {
    const publicId = MediaService.publicIdOf(request);
    const file = await this.storage.read(publicId);
    if (!file) throw rpcError(ERROR_CODE.MEDIA_FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
    return {
      contentBase64: file.content.toString('base64'),
      mimeType: file.mimeType,
      size: file.content.length,
      modifiedAt: file.modifiedAt.toISOString(),
    };
  }

  private static publicIdOf(request: { publicId?: unknown } | undefined): string {
    const publicId = request?.publicId;
    if (typeof publicId !== 'string' || !publicId.trim()) {
      throw rpcError(ERROR_CODE.MEDIA_INVALID_PATH, HttpStatus.BAD_REQUEST);
    }
    return publicId.trim();
  }
}
