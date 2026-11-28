import { Controller, Delete, Get, Param, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AiThrottle } from '@common/guards/throttle.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AiChatStreamBodyDto, AiDecisionBodyDto } from '@common/interfaces/gateway/ai/ai.dto';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { AiProxyService } from '../services/ai-proxy.service';

/**
 * Trò chuyện với chatbot tư vấn. Mọi đường chuyển tiếp nguyên dạng sang `<CHATBOT_URL>/api/v1/chat/...`;
 * phản hồi KHÔNG bọc khuôn `{ success, message, data }`, lỗi giữ khuôn `{ code, message }` của chatbot.
 * Khách chưa đăng nhập vẫn dùng được (danh tính `guest:<mã phiên>`); chatbot tự trả 401 LOGIN_REQUIRED ở chỗ cần đăng nhập.
 */
@ApiTags('AI - Chat')
@Controller('ai/chat')
@Authorization({ secured: false, optional: true })
export class AiChatController {
  constructor(private readonly proxy: AiProxyService) {}

  @Post('stream')
  @AiThrottle()
  @ApiOperation({
    summary: 'Gửi một câu hỏi; phản hồi là luồng sự kiện SSE (meta, tool_start, token, products, final, error)',
  })
  @ApiBody({ type: AiChatStreamBodyDto })
  @ApiProduces('text/event-stream')
  stream(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['chat', 'stream'] });
  }

  @Post('threads/:threadId/decision')
  @AiThrottle()
  @ApiOperation({ summary: 'Đồng ý hoặc từ chối thẻ xác nhận (đặt, đổi, huỷ lịch tư vấn); phản hồi là luồng SSE' })
  @ApiBody({ type: AiDecisionBodyDto })
  @ApiProduces('text/event-stream')
  decide(
    @Param('threadId') threadId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['chat', 'threads', threadId, 'decision'] });
  }

  @Get('threads')
  @ApiOperation({ summary: 'Danh sách hội thoại của người gọi, mới nhất trước (tối đa 30)' })
  listThreads(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['chat', 'threads'] });
  }

  @Get('threads/:threadId')
  @ApiOperation({ summary: 'Nội dung một hội thoại và thẻ xác nhận đang chờ, dùng khi tải lại trang' })
  getThread(
    @Param('threadId') threadId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['chat', 'threads', threadId] });
  }

  @Delete('threads/:threadId')
  @ApiOperation({ summary: 'Xoá một hội thoại (204)' })
  deleteThread(
    @Param('threadId') threadId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['chat', 'threads', threadId] });
  }
}
