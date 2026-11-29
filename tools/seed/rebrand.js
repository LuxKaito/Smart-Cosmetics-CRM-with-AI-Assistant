/**
 * Đổi tên cửa hàng nguồn (Lam Thảo Cosmetics) trong chữ của dữ liệu mẫu thành tên cửa hàng này. Dùng chung cho:
 * - `catalog-products.js` (đọc products.xlsx: tên, mô tả, công dụng, hướng dẫn…);
 * - `description-html.js` (mô tả HTML lấy từ trang nguồn);
 * - `rebrand-products.js` (sửa một lần các dòng đã có trong catalog_db).
 *
 * Quy tắc (không phân biệt hoa thường):
 * - "Lam Thảo Cosmetics" / "Lam Thao Cosmetics" / "LamThao Cosmetics" (cả lỗi gõ "Comestics", "Cosmetic"…)
 *   -> "LuxBerry Beauty";
 * - "Lam Thảo" / "Lam Thao" còn lại -> "LuxBerry";
 * - địa chỉ web lamthaocosmetics.vn (có hoặc không https://, www., đường dẫn) bị bỏ. Câu "Truy cập [ngay:] <địa chỉ>
 *   hoặc …" bỏ luôn phần "Truy cập … hoặc" (viết hoa chữ đầu phần còn lại); chữ "website"/"trang web" dính liền trước
 *   địa chỉ bỏ cùng; các trường hợp khác chỉ bỏ địa chỉ, giữ nguyên câu.
 * Chữ không có tên cửa hàng được trả về nguyên vẹn (kể cả cách gõ dấu).
 */

/** Khoảng trống giữa hai chữ: khoảng trắng thường hoặc U+00A0 (`&nbsp;` đã giải mã). */
const PLAIN_GAP = '[\\s\\u00a0]*';
/** Trong HTML đã lọc, giữa hai chữ còn có thể có `&nbsp;` hoặc thẻ in đậm / nghiêng (`<strong>Lam Thảo</strong> Cosmetics`). */
const HTML_GAP = '(?:[\\s\\u00a0]|&nbsp;|&#160;|<\\/?(?:strong|b|em|i|u)>)*';

const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{N}])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{N}])';
const COSMETICS = '(?:cosmetic|cosmectic|cosmestic|comestic|cosmetíc)s?';
const URL = '(?:https?:\\/\\/)?(?:www\\.)?lamthaocosmetics\\.vn(?:\\/(?:[^\\s<>"\'),]*[^\\s<>"\'),.!?;:])?)?';

const buildPatterns = (gap) => {
  const space = gap.replace(/\*$/, '+');
  return {
    // "Truy cập ngay: lamthaocosmetics.vn hoặc ghé…" -> "Ghé…"
    visitOr: new RegExp(
      `${NOT_LETTER_BEFORE}(?:truy${gap}cập|ghé${gap}thăm|ghé)(?:${space}(?:ngay|website|trang${gap}web))*${gap}[:：]?${gap}${URL}${space}hoặc${space}(\\p{L})`,
      'giu',
    ),
    url: new RegExp(`(?:${NOT_LETTER_BEFORE}(?:website|trang${gap}web)${gap}[:：]?${gap})?${URL}`, 'giu'),
    fullName: new RegExp(`${NOT_LETTER_BEFORE}lam${gap}th[aả]o${gap}${COSMETICS}${NOT_LETTER_AFTER}`, 'giu'),
    shortName: new RegExp(`${NOT_LETTER_BEFORE}lam${gap}th[aả]o${NOT_LETTER_AFTER}`, 'giu'),
  };
};

