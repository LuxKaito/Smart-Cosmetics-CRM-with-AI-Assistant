import { redactSecrets } from './redact.util';

describe('redactSecrets', () => {
  it('che mật khẩu và token ở mọi độ sâu, giữ nguyên trường khác', () => {
    const input = {
      processId: 'p-1',
      data: {
        email: 'a@example.com',
        password: 'bi-mat',
        changes: { currentPassword: 'cu', newPassword: 'moi' },
        refreshToken: 'r',
        accessToken: 'a',
        token: 't',
        code: 'ma-uy-quyen',
        customerCode: 'KH0001',
      },
    };
    expect(redactSecrets(input)).toEqual({
      processId: 'p-1',
      data: {
        email: 'a@example.com',
        password: '***',
        changes: { currentPassword: '***', newPassword: '***' },
        refreshToken: '***',
        accessToken: '***',
        token: '***',
        code: '***',
        customerCode: 'KH0001',
      },
    });
  });

  it('không sửa đối tượng gốc', () => {
    const input = { data: { password: 'bi-mat' } };
    redactSecrets(input);
    expect(input.data.password).toBe('bi-mat');
  });

  it('xử lý mảng, giá trị nguyên thuỷ và null', () => {
    expect(redactSecrets([{ password: 'x' }, 'chuoi', 5, null])).toEqual([{ password: '***' }, 'chuoi', 5, null]);
    expect(redactSecrets('chuoi')).toBe('chuoi');
    expect(redactSecrets(undefined)).toBeUndefined();
  });

  it('giữ nguyên giá trị rỗng của trường nhạy cảm để biết là trường đó không được gửi', () => {
    expect(redactSecrets({ password: '', refreshToken: null })).toEqual({ password: '', refreshToken: null });
  });
});
