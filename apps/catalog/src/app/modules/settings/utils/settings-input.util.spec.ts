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
        highlights: [
          { icon: 'truck', title: 'Giao hàng miễn phí', subtitle: 'Đơn từ 500.000đ' },
          { icon: 'gift', title: 'Gói quà miễn phí', subtitle: 'Theo yêu cầu khi đặt hàng' },
          { icon: 'receipt', title: 'Xuất hoá đơn VAT', subtitle: 'Theo yêu cầu khi đặt hàng' },
          { icon: 'lipstick', title: 'Khắc son miễn phí', subtitle: 'Cá nhân hoá món quà của bạn' },
          { icon: 'refresh', title: 'Đổi trả trong 7 ngày', subtitle: 'Theo chính sách đổi trả' },
        ],
        socials: { facebook: null, instagram: null, tiktok: null, youtube: null, zalo: null },
        announcements: [
          'Miễn phí giao hàng cho đơn từ 500.000đ',
          'Cam kết 100% hàng chính hãng, nguồn gốc rõ ràng',
          'Ưu đãi mới cập nhật mỗi tuần, xem ngay mục Khuyến mãi',
        ],
        featuredCategories: [],
      },
      shipping: {
        innerHcmFee: 30000,
        nationwideFee: 50000,
        freeShippingThreshold: 500000,
        innerProvinces: ['Hồ Chí Minh', 'Sài Gòn', 'HCM', 'TPHCM', 'SG'],
        innerDays: { min: 1, max: 2 },
        nationwideDays: { min: 3, max: 5 },
      },
      payment: { holdMinutes: 30, methods: { cod: true, sepay: true } },
      booking: {
        open: '09:00',
        close: '20:00',
        slotMinutes: 30,
        consultants: 2,
        rooms: ['Phòng tư vấn 1', 'Phòng tư vấn 2'],
        leadMinutes: 120,
        maxDaysAhead: 14,
        maxActivePerCustomer: 2,
        services: [
          {
            code: 'soi_da',
            name: 'Soi da & tư vấn chăm sóc da 1:1',
            minutes: 30,
            description: expect.any(String),
            prepare: [
              'Để mặt mộc hoặc trang điểm thật nhẹ để chuyên viên xem da chính xác hơn.',
              'Mang theo (hoặc chụp ảnh) các sản phẩm bạn đang dùng.',
              'Ghi lại những thành phần từng làm bạn kích ứng, nếu có.',
            ],
            active: true,
          },
          {
            code: 'tu_van_routine',
            name: 'Tư vấn routine & sản phẩm cá nhân hoá',
            minutes: 45,
            description: expect.any(String),
            prepare: [
              'Nghĩ trước mục tiêu chăm da và khoảng ngân sách mỗi tháng.',
              'Mang theo (hoặc chụp ảnh) các sản phẩm bạn đang dùng.',
              'Ghi lại những thành phần từng làm bạn kích ứng, nếu có.',
            ],
            active: true,
          },
        ],
      },
      loyalty: {
        tiers: [
          { name: 'Kim cương', minSpent: 15000000 },
          { name: 'Vàng', minSpent: 6000000 },
          { name: 'Bạc', minSpent: 2000000 },
          { name: 'Thành viên', minSpent: 0 },
        ],
      },
      inventory: { lowStockThreshold: 10, bestSellerMinSold: 10 },
    });
  });

  it('các chuỗi tỉnh nội thành mặc định khớp đúng các chuỗi order từng viết cứng (isHcmProvince cũ)', () => {
    expect(DEFAULT_SETTINGS.shipping.innerProvinces).toEqual(['Hồ Chí Minh', 'Sài Gòn', 'HCM', 'TPHCM', 'SG']);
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
      booking: { leadMinutes: 60 },
    });

    expect(errors).toEqual([]);
    expect(value.shipping).toEqual({ ...DEFAULT_SETTINGS.shipping, nationwideFee: 45000 });
    expect(value.booking).toEqual({ ...DEFAULT_SETTINGS.booking, leadMinutes: 60 });
    expect(value.shop).toEqual(DEFAULT_SETTINGS.shop);
    expect(value.payment).toEqual(DEFAULT_SETTINGS.payment);
    expect(value.loyalty).toEqual(DEFAULT_SETTINGS.loyalty);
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

  it('không sửa đối tượng cài đặt đang có, kể cả danh sách và đối tượng lồng nhau', () => {
    const base = current();
    const { value } = normalizeSettingsInput(base, {
      shop: { name: 'Tên mới', socials: { facebook: 'https://facebook.com/x' } },
      payment: { holdMinutes: 60, methods: { cod: false } },
      shipping: { innerDays: { max: 3 } },
    });
    value.booking.services[0].prepare.push('thêm');
    value.loyalty.tiers[0].name = 'Đổi';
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
    ['leadMinutes', 0, 2880],
    ['maxDaysAhead', 1, 90],
    ['maxActivePerCustomer', 1, 10],
  ])('lịch tư vấn %s: từ %i đến %i', (field, min, max) => {
    expect(errorsOf({ booking: { [field]: min } })).toEqual([]);
    expect(errorsOf({ booking: { [field]: max } })).toEqual([]);
    expect(fieldsWithError({ booking: { [field]: min - 1 } })).toEqual([`booking.${field}`]);
    expect(fieldsWithError({ booking: { [field]: max + 1 } })).toEqual([`booking.${field}`]);
  });

  it('phòng tư vấn: thay cả danh sách, chuẩn hoá khoảng trắng; consultants luôn bằng số phòng', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      booking: { rooms: ['  Phòng   Hồng ', 'Phòng Xanh', 'Phòng Vàng'] },
    });
    expect(errors).toEqual([]);
    expect(value.booking.rooms).toEqual(['Phòng Hồng', 'Phòng Xanh', 'Phòng Vàng']);
    expect(value.booking.consultants).toBe(3);
  });

  it('phòng tư vấn: PUT gửi consultants thì bỏ qua (kể cả số sai), số phòng vẫn tính từ rooms', () => {
    expect(normalizeSettingsInput(current(), { booking: { consultants: 5 } })).toEqual({
      value: current(),
      errors: [],
    });
    const { value, errors } = normalizeSettingsInput(current(), { booking: { consultants: 99, rooms: ['Phòng A'] } });
    expect(errors).toEqual([]);
    expect(value.booking).toMatchObject({ rooms: ['Phòng A'], consultants: 1 });
  });

  it.each([
    [[], 'booking.rooms'],
    [Array.from({ length: 21 }, (_, i) => `Phòng ${i + 1}`), 'booking.rooms'],
    ['Phòng 1', 'booking.rooms'],
    [['Phòng 1', ''], 'booking.rooms[1]'],
    [['Phòng 1', 7], 'booking.rooms[1]'],
    [['x'.repeat(61)], 'booking.rooms[0]'],
    [['Phòng A', 'phòng a'], 'booking.rooms[1]'],
  ])('phòng tư vấn sai: %j bị chặn ở %s và giữ danh sách cũ', (rooms, field) => {
    const { value, errors } = normalizeSettingsInput(current(), { booking: { rooms } });
    expect(errors.map((e) => e.split(':')[0])).toEqual([field]);
    expect(value.booking.rooms).toEqual(DEFAULT_SETTINGS.booking.rooms);
    expect(value.booking.consultants).toBe(2);
  });

  it('phòng tư vấn: đúng 1 và đúng 20 phòng, tên dài đúng 60 ký tự đều hợp lệ', () => {
    expect(errorsOf({ booking: { rooms: ['Một phòng'] } })).toEqual([]);
    expect(errorsOf({ booking: { rooms: Array.from({ length: 20 }, (_, i) => `Phòng ${i + 1}`) } })).toEqual([]);
    expect(errorsOf({ booking: { rooms: ['x'.repeat(60)] } })).toEqual([]);
  });

  it('trường sai không ghi đè giá trị đang có', () => {
    const { value } = normalizeSettingsInput(current(), { shipping: { innerHcmFee: -5, nationwideFee: 40000 } });
    expect(value.shipping.innerHcmFee).toBe(30000);
    expect(value.shipping.nationwideFee).toBe(40000);
  });
});