const PLAIN = buildPatterns(PLAIN_GAP);
const HTML = buildPatterns(HTML_GAP);
const ANY_MENTION = /lam(?:[\s\u00a0]|&nbsp;|&#160;|<\/?(?:strong|b|em|i|u)>)*th[aả]o|lamthao/iu;

/** Thẻ nằm trong đoạn bị thay (ví dụ `</strong>`) được giữ lại, để HTML vẫn đóng mở đúng cặp. */
const tagsIn = (text) => (text.match(/<[^>]+>/g) ?? []).join('');

/** Sau khi bỏ địa chỉ web: gộp khoảng trắng đôi, bỏ khoảng trắng trước dấu câu ("tại ." -> "tại."). */
const tidySpaces = (text) => text.replace(/[ \t\u00a0]{2,}/g, ' ').replace(/[ \t\u00a0]+([.,;:!?)])/g, '$1');

const apply = (text, patterns) => {
  let next = text.normalize('NFC');
  if (/lamthaocosmetics\.vn/iu.test(next)) {
    next = next.replace(patterns.visitOr, (match, letter) => {
      const first = match.match(/\p{L}/u)?.[0] ?? '';
      const capitalize = first !== '' && first === first.toUpperCase();
      return tagsIn(match.slice(0, -letter.length)) + (capitalize ? letter.toUpperCase() : letter);
    });
    next = tidySpaces(next.replace(patterns.url, (match) => tagsIn(match)));
  }
  return next
    .replace(patterns.fullName, (match) => `LuxBerry Beauty${tagsIn(match)}`)
    .replace(patterns.shortName, (match) => `LuxBerry${tagsIn(match)}`);
};

/**
 * Đổi tên cửa hàng trong một đoạn chữ thường. Không có tên / địa chỉ web của cửa hàng nguồn thì trả lại đúng giá trị
 * đầu vào (không chuẩn hoá NFC), để lệnh sửa database chỉ ghi các dòng thật sự đổi. null/undefined giữ nguyên.
 */
const rebrandText = (text) => {
  if (text === null || text === undefined) return text;
  const value = String(text);
  if (!ANY_MENTION.test(value.normalize('NFC'))) return text;
  return apply(value, PLAIN);
};

/** Như `rebrandText` nhưng cho HTML đã lọc: tên có thể bị ngắt bởi `&nbsp;` hoặc thẻ in đậm, nghiêng. */
const rebrandHtml = (html) => {
  if (html === null || html === undefined) return html;
  const value = String(html);
  if (!ANY_MENTION.test(value.normalize('NFC'))) return html;
  return apply(value, HTML);
};

/** Còn sót tên cửa hàng nguồn không (để báo trong phần tổng kết). */
const mentionsSourceStore = (text) => ANY_MENTION.test(String(text ?? '').normalize('NFC'));

/**
 * Thông tin liên hệ của cửa hàng nguồn còn trong chữ (số điện thoại, địa chỉ chi nhánh), để báo cáo phần còn sót.
 */
const CONTACT_PATTERNS = {
  phone: /(?<!\d)(?:\+?84|0)\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4}(?!\d)/u,
  address: /chi\s+nhánh\s*\d+\s*[:：]|địa\s+chỉ[^.:\n]{0,40}[:：]\s*(?:số\s*)?\d+/iu,
};

/** Tên các loại thông tin liên hệ có trong chữ (`phone`, `address`), để báo cáo. */
const contactHints = (text) => {
  const value = String(text ?? '').normalize('NFC');
  return Object.entries(CONTACT_PATTERNS)
    .filter(([, pattern]) => pattern.test(value))
    .map(([name]) => name);
};

// ---------- bỏ thông tin liên hệ của cửa hàng nguồn ----------
//
// Đổi tên không làm số hotline, địa chỉ chi nhánh, fanpage của cửa hàng nguồn thành của cửa hàng này, nên bỏ hẳn:
// - dòng / đoạn địa chỉ: từ "Địa chỉ showroom|cửa hàng|chi nhánh …" hoặc "Chi nhánh N:" tới hết dòng;
// - câu có số điện thoại, câu mời liên hệ fanpage / hotline / zalo / inbox / nhắn tin;
// - câu "ghé chi nhánh … gần nhất", câu "<cửa hàng> có N chi nhánh".
// Câu nói về chi nhánh, showroom của THƯƠNG HIỆU ("thương hiệu có hơn 11 chi nhánh trên thế giới") được giữ.

