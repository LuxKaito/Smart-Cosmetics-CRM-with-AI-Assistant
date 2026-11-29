import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  GetProductsByCodesTcpRequest,
  LowStockProductTcpResponse,
  LowStockTcpRequest,
  ProductSyncPageTcpRequest,
  ProductSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import {
  CatalogProductSnapshotTcpResponse,
  CategorySummaryTcpResponse,
  CollectionGetTcpRequest,
  CollectionGetTcpResponse,
  ProductDetailTcpRequest,
  ProductDetailTcpResponse,
  ProductFiltersTcpResponse,
  ProductListTcpRequest,
  ProductListTcpResponse,
} from '@common/interfaces/tcp/product';
import { CategoryService } from '../services/category.service';
import { ProductEventService } from '../services/product-event.service';
import { ProductService } from '../services/product.service';

// Khai rõ Transport.TCP: catalog là ứng dụng hybrid (TCP + Kafka); handler không khai transport sẽ bị gắn vào
// cả server Kafka và biến thành một topic.
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class ProductController {
  constructor(
    private readonly productService: ProductService,
    private readonly categoryService: CategoryService,
    private readonly productEventService: ProductEventService,
  ) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_LIST, Transport.TCP)
  async getList(@RequestParams() query: ProductListTcpRequest): Promise<Response<ProductListTcpResponse>> {
    return Response.success(await this.productService.getList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_ONE, Transport.TCP)
  async getOne(@RequestParams() codeOrSlug: ProductDetailTcpRequest): Promise<Response<ProductDetailTcpResponse>> {
    return Response.success(await this.productService.getOne(codeOrSlug));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.CATEGORY_GET_SUMMARY, Transport.TCP)
  async getCategorySummary(): Promise<Response<CategorySummaryTcpResponse>> {
    return Response.success(await this.categoryService.getSummary());
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.CATEGORY_GET_COLLECTION, Transport.TCP)
  async getCollection(@RequestParams() slug: CollectionGetTcpRequest): Promise<Response<CollectionGetTcpResponse>> {
    return Response.success(await this.categoryService.getCollection(slug));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_FILTERS, Transport.TCP)
  async getFilters(): Promise<Response<ProductFiltersTcpResponse>> {
    return Response.success(await this.productService.getFilters());
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_BY_CODES, Transport.TCP)
  async getByCodes(
    @RequestParams() codes: GetProductsByCodesTcpRequest,
  ): Promise<Response<CatalogProductSnapshotTcpResponse[]>> {
    return Response.success(await this.productService.getByCodes(codes));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_SYNC_PAGE, Transport.TCP)
  async getSyncPage(
    @RequestParams() request: ProductSyncPageTcpRequest,
  ): Promise<Response<ProductSyncPageTcpResponse>> {
    return Response.success(await this.productEventService.getSyncPage(request ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_LOW_STOCK, Transport.TCP)
  async getLowStock(@RequestParams() request: LowStockTcpRequest): Promise<Response<LowStockProductTcpResponse[]>> {
    return Response.success(await this.productService.getLowStock(request));
  }
}
