/**
 * Suy ra "nhãn phân loại" của một sản phẩm (chữ đứng trước tên biến thể: "Dung tích: 15ml", "Màu sắc: Brick Red") từ
 * dữ liệu nguồn. Hàm thuần, không đọc database: `tools/seed/variant-labels.js` gọi để điền cột `products.variant_label`.
 *
 * Danh sách nhãn là bản sao của VARIANT_LABELS (libs/constants/src/lib/variant-label.constant.ts): script chạy riêng nên
 * không import được file TypeScript đó; sửa ở đó thì sửa cả ở đây (test so hai danh sách).
 *
 * Quy tắc (mỗi sản phẩm):
 *  - Mọi biến thể là tên giữ chỗ ("Default Title", "Mặc định", trùng tên sản phẩm) -> null (không hiện ô chọn).
 *  - Tên biến thể ghép nhiều lựa chọn bằng " / " ("Đỏ / 50ml"): xét từng lựa chọn (cột). Tên lựa chọn của nguồn chỉ được
 *    dùng khi số lựa chọn khớp số phần của tên biến thể.
 *  - Mỗi cột (bỏ giá trị giữ chỗ):
 *    1. mọi giá trị là dung tích (50ml, 1.5L) -> "Dung tích"; mọi giá trị là khối lượng (7.5g, 1kg) -> "Khối lượng"; lẫn
 *       cả hai -> "Dung tích" nếu ml nhiều hơn, không thì "Khối lượng" (nguồn hay ghi nhầm "Dung Tích: 2g");
 *    2. tên lựa chọn đáng tin: "Dung Tích" / "Thể Tích" -> "Dung tích", "Trọng Lượng" / "Khối Lượng" -> "Khối lượng",
 *       "Mùi Hương" -> "Mùi hương", "Màu sắc" -> "Màu sắc" (chỉ khi mọi giá trị có tên màu: nguồn đặt "Màu sắc" cho
 *       cả mặt nạ "Vitalizing", khử mùi "Swagger"). "Tiêu đề", "Kích thước", "Công Dụng", "Số lượng", "Thành phần"
 *       không đáng tin (Haravan mặc định / giá trị thường là ml, miếng): suy từ giá trị;
 *    3. mọi giá trị bắt đầu bằng "Màu " -> "Màu sắc";
 *    4. mọi giá trị là quy cách đóng gói (1 Hộp, 2 Cây, Combo…, Set…, Mẫu mới) -> "Phân loại";
 *    5. loại sản phẩm là đồ trang điểm có màu (son, má hồng, phấn mắt, kẻ mắt, kem nền, cushion, kem lót, nhuộm tóc…)
 *       -> "Màu sắc";
 *    6. loại sản phẩm có mùi (nước hoa, xịt thơm, sữa tắm, khử mùi…) hoặc mọi giá trị có chữ "hương" / "mùi" ->
 *       "Mùi hương";
 *    7. còn lại -> "Phân loại" (mặt nạ "1 Miếng", dụng cụ, combo).
 *  - Hai cột: cột chỉ có một giá trị (VD "/ 6g" ở mọi màu) bị bỏ khi cột kia có nhiều giá trị; hai nhãn khác nhau thì
 *    ghép "Màu sắc / Dung tích", giống nhau thì một. Quá hai nhãn -> "Phân loại".
 */

const VARIANT_LABELS = ['Dung tích', 'Khối lượng', 'Màu sắc', 'Mùi hương', 'Kích thước', 'Phân loại'];
const DEFAULT_VARIANT_LABEL = 'Phân loại';
const VARIANT_LABEL_MAX_LENGTH = 40;
/** Dữ liệu nguồn ghép các lựa chọn của biến thể bằng dấu này; nhãn hai lựa chọn ghép cùng dấu. */
const OPTION_SEPARATOR = ' / ';

/** Chữ thường, bỏ dấu tiếng Việt (kể cả đ), gộp khoảng trắng. */
const plainText = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Chữ thường giữ dấu (NFC), gộp khoảng trắng. */
const lowerText = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Nhãn hợp lệ: một nhãn của danh sách, hoặc hai nhãn khác nhau ghép bằng " / " ("Màu sắc / Dung tích"). Cùng quy tắc
 * với `isVariantLabel` của libs/constants.
 */
const isVariantLabel = (value) => {
  if (typeof value !== 'string' || value.length > VARIANT_LABEL_MAX_LENGTH) return false;
  const parts = value.split(OPTION_SEPARATOR);
  return (
    parts.length >= 1 &&
    parts.length <= 2 &&
    new Set(parts).size === parts.length &&
    parts.every((part) => VARIANT_LABELS.includes(part))
  );
};

