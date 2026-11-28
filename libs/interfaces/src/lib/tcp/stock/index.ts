import {
  ReleaseStockTcpRequest,
  ReserveStockTcpRequest,
  StockItem,
  StockOperationTcpResponse,
} from '../contracts/catalog.contract';

// Kiểu của các thông điệp tồn kho. Giữ và trả hàng là hợp đồng với dịch vụ order (contracts/catalog.contract.ts);
// file này gom lại và thêm phần chỉ riêng catalog có.
export type { ReleaseStockTcpRequest, ReserveStockTcpRequest, StockItem, StockOperationTcpResponse };

/** catalog.stock.commit: chốt phần đang giữ của một đơn thành đã bán (đơn đã giao). */
export interface CommitStockTcpRequest {
  orderCode: string;
}
