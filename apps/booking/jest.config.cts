// Chạy test theo UTC như container booking (Docker không đặt TZ): mọi luật ngày giờ phải đúng theo giờ Việt Nam mà không
// dựa vào múi giờ của máy. Đặt ở đây vì file cấu hình chạy trước khi Jest tạo tiến trình test.
process.env.TZ = 'UTC';

module.exports = {
  displayName: 'booking',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/apps/booking',
};