const ADDRESS_START = /địa\s+chỉ\s+(?:showroom|cửa\s+hàng|chi\s+nhánh)|(?<![\p{L}\p{N}])chi\s+nhánh\s*\d+\s*[:：]/iu;
const STORE_NAME = /luxberry|lam[\s\u00a0]*th[aả]o/iu;
const DROP_SENTENCE = [
  CONTACT_PATTERNS.phone,
  /fanpage|hotline|zalo|inbox|nhắn\s+tin/iu,
  /chi\s+nhánh[^.!?\n]{0,40}gần/iu,
];
const BRANCH_COUNT = /có\s+(?:hơn\s+|tới\s+|đến\s+)?\d+\s+chi\s+nhánh/iu;

/** Chữ của một đoạn HTML, để so mẫu (bỏ thẻ, giải `&nbsp;`). */
const plainOf = (value) =>
  value
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .normalize('NFC');

const dropsSentence = (sentence) => {
  const text = plainOf(sentence);
  return DROP_SENTENCE.some((pattern) => pattern.test(text)) || (BRANCH_COUNT.test(text) && STORE_NAME.test(text));
};

/**
 * Một dòng (hoặc một đoạn HTML giữa hai `<br>`) sau khi bỏ thông tin liên hệ.
 * @returns dòng mới; chuỗi rỗng khi không còn chữ
 */
const stripLine = (line) => {
  let next = line;
  const address = plainOf(next).match(ADDRESS_START) ? next.normalize('NFC').search(ADDRESS_START) : -1;
  if (address >= 0) {
    next = next
      .normalize('NFC')
      .slice(0, address)
      .replace(/[\s\u00a0]*[:：][\s\u00a0]*$/u, '');
    if (/[\p{L}\p{N}]$/u.test(plainOf(next).trim())) next = `${next.trimEnd()}.`;
  }
  // Tách câu ở khoảng trắng ngay sau dấu kết câu ("0769.661.668", "B.0012A" không bị tách).
  const sentences = next.split(/(?<=[.!?…])(?=[\s\u00a0])/u);
  const kept = sentences.filter((sentence) => !dropsSentence(sentence));
  if (kept.length !== sentences.length) next = kept.join('').replace(/^[\s\u00a0]+/u, '');
  return /[\p{L}\p{N}]/u.test(plainOf(next)) || /<img\b/i.test(next) ? next : '';
};

const hasContactHint = (text) => {
  const plain = plainOf(text);
  return (
    ADDRESS_START.test(plain) ||
    DROP_SENTENCE.some((pattern) => pattern.test(plain)) ||
    (BRANCH_COUNT.test(plain) && STORE_NAME.test(plain))
  );
};

/**
 * Bỏ thông tin liên hệ của cửa hàng nguồn khỏi chữ thường (theo dòng, rồi theo câu). Không có gì để bỏ thì trả lại
 * đúng giá trị đầu vào. null/undefined giữ nguyên.
 */
