import { Inject, Injectable } from '@nestjs/common';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { CustomerSummaryTcpResponse, GetByCustomerCodeTcpRequest } from '@common/interfaces/tcp/user';
import { tcpCall } from '../../auth/utils/tcp.util';

/** Thời hạn chờ user-access tra một khách: lời gọi đọc một dòng theo khoá, chậm hơn thế là dịch vụ có vấn đề. */
export const CUSTOMER_LOOKUP_TIMEOUT_MS = 5_000;

/**
 * Tra khách hàng ở user-access theo mã KH (`user.get_by_customer_code`). Dùng để lấy số điện thoại khi khách đặt lịch
 * (AuthorizedUser không có trường này) và toàn bộ hồ sơ khi chatbot gọi thay khách (token chỉ mang mã khách).
 * user-access không trả lời: ném BusinessError SERVICE_UNAVAILABLE (503).
 */
@Injectable()
export class CustomerDirectoryService {
  constructor(@Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient) {}

  /** Khách theo mã; không có thì null. */
  async findByCode(customerCode: string, processId?: string): Promise<CustomerSummaryTcpResponse | null> {
    const customer = await tcpCall<CustomerSummaryTcpResponse | null, GetByCustomerCodeTcpRequest>(
      this.userClient,
      TCP_REQUEST_MESSAGE.USER.GET_BY_CUSTOMER_CODE,
      { customerCode },
      processId,
      CUSTOMER_LOOKUP_TIMEOUT_MS,
    );
    return customer?.customerCode ? customer : null;
  }
}
