import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  DestroyFileTcpRequest,
  UploadFileTcpRequest,
  UploadFileTcpResponse,
} from '@common/interfaces/tcp/contracts/media.contract';
import { OrderInvoicePdfTcpRequest, OrderInvoicePdfTcpResponse } from '@common/interfaces/tcp/contracts/pdf.contract';
import { callRemote } from '../utils/remote-call.util';

/** Lời gọi sang pdf-generator (dựng hoá đơn) và media (lưu, xoá tệp). Kiểu theo contracts/pdf và contracts/media. */
@Injectable()
export class InvoiceGateway {
  private readonly remoteTimeoutMs: number;
  private readonly invoiceTimeoutMs: number;

  constructor(
    @Inject(TCP_SERVICES.PDF_GENERATOR_SERVICE) private readonly pdfClient: TcpClient,
    @Inject(TCP_SERVICES.MEDIA_SERVICE) private readonly mediaClient: TcpClient,
    configService: ConfigService,
  ) {
    this.remoteTimeoutMs = configService.get<number>('ORDER_CONFIG.REMOTE_TIMEOUT_MS') ?? 5_000;
    this.invoiceTimeoutMs = configService.get<number>('ORDER_CONFIG.INVOICE_TIMEOUT_MS') ?? 20_000;
  }

  /** Trả nội dung file PDF mã hoá base64. */
  createInvoicePdf(request: OrderInvoicePdfTcpRequest, processId?: string): Promise<OrderInvoicePdfTcpResponse> {
    return callRemote(this.pdfClient, TCP_REQUEST_MESSAGE.PDF_GENERATOR.CREATE_ORDER_INVOICE_PDF, request, {
      service: 'pdf-generator',
      timeoutMs: this.invoiceTimeoutMs,
      processId,
    });
  }

  uploadFile(request: UploadFileTcpRequest, processId?: string): Promise<UploadFileTcpResponse> {
    // Tệp PDF đi kèm trong thân lời gọi nên cho thời hạn bằng thời hạn dựng hoá đơn.
    return callRemote(this.mediaClient, TCP_REQUEST_MESSAGE.MEDIA.UPLOAD_FILE, request, {
      service: 'media',
      timeoutMs: this.invoiceTimeoutMs,
      processId,
    });
  }

  destroyFile(publicId: string, processId?: string): Promise<unknown> {
    return callRemote<unknown, DestroyFileTcpRequest>(
      this.mediaClient,
      TCP_REQUEST_MESSAGE.MEDIA.DESTROY_FILE,
      { publicId },
      { service: 'media', timeoutMs: this.remoteTimeoutMs, processId },
    );
  }
}
