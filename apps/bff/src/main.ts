import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { aiBodyPassthrough } from './app/modules/ai/middlewares/ai-body-passthrough.middleware';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';

async function bootstrap() {
  try {
    // rawBody: giữ nguyên các byte của thân request để kiểm chữ ký webhook SePay.
    const app = await NestFactory.create(AppModule, { rawBody: true });
    // BFF xác thực bằng cookie httpOnly (access_token, refresh_token, cart_token).
    app.use(cookieParser());
    const globalPrefix = AppModule.CONFIGURATION.GLOBAL_PREFIX;
    app.setGlobalPrefix(globalPrefix);
    // Nhóm /ai chuyển tiếp thân request (ảnh phân tích da tới khoảng 24 MB) sang chatbot dạng luồng: phải gắn TRƯỚC
    // khi Nest đăng ký body parser (lúc listen) để parser JSON toàn cục bỏ qua riêng nhóm này. Các đường khác,
    // kể cả rawBody của webhook, không đổi.
    app.use(`/${globalPrefix}/ai`, aiBodyPassthrough);
    app.useGlobalPipes(new ValidationPipe({ transform: true }));

    // Frontend gửi cookie, nên phải khai đúng nguồn được phép; trình duyệt từ chối '*' khi có credentials.
    app.enableCors({
      origin: AppModule.CONFIGURATION.APP_CONFIG.CORS_ORIGINS,
      credentials: true,
    });

    const config = new DocumentBuilder()
      .setTitle('Cosmetics-bff API')
      .setDescription('The cosmetics-bff API description')
      .setVersion('1.0.0')
      .addCookieAuth('access_token')
      .addBearerAuth({
        description: 'Default JWT Authorization',
        type: 'http',
        in: 'header',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
      })
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, config);
    SwaggerModule.setup(`${globalPrefix}/docs`, app, documentFactory);

    const port = AppModule.CONFIGURATION.APP_CONFIG.PORT;
    await app.listen(port);
    Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
    Logger.log(`🚀 Swagger is running on: http://localhost:${port}/${globalPrefix}/docs`);
  } catch (error) {
    Logger.error('❌ Application failed to start:', error);
  }
}

bootstrap();
