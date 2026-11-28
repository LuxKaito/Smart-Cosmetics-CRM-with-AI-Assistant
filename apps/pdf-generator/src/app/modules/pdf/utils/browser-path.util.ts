import { win32 } from 'path';

type Env = Record<string, string | undefined>;

/** Các vị trí cài Chrome, Chromium, Edge thường gặp, theo thứ tự ưu tiên. */
export const browserCandidates = (env: Env, platform: NodeJS.Platform | string): string[] => {
  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env['LOCALAPPDATA']].filter((root): root is string =>
      Boolean(root),
    );
    return [
      ...roots.map((root) => win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...roots.map((root) => win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  // Linux: /usr/bin/chromium là nơi image Docker của dịch vụ cài Chromium.
  return ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];
};

/**
 * Đường dẫn trình duyệt cho puppeteer-core (gói này không tự tải Chromium).
 * Biến PUPPETEER_EXECUTABLE_PATH thắng mọi thứ; nếu không có thì dò các vị trí thường gặp.
 * @returns null khi không tìm thấy trình duyệt nào
 */
export const resolveBrowserPath = (input: {
  env: Env;
  platform: NodeJS.Platform | string;
  exists: (path: string) => boolean;
}): string | null => {
  const configured = input.env['PUPPETEER_EXECUTABLE_PATH']?.trim();
  if (configured) return configured;
  return browserCandidates(input.env, input.platform).find((path) => input.exists(path)) ?? null;
};
