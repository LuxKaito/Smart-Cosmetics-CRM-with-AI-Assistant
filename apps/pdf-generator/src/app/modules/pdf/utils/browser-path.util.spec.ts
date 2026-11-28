import { browserCandidates, resolveBrowserPath } from './browser-path.util';

describe('resolveBrowserPath', () => {
  it('ưu tiên PUPPETEER_EXECUTABLE_PATH, không kiểm tra tồn tại để lỗi cấu hình lộ ra ngay khi chạy', () => {
    const path = resolveBrowserPath({
      env: { PUPPETEER_EXECUTABLE_PATH: '/opt/chrome/chrome' },
      platform: 'linux',
      exists: () => false,
    });
    expect(path).toBe('/opt/chrome/chrome');
  });

  it('trong container Linux mặc định là /usr/bin/chromium', () => {
    expect(browserCandidates({}, 'linux')[0]).toBe('/usr/bin/chromium');
    expect(resolveBrowserPath({ env: {}, platform: 'linux', exists: (path) => path === '/usr/bin/chromium' })).toBe(
      '/usr/bin/chromium',
    );
  });

  it('trên Windows dò Chrome trước rồi tới Edge', () => {
    const env = {
      PROGRAMFILES: 'C:\\Program Files',
      'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local',
    };
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    expect(resolveBrowserPath({ env, platform: 'win32', exists: (path) => path === edge })).toBe(edge);
    expect(resolveBrowserPath({ env, platform: 'win32', exists: (path) => path === edge || path === chrome })).toBe(
      chrome,
    );
  });

  it('trả null khi không tìm thấy trình duyệt nào', () => {
    expect(resolveBrowserPath({ env: {}, platform: 'linux', exists: () => false })).toBeNull();
  });
});
