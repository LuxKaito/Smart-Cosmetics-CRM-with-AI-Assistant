import { IsArray, IsBoolean, IsNotEmpty, IsNumber, IsString, Min } from 'class-validator';
import { KAFKA_GROUP } from '@common/constants/enum/kafka.enum';
import { normalizeBaseUrl, parseCodeFilter } from '../app/modules/sync/utils/chatbot-mapping.util';

/** statement_timeout của pool kết nối tới database chatbot (ChatbotRepository). */
export const STATEMENT_TIMEOUT_MS = 10_000;

/** "1,5,15,60" (phút) -> mili giây; thiếu hoặc sai thì dùng mặc định. */
const parseMinutes = (value: string | undefined, fallback: number[]): number[] => {
  const minutes = (value ?? '')
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((minute) => Number.isFinite(minute) && minute > 0);
  return (minutes.length > 0 ? minutes : fallback).map((minute) => minute * 60_000);
};

/** Kết nối tới PostgreSQL của smart-cosmetics-chatbot bằng vai trò app_rw (`CHATBOT_DB_*`). */
export class ChatbotDbConfiguration {
  @IsString()
  @IsNotEmpty()
  HOST: string;

  @IsNumber()
  PORT: number;

  @IsString()
  @IsNotEmpty()
  DATABASE: string;

  @IsString()
  @IsNotEmpty()
  USERNAME: string;

  @IsString()
  PASSWORD: string;

  /** Số kết nối tối đa; dịch vụ xử lý sự kiện lần lượt nên chỉ cần ít. */
  @IsNumber()
  @Min(1)
  POOL_MAX: number;

  constructor() {
    this.HOST = process.env['CHATBOT_DB_HOST'] || 'localhost';
    this.PORT = Number(process.env['CHATBOT_DB_PORT']) || 5433;
    this.DATABASE = process.env['CHATBOT_DB_NAME'] || 'smart_cosmetics';
    this.USERNAME = process.env['CHATBOT_DB_USERNAME'] || 'app_rw';
    this.PASSWORD = process.env['CHATBOT_DB_PASSWORD'] || '';
    this.POOL_MAX = Number(process.env['CHATBOT_DB_POOL_MAX']) || 4;
  }
}

/** Cách ai-bridge nghe Kafka và ghi sang chatbot. */
export class BridgeConfiguration {
  /** Nhóm consumer Kafka của dịch vụ. */
  @IsString()
  @IsNotEmpty()
  KAFKA_GROUP_ID: string;

  /**
   * true: nhóm consumer MỚI đọc lại mọi sự kiện đang có trong chủ đề (dựng lại bản sao từ đầu).
   * Mặc định false: chỉ nhận sự kiện mới; phần thiếu do tác vụ phát lại ban đêm của bên phát bù.
   */
  @IsBoolean()
  FROM_BEGINNING: boolean;

  /** Giá trị cột orders.channel của đơn đặt qua hệ thống. Dữ liệu gốc của chatbot có "Website", "App", "Cửa hàng". */
  @IsString()
  @IsNotEmpty()
  ORDER_CHANNEL: string;

  /**
   * Chế độ chạy thử: chỉ đồng bộ bản ghi có mã bắt đầu bằng một trong các tiền tố này (ví dụ "KH999,DH9999,SP9999").
   * Để trống (mặc định, và là cách chạy thật) thì đồng bộ mọi mã.
   */
  @IsArray()
  @IsString({ each: true })
  ONLY_CODES: string[];

  /**
   * Số lần ghi tối đa NGAY TRONG hàm xử lý sự kiện khi database chatbot tạm thời không trả lời. Còn lỗi thì sự kiện
   * sang chủ đề `ai-bridge.retry` (không bị bỏ). Số lần thực tế còn bị giới hạn bởi INLINE_RETRY_BUDGET_MS.
   */
  @IsNumber()
  @Min(1)
  MAX_ATTEMPTS: number;

  /** Khoảng chờ giữa hai lần ghi trong hàm xử lý: lần thứ n chờ n × giá trị này. */
  @IsNumber()
  @Min(0)
  RETRY_DELAY_MS: number;

  /**
   * Tổng thời gian tối đa một sự kiện được giữ trong hàm xử lý (mặc định 15 giây). kafkajs chỉ gửi heartbeat giữa các
   * thông điệp, hàm xử lý chạy lâu hơn session timeout (mặc định 30 giây, main.ts đặt 60 giây) thì consumer bị loại
   * khỏi nhóm. Không bắt đầu lần thử mới nếu lần đó có thể vượt ngân sách này.
   */
  @IsNumber()
  @Min(1000)
  INLINE_RETRY_BUDGET_MS: number;

  /** Thời gian dài nhất một lần ghi có thể chạy (statement_timeout của pool), dùng để quyết định còn kịp thử lại không. */
  @IsNumber()
  @Min(0)
  ATTEMPT_TIMEOUT_MS: number;

