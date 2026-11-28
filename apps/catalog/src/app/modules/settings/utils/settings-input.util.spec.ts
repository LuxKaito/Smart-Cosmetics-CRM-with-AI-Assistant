import { DEFAULT_SETTINGS } from './settings-defaults';
import { buildMapsUrl, normalizeSettingsInput, SettingsValues } from './settings-input.util';

const current = (): SettingsValues => structuredClone(DEFAULT_SETTINGS);
const errorsOf = (payload: unknown, base = current()) => normalizeSettingsInput(base, payload).errors;
const fieldsWithError = (payload: unknown, base = current()) => errorsOf(payload, base).map((e) => e.split(':')[0]);

describe('DEFAULT_SETTINGS (giá trị khởi tạo)', () => {
  it('theo Hợp đồng dùng chung', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      shop: {
        name: 'LuxBerry Beauty',
        address: '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam',
        hotline: '19006750',
        email: 'luxberry.shop168@gmail.com',
        mapsUrl:
          'https://www.google.com/maps/search/?api=1&query=' +
          encodeURIComponent('LuxBerry Beauty, 225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam'),
        openingHours: '08:00 - 22:00 hằng ngày',
      },
      shipping: { innerHcmFee: 30000, nationwideFee: 50000, freeShippingThreshold: 500000 },
      payment: { holdMinutes: 30 },
      booking: {
        open: '09:00',
        close: '20:00',
        slotMinutes: 30,
        consultants: 2,
        leadMinutes: 120,
        maxDaysAhead: 14,
        maxActivePerCustomer: 2,
      },
    });
  });

  it('chính giá trị khởi tạo cũng qua được bộ kiểm tra', () => {
    expect(normalizeSettingsInput(current(), current()).errors).toEqual([]);
  });
});

describe('normalizeSettingsInput: gộp từng phần', () => {
  it('payload rỗng giữ nguyên mọi thứ', () => {
    expect(normalizeSettingsInput(current(), {})).toEqual({ value: current(), errors: [] });
  });

  it('chỉ đổi trường được gửi, các trường và nhóm khác giữ nguyên', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      shipping: { nationwideFee: 45000 },
      booking: { consultants: 3 },
    });

    expect(errors).toEqual([]);
    expect(value.shipping).toEqual({ innerHcmFee: 30000, nationwideFee: 45000, freeShippingThreshold: 500000 });
    expect(value.booking).toEqual({ ...DEFAULT_SETTINGS.booking, consultants: 3 });
    expect(value.shop).toEqual(DEFAULT_SETTINGS.shop);
    expect(value.payment).toEqual(DEFAULT_SETTINGS.payment);
  });

  it('bỏ qua trường lạ và websiteUrl (lấy từ FRONTEND_URL, không sửa được)', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      shop: { websiteUrl: 'https://gia-mao.example', secret: 'x' },
      extra: { a: 1 },
      updatedBy: 'hacker@example.test',
    });

    expect(errors).toEqual([]);
    expect(value).toEqual(current());
    expect(value.shop).not.toHaveProperty('websiteUrl');
  });

  it('không sửa đối tượng cài đặt đang có', () => {
    const base = current();
    normalizeSettingsInput(base, { shop: { name: 'Tên mới' }, payment: { holdMinutes: 60 } });
    expect(base).toEqual(DEFAULT_SETTINGS);
  });

  it('chuẩn hoá khoảng trắng của chuỗi', () => {
    const { value } = normalizeSettingsInput(current(), { shop: { hotline: '  1900   6750 ' } });
    expect(value.shop.hotline).toBe('1900 6750');
  });

  it('payload hoặc nhóm không phải đối tượng thì báo lỗi', () => {
    expect(errorsOf(null)).toEqual(['payload: phải là một đối tượng JSON']);
    expect(fieldsWithError({ shipping: [1, 2] })).toEqual(['shipping']);
    expect(fieldsWithError({ booking: 'x' })).toEqual(['booking']);
  });

  it('có lỗi thì vẫn trả lỗi của mọi trường sai cùng lúc', () => {
    expect(
      fieldsWithError({ shop: { email: 'sai' }, shipping: { innerHcmFee: -1 }, payment: { holdMinutes: 1 } }),
    ).toEqual(['shop.email', 'shipping.innerHcmFee', 'payment.holdMinutes']);
  });
});