describe('normalizeSettingsInput: thông tin cửa hàng mở rộng', () => {
  const highlight = { icon: 'heart', title: 'Tư vấn tận tâm', subtitle: '' };

  it('dải cam kết: thay cả danh sách, tối đa 6 mục, icon trong bộ có sẵn, subtitle được rỗng', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      shop: { highlights: [{ icon: 'truck', title: '  Freeship  ', subtitle: 'Đơn từ 500.000đ' }, { ...highlight }] },
    });
    expect(errors).toEqual([]);
    expect(value.shop.highlights).toEqual([
      { icon: 'truck', title: 'Freeship', subtitle: 'Đơn từ 500.000đ' },
      { icon: 'heart', title: 'Tư vấn tận tâm', subtitle: '' },
    ]);
    expect(
      normalizeSettingsInput(current(), { shop: { highlights: [{ icon: 'gift', title: 'A' }] } }).value.shop.highlights,
    ).toEqual([{ icon: 'gift', title: 'A', subtitle: '' }]);
    expect(errorsOf({ shop: { highlights: [] } })).toEqual([]);
  });

  it.each([
    [{ shop: { highlights: Array(7).fill(highlight) } }, 'shop.highlights'],
    [{ shop: { highlights: 'x' } }, 'shop.highlights'],
    [{ shop: { highlights: [{ ...highlight, icon: 'rocket' }] } }, 'shop.highlights[0].icon'],
    [{ shop: { highlights: [{ ...highlight, title: '' }] } }, 'shop.highlights[0].title'],
    [{ shop: { highlights: [highlight, { ...highlight, title: 'x'.repeat(61) }] } }, 'shop.highlights[1].title'],
    [{ shop: { highlights: [{ ...highlight, subtitle: 'x'.repeat(121) }] } }, 'shop.highlights[0].subtitle'],
    [{ shop: { highlights: [7] } }, 'shop.highlights[0]'],
  ])('dải cam kết sai: %j bị chặn ở %s và giữ danh sách cũ', (payload, field) => {
    const { value, errors } = normalizeSettingsInput(current(), payload);
    expect(errors.map((e) => e.split(':')[0])).toContain(field);
    expect(value.shop.highlights).toEqual(DEFAULT_SETTINGS.shop.highlights);
  });

  it('mạng xã hội: chỉ đổi khoá được gửi, null hoặc chuỗi rỗng là xoá, bỏ khoá lạ', () => {
    const base = current();
    base.shop.socials.zalo = 'https://zalo.me/1';
    const { value, errors } = normalizeSettingsInput(base, {
      shop: { socials: { facebook: ' https://facebook.com/luxberry ', zalo: '', twitter: 'https://x.com/a' } },
    });
    expect(errors).toEqual([]);
    expect(value.shop.socials).toEqual({
      facebook: 'https://facebook.com/luxberry',
      instagram: null,
      tiktok: null,
      youtube: null,
      zalo: null,
    });
  });

  it('mạng xã hội: link phải là http(s)', () => {
    expect(fieldsWithError({ shop: { socials: { tiktok: 'javascript:alert(1)' } } })).toEqual(['shop.socials.tiktok']);
    expect(fieldsWithError({ shop: { socials: { youtube: 5 } } })).toEqual(['shop.socials.youtube']);
    expect(fieldsWithError({ shop: { socials: 'x' } })).toEqual(['shop.socials']);
  });

  it('dòng chữ chạy: tối đa 5 câu, mỗi câu 1 – 120 ký tự, chuẩn hoá khoảng trắng', () => {
    const { value } = normalizeSettingsInput(current(), { shop: { announcements: ['  Hàng   chính hãng '] } });
    expect(value.shop.announcements).toEqual(['Hàng chính hãng']);
    expect(errorsOf({ shop: { announcements: [] } })).toEqual([]);
    expect(fieldsWithError({ shop: { announcements: Array(6).fill('a') } })).toEqual(['shop.announcements']);
    expect(fieldsWithError({ shop: { announcements: ['a', 'x'.repeat(121)] } })).toEqual(['shop.announcements[1]']);
    expect(fieldsWithError({ shop: { announcements: [' '] } })).toEqual(['shop.announcements[0]']);
  });
});

