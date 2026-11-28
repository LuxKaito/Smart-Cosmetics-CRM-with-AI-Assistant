import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { Product } from '../product/entities/product.entity';
import { ProductModule } from '../product/product.module';
import { StockReservation } from '../stock/entities/stock-reservation.entity';
import { ReviewController } from './controllers/review.controller';
import { Review } from './entities/review.entity';
import { PurchaseVerifierService } from './services/purchase-verifier.service';
import { ReviewService } from './services/review.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Review, Product, StockReservation]),
    // Hỏi dịch vụ order "khách đã có đơn đã giao chứa sản phẩm này chưa" cho các đơn lịch sử.
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.ORDER_SERVICE)]),
    // Sau khi tạo đánh giá: phát product-upserted (điểm, số đánh giá mới) để ai-bridge đồng bộ sang chatbot.
    ProductModule,
  ],
  controllers: [ReviewController],
  providers: [ReviewService, PurchaseVerifierService],
})
export class ReviewModule {}
