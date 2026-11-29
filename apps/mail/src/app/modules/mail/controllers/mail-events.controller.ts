import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import {
  AppointmentNotificationEvent,
  EmailVerificationRequestedEvent,
  OrderEvent,
  PasswordResetRequestedEvent,
  UserRegisteredEvent,
} from '@common/interfaces/queue/events.interface';
import { MailEventsService } from '../services/mail-events.service';
import {
  buildAppointmentMail,
  buildEmailVerificationMail,
  buildOrderConfirmedMail,
  buildOrderCreatedMail,
  buildOrderPaidMail,
  buildOrderStatusChangedMail,
  buildPasswordResetMail,
  buildUserRegisteredMail,
} from '../utils/mail-content.util';

/** Các sự kiện Kafka mà mail nghe (bảng ở mục 4.6 của tài liệu thiết kế). Mỗi hàm chỉ chọn cách dựng thư. */
@Controller()
export class MailEventsController {
  constructor(private readonly mailEvents: MailEventsService) {}

  @EventPattern(KAFKA_TOPIC.USER_REGISTERED)
  async onUserRegistered(@Payload() event: UserRegisteredEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.USER_REGISTERED, event, buildUserRegisteredMail);
  }

  @EventPattern(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED)
  async onEmailVerificationRequested(@Payload() event: EmailVerificationRequestedEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED, event, buildEmailVerificationMail);
  }

  @EventPattern(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED)
  async onPasswordResetRequested(@Payload() event: PasswordResetRequestedEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, event, buildPasswordResetMail);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_CREATED)
  async onOrderCreated(@Payload() event: OrderEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.ORDER_CREATED, event, buildOrderCreatedMail);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_PAID)
  async onOrderPaid(@Payload() event: OrderEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.ORDER_PAID, event, buildOrderPaidMail);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_CONFIRMED)
  async onOrderConfirmed(@Payload() event: OrderEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.ORDER_CONFIRMED, event, buildOrderConfirmedMail);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_STATUS_CHANGED)
  async onOrderStatusChanged(@Payload() event: OrderEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.ORDER_STATUS_CHANGED, event, buildOrderStatusChangedMail);
  }

  /** Thư lịch hẹn tư vấn: ai-bridge phát từ notification_outbox của chatbot. */
  @EventPattern(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION)
  async onAppointmentNotification(@Payload() event: AppointmentNotificationEvent): Promise<void> {
    await this.mailEvents.handle(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, event, buildAppointmentMail);
  }
}