describe('normalizeSettingsInput: giao hàng, thanh toán mở rộng', () => {
  it('tỉnh nội thành: 1 – 20 mục, bỏ mục trùng', () => {
    const { value } = normalizeSettingsInput(current(), { shipping: { innerProvinces: ['HCM', 'Sài Gòn', 'HCM'] } });
    expect(value.shipping.innerProvinces).toEqual(['HCM', 'Sài Gòn']);
    expect(fieldsWithError({ shipping: { innerProvinces: [] } })).toEqual(['shipping.innerProvinces']);
    expect(fieldsWithError({ shipping: { innerProvinces: Array(21).fill('a') } })).toEqual(['shipping.innerProvinces']);
    expect(fieldsWithError({ shipping: { innerProvinces: ['x'.repeat(61)] } })).toEqual(['shipping.innerProvinces[0]']);
  });

  it('số ngày giao: gộp từng khoá, 0 – 30, min ≤ max xét sau khi gộp', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      shipping: { innerDays: { min: 0 }, nationwideDays: { min: 2, max: 7 } },
    });
    expect(errors).toEqual([]);
    expect(value.shipping.innerDays).toEqual({ min: 0, max: 2 });
    expect(value.shipping.nationwideDays).toEqual({ min: 2, max: 7 });

    expect(fieldsWithError({ shipping: { innerDays: { min: 3 } } })).toEqual(['shipping.innerDays']);
    expect(fieldsWithError({ shipping: { nationwideDays: { max: 2 } } })).toEqual(['shipping.nationwideDays']);
    expect(fieldsWithError({ shipping: { innerDays: { max: 31 } } })).toEqual(['shipping.innerDays.max']);
    expect(fieldsWithError({ shipping: { innerDays: { min: 1.5 } } })).toEqual(['shipping.innerDays.min']);
    expect(errorsOf({ shipping: { innerDays: { min: 2, max: 2 } } })).toEqual([]);
  });

  it('phương thức thanh toán: gộp từng khoá, phải bật ít nhất một', () => {
    const { value } = normalizeSettingsInput(current(), { payment: { methods: { sepay: false } } });
    expect(value.payment.methods).toEqual({ cod: true, sepay: false });

    const base = current();
    base.payment.methods = { cod: false, sepay: true };
    expect(errorsOf({ payment: { methods: { sepay: false } } }, base)).toEqual([
      'payment.methods: phải bật ít nhất một phương thức thanh toán',
    ]);
    expect(normalizeSettingsInput(base, { payment: { methods: { sepay: false } } }).value.payment.methods).toEqual({
      cod: false,
      sepay: true,
    });
    expect(fieldsWithError({ payment: { methods: { cod: 'true' } } })).toEqual(['payment.methods.cod']);
  });
});

