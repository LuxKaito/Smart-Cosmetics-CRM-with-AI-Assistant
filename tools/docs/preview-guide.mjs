// Xem trước tài liệu hướng dẫn: mở HTML ở chế độ in, khổ A4, chụp từng phần (bìa, tổng quan, công nghệ, mỗi module)
// thành ảnh trong docs/huong-dan/xem-truoc/ để soát bố cục mà không cần công cụ đọc PDF.
// Dùng:  node tools/docs/preview-guide.mjs
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const PLAYWRIGHT = process.env.PLAYWRIGHT_CORE ?? 'C:/nvm4w/nodejs/node_modules/@playwright/mcp/node_modules/playwright-core';
const { chromium } = require(PLAYWRIGHT);
const ROOT = resolve(import.meta.dirname, '..', '..');
const html = resolve(ROOT, 'docs', 'huong-dan', 'huong-dan-he-thong.html');
const out = resolve(ROOT, 'docs', 'huong-dan', 'xem-truoc');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
// 186 mm nội dung (A4 trừ lề 12 mm mỗi bên) ở 96 dpi ≈ 703 px.
const page = await browser.newPage({ viewport: { width: 703, height: 1000 }, deviceScaleFactor: 1.5 });
await page.emulateMedia({ media: 'print' });
await page.goto(pathToFileURL(html).href);
const parts = await page.$$('.cover, section');
for (const [index, part] of parts.entries()) {
  const file = resolve(out, `${String(index + 1).padStart(2, '0')}.png`);
  await part.screenshot({ path: file });
  console.log(file);
}
await browser.close();