// `\b` của JS chỉ hiểu chữ ASCII: "1 Gói", "02 Gạch" sẽ khớp "g", "1 Lọ" khớp "l". Biên chữ ở đây xét mọi chữ Unicode.
const NOT_AFTER_WORD = '(?<![\\p{L}\\p{N}])';
const NOT_BEFORE_WORD = '(?![\\p{L}\\p{N}])';
const VOLUME_PATTERN = new RegExp(`${NOT_AFTER_WORD}\\d+(?:[.,]\\d+)?\\s*(?:ml|l|lít)${NOT_BEFORE_WORD}`, 'iu');
const WEIGHT_PATTERN = new RegExp(`${NOT_AFTER_WORD}\\d+(?:[.,]\\d+)?\\s*(?:g|gr|gram|gam|kg)${NOT_BEFORE_WORD}`, 'iu');

const isVolume = (value) => VOLUME_PATTERN.test(String(value));
const isWeight = (value) => WEIGHT_PATTERN.test(String(value));

/** Tên giữ chỗ của biến thể duy nhất (Haravan "Default Title"), không phải phân loại thật. */
const PLACEHOLDER_VALUES = new Set(['default title', 'default', 'mac dinh', 'tieu de']);

const isPlaceholderValue = (value, productName) => {
  const plain = plainText(value);
  return !plain || PLACEHOLDER_VALUES.has(plain) || (Boolean(productName) && plain === plainText(productName));
};

/** Tên lựa chọn của nguồn (đã bỏ dấu) -> nhãn; tên không có ở đây thì không đáng tin, suy từ giá trị. */
const TRUSTED_OPTION_NAMES = new Map([
  ['dung tich', 'Dung tích'],
  ['the tich', 'Dung tích'],
  ['trong luong', 'Khối lượng'],
  ['khoi luong', 'Khối lượng'],
  ['mui huong', 'Mùi hương'],
  ['huong', 'Mùi hương'],
  ['mau sac', 'Màu sắc'],
]);

/** Nhãn của một tên lựa chọn đáng tin; null với "Tiêu đề", "Kích thước", "Công Dụng"… (và tên trống). */
const normalizeOptionName = (name) => TRUSTED_OPTION_NAMES.get(plainText(name)) ?? null;

/** Khớp một cụm từ trong chữ đã bỏ dấu, theo biên từ (để "son" không khớp "sonic"). */
const hasPhrase = (plain, phrases) =>
  phrases.some((phrase) => new RegExp(`(^|[^a-z0-9])${phrase}([^a-z0-9]|$)`).test(plain));

/** Loại sản phẩm (đã bỏ dấu) là đồ trang điểm có màu: biến thể là màu. */
const COLOUR_TYPES = [
  'son',
  'son duong',
  'son kem',
  'son thoi',
  'son moi',
  'duong moi',
  'tint',
  'phan mat',
  'phan ma',
  'ma hong',
  'ke mat',
  'ke may',
  'ke chan may',
  'chi may',
  'mascara',
  'cushion',
  'phan nuoc',
  'kem nen',
  'phan nen',
  'kem lot',
  'che khuyet diem',
  'phan phu',
  'tao khoi',
  'highlight',
  'son mong',
  'nhuom toc',
];

/** Loại sản phẩm (đã bỏ dấu) có mùi: biến thể không phải dung tích thì là mùi hương. */
const SCENT_TYPES = ['nuoc hoa', 'xit thom', 'body mist', 'sua tam', 'khu mui', 'phan thom', 'tinh dau'];

/** Quy cách đóng gói, số lượng ("1 Hộp", "2 Cây", "Combo 3", "Set quà", "Mẫu mới"): không phải màu hay mùi. */
const PACKAGING_PATTERN =
  /^(\d+\s*)?(hop|cay|cai|chiec|mieng|goi|hu|chai|tuyp|lo|thoi|cap|doi|bo|set|tui|vien|to|combo|mini|full ?size|mau moi|mau cu|ban moi|ban cu)([^a-z0-9]|$)/;

const COLOUR_VALUE_PATTERN = /^màu(?![\p{L}\p{N}])/u;
/** Tên màu thường gặp trong giá trị ("Trắng", "Xanh Dương", "Light Sun - VÀNG", "Lavender Color"). */
const COLOUR_WORD_PATTERN =
  /(?<![\p{L}\p{N}])(màu|đỏ|xanh|hồng|tím|vàng|trắng|đen|nâu|cam|xám|bạc|color|colour|red|pink|blue|green|black|white|brown|purple|yellow|orange|beige|nude)(?![\p{L}\p{N}])/u;
const SCENT_VALUE_PATTERN = /(?<![\p{L}\p{N}])(hương|mùi)(?![\p{L}\p{N}])/u;

