import sanitizeHtml from 'sanitize-html';

/**
 * Danh sách thẻ mà trình soạn Tiptap của trang quản trị sinh ra. Frontend lọc lại bằng đúng danh sách này lúc hiển thị
 * (`smart-cosmetics-frontend/src/components/editorial/postHtml.ts`); đổi ở đây thì đổi cả bên đó.
 */
export const POST_HTML_TAGS = [
  'p',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'strong',
  'em',
  'u',
  's',
  'a',
  'img',
  'blockquote',
  'br',
  'hr',
] as const;

const MAX_URL_LENGTH = 1000;

/** Địa chỉ http(s) tuyệt đối hoặc đường dẫn trong site bắt đầu bằng một dấu `/` (không nhận `//máy-khác`). */
export const isSafeUrl = (value: string) =>
  value.length <= MAX_URL_LENGTH && (/^https?:\/\/[^\s/]\S*$/i.test(value) || /^\/(?!\/)\S*$/.test(value));

const SAFE_REL = 'noopener noreferrer';

const options: sanitizeHtml.IOptions = {
  allowedTags: [...POST_HTML_TAGS],
  allowedAttributes: {
    a: ['href', 'rel', { name: 'target', multiple: false, values: ['_blank'] }],
    img: ['src', 'alt'],
  },
  // Kiểm lần nữa ở transformTags bằng isSafeUrl; hai lớp để `mailto:`, `data:`, `//máy-khác` đều bị loại.
  allowedSchemes: ['http', 'https'],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  // Bỏ cả phần chữ bên trong các thẻ chạy mã hay nhúng nội dung, không chỉ bỏ thẻ.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math'],
  transformTags: {
    a: (tagName, attribs) => {
      // Giữ thứ tự thuộc tính như đầu vào, để HTML của Tiptap đi qua không đổi một ký tự.
      const next: sanitizeHtml.Attributes = {};
      for (const [name, raw] of Object.entries(attribs)) {
        if (name === 'href' && isSafeUrl(raw.trim())) next['href'] = raw.trim();
        else if (name === 'target' && raw === '_blank') next['target'] = '_blank';
        else if (name === 'rel') next['rel'] = raw.trim();
      }
      // Mở tab mới thì trang đích không được điều khiển ngược trang này (window.opener).
      if (next['target'] === '_blank' && !/\bnoopener\b/i.test(next['rel'] ?? '')) {
        next['rel'] = `${next['rel'] ?? ''} ${SAFE_REL}`.trim();
      }
      return { tagName, attribs: next };
    },
    img: (tagName, attribs) => {
      const src = (attribs['src'] ?? '').trim();
      const next: sanitizeHtml.Attributes = {};
      if (isSafeUrl(src)) next['src'] = src;
      if (attribs['alt'] !== undefined) next['alt'] = attribs['alt'];
      return { tagName, attribs: next };
    },
  },
  // Ảnh mất địa chỉ (địa chỉ không an toàn) thì bỏ cả thẻ.
  exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs['src'],
};

/** Lọc HTML bài viết theo danh sách cho phép: bỏ mọi thẻ, thuộc tính, `style` và địa chỉ ngoài danh sách. */
export const sanitizePostHtml = (html: string): string => sanitizeHtml(html, options).trim();

/** HTML không có chữ và không có ảnh (ví dụ `<p></p>` của trình soạn trống) coi như bài chưa có nội dung. */
export const isBlankPostHtml = (html: string): boolean =>
  !/<img\s/i.test(html) &&
  !html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|\xa0/gi, ' ')
    .trim();
