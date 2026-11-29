import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVoucherDto, UpdateVoucherDto } from '@common/interfaces/gateway/voucher/voucher.dto';

/** Kiểm như ValidationPipe của BFF: chuyển kiểu rồi kiểm ràng buộc; trả tên các trường lỗi. */
const fieldsOf = async <T extends object>(type: new () => T, body: Record<string, unknown>) =>
  (await validate(plainToInstance(type, body))).map((error) => error.property);

const validCreate = {
  code: 'WELCOME10',
  discountType: 'percent',
  discountValue: 10,
  startDate: '2026-12-01',
  endDate: '2026-12-31',
};

describe('CreateVoucherDto', () => {
  it('nhận ngày dạng yyyy-mm-dd và ISO đầy đủ có múi giờ', async () => {
    expect(await fieldsOf(CreateVoucherDto, validCreate)).toEqual([]);
    expect(
      await fieldsOf(CreateVoucherDto, {
        ...validCreate,
        startDate: '2026-12-01T00:00:00.000+07:00',
        endDate: '2026-12-31T16:59:59.999Z',
      }),
    ).toEqual([]);
  });

  it('perUserLimit phải là số nguyên ≥ 0 (0 = không giới hạn)', async () => {
    expect(await fieldsOf(CreateVoucherDto, { ...validCreate, perUserLimit: 0 })).toEqual([]);
    expect(await fieldsOf(CreateVoucherDto, { ...validCreate, perUserLimit: -1 })).toEqual(['perUserLimit']);
  });
});

describe('UpdateVoucherDto (PATCH)', () => {
  it('thân rỗng và trường bỏ trống (undefined) là hợp lệ', async () => {
    expect(await fieldsOf(UpdateVoucherDto, {})).toEqual([]);
    expect(await fieldsOf(UpdateVoucherDto, { name: undefined, discountValue: undefined })).toEqual([]);
  });

  it.each([
    'code',
    'name',
    'discountType',
    'discountValue',
    'minOrderValue',
    'startDate',
    'endDate',
    'usageLimit',
    'perUserLimit',
    'isActive',
  ])('%s: null bị từ chối (400), không được ghi đè thành null', async (field) => {
    expect(await fieldsOf(UpdateVoucherDto, { [field]: null })).toEqual([field]);
  });

  it('maxDiscount và description được gửi null (xoá trần giảm, xoá mô tả)', async () => {
    expect(await fieldsOf(UpdateVoucherDto, { maxDiscount: null, description: null })).toEqual([]);
  });

  it('vẫn giữ các ràng buộc gốc của CreateVoucherDto', async () => {
    expect(await fieldsOf(UpdateVoucherDto, { discountValue: 0 })).toEqual(['discountValue']);
    expect(await fieldsOf(UpdateVoucherDto, { perUserLimit: -1 })).toEqual(['perUserLimit']);
    expect(await fieldsOf(UpdateVoucherDto, { isActive: 'yes' })).toEqual(['isActive']);
    expect(await fieldsOf(UpdateVoucherDto, { startDate: 'mai' })).toEqual(['startDate']);
    expect(await fieldsOf(UpdateVoucherDto, { code: 'mã sai' })).toEqual(['code']);
  });
});
