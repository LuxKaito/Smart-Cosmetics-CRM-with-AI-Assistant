import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import { join } from 'path';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { OrderInvoicePdfTcpRequest } from '@common/interfaces/tcp/pdf';
import { rpcError } from '@common/utils/rpc.util';
import { PdfService } from '../../pdf/services/pdf.service';
import { renderInvoiceHtml, ShopInfo, validateInvoiceRequest } from '../utils/invoice-html.util';

/** Webpack chép `src/assets` vào cạnh main.js, nên lúc chạy template nằm ở `<thư mục main.js>/assets/templates`. */
const TEMPLATE_PATH = join(__dirname, 'assets', 'templates', 'order-invoice.ejs');

@Injectable()
export class InvoicePdfService implements OnModuleInit {
  private readonly logger = new Logger(InvoicePdfService.name);
  private readonly shop: ShopInfo;
  private template = '';

  constructor(
    private readonly pdfService: PdfService,
    configService: ConfigService,
  ) {
    this.shop = {
      name: configService.get<string>('PDF_CONFIG.SHOP_NAME') as string,
      address: configService.get<string>('PDF_CONFIG.SHOP_ADDRESS') as string,
      phone: configService.get<string>('PDF_CONFIG.SHOP_PHONE') as string,
      email: configService.get<string>('PDF_CONFIG.SHOP_EMAIL') as string,
      website: configService.get<string>('PDF_CONFIG.SHOP_WEBSITE') as string,
    };
  }

  /** Đọc template một lần lúc khởi động: thiếu tệp thì dịch vụ dừng ngay, không đợi tới đơn đầu tiên mới lộ. */
  async onModuleInit(): Promise<void> {
    this.template = await fs.readFile(TEMPLATE_PATH, 'utf8');
  }

  /** @returns nội dung PDF của hoá đơn */
  async createOrderInvoicePdf(request: OrderInvoicePdfTcpRequest): Promise<Buffer> {
    const invalidFields = validateInvoiceRequest(request);
    if (invalidFields.length > 0) {
      throw rpcError(ERROR_CODE.PDF_INVOICE_INVALID, HttpStatus.BAD_REQUEST, invalidFields);
    }
    const startedAt = Date.now();
    const pdf = await this.pdfService.htmlToPdf(renderInvoiceHtml(this.template, request, this.shop));
    this.logger.log(`Hoá đơn ${request.orderCode}: ${pdf.length} byte, ${Date.now() - startedAt} ms`);
    return pdf;
  }
}
