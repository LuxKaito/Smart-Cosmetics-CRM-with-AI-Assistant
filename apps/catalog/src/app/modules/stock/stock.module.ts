import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductModule } from '../product/product.module';
import { OrderEventsController } from './controllers/order-events.controller';
import { StockController } from './controllers/stock.controller';
import { StockReservation } from './entities/stock-reservation.entity';
import { StockService } from './services/stock.service';

@Module({
  imports: [TypeOrmModule.forFeature([StockReservation]), ProductModule],
  controllers: [StockController, OrderEventsController],
  providers: [StockService],
  exports: [StockService],
})
export class StockModule {}
