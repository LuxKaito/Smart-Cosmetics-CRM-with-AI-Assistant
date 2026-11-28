import type { Request, Response } from 'express';
import { AI_ORIGINAL_CONTENT_TYPE, aiBodyPassthrough, AiRequest } from './ai-body-passthrough.middleware';

describe('aiBodyPassthrough', () => {
  const requestWith = (headers: Record<string, string>) => ({ headers }) as unknown as Request;

  it('cất Content-Type sang thuộc tính riêng và bỏ header, để body parser toàn cục không đọc thân', () => {
    const request = requestWith({ 'content-type': 'application/json', accept: 'text/event-stream' });
    const next = jest.fn();

    aiBodyPassthrough(request, {} as Response, next);

    expect(request.headers['content-type']).toBeUndefined();
    expect((request as AiRequest)[AI_ORIGINAL_CONTENT_TYPE]).toBe('application/json');
    expect(request.headers['accept']).toBe('text/event-stream');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('yêu cầu không có thân (GET, DELETE) đi tiếp nguyên vẹn', () => {
    const request = requestWith({ accept: 'application/json' });
    const next = jest.fn();

    aiBodyPassthrough(request, {} as Response, next);

    expect((request as AiRequest)[AI_ORIGINAL_CONTENT_TYPE]).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