const stripSourceContacts = (text) => {
  if (text === null || text === undefined) return text;
  const value = String(text);
  if (!hasContactHint(value)) return text;
  const lines = value.split('\n');
  const kept = [];
  for (const line of lines) {
    const next = line.trim() === '' ? '' : stripLine(line);
    // Dòng trống có sẵn giữ lại (ngăn đoạn); dòng trở thành rỗng vì bị bỏ thì bỏ hẳn.
    if (next === '' && line.trim() !== '') continue;
    kept.push(next);
  }
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/** Bỏ thẻ rỗng sau khi bỏ nội dung (đoạn, mục danh sách, danh sách, chữ đậm…), lặp tới khi hết. */
const dropEmptyTags = (html) => {
  let previous;
  let next = html;
  do {
    previous = next;
    next = next.replace(
      /<(p|h2|h3|h4|li|ul|ol|blockquote|strong|b|em|i|u|td|th|tr|tbody|thead|table)>[\s\u00a0]*<\/\1>/g,
      '',
    );
  } while (next !== previous);
  return next;
};

/** Khối chữ không chứa khối con (đoạn, tiêu đề, mục danh sách không có đoạn bên trong, ô bảng). */
const TEXT_BLOCK =
  /<(p|h2|h3|h4|li|td|th)>((?:(?!<\/?(?:p|h2|h3|h4|li|ul|ol|table|blockquote|td|th)\b)[\s\S])*?)<\/\1>/g;

/** Đoạn chữ giữa hai khối (ngay sau thẻ đóng / mở của khối, tới thẻ khối kế tiếp hoặc hết chuỗi). */
const LOOSE_TEXT =
  /(^|<\/(?:p|h2|h3|h4|li|ul|ol|table|blockquote|td|th|tr)>|<(?:ul|ol|li|table|tbody|thead|tr|blockquote)>|<img\b[^>]*>)((?:(?!<\/?(?:p|h2|h3|h4|li|ul|ol|table|tbody|thead|tr|td|th|blockquote|img)\b)[\s\S])+)/g;

/** Nội dung khối chỉ gồm chữ và thẻ in đậm / nghiêng / gạch chân / xuống dòng (không ảnh, không thẻ khác). */
const INLINE_ONLY = /^(?:[^<]|<\/?(?:strong|b|em|i|u)>|<br\s*\/?>)*$/;

/**
 * Như `stripSourceContacts` cho HTML mô tả: xử lý từng khối chữ (đoạn, tiêu đề, mục danh sách, ô bảng).
 * - Khối chỉ có chữ và thẻ in đậm / nghiêng: bỏ theo dòng (`<br>`) và theo câu như chữ thường.
 * - Khối có thứ khác (ảnh…) mà chữ có thông tin liên hệ: bỏ cả khối.
 * Bỏ một câu có thể làm lệch cặp thẻ in đậm; kết quả luôn đi qua bộ lọc chung `sanitizeDescription` (cùng danh sách
 * cho phép với lần lọc đầu, không nới gì) để thẻ đóng mở đúng và không có gì ngoài danh sách.
 */
const stripSourceContactsHtml = (html) => {
  if (html === null || html === undefined) return html;
  const value = String(html);
  if (!hasContactHint(value)) return html;
  const stripInline = (inner) =>
    inner
      .split(/<br\s*\/?>/i)
      .map(stripLine)
      .filter((line) => line !== '')
      .join('<br />');
  const stripped = value
    .replace(TEXT_BLOCK, (block, tag, inner) => {
      if (!hasContactHint(inner)) return block;
      if (!INLINE_ONLY.test(inner)) return '';
      const kept = stripInline(inner);
      return kept ? `<${tag}>${kept}</${tag}>` : '';
    })
    // Chữ nằm ngoài mọi khối (trang nguồn để trong <div>, bộ lọc bỏ thẻ div nhưng giữ chữ).
    .replace(LOOSE_TEXT, (match, before, run) =>
      hasContactHint(run) && INLINE_ONLY.test(run) ? before + stripInline(run) : match,
    );
  if (stripped === value) return html;
  const { sanitizeDescription } = require('./description-sanitize');
  return sanitizeDescription(dropEmptyTags(sanitizeDescription(stripped)));
};

/** Chữ thường của dữ liệu nguồn -> chữ của cửa hàng này: đổi tên cửa hàng, rồi bỏ thông tin liên hệ. */
const cleanStoreText = (text) => stripSourceContacts(rebrandText(text));

module.exports = {
  cleanStoreText,
  contactHints,
  mentionsSourceStore,
  rebrandHtml,
  rebrandText,
  stripSourceContacts,
  stripSourceContactsHtml,
};