describe('normalizeSettingsInput: dịch vụ tư vấn', () => {
  const service = { code: 'goi_moi', name: 'Gói mới', minutes: 60, description: 'Mô tả', prepare: ['Mang ảnh'] };

  it('thay cả danh sách; description, prepare, active bỏ trống thì là "", [], true', () => {
    const { value, errors } = normalizeSettingsInput(current(), {
      booking: {
        services: [
          { code: 'tu_van', name: ' Tư vấn ', minutes: 15 },
          { ...service, active: false },
        ],
      },
    });
    expect(errors).toEqual([]);
    expect(value.booking.services).toEqual([
      { code: 'tu_van', name: 'Tư vấn', minutes: 15, description: '', prepare: [], active: true },
      { ...service, active: false },
    ]);
  });

  it.each([
    [{ services: [] }, 'booking.services'],
    [{ services: Array.from({ length: 21 }, (_, i) => ({ ...service, code: `dv_${i}` })) }, 'booking.services'],
    [{ services: [{ ...service, code: 'Soi-Da' }] }, 'booking.services[0].code'],
    [{ services: [service, { ...service }] }, 'booking.services[1].code'],
    [{ services: [{ ...service, name: '' }] }, 'booking.services[0].name'],
    [{ services: [{ ...service, minutes: 20 }] }, 'booking.services[0].minutes'],
    [{ services: [{ ...service, minutes: 0 }] }, 'booking.services[0].minutes'],
    [{ services: [{ ...service, minutes: 255 }] }, 'booking.services[0].minutes'],
    [{ services: [{ ...service, description: 'x'.repeat(501) }] }, 'booking.services[0].description'],
    [{ services: [{ ...service, prepare: Array(6).fill('a') }] }, 'booking.services[0].prepare'],
    [{ services: [{ ...service, prepare: ['x'.repeat(201)] }] }, 'booking.services[0].prepare[0]'],
    [{ services: [{ ...service, active: 'yes' }] }, 'booking.services[0].active'],
  ])('dịch vụ sai: %j bị chặn ở %s và giữ danh sách cũ', (booking, field) => {
    const { value, errors } = normalizeSettingsInput(current(), { booking });
    expect(errors.map((e) => e.split(':')[0])).toContain(field);
    expect(value.booking.services).toEqual(DEFAULT_SETTINGS.booking.services);
  });

  it('nhận 240 phút; dịch vụ dài hơn khung giờ nhận lịch bị chặn, xét cả khi chỉ đổi giờ', () => {
    expect(errorsOf({ booking: { services: [{ ...service, minutes: 240 }] } })).toEqual([]);
    expect(fieldsWithError({ booking: { open: '09:00', close: '09:30' } })).toEqual(['booking.services[1].minutes']);
    expect(fieldsWithError({ booking: { close: '12:00', services: [{ ...service, minutes: 225 }] } })).toEqual([
      'booking.services[0].minutes',
    ]);
  });
});

