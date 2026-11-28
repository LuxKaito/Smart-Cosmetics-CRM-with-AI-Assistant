import { retry } from './retry.util';

describe('retry', () => {
  const noSleep = jest.fn(async () => undefined);

  beforeEach(() => noSleep.mockClear());

  it('trả kết quả ngay khi lần đầu thành công', async () => {
    const task = jest.fn(async () => 'ok');
    await expect(retry(task, { attempts: 3, delayMs: 100, sleep: noSleep })).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(1);
    expect(noSleep).not.toHaveBeenCalled();
  });

  it('thử lại tới khi thành công, giãn dần khoảng nghỉ', async () => {
    const task = jest
      .fn<Promise<string>, [number]>()
      .mockRejectedValueOnce(new Error('lỗi 1'))
      .mockRejectedValueOnce(new Error('lỗi 2'))
      .mockResolvedValue('ok');
    await expect(retry(task, { attempts: 3, delayMs: 100, sleep: noSleep })).resolves.toBe('ok');
    expect(task.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3]);
    expect(noSleep.mock.calls).toEqual([[100], [200]]);
  });

  it('hết số lần thì ném lỗi cuối cùng, không thử vô hạn', async () => {
    const task = jest.fn(async () => {
      throw new Error('SMTP sập');
    });
    await expect(retry(task, { attempts: 3, delayMs: 10, sleep: noSleep })).rejects.toThrow('SMTP sập');
    expect(task).toHaveBeenCalledTimes(3);
    expect(noSleep).toHaveBeenCalledTimes(2);
  });

  it('báo từng lần thất bại cho onFailure', async () => {
    const onFailure = jest.fn();
    const task = jest.fn<Promise<string>, []>().mockRejectedValueOnce(new Error('x')).mockResolvedValue('ok');
    await retry(task, { attempts: 2, delayMs: 1, sleep: noSleep, onFailure });
    expect(onFailure).toHaveBeenCalledWith(expect.any(Error), 1);
  });
});