  /** Khoảng chờ trước mỗi lần ghi lại từ `ai-bridge.retry`, theo số lần đã thất bại (mặc định 1, 5, 15, 60 phút). */
  @IsArray()
  @IsNumber({}, { each: true })
  RETRY_DELAYS_MS: number[];

  /** Quá thời gian này kể từ lần lỗi đầu mà vẫn chưa ghi được thì sự kiện sang `ai-bridge.dead` (mặc định 24 giờ). */
  @IsNumber()
  @Min(60_000)
  RETRY_MAX_AGE_MS: number;

  /** Nhóm consumer riêng của chủ đề `ai-bridge.retry`. */
  @IsString()
  @IsNotEmpty()
  RETRY_GROUP_ID: string;

  /** Địa chỉ frontend của cửa hàng (biến FRONTEND_URL sẵn có), dùng làm link sản phẩm bên chatbot; không có dấu / cuối. */
  @IsString()
  @IsNotEmpty()
  FRONTEND_URL: string;

  /** Thời hạn chờ một lời gọi TCP tới user-access, catalog, authorizer. */
  @IsNumber()
  @Min(1000)
  REMOTE_TIMEOUT_MS: number;

  /** Chu kỳ đọc notification_outbox của chatbot và phát thư lịch hẹn sang Kafka (mặc định 5 giây). */
  @IsNumber()
  @Min(500)
  OUTBOX_INTERVAL_MS: number;

  constructor() {
    this.KAFKA_GROUP_ID = process.env['AI_BRIDGE_KAFKA_GROUP_ID'] || KAFKA_GROUP.AI_BRIDGE;
    this.FROM_BEGINNING = process.env['AI_BRIDGE_FROM_BEGINNING'] === 'true';
    this.ORDER_CHANNEL = process.env['AI_BRIDGE_ORDER_CHANNEL'] || 'Website';
    this.ONLY_CODES = parseCodeFilter(process.env['AI_BRIDGE_ONLY_CODES']);
    this.MAX_ATTEMPTS = Number(process.env['AI_BRIDGE_MAX_ATTEMPTS']) || 3;
    this.RETRY_DELAY_MS = Number(process.env['AI_BRIDGE_RETRY_DELAY_MS']) || 1000;
    this.INLINE_RETRY_BUDGET_MS = Number(process.env['AI_BRIDGE_INLINE_RETRY_BUDGET_MS']) || 15_000;
    this.ATTEMPT_TIMEOUT_MS = STATEMENT_TIMEOUT_MS;
    this.RETRY_DELAYS_MS = parseMinutes(process.env['AI_BRIDGE_RETRY_DELAYS_MINUTES'], [1, 5, 15, 60]);
    this.RETRY_MAX_AGE_MS = (Number(process.env['AI_BRIDGE_RETRY_MAX_AGE_HOURS']) || 24) * 60 * 60 * 1000;
    this.RETRY_GROUP_ID = process.env['AI_BRIDGE_RETRY_GROUP_ID'] || KAFKA_GROUP.AI_BRIDGE_RETRY;
    this.FRONTEND_URL = normalizeBaseUrl(process.env['FRONTEND_URL'] || 'http://localhost:3000');
    this.REMOTE_TIMEOUT_MS = Number(process.env['AI_BRIDGE_REMOTE_TIMEOUT_MS']) || 10_000;
    this.OUTBOX_INTERVAL_MS = Number(process.env['AI_BRIDGE_OUTBOX_INTERVAL_MS']) || 5000;
  }
}

/** API của smart-cosmetics-chatbot mà ai-bridge gọi: cập nhật đồ thị tri thức cho các sản phẩm vừa đổi (Task 3.4). */
export class ChatbotApiConfiguration {
  /** `CHATBOT_URL` (dùng chung với BFF); trong Docker là http://chatbot-api:8000. */
  @IsString()
  @IsNotEmpty()
  URL: string;

  /** Chu kỳ gửi danh sách mã sản phẩm đã đổi (mặc định 30 giây). */
  @IsNumber()
  @Min(1000)
  KG_FLUSH_INTERVAL_MS: number;

  /** Đủ số mã này thì gửi ngay, không chờ hết chu kỳ (mặc định 100). */
  @IsNumber()
  @Min(1)
  KG_FLUSH_SIZE: number;

  /** Thời hạn một lời gọi HTTP tới chatbot. */
  @IsNumber()
  @Min(1000)
  HTTP_TIMEOUT_MS: number;

  constructor() {
    this.URL = normalizeBaseUrl(process.env['CHATBOT_URL'] || 'http://localhost:8000');
    this.KG_FLUSH_INTERVAL_MS = Number(process.env['AI_BRIDGE_KG_FLUSH_INTERVAL_MS']) || 30_000;
    this.KG_FLUSH_SIZE = Number(process.env['AI_BRIDGE_KG_FLUSH_SIZE']) || 100;
    this.HTTP_TIMEOUT_MS = Number(process.env['AI_BRIDGE_CHATBOT_HTTP_TIMEOUT_MS']) || 30_000;
  }
}
