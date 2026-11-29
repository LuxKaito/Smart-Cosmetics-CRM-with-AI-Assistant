import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { CheckoutSummaryResponseDto } from '@common/interfaces/gateway/checkout/checkout.dto';
import { CheckoutSummaryTcpRequest } from '@common/interfaces/tcp/order';
import { rpcError } from '@common/utils/rpc.util';
import { Cart } from '../../cart/entities/cart.entity';
import { CartService } from '../../cart/services/cart.service';
import { CatalogGateway } from '../../integration/services/catalog.gateway';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { EvaluatedVoucher, VoucherService } from '../../voucher/services/voucher.service';
import { CheckoutPaymentMethod, enabledPaymentMethods } from '../utils/payment-methods.util';
import {
  calculateShipping,
  calculateTotal,
  effectiveUnitPrice,
  PricedCart,
  PricedLine,
  priceLines,
  PricingLineInput,
  ShippingQuote,
} from '../utils/pricing.util';

/** Dòng của tóm tắt thanh toán: bỏ khoá dòng flash (chỉ dùng nội bộ), thêm cờ để frontend gắn nhãn "Flash sale". */
export const toSummaryItem = ({ flashSaleItemId, ...item }: PricedLine) => ({ ...item, flash_sale: !!flashSaleItemId });

/** Kết quả tính tiền của giỏ hiện tại; tóm tắt thanh toán và đặt hàng cùng dùng một kết quả này. */
export interface CheckoutCalculation {
  cart: Cart;
  priced: PricedCart;
  /** Ví voucher của khách đã xét với tiền hàng của giỏ. */
  wallet: EvaluatedVoucher[];
  /** Voucher được áp dụng; null khi khách không nhập mã. */
  applied: EvaluatedVoucher | null;
  voucherDiscount: number;
  shipping: ShippingQuote;
  total: number;
  /**
   * Thời gian giữ đơn chờ chuyển khoản (phút) của cài đặt đọc cùng lúc với phí giao hàng; saga đặt hàng dùng số này
   * tính hạn thanh toán SePay, nên không phải gọi catalog trong transaction.
   */
  holdMinutes: number;
  /** Phương thức thanh toán đang bật trong cài đặt đọc cùng lúc; đặt hàng chỉ nhận một trong các phương thức này. */
  paymentMethods: CheckoutPaymentMethod[];
}

@Injectable()
export class CheckoutService {
  constructor(
    private readonly cartService: CartService,
    private readonly catalogGateway: CatalogGateway,
    private readonly settingsGateway: SettingsGateway,
    private readonly voucherService: VoucherService,
  ) {}

  async getSummary(request: CheckoutSummaryTcpRequest, processId?: string): Promise<CheckoutSummaryResponseDto> {
    const result = await this.calculate(request.customerCode, request, processId);

    return {
      cartId: result.cart.id,
      items: result.priced.items.map(toSummaryItem),
      subtotal: result.priced.subtotal,
      discount: result.priced.itemDiscount + result.voucherDiscount,
      itemDiscount: result.priced.itemDiscount,
      voucherDiscount: result.voucherDiscount,
      voucher: result.applied ? this.voucherService.toDto(result.applied) : null,
      availableVouchers: result.wallet.map((entry) => this.voucherService.toDto(entry)),
      shippingFee: result.shipping.fee,
      total: result.total,
      shipping: result.shipping,
      availablePaymentMethods: result.paymentMethods,
    };
  }

  /**
   * Tính lại toàn bộ tiền ở phía máy chủ (mục 6.5 của thiết kế): giá và tồn kho lấy từ catalog ngay lúc này,
   * không dùng số liệu trình duyệt gửi lên và không dùng giá đã chụp trong giỏ. Phí giao hàng và thời gian giữ đơn lấy
   * từ cài đặt cửa hàng; chưa đọc được cài đặt lần nào thì báo SETTINGS_UNAVAILABLE (503), không tự đoán số.
   */
  async calculate(
    customerCode: string,
    input: { province?: string | null; voucherCode?: string | null },
    processId?: string,
  ): Promise<CheckoutCalculation> {
    const cart = await this.cartService.findCustomerCart(customerCode);
    if (!cart || cart.items.length === 0) throw rpcError(ERROR_CODE.CART_EMPTY, HttpStatus.BAD_REQUEST);

    const settings = await this.settingsGateway.get(processId);

    const products = await this.catalogGateway.getProducts(
      cart.items.map((item) => item.productCode),
      processId,
    );

    const now = new Date();
    const lines = cart.items.map((item): PricingLineInput => {
      const product = products.get(item.productCode);
      if (!product || !product.isActive) {
        throw rpcError(ERROR_CODE.PRODUCT_INACTIVE, HttpStatus.BAD_REQUEST, {
          productCode: item.productCode,
          name: item.nameSnapshot,
        });
      }
      if (product.stockQuantity < item.quantity) {
        throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, {
          productCode: item.productCode,
          name: product.name,
          available: product.stockQuantity,
        });
      }
      // Cùng hàm với giỏ hàng; ở đây vượt giới hạn mỗi đơn là lỗi (quy tắc 4), không lặng lẽ tính giá thường.
      const price = effectiveUnitPrice(product, item.quantity, now);
      if (price.limitExceeded) {
        throw rpcError(ERROR_CODE.FLASH_SALE_LIMIT_EXCEEDED, HttpStatus.BAD_REQUEST, {
          productCode: product.code,
          limit: price.perOrderLimit,
        });
      }
      return {
        productCode: product.code,
        name: product.name,
        image: product.imageUrl,
        quantity: item.quantity,
        salePrice: product.salePrice,
        originalPrice: product.originalPrice,
        priceSnapshot: item.priceSnapshot,
        ...(price.flashSaleItemId ? { flashSaleItemId: price.flashSaleItemId, flashPrice: price.unitPrice } : {}),
      };
    });

    const priced = priceLines(lines);
    const wallet = await this.voucherService.evaluateWallet(customerCode, priced.merchandiseTotal);
    const applied = input.voucherCode?.trim() ? this.voucherService.pickFromWallet(wallet, input.voucherCode) : null;
    const voucherDiscount = applied?.evaluation.discountAmount ?? 0;
    const shipping = calculateShipping(input.province, priced.merchandiseTotal, settings.shipping, new Date());

    return {
      cart,
      priced,
      wallet,
      applied,
      voucherDiscount,
      shipping,
      total: calculateTotal(priced.merchandiseTotal, shipping.fee, voucherDiscount),
      holdMinutes: settings.payment.holdMinutes,
      paymentMethods: enabledPaymentMethods(settings.payment.methods),
    };
  }
}
