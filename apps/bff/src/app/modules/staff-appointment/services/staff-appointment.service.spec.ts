import { CallHandler, ExecutionContext, HttpException, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, from } from 'rxjs';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { Permissions } from '@common/decorators/permission.decorator';
import { ExceptionInterceptor } from '@common/interceptors/exception.interceptor';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { ChatbotIdentity, ChatbotTokenProvider } from '../../ai/providers/chatbot-token.provider';
import { StaffAppointmentController } from '../controllers/staff-appointment.controller';
import { StaffAppointmentService } from './staff-appointment.service';

const STAFF: AuthorizedUser = {
  id: '7',
  keycloakUserId: 'kc-7',
  customerCode: null,
  email: 'staff@example.com',
  name: 'Nhân viên',
  role: 'staff',
  roles: [],
  permissions: [PERMISSION.APPOINTMENT_GET_ALL, PERMISSION.APPOINTMENT_UPDATE_STATUS],
  isBlocked: false,
  emailVerified: true,
};

const ITEM = {
  appointment_id: 'LB-20261129-001',
  status: 'confirmed',
  service_code: 'skin_check',
  service: 'Soi da',
  start: '2026-11-29T09:00:00+07:00',
  end: '2026-11-29T09:30:00+07:00',
  date_label: '29/11/2026',
  time_label: '09:00 – 09:30',
  minutes: 30,
  location: 'LuxBerry',
  note: '',
  seat: 1,
  customer_id: 'KH0412',
  customer_name: 'Khách',
  customer_phone: null,
};

class FakeTokens extends ChatbotTokenProvider {
  readonly requested: ChatbotIdentity[] = [];
  readonly invalidated: ChatbotIdentity[] = [];
  private counter = 0;
  fail = false;

  async getToken(identity: ChatbotIdentity): Promise<string> {
    if (this.fail) throw new Error('authorizer không trả lời');
    this.requested.push(identity);
    this.counter += 1;
    return `token-${this.counter}`;
  }

  invalidate(identity: ChatbotIdentity): void {
    this.invalidated.push(identity);
  }
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const config = { chatbotUrl: 'http://chatbot-api:8000', chatbotApiPrefix: '/api/v1' } as never;

/** Cho lỗi đi qua ExceptionInterceptor thật để kiểm đúng thứ frontend nhận: HTTP status và `message` của khuôn. */
const envelopeOf = async (
  run: () => Promise<unknown>,
): Promise<{ status: number; body: ResponseDto<{ code: string }> }> => {
  const context = { switchToHttp: () => ({ getRequest: () => ({}) }) } as unknown as ExecutionContext;
  const handler: CallHandler = { handle: () => from(run()) };
  try {
    await firstValueFrom(new ExceptionInterceptor().intercept(context, handler));
  } catch (error) {
    const exception = error as HttpException;
    return { status: exception.getStatus(), body: exception.getResponse() as ResponseDto<{ code: string }> };
  }
  throw new Error('Lẽ ra phải lỗi');
};

// Các ca lỗi cố ý làm dịch vụ ghi log lỗi; tắt log để kết quả test dễ đọc.
beforeAll(() => Logger.overrideLogger(false));
afterAll(() => Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']));

describe('StaffAppointmentService', () => {
  let tokens: FakeTokens;
  let service: StaffAppointmentService;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    tokens = new FakeTokens();
    service = new StaffAppointmentService(config, tokens);
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => fetchMock.mockRestore());

  const lastCall = () => {
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    return { url, init, headers: init.headers as Record<string, string> };
  };

  it('GET: gọi chatbot bằng token nhân viên, đúng ngày, đổi sang camelCase', async () => {
    fetchMock.mockResolvedValueOnce(json(200, [ITEM]));
    const result = await service.list('2026-11-29', STAFF, 'p-1');

    expect(tokens.requested).toEqual([{ staffUserId: '7' }]);
    const { url, init, headers } = lastCall();
    expect(url).toBe('http://chatbot-api:8000/api/v1/staff/appointments?date=2026-11-29');
    expect(init.method).toBe('GET');
    expect(headers['authorization']).toBe('Bearer token-1');
    expect(headers['x-request-id']).toBe('p-1');
    expect(result.date).toBe('2026-11-29');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'LB-20261129-001',
      customerCode: 'KH0412',
      customerPhone: null,
      timeLabel: '09:00 – 09:30',
    });
  });

  it('GET không có ngày: hỏi chatbot ngày hôm nay theo giờ Việt Nam (luôn gửi ngày cụ thể)', async () => {
    fetchMock.mockResolvedValueOnce(json(200, []));
    const result = await service.list(undefined, STAFF);
    expect(result.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lastCall().url).toBe(`http://chatbot-api:8000/api/v1/staff/appointments?date=${result.date}`);
  });

