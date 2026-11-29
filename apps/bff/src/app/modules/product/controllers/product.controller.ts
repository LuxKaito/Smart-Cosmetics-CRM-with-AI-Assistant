import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ProcessId } from '@common/decorators/process-id.decorator';
import {
  CategorySummaryResponseDto,
  CollectionResponseDto,
  ProductDetailResponseDto,
  ProductFiltersResponseDto,
  ProductListQueryDto,
  ProductListResponseDto,
} from '@common/interfaces/gateway/product/product.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  CategorySummaryTcpResponse,
  CollectionGetTcpRequest,
  CollectionGetTcpResponse,
  ProductDetailTcpRequest,
  ProductDetailTcpResponse,
  ProductFiltersTcpResponse,
  ProductListTcpRequest,
  ProductListTcpResponse,
} from '@common/interfaces/tcp/product';

@ApiTags('Product')
@Controller('products')
export class ProductController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách sản phẩm đang bán, có lọc, tìm kiếm, sắp xếp và phân trang' })
  @ApiOkResponse({ type: ProductListResponseDto })
  getList(@Query() query: ProductListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<ProductListTcpResponse, ProductListTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_LIST, {
        data: query,
        processId,
      })
      .pipe(map((response) => new ResponseDto<ProductListResponseDto>({ data: response.data })));
  }

  // Khai báo trước ':id' để 'categories' không bị hiểu là mã sản phẩm.
  @Get('categories')
  @ApiOperation({
    summary:
      'Danh mục cấp 2 và các danh mục cấp 3 bên dưới, dùng cho bộ lọc; `collections` là mọi trang danh mục kèm slug',
  })
  @ApiOkResponse({ type: CategorySummaryResponseDto })
  getCategories(@ProcessId() processId: string) {
    return this.catalogClient
      .send<CategorySummaryTcpResponse, undefined>(TCP_REQUEST_MESSAGE.CATALOG.CATEGORY_GET_SUMMARY, { processId })
      .pipe(map((response) => new ResponseDto<CategorySummaryResponseDto>({ data: response.data })));
  }

  // Công khai như các API sản phẩm khác; khai báo trước ':id' để 'filters' không bị hiểu là mã sản phẩm.
  @Get('filters')
  @ApiOperation({ summary: 'Thương hiệu và loại da kèm số sản phẩm đang bán, dùng cho bộ lọc' })
  @ApiOkResponse({ type: ProductFiltersResponseDto })
  getFilters(@ProcessId() processId: string) {
    return this.catalogClient
      .send<ProductFiltersTcpResponse, undefined>(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_FILTERS, { processId })
      .pipe(map((response) => new ResponseDto<ProductFiltersResponseDto>({ data: response.data })));
  }

  // Khai báo trước ':id' để thứ tự route rõ ràng (':id' chỉ khớp một đoạn nên không nuốt 'collections/x').
  @Get('collections/:slug')
  @ApiOperation({
    summary: 'Trang danh mục /collections/{slug} (all = tất cả sản phẩm): tên, breadcrumb, danh mục con',
    description:
      'Danh mục không tồn tại: 404 COLLECTION_NOT_FOUND. Sản phẩm của trang lấy bằng GET /products?collection={slug}.',
  })
  @ApiOkResponse({ type: CollectionResponseDto })
  getCollection(@Param('slug') slug: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<CollectionGetTcpResponse, CollectionGetTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.CATEGORY_GET_COLLECTION, {
        data: slug,
        processId,
      })
      .pipe(map((response) => new ResponseDto<CollectionResponseDto>({ data: response.data })));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết một sản phẩm theo mã (SP + 6 chữ số, không phân biệt hoa thường) hoặc slug' })
  @ApiOkResponse({ type: ProductDetailResponseDto })
  getOne(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<ProductDetailTcpResponse, ProductDetailTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_ONE, {
        data: id,
        processId,
      })
      .pipe(map((response) => new ResponseDto<ProductDetailResponseDto>({ data: response.data })));
  }
}
