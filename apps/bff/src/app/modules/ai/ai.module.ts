import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { BookingModule } from '../booking/booking.module';
import { bffAiConfig } from './ai.config';
import { AiAccountController } from './controllers/ai-account.controller';
import { AiChatController } from './controllers/ai-chat.controller';
import { AiSkinController } from './controllers/ai-skin.controller';
import { AiVisionController } from './controllers/ai-vision.controller';
import { AuthorizerChatbotTokenProvider, ChatbotTokenProvider } from './providers/chatbot-token.provider';
import { AiIdentityService } from './services/ai-identity.service';
import { AiProxyService } from './services/ai-proxy.service';

/**
 * Chuyển tiếp nhóm /ai/* sang smart-cosmetics-chatbot qua HTTP (mục 8 của tài liệu thiết kế).
 * Lưu ý cho main.ts: middleware `aiBodyPassthrough` phải được gắn cho tiền tố `/<prefix>/ai` trước khi Nest
 * đăng ký body parser, để thân request (ảnh tới khoảng 24 MB) được chuyển tiếp dạng luồng.
 */
@Module({
  imports: [
    ConfigModule.forFeature(bffAiConfig),
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.AUTHORIZER_SERVICE)]),
    // `/ai/appointments` đọc lịch hẹn từ dịch vụ booking thay vì chuyển tiếp sang chatbot.
    BookingModule,
  ],
  controllers: [AiChatController, AiSkinController, AiVisionController, AiAccountController],
  providers: [
    AiProxyService,
    AiIdentityService,
    // Nguồn token chatbot: authorizer ký qua TCP. BFF không ký token chatbot; khoá chung chỉ được BFF dùng để xác minh
    // token khách mà chatbot chuyển tiếp ở /internal/booking/* (module booking).
    { provide: ChatbotTokenProvider, useClass: AuthorizerChatbotTokenProvider },
  ],
})
export class AiModule {}
