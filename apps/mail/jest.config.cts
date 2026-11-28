// Chạy test theo UTC như container mail (Docker không đặt TZ): thư phải in đúng giờ Việt Nam mà không dựa vào múi giờ
// của máy. Đặt ở đây vì file cấu hình chạy trước khi Jest tạo tiến trình test; đặt process.env.TZ trong file test không có
// tác dụng (Jest cách ly process.env của từng file test).
process.env.TZ = 'UTC';

module.exports = {
  displayName: 'mail',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/apps/mail',
};
