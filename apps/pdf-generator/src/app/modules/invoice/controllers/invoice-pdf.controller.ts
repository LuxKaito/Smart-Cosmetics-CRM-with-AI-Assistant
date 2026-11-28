import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { OrderInvoicePdfTcpRequest, OrderInvoicePdfTcpResponse } from '@common/interfaces/tcp/pdf';
import { InvoicePdfService } from '../services/invoice-pdf.service';

// Không gắn TcpLoggingInterceptor: tham số chứa tên, điện thoại, địa chỉ của khách. Service chỉ ghi log mã đơn.
@Controller()
export class InvoicePdfController {
  constructor(private readonly invoicePdfService: InvoicePdfService) {}

  /** Trả chuỗi base64 của tệp PDF, đúng hợp đồng pdf.contract.ts. */
  @MessagePattern(TCP_REQUEST_MESSAGE.PDF_GENERATOR.CREATE_ORDER_INVOICE_PDF)
  async createOrderInvoicePdf(
    @RequestParams() request: OrderInvoicePdfTcpRequest,
  ): Promise<Response<OrderInvoicePdfTcpResponse>> {
    const pdf = await this.invoicePdfService.createOrderInvoicePdf(request);
    return Response.success<OrderInvoicePdfTcpResponse>(pdf.toString('base64'));
  }
}
