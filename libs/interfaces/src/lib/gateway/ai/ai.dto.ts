import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Các lớp dưới đây CHỈ để mô tả thân request trong Swagger. BFF chuyển nguyên thân sang smart-cosmetics-chatbot dưới dạng luồng,
// không đọc và không kiểm tra; chatbot là nơi kiểm tra và trả lỗi 422 theo khuôn { code, message } của nó.
// Tên trường giữ đúng snake_case của chatbot (smart-cosmetics-chatbot/docs/api.md).

export class AiChatStreamBodyDto {
  @ApiProperty({ description: 'Câu hỏi của khách, 1–2000 ký tự' })
  message: string;

  @ApiPropertyOptional({
    description: 'Mã hội thoại ^[A-Za-z0-9_-]{1,64}$; bỏ trống thì chatbot sinh mã mới',
    nullable: true,
  })
  thread_id?: string | null;

  @ApiPropertyOptional({ description: 'Mã phân tích da gắn với câu hỏi (SA-YYYYMMDD-xxxxxx)', nullable: true })
  skin_analysis_id?: string | null;
}

export class AiDecisionBodyDto {
  @ApiProperty({ enum: ['approve', 'reject'] })
  decision: 'approve' | 'reject';

  @ApiPropertyOptional({ description: 'Lời nhắn kèm khi từ chối', nullable: true })
  message?: string | null;
}

export class AiSkinPhotoDto {
  @ApiProperty({ description: 'Ảnh JPEG dạng data URL hoặc base64' })
  image: string;

  @ApiPropertyOptional({
    description: '478 điểm mốc khuôn mặt [x, y, z]; null với ảnh cận da',
    nullable: true,
    type: 'array',
    items: { type: 'array', items: { type: 'number' } },
  })
  landmarks?: number[][] | null;
}

export class AiSkinAnalysisBodyDto {
  @ApiProperty({ type: [AiSkinPhotoDto], description: '1–3 ảnh' })
  photos: AiSkinPhotoDto[];

  @ApiProperty({ enum: ['upload', 'scan', 'webcam'] })
  source: 'upload' | 'scan' | 'webcam';
}

export class AiSkinAnswersBodyDto {
  @ApiProperty({ description: 'Các câu trả lời: oil, tight, sensitive', type: 'object', additionalProperties: true })
  answers: Record<string, unknown>;

  @ApiPropertyOptional({ default: false, description: 'Khách đồng ý lưu ảnh' })
  keep_photos?: boolean;
}

export class AiSkinRoutineBodyDto {
  @ApiPropertyOptional({ description: 'Giá tối đa mỗi sản phẩm (VNĐ); null là không giới hạn', nullable: true })
  max_price?: number | null;
}

export class AiVisionBodyDto {
  @ApiProperty({ description: 'Ảnh dạng data URL hoặc base64' })
  image: string;
}

export class AiAccountEmailBodyDto {
  @ApiProperty({ example: 'ten@gmail.com' })
  email: string;
}

export class AiAccountEmailVerifyBodyDto {
  @ApiProperty({ description: 'Mã 6 chữ số gửi tới email' })
  code: string;
}

/** Khuôn lỗi của nhóm /ai (giống hệt chatbot): rẽ nhánh theo `code`, `message` là tiếng Việt hiển thị được cho khách. */
export class AiErrorDto {
  @ApiProperty({ example: 'THREAD_NOT_FOUND' })
  code: string;

  @ApiProperty()
  message: string;
}
