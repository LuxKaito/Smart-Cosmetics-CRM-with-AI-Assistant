import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  CreateChatbotTokenTcpRequest,
  CreateChatbotTokenTcpResponse,
} from '@common/interfaces/tcp/contracts/authorizer.contract';
import {
  ProductSyncPageTcpRequest,
  ProductSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { OrderSyncPageTcpRequest, OrderSyncPageTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import {
  CustomerSyncItem,
  CustomerSyncPageTcpRequest,
  CustomerSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/user.contract';
import { CustomerSummaryTcpResponse, GetByCustomerCodeTcpRequest } from '@common/interfaces/tcp/user';

/** Dịch vụ của cửa hàng không trả lời (hết thời hạn, mất kết nối) hoặc trả lỗi. Luôn coi là lỗi tạm thời. */
export class StoreUnavailableError extends Error {
  constructor(service: string, pattern: string, cause: unknown) {
    const detail = (cause as { message?: string })?.message ?? JSON.stringify(cause);
    super(`${service} không trả lời ${pattern}: ${detail}`);
    this.name = 'StoreUnavailableError';
  }
}

/**
 * Mọi lời gọi TCP của ai-bridge tới các dịch vụ của cửa hàng (nguồn gốc dữ liệu): user-access, catalog, order, authorizer.
 * Dùng cho chạy bù khách (3.2), đồng bộ lại sản phẩm (3.3), ghi lại toàn bộ đơn (resync-orders), đọc lại dữ liệu mới
 * nhất trước khi ghi lại một sự kiện đã lỗi (3.1), và xin token dịch vụ để gọi chatbot (3.4).
 */
@Injectable()
export class StoreGateway {
  private readonly timeoutMs: number;

  constructor(
    @Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userAccess: TcpClient,
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalog: TcpClient,
    @Inject(TCP_SERVICES.ORDER_SERVICE) private readonly order: TcpClient,
    @Inject(TCP_SERVICES.AUTHORIZER_SERVICE) private readonly authorizer: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('BRIDGE_CONFIG.REMOTE_TIMEOUT_MS') ?? 10_000;
  }

  /** Khách hàng hiện tại theo mã KH; null nếu không có. */
  async getCustomer(customerCode: string): Promise<CustomerSyncItem | null> {
    const customer = await this.call<CustomerSummaryTcpResponse | null, GetByCustomerCodeTcpRequest>(
      'user-access',
      this.userAccess,
      TCP_REQUEST_MESSAGE.USER.GET_BY_CUSTOMER_CODE,
      { customerCode },
    );
    return customer
      ? {
          customerCode: customer.customerCode,
          email: customer.email,
          name: customer.name,
          phone: customer.phone ?? null,
        }
      : null;
  }

  getCustomerSyncPage(request: CustomerSyncPageTcpRequest): Promise<CustomerSyncPageTcpResponse> {
    return this.call('user-access', this.userAccess, TCP_REQUEST_MESSAGE.USER.CUSTOMER_GET_SYNC_PAGE, request);
  }

  getProductSyncPage(request: ProductSyncPageTcpRequest): Promise<ProductSyncPageTcpResponse> {
    return this.call('catalog', this.catalog, TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_SYNC_PAGE, request);
  }

  /** Một trang đơn (dạng sự kiện đơn hàng, kèm dòng hàng) theo khoá orders.id. */
  getOrderSyncPage(request: OrderSyncPageTcpRequest): Promise<OrderSyncPageTcpResponse> {
    return this.call('order', this.order, TCP_REQUEST_MESSAGE.ORDER.GET_SYNC_PAGE, request);
  }

  /** Sản phẩm hiện tại (dạng sự kiện product-upserted) theo mã; null nếu không có. */
  async getProduct(code: string): Promise<ProductUpsertedEvent | null> {
    const page = await this.getProductSyncPage({ codes: [code] });
    return page?.items?.find((item) => item.code === code) ?? null;
  }

  /** Token dịch vụ (sub = service:ai-bridge, role = service) để gọi các đường /internal/* của chatbot. */
  createServiceToken(): Promise<CreateChatbotTokenTcpResponse> {
    return this.call<CreateChatbotTokenTcpResponse, CreateChatbotTokenTcpRequest>(
      'authorizer',
      this.authorizer,
      TCP_REQUEST_MESSAGE.AUTHORIZER.CREATE_CHATBOT_TOKEN,
      { serviceName: 'ai-bridge' },
    );
  }

  private async call<TResult, TInput>(
    service: string,
    client: TcpClient,
    pattern: string,
    data: TInput,
  ): Promise<TResult> {
    try {
      const response = await firstValueFrom(
        client.send<TResult, TInput>(pattern, { data }).pipe(timeout(this.timeoutMs)),
      );
      return response?.data as TResult;
    } catch (error) {
      throw new StoreUnavailableError(service, pattern, error);
    }
  }
}
