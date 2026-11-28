import { sessionIdsOf } from './keycloak-session.util';

describe('sessionIdsOf', () => {
  it('lấy id của từng phiên trong phản hồi GET /users/{id}/sessions', () => {
    expect(sessionIdsOf([{ id: 'sid-1', username: 'a' }, { id: 'sid-2' }])).toEqual(['sid-1', 'sid-2']);
  });

  it('bỏ qua phần tử không có id dạng chuỗi và id trùng', () => {
    expect(sessionIdsOf([{ id: 'sid-1' }, { id: 7 }, null, {}, { id: '' }, { id: 'sid-1' }])).toEqual(['sid-1']);
  });

  it('phản hồi không phải mảng (404 được bỏ qua, thân rỗng) thì trả mảng rỗng', () => {
    expect(sessionIdsOf(null)).toEqual([]);
    expect(sessionIdsOf(undefined)).toEqual([]);
    expect(sessionIdsOf({ id: 'sid-1' })).toEqual([]);
  });
});
