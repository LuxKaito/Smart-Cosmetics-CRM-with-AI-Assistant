/**
 * Bộ lọc HTML DUY NHẤT cho mô tả sản phẩm dạng HTML (`products.description_html`). Frontend hiển thị cột này bằng
 * `dangerouslySetInnerHTML`, nên mọi đường ghi cột phải đi qua `sanitizeDescription` ở BƯỚC CUỐI (sau mọi bước đổi tên,
 * bỏ thông tin liên hệ, dọn đoạn rỗng). Không có cấu hình nào khác, không có cấu hình nới lỏng.
 */
const sanitizeHtml = require('sanitize-html');

const DESCRIPTION_TAGS = Object.freeze([
  'h2',
  'h3',
  'h4',
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'img',
]);

/** Kích thước ảnh chỉ nhận số nguyên dương (thuộc tính `width="600"`); `85%` hay `auto` bị bỏ. */
const toDimension = (value) => {
  const text = String(value ?? '').trim();
  return /^\d{1,4}$/.test(text) && Number(text) > 0 ? text : null;
};

/**
 * Địa chỉ ảnh hợp lệ: https trên *.hstatic.net (cdn của Haravan). `//cdn…` và `http://` được đổi sang https.
 * @returns địa chỉ đã chuẩn hoá, hoặc null khi phải bỏ ảnh
 */
const normalizeImageSrc = (raw) => {
  let src = String(raw ?? '').trim();
  if (!src) return null;
  if (src.startsWith('//')) src = `https:${src}`;
  else if (/^http:\/\//i.test(src)) src = `https://${src.slice('http://'.length)}`;
  let url;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !(host === 'hstatic.net' || host.endsWith('.hstatic.net'))) return null;
  if (url.username || url.password || src.length > 1000) return null;
  return url.href;
};

const DESCRIPTION_SANITIZE_OPTIONS = Object.freeze({
  allowedTags: [...DESCRIPTION_TAGS],
  allowedAttributes: { img: ['src', 'alt', 'width', 'height'] },
  allowedSchemes: ['https'],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ['src'],
  allowProtocolRelative: false,
  allowVulnerableTags: false,
  // Thẻ ngoài danh sách (a, span, div, font…) bị bỏ nhưng giữ chữ bên trong: link chỉ còn chữ.
  disallowedTagsMode: 'discard',
  // Bỏ cả phần chữ bên trong các thẻ chạy mã, nhúng nội dung hay biểu mẫu.
  nonTextTags: [
    'script',
    'style',
    'textarea',
    'option',
    'select',
    'button',
    'form',
    'noscript',
    'iframe',
    'object',
    'embed',
    'svg',
    'math',
    'video',
    'audio',
    'canvas',
    'template',
    'title',
    'head',
  ],
  transformTags: {
    h1: 'h2',
    h5: 'h4',
    h6: 'h4',
    img: (tagName, attribs) => {
      // Một số trình soạn để ảnh thật ở data-src (tải chậm) và ảnh giữ chỗ ở src.
      const src = normalizeImageSrc(attribs['data-src']) ?? normalizeImageSrc(attribs.src);
      const next = {};
      if (src) next.src = src;
      if (attribs.alt !== undefined) next.alt = attribs.alt;
      const width = toDimension(attribs.width);
      const height = toDimension(attribs.height);
      if (width && height) {
        next.width = width;
        next.height = height;
      }
      return { tagName, attribs: next };
    },
  },
  // Ảnh không còn địa chỉ hợp lệ (ngoài *.hstatic.net, javascript:, data:…) bị bỏ cả thẻ.
  exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
});

/** Lọc HTML mô tả theo `DESCRIPTION_SANITIZE_OPTIONS`; kết quả luôn đóng mở thẻ đúng cặp. */
const sanitizeDescription = (html) => sanitizeHtml(String(html ?? ''), DESCRIPTION_SANITIZE_OPTIONS).trim();

module.exports = { DESCRIPTION_SANITIZE_OPTIONS, DESCRIPTION_TAGS, normalizeImageSrc, sanitizeDescription };