  it('GET với ngày không có thật: 400, không gọi chatbot', async () => {
    const { status, body } = await envelopeOf(() => service.list('2026-02-30', STAFF));
    expect(status).toBe(400);
    expect(body.data?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PATCH: gửi đúng thân, trả lịch hẹn đã cập nhật', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ...ITEM, status: 'completed' }));
    const result = await service.updateStatus('LB-20261129-001', 'completed', STAFF);

    const { url, init, headers } = lastCall();
    expect(url).toBe('http://chatbot-api:8000/api/v1/staff/appointments/LB-20261129-001');
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe('{"status":"completed"}');
    expect(headers['content-type']).toBe('application/json');
    expect(result.appointment.status).toBe('completed');
  });

  it('PATCH với mã lịch hẹn sai dạng: 400, không gọi chatbot', async () => {
    const { status, body } = await envelopeOf(() => service.updateStatus('DH000001', 'completed', STAFF));
    expect(status).toBe(400);
    expect(body.data?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [409, { code: 'TOO_EARLY', message: 'Chưa tới giờ hẹn 09:00 ngày 29/11/2026 nên chưa chốt được.' }, 'CONFLICT'],
    [409, { code: 'INVALID_STATUS', message: 'Lịch hẹn này đã được huỷ.' }, 'CONFLICT'],
    [404, { code: 'NOT_FOUND', message: 'Không tìm thấy lịch hẹn LB-20261129-999.' }, 'NOT_FOUND'],
    [422, { code: 'VALIDATION_ERROR', message: 'status không hợp lệ.' }, 'UNPROCESSABLE_ENTITY'],
  ])(
    'PATCH: chatbot %i -> cùng mã HTTP, frontend nhận nguyên thông báo của chatbot',
    async (status, chatbotBody, code) => {
      fetchMock.mockResolvedValueOnce(json(status, chatbotBody));
      const result = await envelopeOf(() => service.updateStatus('LB-20261129-999', 'no_show', STAFF));
      expect(result.status).toBe(status);
      expect(result.body.success).toBe(false);
      expect(result.body.message).toBe(chatbotBody.message);
      expect(result.body.data?.code).toBe(code);
    },
  );

  it('chatbot không kết nối được: 503 SERVICE_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    const { status, body } = await envelopeOf(() => service.list('2026-11-29', STAFF));
    expect(status).toBe(503);
    expect(body.data?.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('chatbot lỗi 500 hoặc trả dữ liệu sai dạng: 503', async () => {
    fetchMock.mockResolvedValueOnce(json(500, { code: 'INTERNAL_ERROR', message: 'boom' }));
    expect((await envelopeOf(() => service.list('2026-11-29', STAFF))).status).toBe(503);

    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    expect((await envelopeOf(() => service.list('2026-11-29', STAFF))).status).toBe(503);

    fetchMock.mockResolvedValueOnce(json(200, { items: [] }));
    expect((await envelopeOf(() => service.list('2026-11-29', STAFF))).status).toBe(503);
  });

  it('không lấy được token: 503, không gọi chatbot', async () => {
    tokens.fail = true;
    expect((await envelopeOf(() => service.list('2026-11-29', STAFF))).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('chatbot 401: bỏ token cũ, thử lại một lần bằng token mới', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { code: 'INVALID_TOKEN', message: 'Token hết hạn' }))
      .mockResolvedValueOnce(json(200, [ITEM]));
    const result = await service.list('2026-11-29', STAFF);
    expect(result.items).toHaveLength(1);
    expect(tokens.invalidated).toEqual([{ staffUserId: '7' }]);
    expect(lastCall().headers['authorization']).toBe('Bearer token-2');
  });

  it('chatbot vẫn 401 sau khi thử lại, hoặc 403: 503 (không trả 401 khiến frontend làm mới phiên cửa hàng)', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { code: 'INVALID_TOKEN' }))
      .mockResolvedValueOnce(json(401, { code: 'INVALID_TOKEN' }));
    expect((await envelopeOf(() => service.list('2026-11-29', STAFF))).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValueOnce(json(403, { code: 'FORBIDDEN' }));
    expect((await envelopeOf(() => service.updateStatus('LB-20261129-001', 'completed', STAFF))).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('StaffAppointmentController', () => {
  const reflector = new Reflector();

  it('xem lịch cần quyền appointment.get_all, chốt kết quả cần appointment.update_status', () => {
    expect(reflector.get(Permissions, StaffAppointmentController.prototype.list)).toEqual([
      PERMISSION.APPOINTMENT_GET_ALL,
    ]);
    expect(reflector.get(Permissions, StaffAppointmentController.prototype.updateStatus)).toEqual([
      PERMISSION.APPOINTMENT_UPDATE_STATUS,
    ]);
  });

  it('trả dữ liệu trong khuôn ResponseDto', async () => {
    const appointments = {
      list: jest.fn().mockResolvedValue({ date: '2026-11-29', items: [] }),
      updateStatus: jest.fn().mockResolvedValue({ appointment: { id: 'LB-20261129-001' } }),
    } as unknown as StaffAppointmentService;
    const controller = new StaffAppointmentController(appointments);

    const listed = await controller.list({ date: '2026-11-29' }, STAFF, 'p-1');
    expect(listed).toBeInstanceOf(ResponseDto);
    expect(listed).toMatchObject({ success: true, data: { date: '2026-11-29', items: [] } });
    expect(appointments.list).toHaveBeenCalledWith('2026-11-29', STAFF, 'p-1');

    const updated = await controller.updateStatus('LB-20261129-001', { status: 'no_show' }, STAFF, 'p-2');
    expect(updated).toMatchObject({ success: true, data: { appointment: { id: 'LB-20261129-001' } } });
    expect(appointments.updateStatus).toHaveBeenCalledWith('LB-20261129-001', 'no_show', STAFF, 'p-2');
  });
});