describe('normalizeSettingsInput: link bản đồ', () => {
  it('đổi địa chỉ mà link đang là link tự sinh thì sinh lại theo địa chỉ mới', () => {
    const { value } = normalizeSettingsInput(current(), { shop: { address: '1 Lê Lợi, Quận 1' } });
    expect(value.shop.mapsUrl).toBe(buildMapsUrl('LuxBerry Beauty', '1 Lê Lợi, Quận 1'));
  });

  it('đổi tên cũng sinh lại link tự sinh', () => {
    const { value } = normalizeSettingsInput(current(), { shop: { name: 'LuxBerry' } });
    expect(value.shop.mapsUrl).toBe(buildMapsUrl('LuxBerry', DEFAULT_SETTINGS.shop.address));
  });

  it('link do admin tự nhập thì giữ nguyên khi đổi địa chỉ', () => {
    const base = current();
    base.shop.mapsUrl = 'https://maps.app.goo.gl/abc123';
    const { value } = normalizeSettingsInput(base, { shop: { address: '1 Lê Lợi, Quận 1' } });
    expect(value.shop.mapsUrl).toBe('https://maps.app.goo.gl/abc123');
  });

  it('gửi kèm mapsUrl thì dùng đúng link đó', () => {
    const { value } = normalizeSettingsInput(current(), {
      shop: { address: '1 Lê Lợi, Quận 1', mapsUrl: 'https://maps.app.goo.gl/xyz' },
    });
    expect(value.shop.mapsUrl).toBe('https://maps.app.goo.gl/xyz');
  });

  it('không đổi tên, địa chỉ thì không đụng tới link', () => {
    const { value } = normalizeSettingsInput(current(), { shop: { hotline: '0901234567' } });
    expect(value.shop.mapsUrl).toBe(DEFAULT_SETTINGS.shop.mapsUrl);
  });
});