describe('normalizeSettingsInput: hạng thành viên, tồn kho', () => {
  const tiers = [
    { name: 'VIP', minSpent: 10_000_000 },
    { name: 'Thân thiết', minSpent: 0 },
  ];

  it('hạng thành viên: thay cả danh sách khi đúng thứ tự giảm dần và hạng cuối từ 0', () => {
    const { value, errors } = normalizeSettingsInput(current(), { loyalty: { tiers } });
    expect(errors).toEqual([]);
    expect(value.loyalty.tiers).toEqual(tiers);
  });

  it.each([
    [{ tiers: [] }, 'loyalty.tiers'],
    [{ tiers: [tiers[1], tiers[0]] }, 'loyalty.tiers[1].minSpent'],
    [{ tiers: [tiers[0], { name: 'B', minSpent: 10_000_000 }, tiers[1]] }, 'loyalty.tiers[1].minSpent'],
    [{ tiers: [tiers[0], { name: 'vip', minSpent: 0 }] }, 'loyalty.tiers[1].name'],
    [{ tiers: [{ name: 'A', minSpent: 500 }] }, 'loyalty.tiers[0].minSpent'],
    [{ tiers: [{ name: 'A', minSpent: -1 }] }, 'loyalty.tiers[0].minSpent'],
    [{ tiers: [{ name: '', minSpent: 0 }] }, 'loyalty.tiers[0].name'],
  ])('hạng sai: %j bị chặn ở %s và giữ danh sách cũ', (loyalty, field) => {
    const { value, errors } = normalizeSettingsInput(current(), { loyalty });
    expect(errors.map((e) => e.split(':')[0])).toEqual([field]);
    expect(value.loyalty.tiers).toEqual(DEFAULT_SETTINGS.loyalty.tiers);
  });

  it('tồn kho: sắp hết hàng 0 – 10.000, bán chạy 1 – 1.000.000', () => {
    const { value } = normalizeSettingsInput(current(), { inventory: { lowStockThreshold: 5 } });
    expect(value.inventory).toEqual({ lowStockThreshold: 5, bestSellerMinSold: 10 });
    expect(errorsOf({ inventory: { lowStockThreshold: 0, bestSellerMinSold: 1_000_000 } })).toEqual([]);
    expect(fieldsWithError({ inventory: { lowStockThreshold: 10_001 } })).toEqual(['inventory.lowStockThreshold']);
    expect(fieldsWithError({ inventory: { bestSellerMinSold: 0 } })).toEqual(['inventory.bestSellerMinSold']);
    expect(fieldsWithError({ inventory: [1] })).toEqual(['inventory']);
  });
});

describe('normalizeSettingsInput: shop.featuredCategories', () => {
  it('nhận danh sách hợp lệ, icon null khi bỏ trống, giữ đúng thứ tự', () => {
    const { value, errors } = normalizeSettingsInput(DEFAULT_SETTINGS, {
      shop: {
        featuredCategories: [
          {
            collection: 'cham-soc-da-mat',
            label: 'Chăm Sóc Da Mặt',
            icon_url: 'http://localhost:3300/api/v1/files/content/a.png',
          },
          { collection: 'trang-diem', label: 'Trang Điểm' },
        ],
      },
    });
    expect(errors).toEqual([]);
    expect(value.shop.featuredCategories).toEqual([
      {
        collection: 'cham-soc-da-mat',
        label: 'Chăm Sóc Da Mặt',
        icon_url: 'http://localhost:3300/api/v1/files/content/a.png',
      },
      { collection: 'trang-diem', label: 'Trang Điểm', icon_url: null },
    ]);
  });

  it('slug sai, danh mục lặp, icon không phải link: báo lỗi và giữ danh sách cũ', () => {
    const { value, errors } = normalizeSettingsInput(DEFAULT_SETTINGS, {
      shop: {
        featuredCategories: [
          { collection: 'Trang Điểm', label: 'A' },
          { collection: 'ma-hong', label: 'B', icon_url: 'javascript:alert(1)' },
          { collection: 'ma-hong', label: 'C' },
        ],
      },
    });
    expect(errors).toEqual([
      'shop.featuredCategories[0].collection: slug danh mục không hợp lệ',
      expect.stringContaining('shop.featuredCategories[1].icon_url'),
      'shop.featuredCategories[2].collection: danh mục bị lặp',
    ]);
    expect(value.shop.featuredCategories).toEqual([]);
  });
});
