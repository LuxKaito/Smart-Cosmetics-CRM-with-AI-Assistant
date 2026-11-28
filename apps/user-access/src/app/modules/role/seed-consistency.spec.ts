import { PERMISSION, ROLE, ROLE_PERMISSIONS } from '@common/constants/enum/role.enum';

// Script nạp dữ liệu (tools/seed/users.js) là JavaScript thuần nên phải chép lại bảng phân quyền.
// Test này bảo đảm bản chép luôn khớp enum trong libs/constants: sửa một bên mà quên bên kia thì test đỏ.
// eslint-disable-next-line @nx/enforce-module-boundaries
const seed = require('../../../../../../tools/seed/users.js') as { ROLE_PERMISSIONS: Record<string, string[]> };

describe('bảng phân quyền trong tools/seed/users.js', () => {
  it('có đúng các vai trò của enum ROLE', () => {
    expect(Object.keys(seed.ROLE_PERMISSIONS).sort()).toEqual(Object.values(ROLE).sort());
  });

  it.each(Object.values(ROLE))('vai trò %s có đúng tập quyền của ROLE_PERMISSIONS', (role) => {
    expect([...seed.ROLE_PERMISSIONS[role]].sort()).toEqual([...ROLE_PERMISSIONS[role]].sort());
  });

  it('không có quyền nào nằm ngoài enum PERMISSION', () => {
    const known = new Set<string>(Object.values(PERMISSION));
    const unknown = Object.values(seed.ROLE_PERMISSIONS)
      .flat()
      .filter((code) => !known.has(code));
    expect(unknown).toEqual([]);
  });
});
