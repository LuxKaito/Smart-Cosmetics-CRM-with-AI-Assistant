import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { OptionalUserData, UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  CreateReviewDto,
  CreateReviewResponseDto,
  ReviewListQueryDto,
  ReviewListResponseDto,
} from '@common/interfaces/gateway/review/review.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  ReviewCreateTcpRequest,
  ReviewCreateTcpResponse,
  ReviewListTcpRequest,
  ReviewListTcpResponse,
  ReviewViewer,
} from '@common/interfaces/tcp/review';

const toViewer = (user: AuthorizedUser | null): ReviewViewer => ({
  isAuthenticated: user !== null,
  customerCode: user?.customerCode ?? null,
});

@ApiTags('Review')
@Controller('reviews')
export class ReviewController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get('products/:productId')
  // Công khai; nếu có đăng nhập thì trả thêm việc người xem có được viết đánh giá không.
  @Authorization({ secured: false, optional: true })
  @ApiOperation({ summary: 'Đánh giá của một sản phẩm (mới nhất trước) và quyền viết đánh giá của người đang xem' })
  @ApiOkResponse({ type: ReviewListResponseDto })
  getByProduct(
    @Param('productId') productId: string,
    @Query() query: ReviewListQueryDto,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ) {
    return this.catalogClient
      .send<ReviewListTcpResponse, ReviewListTcpRequest>(TCP_REQUEST_MESSAGE.REVIEW.GET_BY_PRODUCT, {
        data: { productCode: productId, viewer: toViewer(user), page: query.page, limit: query.limit },
        processId,
      })
      .pipe(map((response) => new ResponseDto<ReviewListResponseDto>({ data: response.data })));
  }

  @Post('products/:productId')
  @Authorization({ secured: true })
  @Permissions([PERMISSION.REVIEW_CREATE])
  @ApiOperation({ summary: 'Gửi đánh giá: chỉ khách đã nhận sản phẩm, mỗi khách một đánh giá cho mỗi sản phẩm' })
  @ApiCreatedResponse({ type: CreateReviewResponseDto })
  create(
    @Param('productId') productId: string,
    @Body() body: CreateReviewDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.catalogClient
      .send<ReviewCreateTcpResponse, ReviewCreateTcpRequest>(TCP_REQUEST_MESSAGE.REVIEW.CREATE, {
        data: {
          productCode: productId,
          viewer: toViewer(user),
          customerName: user.name,
          rating: body.rating,
          comment: body.comment,
        },
        processId,
      })
      .pipe(
        map(
          (response) =>
            new ResponseDto<CreateReviewResponseDto>({
              data: response.data,
              message: HTTP_MESSAGE.CREATED,
              statusCode: HttpStatus.CREATED,
            }),
        ),
      );
  }
}
