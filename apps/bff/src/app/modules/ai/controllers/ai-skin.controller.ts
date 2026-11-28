import { Controller, Delete, Get, Param, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AiThrottle } from '@common/guards/throttle.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AiSkinAnalysisBodyDto,
  AiSkinAnswersBodyDto,
  AiSkinRoutineBodyDto,
} from '@common/interfaces/gateway/ai/ai.dto';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { ChatbotTokenProvider } from '../providers/chatbot-token.provider';
import { AiIdentityService } from '../services/ai-identity.service';
import { AiProxyService } from '../services/ai-proxy.service';

/**
 * Phân tích da. Chuyển tiếp nguyên dạng sang `<CHATBOT_URL>/api/v1/skin/...`; khách vãng lai dùng được.
 * Thân request chứa ảnh (tới khoảng 24 MB) đi thẳng sang chatbot dưới dạng luồng.
 */
@ApiTags('AI - Phân tích da')
@Controller('ai/skin')
@Authorization({ secured: false, optional: true })
export class AiSkinController {
  constructor(
    private readonly proxy: AiProxyService,
    private readonly identities: AiIdentityService,
    private readonly tokens: ChatbotTokenProvider,
  ) {}

  @Post('analyses')
  @AiThrottle()
  @ApiOperation({ summary: 'Gửi 1–3 ảnh để phân tích; trả bản nháp kèm tối đa 3 câu hỏi' })
  @ApiBody({ type: AiSkinAnalysisBodyDto })
  create(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses'] });
  }

  /**
   * Chuyển các bản phân tích khách làm lúc chưa đăng nhập vào tài khoản. Chatbot cần token của phiên khách vãng lai;
   * trình duyệt không giữ token đó (chỉ có cookie mã phiên), nên BFF tự xin token của phiên rồi dựng thân yêu cầu.
   * Thân do trình duyệt gửi lên bị bỏ qua.
   */
  @Post('analyses/claim')
  @ApiOperation({
    summary: 'Sau khi đăng nhập: nhận các bản phân tích da đã làm lúc là khách vãng lai. Không cần gửi thân.',
  })
  async claim(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    if (!user?.customerCode) {
      this.proxy.sendError(response, 'LOGIN_REQUIRED', { 'www-authenticate': 'Bearer' });
      return {};
    }
    const guestId = this.identities.guestIdOf(request);
    if (!guestId) {
      // Trình duyệt này chưa từng dùng AI với tư cách khách vãng lai: không có gì để nhận.
      response.status(200).json({ claimed: 0 });
      return {};
    }
    let guestToken: string;
    try {
      guestToken = await this.tokens.getToken({ guestId });
    } catch {
      this.proxy.sendError(response, 'AI_AUTH_UNAVAILABLE');
      return {};
    }
    return this.proxy.forward(request, response, user, {
      segments: ['skin', 'analyses', 'claim'],
      jsonBody: { guest_token: guestToken },
    });
  }

  @Post('analyses/:analysisId/answers')
  @AiThrottle()
  @ApiOperation({ summary: 'Trả lời các câu hỏi của bản nháp; nhận kết quả phân tích' })
  @ApiBody({ type: AiSkinAnswersBodyDto })
  answer(
    @Param('analysisId') analysisId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', analysisId, 'answers'] });
  }

  @Post('analyses/:analysisId/routine')
  @AiThrottle()
  @ApiOperation({ summary: 'Xây dựng routine sáng, tối, hằng tuần từ kết quả phân tích' })
  @ApiBody({ type: AiSkinRoutineBodyDto })
  routine(
    @Param('analysisId') analysisId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', analysisId, 'routine'] });
  }

  @Get('analyses')
  @ApiOperation({ summary: 'Các bản phân tích đã hoàn tất của người gọi, mới nhất trước' })
  list(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses'] });
  }

  // Khai báo trước ':analysisId' để 'progress' không bị hiểu là mã phân tích.
  @Get('analyses/progress')
  @ApiOperation({ summary: 'Nhận xét tiến triển giữa hai lần phân tích gần nhất' })
  progress(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', 'progress'] });
  }

  @Get('analyses/:analysisId')
  @ApiOperation({ summary: 'Toàn bộ một bản phân tích' })
  getOne(
    @Param('analysisId') analysisId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', analysisId] });
  }

  @Get('analyses/:analysisId/photo')
  @ApiOperation({ summary: 'Ảnh đã lưu của bản phân tích (JPEG)' })
  @ApiQuery({ name: 'pose', required: false, description: 'front | left | right | close-1..3' })
  photo(
    @Param('analysisId') analysisId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', analysisId, 'photo'] });
  }

  @Delete('analyses/:analysisId')
  @ApiOperation({ summary: 'Xoá một bản phân tích cùng mọi ảnh của nó (204)' })
  remove(
    @Param('analysisId') analysisId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['skin', 'analyses', analysisId] });
  }
}
