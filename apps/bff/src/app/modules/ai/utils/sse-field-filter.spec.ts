import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { createSseFieldFilter, stripSseFields } from './sse-field-filter';

const HIDDEN = ['usage', 'cost_usd', 'run_id'] as const;

async function run(chunks: Buffer[]): Promise<string> {
  const out: Uint8Array[] = [];
  await pipeline(
    Readable.from(chunks),
    createSseFieldFilter('final', HIDDEN),
    new Writable({
      write(chunk: Uint8Array, _encoding, callback) {
        out.push(chunk);
        callback();
      },
    }),
  );
  return Buffer.concat(out).toString('utf8');
}

const finalFrame = (newline: string) =>
  [
    'event: final',
    `data: ${JSON.stringify({
      thread_id: 't1',
      answer: 'Serum dưỡng ẩm phù hợp với da khô',
      interrupted: false,
      usage: { 'gpt-x': { input_tokens: 10 } },
      cost_usd: 0.0012,
      ms: 1500,
      run_id: 'abc',
    })}`,
  ].join(newline) +
  newline +
  newline;

describe('stripSseFields', () => {
  it('xoá các trường nội bộ khỏi sự kiện final, giữ phần còn lại', () => {
    const result = stripSseFields(finalFrame('\n').trimEnd(), 'final', HIDDEN);
    expect(result.startsWith('event: final\ndata: ')).toBe(true);
    const data = JSON.parse(result.split('\n')[1].slice('data: '.length));
    expect(data).toEqual({
      thread_id: 't1',
      answer: 'Serum dưỡng ẩm phù hợp với da khô',
      interrupted: false,
      ms: 1500,
    });
  });

  it('không đụng tới sự kiện khác, khung hỏng và dòng ping', () => {
    const token = 'event: token\ndata: {"text":"cost_usd"}';
    expect(stripSseFields(token, 'final', HIDDEN)).toBe(token);
    const broken = 'event: final\ndata: {không phải json';
    expect(stripSseFields(broken, 'final', HIDDEN)).toBe(broken);
    expect(stripSseFields(': ping', 'final', HIDDEN)).toBe(': ping');
  });
});

describe('createSseFieldFilter', () => {
  it('ghép khung bị cắt giữa một ký tự tiếng Việt nhiều byte và giữ \\r\\n', async () => {
    const stream = Buffer.from(`event: token\r\ndata: {"text":"Chào"}\r\n\r\n${finalFrame('\r\n')}`, 'utf8');
    // Cắt ngay giữa chữ "ư" (2 byte) của "dưỡng".
    const cut = stream.indexOf('ư') + 1;
    const output = await run([stream.subarray(0, cut), stream.subarray(cut)]);

    expect(output.startsWith('event: token\r\ndata: {"text":"Chào"}\r\n\r\nevent: final\r\ndata: ')).toBe(true);
    expect(output.endsWith('\r\n\r\n')).toBe(true);
    expect(output).toContain('Serum dưỡng ẩm phù hợp với da khô');
    expect(output).not.toContain('cost_usd');
    expect(output).not.toContain('run_id');
    expect(output).not.toContain('usage');
  });

  it('chuyển nguyên văn phần dư cuối luồng không có dòng trống', async () => {
    const output = await run([Buffer.from('event: token\ndata: {"text":"a"}\n\nevent: final\ndata: {"cost_usd":1}')]);
    expect(output).toBe('event: token\ndata: {"text":"a"}\n\nevent: final\ndata: {"cost_usd":1}');
  });

  it('đẩy từng khung ra ngay, không chờ hết luồng', async () => {
    const filter = createSseFieldFilter('final', HIDDEN);
    const seen: string[] = [];
    filter.on('data', (chunk: Buffer) => seen.push(chunk.toString('utf8')));
    filter.write(Buffer.from('event: token\ndata: {"text":"a"}\n\nevent: tok'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen.join('')).toBe('event: token\ndata: {"text":"a"}\n\n');
    filter.end();
  });
});
