import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { SepayWebhookController } from './controllers/sepay-webhook.controller';
import { SepaySignatureGuard } from './guards/sepay-signature.guard';

@Module({
  imports: [OrderClientModule],
  controllers: [SepayWebhookController],
  providers: [SepaySignatureGuard],
})
export class WebhookModule {}
