import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import {
  buildAppointmentMail,
  buildEmailVerificationMail,
  buildOrderConfirmedMail,
  buildOrderCreatedMail,
  buildOrderPaidMail,
  buildOrderStatusChangedMail,
  buildPasswordResetMail,
  buildUserRegisteredMail,
  MailContext,
  MailMessage,
} from './mail-content.util';

/** Kiểu chung của mọi hàm dựng thư (`never`: hàm nhận bất kỳ kiểu sự kiện nào đều gán được). */
export type MailBuilder = (event: never, context: MailContext) => MailMessage | null;

/**
 * Cách dựng thư của từng chủ đề Kafka mà mail nghe (bảng ở mục 4.6 của tài liệu thiết kế). Controller và bộ gửi lại
 * dùng chung bảng này, nên thư gửi lại được dựng y như lần đầu.
 */
export const MAIL_BUILDERS: Partial<Record<KAFKA_TOPIC, MailBuilder>> = {
  [KAFKA_TOPIC.USER_REGISTERED]: buildUserRegisteredMail,
  [KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED]: buildEmailVerificationMail,
  [KAFKA_TOPIC.PASSWORD_RESET_REQUESTED]: buildPasswordResetMail,
  [KAFKA_TOPIC.ORDER_CREATED]: buildOrderCreatedMail,
  [KAFKA_TOPIC.ORDER_PAID]: buildOrderPaidMail,
  [KAFKA_TOPIC.ORDER_CONFIRMED]: buildOrderConfirmedMail,
  [KAFKA_TOPIC.ORDER_STATUS_CHANGED]: buildOrderStatusChangedMail,
  [KAFKA_TOPIC.APPOINTMENT_NOTIFICATION]: buildAppointmentMail,
};
