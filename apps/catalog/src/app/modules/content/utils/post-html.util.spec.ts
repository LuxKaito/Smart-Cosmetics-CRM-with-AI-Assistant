import { isBlankPostHtml, isSafeUrl, sanitizePostHtml } from './post-html.util';

/**
 * HTML mà editor.getHTML() của Tiptap 3.35 sinh ra với cấu hình của form quản trị (StarterKit với H2/H3, không code;
 * Link; Image). Dựng bằng DOMSerializer của chính các extension đã cài ở smart-cosmetics-frontend, không gõ tay.
 */
const TIPTAP_HTML =
  '<h2>Cách chọn kem chống nắng</h2>' +
  '<p>Đoạn có <strong>chữ đậm</strong>, <em>nghiêng</em>, <u>gạch chân</u> và <s>gạch ngang</s> &amp; ký tự &lt;đặc biệt&gt;.</p>' +
  '<h3>Bước thực hiện</h3>' +
  '<ul><li><p>Làm sạch da</p></li><li><p>Thoa kem</p></li></ul>' +
  '<ol><li><p>Bước một</p></li></ol>' +
  '<blockquote><p>Trích dẫn ngắn</p></blockquote>' +
  '<p>Xem <a target="_blank" rel="noopener noreferrer nofollow" href="https://luxberry.vn/products?brand=MD%20Care">sản phẩm</a>' +
  ' hoặc <a target="_blank" rel="noopener noreferrer nofollow" href="/products">trang trong</a><br>dòng mới</p>' +
  '<img src="http://localhost:3300/api/v1/files/content/a.webp" alt="Ảnh minh hoạ"><hr><p>Kết bài</p>';

/** sanitize-html viết thẻ rỗng dạng `<br />`; trong HTML5 `<br>` và `<br />` là một. */
const voidTagsAsHtml5 = (html: string) => html.replace(/\s*\/>/g, '>');

describe('sanitizePostHtml', () => {
  it('giữ nguyên HTML do Tiptap sinh ra: đoạn, tiêu đề, định dạng chữ, danh sách, trích dẫn, liên kết, ảnh', () => {
    expect(voidTagsAsHtml5(sanitizePostHtml(TIPTAP_HTML))).toBe(TIPTAP_HTML);
  });

  it('lọc lần hai không đổi gì (kết quả đã ổn định)', () => {
    const once = sanitizePostHtml(TIPTAP_HTML);
    expect(sanitizePostHtml(once)).toBe(once);
  });

  it('bỏ hẳn <script>, <style>, <iframe> cùng phần chữ bên trong', () => {
    const html = sanitizePostHtml(
      '<p>Trước</p><script>alert(1)</script><style>p{color:red}</style><iframe src="https://x"></iframe><p>Sau</p>',
    );
    expect(html).toBe('<p>Trước</p><p>Sau</p>');
  });

  it('bỏ thuộc tính sự kiện, style, class và mọi thuộc tính ngoài danh sách', () => {
    const html = sanitizePostHtml(
      '<p style="color:red" class="x" onclick="steal()">A</p><img src="/a.png" onerror="alert(1)" title="t" width="9">',
    );
    expect(html).toBe('<p>A</p><img src="/a.png" />');
    expect(html).not.toMatch(/onerror|onclick|style|class|title|width/);
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['javascript: viết hoa lẫn thường', 'JaVaScRiPt:alert(1)'],
    ['javascript: có khoảng trắng đầu', '  javascript:alert(1)'],
    ['data:', 'data:text/html;base64,PHNjcmlwdD4='],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['mailto:', 'mailto:a@b.c'],
    ['giao thức tương đối //máy-khác', '//evil.example/x'],
    ['đường dẫn tương đối không có /', 'foo/bar.html'],
    ['neo #', '#muc-1'],
  ])('bỏ href %s của liên kết nhưng giữ chữ', (_label, href) => {
    const html = sanitizePostHtml(`<p><a href="${href}">bấm</a></p>`);
    expect(html).not.toContain('href');
    expect(html).toContain('bấm');
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:image/png;base64,AAAA'],
    ['//máy-khác', '//evil.example/a.png'],
    ['tương đối không có /', 'a.png'],
  ])('bỏ cả ảnh có src %s', (_label, src) => {
    expect(sanitizePostHtml(`<p>A</p><img src="${src}" alt="x"><p>B</p>`)).toBe('<p>A</p><p>B</p>');
  });

  it('liên kết mở tab mới mà thiếu rel thì thêm noopener noreferrer', () => {
    expect(sanitizePostHtml('<a href="https://x.vn" target="_blank">x</a>')).toBe(
      '<a href="https://x.vn" target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(sanitizePostHtml('<a href="https://x.vn" target="_blank" rel="nofollow">x</a>')).toBe(
      '<a href="https://x.vn" target="_blank" rel="nofollow noopener noreferrer">x</a>',
    );
  });

  it('target khác _blank bị bỏ', () => {
    expect(sanitizePostHtml('<a href="/a" target="_top">x</a>')).toBe('<a href="/a">x</a>');
  });

  it('bỏ thẻ ngoài danh sách nhưng giữ chữ: h1, div, span, table', () => {
    expect(sanitizePostHtml('<h1>Tiêu đề</h1><div><span>Chữ</span></div><table><tr><td>Ô</td></tr></table>')).toBe(
      'Tiêu đềChữÔ',
    );
  });
});

describe('isBlankPostHtml', () => {
  it('trình soạn trống hoặc chỉ có khoảng trắng là bài rỗng', () => {
    expect(isBlankPostHtml('<p></p>')).toBe(true);
    expect(isBlankPostHtml('<p>&nbsp; </p><p><br /></p>')).toBe(true);
  });

  it('có chữ hoặc có ảnh thì không rỗng', () => {
    expect(isBlankPostHtml('<p>a</p>')).toBe(false);
    expect(isBlankPostHtml('<img src="/a.png" />')).toBe(false);
  });
});

describe('isSafeUrl', () => {
  it('nhận http(s) tuyệt đối và đường dẫn bắt đầu bằng một dấu /', () => {
    expect(isSafeUrl('https://cdn.vn/a.png')).toBe(true);
    expect(isSafeUrl('/products?brand=A')).toBe(true);
    expect(isSafeUrl('//cdn.vn/a.png')).toBe(false);
    expect(isSafeUrl('http:///a')).toBe(false);
  });
});
