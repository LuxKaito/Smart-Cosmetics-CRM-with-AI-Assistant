import { Controller, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AiThrottle } from '@common/guards/throttle.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AiVisionBodyDto } from '@common/interfaces/gateway/ai/ai.dto';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { AiProxyService } from '../services/ai-proxy.service';

/** Ảnh trong khung chat: phân loại ảnh và tìm sản phẩm bằng ảnh. Chuyển tiếp sang `<CHATBOT_URL>/api/v1/vision/...`. */
@ApiTags('AI - Ảnh')
@Controller('ai/vision')
@Authorization({ secured: false, optional: true })
@AiThrottle()
export class AiVisionController {
  constructor(private readonly proxy: AiProxyService) {}

  @Post('kind')
  @ApiOperation({ summary: 'Ảnh là sản phẩm hay da mặt: { kind: "product" | "skin" }' })
  @ApiBody({ type: AiVisionBodyDto })
  kind(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['vision', 'kind'] });
  }

  @Post('products')
  @ApiOperation({ summary: '5 sản phẩm giống ảnh nhất, kèm danh mục đoán được' })
  @ApiBody({ type: AiVisionBodyDto })
  products(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['vision', 'products'] });
  }
}