/** Dung tích / khối lượng khi MỌI giá trị là số đo; null khi có giá trị không phải số đo. */
const measureLabel = (values) => {
  let volume = 0;
  let weight = 0;
  for (const value of values) {
    if (isVolume(value)) volume += 1;
    else if (isWeight(value)) weight += 1;
    else return null;
  }
  return volume > weight ? 'Dung tích' : 'Khối lượng';
};

/**
 * Nhãn của một lựa chọn (cột).
 * @param values các giá trị (đã bỏ giá trị giữ chỗ), ít nhất một
 * @param name tên lựa chọn của nguồn (có thể null)
 * @param typeText loại sản phẩm / danh mục, đã bỏ dấu, các tên cách nhau bằng " | "
 */
const optionLabel = (values, name, typeText) => {
  const measure = measureLabel(values);
  if (measure) return measure;
  const trusted = normalizeOptionName(name);
  // Nguồn hay đặt "Màu sắc" cho cả mặt nạ, khử mùi ("Vitalizing", "Swagger"): chỉ tin khi giá trị có tên màu (loại
  // trang điểm có màu thì bước 5 vẫn ra "Màu sắc").
  if (trusted === 'Màu sắc') {
    if (values.every((value) => COLOUR_WORD_PATTERN.test(lowerText(value)))) return trusted;
  } else if (trusted) return trusted;
  if (values.every((value) => COLOUR_VALUE_PATTERN.test(lowerText(value)))) return 'Màu sắc';
  if (values.every((value) => PACKAGING_PATTERN.test(plainText(value)))) return DEFAULT_VARIANT_LABEL;
  if (hasPhrase(typeText, COLOUR_TYPES)) return 'Màu sắc';
  if (hasPhrase(typeText, SCENT_TYPES) || values.every((value) => SCENT_VALUE_PATTERN.test(lowerText(value)))) {
    return 'Mùi hương';
  }
  return DEFAULT_VARIANT_LABEL;
};

/** Các cột lựa chọn của tên biến thể: tách theo " / " khi mọi tên có cùng số phần, không thì cả tên là một cột. */
const splitColumns = (titles) => {
  const parts = titles.map((title) => title.split(OPTION_SEPARATOR).map((part) => part.trim()));
  const count = parts[0].length;
  if (count > 1 && parts.every((row) => row.length === count)) {
    return Array.from({ length: count }, (_unused, index) => parts.map((row) => row[index]));
  }
  return [titles];
};

/**
 * Nhãn phân loại của một sản phẩm; null khi không cần (chỉ có biến thể giữ chỗ).
 *
 * @param input.productName tên sản phẩm (biến thể trùng tên sản phẩm là giữ chỗ)
 * @param input.types loại sản phẩm của nguồn và tên danh mục (cấp sâu nhất trước), để nhận ra son, nước hoa…
 * @param input.optionNames tên các lựa chọn của nguồn theo thứ tự; null / thiếu khi không có dữ liệu nguồn
 * @param input.titles tên các biến thể (đang có trong database)
 */
const deriveVariantLabel = ({ productName = null, types = [], optionNames = null, titles = [] }) => {
  const cleaned = titles.map((title) => String(title ?? '').trim()).filter(Boolean);
  if (cleaned.length === 0 || cleaned.every((title) => isPlaceholderValue(title, productName))) return null;

  const typeText = types
    .filter(Boolean)
    .map((type) => plainText(type))
    .join(' | ');
  const columns = splitColumns(cleaned);
  const names = Array.isArray(optionNames) && optionNames.length === columns.length ? optionNames : [];

  const labelled = columns
    .map((column, index) => {
      const values = [...new Set(column.filter((value) => !isPlaceholderValue(value, productName)))];
      return values.length === 0
        ? null
        : { distinct: values.length, label: optionLabel(values, names[index], typeText) };
    })
    .filter(Boolean);
  if (labelled.length === 0) return null;

  // Cột không đổi giữa các biến thể (VD mọi màu đều "6g") không phải thứ khách chọn: bỏ khi cột khác có nhiều giá trị.
  const varying = labelled.some((column) => column.distinct > 1);
  const shown = varying && labelled.length > 1 ? labelled.filter((column) => column.distinct > 1) : labelled;
  const labels = [...new Set(shown.map((column) => column.label))];
  if (labels.length > 2) return DEFAULT_VARIANT_LABEL;
  const label = labels.join(OPTION_SEPARATOR);
  return isVariantLabel(label) ? label : DEFAULT_VARIANT_LABEL;
};

module.exports = {
  VARIANT_LABELS,
  DEFAULT_VARIANT_LABEL,
  VARIANT_LABEL_MAX_LENGTH,
  deriveVariantLabel,
  isVariantLabel,
  isVolume,
  isWeight,
  normalizeOptionName,
  optionLabel,
  plainText,
};
