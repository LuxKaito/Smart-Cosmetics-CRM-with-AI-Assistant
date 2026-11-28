import { buildFileUrl } from './storage-driver.util';

describe('buildFileUrl', () => {
  it('trả URL công khai của BFF, bỏ dấu gạch chéo thừa', () => {
    expect(buildFileUrl('http://localhost:3300/', '/api/v1/', 'products/anh-abc.jpg')).toBe(
      'http://localhost:3300/api/v1/files/products/anh-abc.jpg',
    );
  });
});