describe('normalizeSettingsInput: luật kiểm tra', () => {
  it.each([
    [{ shop: { name: '' } }, 'shop.name'],
    [{ shop: { name: '   ' } }, 'shop.name'],
    [{ shop: { name: 123 } }, 'shop.name'],
    [{ shop: { name: 'x'.repeat(256) } }, 'shop.name'],
    [{ shop: { address: 'x'.repeat(501) } }, 'shop.address'],
    [{ shop: { hotline: 'x'.repeat(256) } }, 'shop.hotline'],
    [{ shop: { email: 'khong-phai-email' } }, 'shop.email'],
    [{ shop: { email: `${'a'.repeat(250)}@b.com` } }, 'shop.email'],
    [{ shop: { mapsUrl: 'javascript:alert(1)' } }, 'shop.mapsUrl'],
    [{ shop: { mapsUrl: 'maps.google.com/x' } }, 'shop.mapsUrl'],
    [{ shop: { mapsUrl: `https://maps.google.com/${'a'.repeat(500)}` } }, 'shop.mapsUrl'],
    [{ shop: { openingHours: '' } }, 'shop.openingHours'],
  ])('thông tin cửa hàng: %j bị chặn ở %s', (payload, field) => {
    expect(fieldsWithError(payload)).toEqual([field]);
  });

  it('nhận địa chỉ 500 ký tự, chuỗi 255 ký tự, email và link hợp lệ', () => {
    expect(
      errorsOf({
        shop: {
          name: 'x'.repeat(255),
          address: 'x'.repeat(500),
          email: 'cskh@luxberry.vn',
          mapsUrl: 'http://maps.google.com/?q=1',
        },
      }),
    ).toEqual([]);
  });

  it.each(['innerHcmFee', 'nationwideFee', 'freeShippingThreshold'])(
    'phí giao hàng %s: số nguyên 0 – 10.000.000',
    (field) => {
      expect(errorsOf({ shipping: { [field]: 0 } })).toEqual([]);
      expect(errorsOf({ shipping: { [field]: 10_000_000 } })).toEqual([]);
      expect(fieldsWithError({ shipping: { [field]: -1 } })).toEqual([`shipping.${field}`]);
      expect(fieldsWithError({ shipping: { [field]: 10_000_001 } })).toEqual([`shipping.${field}`]);
      expect(fieldsWithError({ shipping: { [field]: 1.5 } })).toEqual([`shipping.${field}`]);
      expect(fieldsWithError({ shipping: { [field]: '30000' } })).toEqual([`shipping.${field}`]);
    },
  );

  it('thời gian giữ đơn: 5 – 1440 phút', () => {
    expect(errorsOf({ payment: { holdMinutes: 5 } })).toEqual([]);
    expect(errorsOf({ payment: { holdMinutes: 1440 } })).toEqual([]);
    expect(fieldsWithError({ payment: { holdMinutes: 4 } })).toEqual(['payment.holdMinutes']);
    expect(fieldsWithError({ payment: { holdMinutes: 1441 } })).toEqual(['payment.holdMinutes']);
  });

  it('giờ nhận lịch có dạng HH:mm', () => {
    expect(errorsOf({ booking: { open: '00:00', close: '23:59' } })).toEqual([]);
    expect(fieldsWithError({ booking: { open: '9:00' } })).toEqual(['booking.open']);
    expect(fieldsWithError({ booking: { close: '24:00' } })).toEqual(['booking.close']);
    expect(fieldsWithError({ booking: { open: 900 } })).toEqual(['booking.open']);
  });

  it('giờ mở phải trước giờ đóng, xét cả khi chỉ gửi một trong hai', () => {
    expect(errorsOf({ booking: { open: '20:00', close: '09:00' } })).toEqual([
      'booking.close: giờ kết thúc phải sau giờ bắt đầu',
    ]);
    expect(fieldsWithError({ booking: { open: '20:00' } })).toEqual(['booking.close']);
    expect(fieldsWithError({ booking: { close: '08:30' } })).toEqual(['booking.close']);
    expect(fieldsWithError({ booking: { open: '10:00', close: '10:00' } })).toEqual(['booking.close']);
    expect(errorsOf({ booking: { open: '08:00' } })).toEqual([]);
  });

  it('khung giờ chỉ nhận 15, 30, 45, 60 phút', () => {
    [15, 30, 45, 60].forEach((slotMinutes) => expect(errorsOf({ booking: { slotMinutes } })).toEqual([]));
    [0, 20, 90].forEach((slotMinutes) =>
      expect(fieldsWithError({ booking: { slotMinutes } })).toEqual(['booking.slotMinutes']),
    );
  });

  it.each([
    ['consultants', 1, 20],
    ['leadMinutes', 0, 2880],
    ['maxDaysAhead', 1, 90],
    ['maxActivePerCustomer', 1, 10],
  ])('lịch tư vấn %s: từ %i đến %i', (field, min, max) => {
    expect(errorsOf({ booking: { [field]: min } })).toEqual([]);
    expect(errorsOf({ booking: { [field]: max } })).toEqual([]);
    expect(fieldsWithError({ booking: { [field]: min - 1 } })).toEqual([`booking.${field}`]);
    expect(fieldsWithError({ booking: { [field]: max + 1 } })).toEqual([`booking.${field}`]);
  });

  it('trường sai không ghi đè giá trị đang có', () => {
    const { value } = normalizeSettingsInput(current(), { shipping: { innerHcmFee: -5, nationwideFee: 40000 } });
    expect(value.shipping.innerHcmFee).toBe(30000);
    expect(value.shipping.nationwideFee).toBe(40000);
  });
});
