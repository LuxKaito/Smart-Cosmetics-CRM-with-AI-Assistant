/**
 * Sinh bộ dữ liệu THỬ (có trong git) để ai clone repo về cũng nạp được và chạy thử toàn bộ luồng: 30 sản phẩm của 6 thương
 * hiệu tự đặt tên, 12 khách KH0001–KH0012 (email @example.test, số điện thoại 09000000xx), 24 đơn DH000001–DH000024 rải từ
 * tháng 9 tới cuối tháng 11/2026 (đã giao, đang giao, đã huỷ, quá hạn chuyển khoản, đã hoàn tiền; COD và SePay).
 * Mọi chữ do script này soạn, ảnh là SVG vẽ sẵn (data URI): không có nội dung lấy từ trang khác, không có người thật.
 *
 *   npx nx run catalog:sample-data                     ghi tools/seed/sample-data/ (shop/) và sample-data/ của chatbot
 *   node tools/seed/sample-data-build.js --check       chỉ so với bản đang có trong git, khác thì thoát mã 1
 *
 * Chatbot: repo smart-cosmetics-chatbot nằm cạnh (hoặc CHATBOT_DIR) nhận phần `chatbot/` cùng phiên bản; không thấy thì bỏ qua.
 * Đổi dữ liệu thử: sửa script này, tăng SAMPLE_VERSION, chạy lại, commit cả hai repo.
 * Cùng định dạng với bộ dữ liệu đầy đủ (tools/seed/seed-data-export.js) nên các lệnh nạp dùng chung một đường đọc.
 */
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, SAMPLE_DIR, readManifest, sha256Of, toNdjson, writeAtomic } = require('./seed-data');

const SAMPLE_VERSION = 'sample-2026.12.02';
const CREATED_AT = '2026-12-02T00:00:00.000Z';
const FRONTEND_URL = 'http://localhost:3000';
const STAFF_ID = '{{STAFF_ID}}';
const STAFF_EMAIL = '{{STAFF_EMAIL}}';
const HOUR = 3600 * 1000;
const VN_OFFSET = 7 * HOUR;

// ---------- danh mục ----------

const SKIN_TYPES = ['Da khô/Hỗn hợp khô', 'Da dầu/Hỗn hợp dầu', 'Da thường/Mọi loại da', 'Da nhạy cảm', 'Da mụn'];
const [DRY, OILY, NORMAL, SENSITIVE, ACNE] = SKIN_TYPES;

/** Cây danh mục (slug như bộ dữ liệu đầy đủ, để banner và danh mục nổi bật dùng chung liên kết): [slug, tên, slug cha]. */
const CATEGORY_TREE = [
  ['suc-khoe-lam-dep', 'Sức Khỏe - Làm Đẹp', null],
  ['trang-diem', 'Trang Điểm', 'suc-khoe-lam-dep'],
  ['cham-soc-co-the', 'Chăm Sóc Cơ Thể', 'suc-khoe-lam-dep'],
  ['cham-soc-da-mat', 'Chăm Sóc Da Mặt', 'suc-khoe-lam-dep'],
  ['cham-soc-toc-va-da-dau', 'Chăm Sóc Tóc Và Da Đầu', 'suc-khoe-lam-dep'],
  ['trang-diem-mat', 'Trang Điểm Mặt', 'trang-diem'],
  ['trang-diem-moi', 'Trang Điểm Môi', 'trang-diem'],
  ['sua-tam', 'Sữa Tắm', 'cham-soc-co-the'],
  ['tay-te-bao-chet-body', 'Tẩy Tế Bào Chết Body', 'cham-soc-co-the'],
  ['duong-the', 'Dưỡng Thể', 'cham-soc-co-the'],
  ['chong-nang-da-mat', 'Chống Nắng Da Mặt', 'cham-soc-da-mat'],
  ['duong-am', 'Dưỡng Ẩm', 'cham-soc-da-mat'],
  ['dac-tri', 'Đặc Trị', 'cham-soc-da-mat'],
  ['lam-sach-da', 'Làm Sạch Da', 'cham-soc-da-mat'],
  ['mat-na', 'Mặt Nạ', 'cham-soc-da-mat'],
  ['dung-cu-phu-kien-cham-soc-da', 'Dụng Cụ / Phụ Kiện Chăm Sóc Da', 'cham-soc-da-mat'],
  ['dau-goi-va-dau-xa', 'Dầu Gội Và Dầu Xả', 'cham-soc-toc-va-da-dau'],
  ['kem-nen', 'Kem Nền', 'trang-diem-mat'],
  ['phan-phu', 'Phấn Phủ', 'trang-diem-mat'],
  ['son-kem-tint', 'Son Kem / Tint', 'trang-diem-moi'],
  ['son-duong-moi', 'Son Dưỡng Môi', 'trang-diem-moi'],
  ['son-thoi', 'Son Thỏi', 'trang-diem-moi'],
  ['kem-gel-dau-duong', 'Kem / Gel / Dầu Dưỡng', 'duong-am'],
  ['serum-tinh-chat', 'Serum / Tinh Chất', 'dac-tri'],
  ['toner-nuoc-can-bang-da', 'Toner / Nước Cân Bằng Da', 'lam-sach-da'],
  ['tay-te-bao-chet-da-mat', 'Tẩy Tế Bào Chết Da Mặt', 'lam-sach-da'],
  ['sua-rua-mat', 'Sữa Rửa Mặt', 'lam-sach-da'],
  ['tay-trang-mat', 'Tẩy Trang Mặt', 'lam-sach-da'],
  ['mat-na-giay', 'Mặt Nạ Giấy', 'mat-na'],
  ['mat-na-ngu', 'Mặt Nạ Ngủ', 'mat-na'],
  ['mat-na-dat-set', 'Mặt Nạ Đất Sét', 'mat-na'],
  ['bong-tay-trang', 'Bông Tẩy Trang', 'dung-cu-phu-kien-cham-soc-da'],
  ['dung-cu-cham-soc-khac', 'Dụng Cụ Chăm Sóc Khác', 'dung-cu-phu-kien-cham-soc-da'],
  ['dau-goi', 'Dầu Gội', 'dau-goi-va-dau-xa'],
  ['dau-xa', 'Dầu Xả', 'dau-goi-va-dau-xa'],
];

/** Thương hiệu tự đặt tên cho dữ liệu thử: [tên, slug, nước, màu ảnh]. */
const BRANDS = [
  ['Hạ Mộc', 'ha-moc', 'Việt Nam', '#8DB580'],
  ['Sương Mai Lab', 'suong-mai-lab', 'Việt Nam', '#7FB3C8'],
  ['Nami Glow', 'nami-glow', 'Hàn Quốc', '#F2A7B8'],
  ['Kiyora', 'kiyora', 'Nhật Bản', '#E8C07D'],
  ['Aurelle', 'aurelle', 'Pháp', '#B79AD1'],
  ['Mộc An', 'moc-an', 'Việt Nam', '#C9A27E'],
];

/**
 * Sản phẩm: tên, tên tiếng Anh, thương hiệu, danh mục (slug lá), công dụng, loại da, nhãn phân loại, các phân loại
 * [tên, giá bán, giá gốc, tồn kho]. Biến thể đầu tiên là nguồn giá của sản phẩm.
 */
const PRODUCTS = [
  [
    'Nước Tẩy Trang Hoa Cúc Hạ Mộc',
    'Chamomile Micellar Water',
    'Hạ Mộc',
    'tay-trang-mat',
    'Làm sạch, Dịu da',
    [SENSITIVE, NORMAL],
    'Dung tích',
    [
      ['150ml', 129000, 159000, 60],
      ['400ml', 239000, 289000, 35],
    ],
  ],
  [
    'Dầu Tẩy Trang Gạo Trắng Kiyora',
    'Rice Cleansing Oil',
    'Kiyora',
    'tay-trang-mat',
    'Làm sạch, Sáng da',
    [DRY, NORMAL],
    null,
    [['200ml', 289000, 350000, 40]],
  ],
  [
    'Sữa Rửa Mặt Tạo Bọt Trà Xanh Nami Glow',
    'Green Tea Foam Cleanser',
    'Nami Glow',
    'sua-rua-mat',
    'Làm sạch, Kiềm dầu',
    [OILY, ACNE],
    null,
    [['120ml', 175000, 210000, 55]],
  ],
  [
    'Gel Rửa Mặt Rau Má Sương Mai Lab',
    'Centella Gel Cleanser',
    'Sương Mai Lab',
    'sua-rua-mat',
    'Làm sạch, Dịu da',
    [SENSITIVE, ACNE],
    'Dung tích',
    [
      ['150ml', 159000, 189000, 50],
      ['300ml', 259000, 299000, 25],
    ],
  ],
  [
    'Tẩy Tế Bào Chết Cà Phê Hạ Mộc',
    'Coffee Face Polish',
    'Hạ Mộc',
    'tay-te-bao-chet-da-mat',
    'Tẩy da chết, Sáng da',
    [NORMAL, OILY],
    null,
    [['150ml', 145000, 165000, 45]],
  ],
  [
    'Toner AHA BHA 5% Nami Glow',
    'AHA BHA Clarifying Toner',
    'Nami Glow',
    'toner-nuoc-can-bang-da',
    'Cân bằng da, Thông thoáng lỗ chân lông',
    [OILY, ACNE],
    null,
    [['150ml', 299000, 350000, 30]],
  ],
  [
    'Kem Dưỡng Ẩm Hyaluronic 3 Lớp Kiyora',
    'Triple Hyaluronic Cream',
    'Kiyora',
    'kem-gel-dau-duong',
    'Dưỡng ẩm, Căng mịn',
    [DRY, NORMAL],
    null,
    [['50ml', 389000, 450000, 28]],
  ],
  [
    'Gel Dưỡng Ẩm Nha Đam Sương Mai Lab',
    'Aloe Moisture Gel',
    'Sương Mai Lab',
    'kem-gel-dau-duong',
    'Dưỡng ẩm, Làm mát',
    [OILY, NORMAL],
    'Dung tích',
    [
      ['100ml', 129000, 149000, 70],
      ['250ml', 219000, 249000, 30],
    ],
  ],
  [
    'Kem Phục Hồi Ceramide Aurelle',
    'Ceramide Repair Cream',
    'Aurelle',
    'kem-gel-dau-duong',
    'Phục hồi, Dưỡng ẩm',
    [DRY, SENSITIVE],
    null,
    [['50ml', 520000, 650000, 20]],
  ],
  [
    'Dầu Dưỡng Da Tầm Xuân Mộc An',
    'Rosehip Facial Oil',
    'Mộc An',
    'kem-gel-dau-duong',
    'Dưỡng ẩm, Mờ thâm',
    [DRY],
    null,
    [['30ml', 265000, 299000, 25]],
  ],
  [
    'Serum Vitamin C 10% Nami Glow',
    'Vitamin C 10% Serum',
    'Nami Glow',
    'serum-tinh-chat',
    'Sáng da, Mờ thâm',
    [NORMAL, OILY],
    null,
    [['30ml', 349000, 420000, 32]],
  ],
  [
    'Serum Niacinamide 5% Sương Mai Lab',
    'Niacinamide 5% Serum',
    'Sương Mai Lab',
    'serum-tinh-chat',
    'Kiềm dầu, Se khít lỗ chân lông',
    [OILY, ACNE],
    null,
    [['30ml', 219000, 259000, 38]],
  ],
  [
    'Mặt Nạ Giấy Bí Đao Hạ Mộc',
    'Winter Melon Sheet Mask',
    'Hạ Mộc',
    'mat-na-giay',
    'Làm dịu, Giảm mụn',
    [ACNE, OILY],
    'Quy cách',
    [
      ['1 miếng', 25000, 30000, 200],
      ['Hộp 5 miếng', 110000, 150000, 40],
    ],
  ],
  [
    'Mặt Nạ Ngủ Matcha Kiyora',
    'Matcha Sleeping Mask',
    'Kiyora',
    'mat-na-ngu',
    'Dưỡng ẩm, Làm dịu',
    [NORMAL, SENSITIVE],
    null,
    [['80ml', 245000, 289000, 26]],
  ],
  [
    'Mặt Nạ Đất Sét Nghệ Sương Mai Lab',
    'Turmeric Clay Mask',
    'Sương Mai Lab',
    'mat-na-dat-set',
    'Làm sạch sâu, Sáng da',
    [OILY],
    null,
    [['100g', 189000, 219000, 34]],
  ],
  [
    'Kem Chống Nắng Aqua SPF50+ Kiyora',
    'Aqua Sun Essence SPF50+ PA++++',
    'Kiyora',
    'chong-nang-da-mat',
    'Chống nắng, Dưỡng ẩm',
    [NORMAL, DRY, OILY],
    null,
    [['50g', 299000, 359000, 48]],
  ],
  [
    'Sữa Chống Nắng Nâng Tông SPF50 Nami Glow',
    'Tone Up Sun Milk SPF50',
    'Nami Glow',
    'chong-nang-da-mat',
    'Chống nắng, Nâng tông',
    [NORMAL, OILY],
    null,
    [['50ml', 279000, 320000, 36]],
  ],
  [
    'Xịt Chống Nắng SPF35 Hạ Mộc',
    'Sun Mist SPF35',
    'Hạ Mộc',
    'chong-nang-da-mat',
    'Chống nắng, Làm mát',
    [NORMAL],
    null,
    [['100ml', 199000, 229000, 22]],
  ],
  [
    'Bông Tẩy Trang Cotton Hữu Cơ Mộc An',
    'Organic Cotton Pads',
    'Mộc An',
    'bong-tay-trang',
    'Tẩy trang',
    [],
    'Quy cách',
    [
      ['120 miếng', 39000, 45000, 150],
      ['200 miếng', 59000, 69000, 80],
    ],
  ],
  [
    'Cây Lăn Mặt Thạch Anh Hồng Aurelle',
    'Rose Quartz Facial Roller',
    'Aurelle',
    'dung-cu-cham-soc-khac',
    'Massage, Giảm bọng',
    [],
    null,
    [['1 cây', 189000, 239000, 15]],
  ],
  [
    'Son Thỏi Lì Velvet Aurelle',
    'Velvet Matte Lipstick',
    'Aurelle',
    'son-thoi',
    'Lên màu chuẩn, Lâu trôi',
    [],
    'Màu sắc',
    [
      ['01 Đỏ Gạch', 329000, 399000, 20],
      ['02 Hồng Đất', 329000, 399000, 18],
      ['03 Cam Cháy', 329000, 399000, 12],
    ],
  ],
  [
    'Son Tint Bóng Juicy Nami Glow',
    'Juicy Glow Tint',
    'Nami Glow',
    'son-kem-tint',
    'Căng bóng, Lâu trôi',
    [],
    'Màu sắc',
    [
      ['01 Đào', 159000, 189000, 30],
      ['02 Dâu', 159000, 189000, 24],
      ['03 Mận', 159000, 189000, 0],
    ],
  ],
  [
    'Son Dưỡng Sáp Ong Hạ Mộc',
    'Beeswax Lip Balm',
    'Hạ Mộc',
    'son-duong-moi',
    'Dưỡng môi, Chống nẻ',
    [],
    'Màu sắc',
    [
      ['Không màu', 69000, 79000, 60],
      ['Hồng nhẹ', 75000, 85000, 40],
    ],
  ],
  [
    'Kem Nền Skin Fit SPF30 Kiyora',
    'Skin Fit Foundation SPF30',
    'Kiyora',
    'kem-nen',
    'Che phủ tự nhiên, Kiềm dầu',
    [NORMAL, OILY],
    'Màu sắc',
    [
      ['01 Sáng', 359000, 420000, 15],
      ['02 Tự Nhiên', 359000, 420000, 22],
      ['03 Trung Bình', 359000, 420000, 10],
    ],
  ],
  [
    'Phấn Phủ Kiềm Dầu Sương Mai Lab',
    'Oil Control Loose Powder',
    'Sương Mai Lab',
    'phan-phu',
    'Kiềm dầu, Mịn da',
    [OILY],
    null,
    [['10g', 149000, 179000, 40]],
  ],
  [
    'Sữa Tắm Bưởi Hồng Mộc An',
    'Pink Pomelo Body Wash',
    'Mộc An',
    'sua-tam',
    'Làm sạch, Thơm lâu',
    [],
    'Dung tích',
    [
      ['500ml', 145000, 169000, 50],
      ['1000ml', 239000, 279000, 20],
    ],
  ],
  [
    'Tẩy Da Chết Muối Hồng Hạ Mộc',
    'Pink Salt Body Scrub',
    'Hạ Mộc',
    'tay-te-bao-chet-body',
    'Tẩy da chết, Mịn da',
    [],
    null,
    [['200g', 169000, 199000, 33]],
  ],
  [
    'Dưỡng Thể Hoa Nhài Aurelle',
    'Jasmine Body Lotion',
    'Aurelle',
    'duong-the',
    'Dưỡng ẩm, Thơm lâu',
    [DRY, NORMAL],
    null,
    [['250ml', 289000, 340000, 27]],
  ],
  [
    'Dầu Gội Bưởi Giảm Gãy Rụng Mộc An',
    'Pomelo Strengthening Shampoo',
    'Mộc An',
    'dau-goi',
    'Giảm gãy rụng, Sạch gàu',
    [],
    'Dung tích',
    [
      ['300ml', 159000, 189000, 45],
      ['500ml', 229000, 269000, 25],
    ],
  ],
  [
    'Dầu Xả Phục Hồi Camellia Kiyora',
    'Camellia Repair Conditioner',
    'Kiyora',
    'dau-xa',
    'Phục hồi, Suôn mượt',
    [],
    null,
    [['300ml', 219000, 259000, 30]],
  ],
];

/** Sản phẩm đã ngừng bán (ẩn khỏi cửa hàng, vẫn còn trong đơn cũ) để thử trường hợp này. */
const INACTIVE = new Set(['Dầu Xả Phục Hồi Camellia Kiyora']);

const USAGE = {
  'lam-sach-da':
    'Dùng sáng và tối: làm ướt mặt, lấy một lượng vừa đủ, massage nhẹ khoảng 30 giây rồi rửa lại với nước.',
  'duong-am': 'Sau bước toner, lấy một lượng bằng hạt đậu, chấm năm điểm trên mặt rồi tán đều và vỗ nhẹ cho thấm.',
  'dac-tri': 'Sau toner, nhỏ 2–3 giọt lên lòng bàn tay, áp nhẹ lên mặt. Dùng kem chống nắng vào ban ngày.',
  'mat-na':
    'Dùng 2–3 lần mỗi tuần trên da đã làm sạch; làm theo thời gian ghi trên bao bì rồi rửa lại hoặc vỗ cho thấm.',
  'chong-nang-da-mat':
    'Thoa đều lên mặt 15 phút trước khi ra nắng, dùng lại sau mỗi 2–3 giờ hoặc sau khi ra nhiều mồ hôi.',
  'dung-cu-phu-kien-cham-soc-da': 'Vệ sinh sạch và để khô sau mỗi lần dùng.',
  'trang-diem-moi': 'Thoa trực tiếp từ giữa môi ra hai bên; dặm thêm lớp thứ hai nếu muốn màu đậm hơn.',
  'trang-diem-mat': 'Dùng sau kem chống nắng; tán từ giữa mặt ra ngoài bằng cọ hoặc mút, dặm thêm ở vùng cần che.',
  'cham-soc-co-the': 'Dùng hằng ngày cho toàn thân; với sản phẩm tẩy da chết, dùng 2 lần mỗi tuần trên da ướt.',
  'cham-soc-toc-va-da-dau': 'Làm ướt tóc, lấy một lượng vừa đủ, massage nhẹ da đầu và thân tóc rồi xả sạch với nước.',
};

// ---------- khách ----------

/** Khách thử: [họ tên, giới tính, ngày sinh, số nhà và đường, quận / huyện, tỉnh / thành phố]. */
const CUSTOMERS = [
  ['Khách Thử Một', 'Nữ', '1998-03-14', '12 Lê Lợi', 'Quận 1', 'TP. Hồ Chí Minh'],
  ['Nguyễn Thu Hà', 'Nữ', '1995-07-22', '45 Trần Phú', 'Ba Đình', 'Hà Nội'],
  ['Trần Minh Anh', 'Nữ', '2000-11-02', '8 Nguyễn Văn Linh', 'Hải Châu', 'Đà Nẵng'],
  ['Lê Hoàng Nam', 'Nam', '1993-01-30', '102 Võ Văn Tần', 'Quận 3', 'TP. Hồ Chí Minh'],
  ['Phạm Ngọc Lan', 'Nữ', '1997-05-09', '27 Hai Bà Trưng', 'Hoàn Kiếm', 'Hà Nội'],
  ['Võ Thanh Tâm', 'Nữ', '2001-09-18', '63 Nguyễn Trãi', 'Ninh Kiều', 'Cần Thơ'],
  ['Đặng Quốc Bảo', 'Nam', '1990-12-05', '5 Phan Chu Trinh', 'Hồng Bàng', 'Hải Phòng'],
  ['Bùi Khánh Linh', 'Nữ', '1999-04-27', '88 Cách Mạng Tháng Tám', 'Tân Bình', 'TP. Hồ Chí Minh'],
  ['Hồ Gia Huy', 'Nam', '1996-08-11', '14 Lý Thường Kiệt', 'Thành phố Huế', 'Thừa Thiên Huế'],
  ['Ngô Phương Thảo', 'Nữ', '2002-02-19', '31 Trần Hưng Đạo', 'Quận 5', 'TP. Hồ Chí Minh'],
  ['Dương Mỹ Duyên', 'Nữ', '1994-06-03', '9 Nguyễn Huệ', 'Thành phố Quy Nhơn', 'Bình Định'],
  ['Trịnh Đức Long', 'Nam', '1992-10-24', '120 Điện Biên Phủ', 'Bình Thạnh', 'TP. Hồ Chí Minh'],
];

// ---------- đơn ----------

/**
 * Kế hoạch 24 đơn theo thứ tự thời gian: [ngày đặt (giờ VN), số thứ tự khách 1–12, cách thanh toán, kết cục,
 * các dòng [số thứ tự sản phẩm 1–30, số lượng]].
 * Kết cục: DELIVERED, SHIPPING, CANCEL_BY_CUSTOMER (khách huỷ khi chờ xác nhận), CANCEL_FAILED_DELIVERY (giao không
 * thành công), EXPIRED (quá hạn chuyển khoản), REFUNDED (SePay đã trả tiền, giao không thành công, đã hoàn tiền).
 */
const ORDERS = [
  [
    '2026-09-03 10:15',
    1,
    'COD',
    'DELIVERED',
    [
      [1, 1],
      [3, 1],
    ],
  ],
  [
    '2026-09-08 20:40',
    2,
    'SEPAY',
    'DELIVERED',
    [
      [7, 1],
      [16, 1],
    ],
  ],
  ['2026-09-14 09:05', 3, 'COD', 'DELIVERED', [[21, 2]]],
  ['2026-09-21 21:30', 4, 'SEPAY', 'EXPIRED', [[11, 1]]],
  [
    '2026-09-27 14:20',
    5,
    'SEPAY',
    'DELIVERED',
    [
      [9, 1],
      [13, 2],
    ],
  ],
  [
    '2026-10-02 19:45',
    1,
    'SEPAY',
    'DELIVERED',
    [
      [11, 1],
      [16, 1],
    ],
  ],
  ['2026-10-07 11:10', 6, 'COD', 'CANCEL_BY_CUSTOMER', [[24, 1]]],
  [
    '2026-10-12 08:55',
    7,
    'COD',
    'DELIVERED',
    [
      [29, 1],
      [26, 1],
    ],
  ],
  [
    '2026-10-17 22:05',
    8,
    'SEPAY',
    'DELIVERED',
    [
      [20, 1],
      [23, 1],
    ],
  ],
  ['2026-10-22 13:35', 2, 'COD', 'CANCEL_FAILED_DELIVERY', [[14, 1]]],
  [
    '2026-10-26 16:50',
    9,
    'SEPAY',
    'DELIVERED',
    [
      [12, 2],
      [6, 1],
    ],
  ],
  [
    '2026-10-30 10:25',
    10,
    'COD',
    'DELIVERED',
    [
      [2, 1],
      [19, 2],
    ],
  ],
  [
    '2026-11-03 20:15',
    1,
    'COD',
    'DELIVERED',
    [
      [13, 1],
      [8, 1],
    ],
  ],
  ['2026-11-06 09:40', 11, 'SEPAY', 'REFUNDED', [[28, 1]]],
  [
    '2026-11-09 15:30',
    12,
    'SEPAY',
    'DELIVERED',
    [
      [29, 2],
      [30, 1],
    ],
  ],
  [
    '2026-11-11 21:55',
    3,
    'SEPAY',
    'DELIVERED',
    [
      [22, 2],
      [17, 1],
    ],
  ],
  [
    '2026-11-13 11:20',
    5,
    'COD',
    'DELIVERED',
    [
      [4, 1],
      [15, 1],
    ],
  ],
  [
    '2026-11-15 19:05',
    4,
    'COD',
    'DELIVERED',
    [
      [25, 1],
      [5, 1],
    ],
  ],
  [
    '2026-11-18 08:45',
    1,
    'SEPAY',
    'DELIVERED',
    [
      [9, 1],
      [10, 1],
    ],
  ],
  [
    '2026-11-20 14:10',
    6,
    'SEPAY',
    'DELIVERED',
    [
      [18, 1],
      [1, 2],
    ],
  ],
  [
    '2026-11-22 20:35',
    8,
    'COD',
    'DELIVERED',
    [
      [27, 1],
      [26, 2],
    ],
  ],
  [
    '2026-11-24 10:50',
    2,
    'SEPAY',
    'DELIVERED',
    [
      [7, 1],
      [11, 1],
    ],
  ],
  ['2026-11-27 09:15', 10, 'COD', 'SHIPPING', [[20, 1]]],
  [
    '2026-11-27 21:25',
    1,
    'SEPAY',
    'SHIPPING',
    [
      [16, 1],
      [12, 1],
    ],
  ],
];

// ---------- tiện ích ----------

const pad = (number, width) => String(number).padStart(width, '0');
const code = (prefix, number, width) => `${prefix}${pad(number, width)}`;

/** Slug theo quy tắc của catalog: bỏ dấu, chữ thường, gạch ngang. */
const slugify = (text) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Mốc thời gian dạng chuỗi của PostgreSQL (UTC), giống bộ dữ liệu đầy đủ. */
const pgTime = (ms) =>
  new Date(ms)
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d{3}Z$/, '+00');
/** "2026-09-03 10:15" giờ Việt Nam -> mili giây UTC. */
const vnTime = (text) => Date.parse(`${text.replace(' ', 'T')}:00+07:00`);
const vnDate = (ms) => new Date(ms + VN_OFFSET).toISOString().slice(0, 10);
const vnClock = (ms) => new Date(ms + VN_OFFSET).toISOString().replace('T', ' ').slice(0, 19);

/** Số 9 chữ số cố định theo chuỗi (mã giao dịch ngân hàng giả), chạy lại ra cùng kết quả. */
const digits = (text, width = 9) => {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return pad(hash % 10 ** width, width);
};

/** Ảnh sản phẩm: hình chai / hộp vẽ bằng SVG, màu theo thương hiệu, ghi tên thương hiệu và loại sản phẩm. */
const productImage = (brandColor, brand, label) => {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'>` +
    `<rect width='400' height='400' fill='#FBF5F2'/><circle cx='200' cy='185' r='130' fill='${brandColor}' opacity='.25'/>` +
    `<rect x='150' y='95' width='100' height='190' rx='24' fill='${brandColor}'/>` +
    `<rect x='170' y='62' width='60' height='38' rx='9' fill='#5B4A42'/>` +
    `<rect x='165' y='160' width='70' height='50' rx='6' fill='#fff' opacity='.85'/>` +
    `<g font-family='Arial' text-anchor='middle'><text x='200' y='336' font-size='26' font-weight='700' fill='#5B4A42'>` +
    `${brand}</text><text x='200' y='368' font-size='18' fill='#8A7A72'>${label}</text></g></svg>`;
  const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  if (uri.length > 1000) throw new Error(`Ảnh của ${brand} / ${label} dài ${uri.length} ký tự (cột url tối đa 1000)`);
  return uri;
};

// ---------- dựng các bảng ----------

const buildCatalog = () => {
  const skinTypes = SKIN_TYPES.map((name, index) => ({ id: index + 1, name }));
  const brands = BRANDS.map(([name, slug, origin], index) => ({
    id: index + 1,
    name,
    slug,
    origin_country: origin,
    logo_url: null,
  }));
  const levelOf = new Map();
  const categories = CATEGORY_TREE.map(([slug, name, parent], index) => {
    const level = parent ? levelOf.get(parent) + 1 : 1;
    levelOf.set(slug, level);
    return { id: index + 1, parent, name, slug, level, sort_order: index, is_active: true };
  });
  const categoryBySlug = new Map(categories.map((category) => [category.slug, category]));
  const pathOf = (slug) => {
    const chain = [];
    for (let category = categoryBySlug.get(slug); category; category = categoryBySlug.get(category.parent))
      chain.unshift(category);
    return chain;
  };

  const products = [];
  const variants = [];
  PRODUCTS.forEach(([name, nameEn, brand, category, benefits, skins, label, options], index) => {
    const brandRow = BRANDS.find((row) => row[0] === brand);
    if (!brandRow) throw new Error(`Không có thương hiệu ${brand}`);
    const chain = pathOf(category);
    if (!chain.length) throw new Error(`Không có danh mục ${category}`);
    const group = chain[1]; // cấp 2: Chăm Sóc Da Mặt, Trang Điểm…
    const usageKey = chain.find((node) => USAGE[node.slug])?.slug ?? group.slug;
    const productCode = code('SP', index + 1, 6);
    const leaf = chain.at(-1).name;
    const image = productImage(brandRow[3], brand, leaf.split(' / ')[0]);
    const [first] = options;
    const benefitList = benefits.split(', ');
    const shortDescription = [
      `${benefitList[0]} hiệu quả, phù hợp dùng hằng ngày`,
      skins.length ? `Hợp với ${skins.map((skin) => skin.toLowerCase()).join(', ')}` : `Thiết kế gọn, dễ mang theo`,
      `Sản phẩm thử của bộ dữ liệu mẫu LuxBerry`,
    ].join('; ');
    const description =
      `${name} là sản phẩm của ${brand} (${brandRow[2]}) thuộc nhóm ${leaf.toLowerCase()}. ` +
      `Công dụng chính: ${benefits.toLowerCase()}. ` +
      'Đây là sản phẩm tự soạn cho bộ dữ liệu thử của LuxBerry, dùng để chạy thử cửa hàng và trợ lý tư vấn.';
    products.push({
      id: index + 1,
      code: productCode,
      name,
      name_en: nameEn,
      slug: slugify(name),
      sku: null,
      brand,
      category,
      sale_price: first[1],
      original_price: first[2],
      stock_quantity: options.reduce((sum, option) => sum + option[3], 0),
      sold_count: 0,
      rating_avg: 0,
      review_count: 0,
      imported_sold_count: 0,
      imported_rating_avg: 0,
      imported_review_count: 0,
      volume: /^\d+(?:ml|g)$/.test(first[0]) ? first[0] : null,
      origin: brandRow[2],
      benefits,
      short_description: shortDescription,
      description,
      description_html: `<p><strong>${name}</strong>${description.slice(name.length)}</p>`,
      ingredients: null,
      usage_instructions: USAGE[usageKey],
      is_active: !INACTIVE.has(name),
      variant_label: label,
      created_at: '2026-08-01 02:00:00+00',
      skin_types: skins,
      images: [{ url: image, public_id: null, sort_order: 0, is_primary: true }],
      // Không phải cột: dùng nội bộ khi dựng đơn và bảng chatbot.
      _chain: chain,
      _image: image,
    });
    options.forEach(([title, sale, original, stock], optionIndex) => {
      variants.push({
        id: variants.length + 1,
        product: productCode,
        title,
        sku: `LBT${pad(index + 1, 3)}${optionIndex + 1}`,
        sale_price: sale,
        original_price: original,
        stock_quantity: stock,
        image_url: null,
        is_sellable: true,
      });
    });
  });
  return { skinTypes, brands, categories, products, variants };
};

const buildCustomers = () =>
  CUSTOMERS.map(([name, gender, birthday, line, district, province], index) => {
    const number = index + 1;
    return {
      customer_code: code('KH', number, 4),
      email: `kh${pad(number, 4)}@example.test`,
      name,
      phone: `09000000${pad(number, 2)}`,
      avatar_url: null,
      is_blocked: false,
      email_verified: true,
      created_at: pgTime(Date.parse('2026-06-01T03:00:00Z') + index * 5 * 24 * HOUR),
      addresses: [
        {
          label: 'Nhà riêng',
          full_name: name,
          phone: `09000000${pad(number, 2)}`,
          province,
          district,
          ward: '',
          address_line: line,
          is_default: true,
        },
      ],
      _gender: gender,
      _birthday: birthday,
    };
  });

const shippingFee = (subtotal, province) => (subtotal >= 500000 ? 0 : province === 'TP. Hồ Chí Minh' ? 30000 : 50000);

const buildOrders = (catalog, customers) =>
  ORDERS.map(([placed, customerNumber, method, outcome, lines], index) => {
    const number = index + 1;
    const orderCode = code('DH', number, 6);
    const transfer = code('LB', number, 6);
    const customer = customers[customerNumber - 1];
    const address = customer.addresses[0];
    const at = vnTime(placed);
    const ts = (offsetMs) => pgTime(at + offsetMs);

    const items = lines.map(([productNumber, quantity]) => {
      const product = catalog.products[productNumber - 1];
      return {
        product_code: product.code,
        name_snapshot: product.name,
        image_snapshot: product._image,
        quantity,
        unit_price: product.sale_price,
        original_unit_price: product.sale_price,
        line_total: product.sale_price * quantity,
        flash_sale_item_id: null,
        variant_id: null,
        variant_title: null,
        variant_label: null,
        created_at: ts(0),
        updated_at: ts(0),
      };
    });
    const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
    const fee = shippingFee(subtotal, address.province);
    const total = subtotal + fee;
    const sepay = method === 'SEPAY';
    const by = customer.customer_code;

    // Lịch sử trạng thái như đơn đặt trên web (cùng nhịp với bộ dữ liệu đầy đủ).
    const step = (status, changedBy, offsetMs, reason = null) => ({
      status,
      changed_by: changedBy,
      reason,
      created_at: ts(offsetMs),
      updated_at: ts(offsetMs),
    });
    const PAID = 4 * 60 * 1000;
    const CONFIRM = 3 * HOUR;
    const SHIP = 24 * HOUR;
    const DONE = 52 * HOUR;
    const history = [step('INITIALIZING', by, 0)];
    if (sepay) history.push(step('PENDING_PAYMENT', by, 2000));
    else history.push(step('PENDING_CONFIRMATION', by, 2000));

    let orderStatus = 'DELIVERED';
    let paymentStatus = 'PAID';
    let failure = null;
    let paidAt = null;
    let cancelledAt = null;
    let cancelReason = null;
    let refund = null;
    let handled = STAFF_ID;
    let paymentRow = 'PAID';
    let paidAmount = total;

    if (outcome === 'EXPIRED') {
      history.push(step('CANCELLED', 'SYSTEM', 30 * 60 * 1000, 'Quá hạn thanh toán chuyển khoản'));
      orderStatus = 'CANCELLED';
      paymentStatus = 'FAILED';
      failure = 'PAYMENT_EXPIRED';
      cancelledAt = ts(30 * 60 * 1000);
      cancelReason = 'Quá hạn thanh toán chuyển khoản';
      handled = null;
      paymentRow = 'EXPIRED';
      paidAmount = 0;
    } else if (outcome === 'CANCEL_BY_CUSTOMER') {
      const reason = 'Khách đổi ý, muốn chọn sản phẩm khác';
      history.push(step('CANCELLED', by, HOUR, reason));
      orderStatus = 'CANCELLED';
      paymentStatus = 'CANCELLED';
      cancelledAt = ts(HOUR);
      cancelReason = reason;
      handled = null;
      paymentRow = 'CANCELLED';
      paidAmount = 0;
    } else {
      if (sepay) {
        history.push(step('PENDING_CONFIRMATION', 'SYSTEM', PAID, 'Đã nhận đủ tiền chuyển khoản'));
        paidAt = ts(PAID);
      }
      history.push(step('CONFIRMED', STAFF_ID, CONFIRM), step('SHIPPING', STAFF_ID, SHIP));
      if (outcome === 'DELIVERED') {
        history.push(step('DELIVERED', STAFF_ID, DONE));
        if (!sepay) paidAt = ts(DONE);
      } else if (outcome === 'SHIPPING') {
        orderStatus = 'SHIPPING';
        if (!sepay) {
          paymentStatus = 'UNPAID';
          paymentRow = 'PENDING';
          paidAmount = 0;
        }
      } else {
        const reason = 'Giao hàng không thành công: khách không nhận hàng';
        history.push(step('CANCELLED', STAFF_ID, DONE, reason));
        orderStatus = 'CANCELLED';
        cancelledAt = ts(DONE);
        cancelReason = reason;
        if (outcome === 'REFUNDED') {
          const reference = `FT${digits(`${orderCode}-refund`, 11)}`;
          history.push(step('CANCELLED', STAFF_ID, DONE + 20 * HOUR, `Đã hoàn tiền: ${reference}`));
          refund = { at: ts(DONE + 20 * HOUR), reference };
        } else {
          paymentStatus = 'CANCELLED';
          paymentRow = 'CANCELLED';
          paidAmount = 0;
        }
      }
    }
    const lastAt = history.at(-1).created_at;

    const bankTransfers =
      paidAt && sepay
        ? [
            {
              sepay_id: `SEED-${orderCode}`,
              gateway: 'MBBank',
              account_number: '',
              content: `${transfer} thanh toan don hang`,
              code: null,
              transfer_type: 'in',
              transfer_amount: total,
              reference_code: `FT${digits(orderCode)}`,
              transaction_date: paidAt,
              status: 'MATCHED',
              issue: null,
              excess_amount: 0,
              resolved_by: null,
              resolved_note: null,
              resolved_at: null,
              raw: {
                id: `SEED-${orderCode}`,
                code: null,
                content: `${transfer} thanh toan don hang`,
                gateway: 'MBBank',
                subAccount: null,
                accumulated: 0,
                description: `BankAPINotify ${transfer} thanh toan don hang`,
                transferType: 'in',
                accountNumber: '',
                referenceCode: `FT${digits(orderCode)}`,
                transferAmount: total,
                transactionDate: vnClock(at + PAID),
              },
              created_at: paidAt,
              updated_at: paidAt,
            },
          ]
        : [];

    return {
      order_code: orderCode,
      customer_code: customer.customer_code,
      customer_name: customer.name,
      customer_email: customer.email,
      subtotal,
      item_discount: 0,
      voucher_discount: 0,
      voucher_code: null,
      shipping_fee: fee,
      total_amount: total,
      payment_method: method,
      payment_status: paymentStatus,
      payment_failure_reason: failure,
      order_status: orderStatus,
      note: null,
      ship_full_name: address.full_name,
      ship_phone: address.phone,
      ship_province: address.province,
      ship_district: address.district,
      ship_ward: address.ward,
      ship_address_line: address.address_line,
      handled_by: handled,
      invoice_file_url: null,
      invoice_public_id: null,
      refund_required: false,
      paid_at: paidAt,
      cancelled_at: cancelledAt,
      cancel_reason: cancelReason,
      refunded_at: refund?.at ?? null,
      refunded_by: refund ? STAFF_EMAIL : null,
      refund_reference: refund?.reference ?? null,
      refund_note: refund ? 'Hoàn tiền đơn giao không thành công' : null,
      created_at: ts(0),
      updated_at: lastAt,
      items,
      payments: [
        {
          method,
          amount: total,
          paid_amount: paidAmount,
          status: paymentRow,
          transfer_content: transfer,
          qr_url: null,
          due_at: sepay ? ts(30 * 60 * 1000) : null,
          paid_at: paidAt,
          created_at: ts(0),
          updated_at: paidAt && sepay ? paidAt : lastAt,
          bank_transfers: bankTransfers,
        },
      ],
      history,
    };
  });

/** Trạng thái đơn -> nhãn ở bảng orders của chatbot (CHATBOT_ORDER_STATUS của ai-bridge). */
const CHATBOT_STATUS = { DELIVERED: 'Hoàn thành', SHIPPING: 'Đang giao', CANCELLED: 'Đã huỷ' };
const PAYMENT_LABEL = { COD: 'COD', SEPAY: 'Chuyển khoản' };
/** Hạng thành viên theo `loyalty.tiers` mặc định của Cài đặt (settings-defaults.ts). */
const TIERS = [
  ['Kim cương', 15000000],
  ['Vàng', 6000000],
  ['Bạc', 2000000],
  ['Thành viên', 0],
];

/** Các bảng của chatbot, đúng như ai-bridge ghi khi đồng bộ (tools/seed/seed-data-export.js xuất cùng các cột). */
const buildChatbot = (catalog, customers, orders) => {
  const sold = new Map();
  for (const order of orders.filter((row) => row.order_status === 'DELIVERED'))
    for (const item of order.items) sold.set(item.product_code, (sold.get(item.product_code) ?? 0) + item.quantity);

  const variantsOf = (productCode) => catalog.variants.filter((variant) => variant.product === productCode);
  const products = catalog.products.map((product) => {
    const chain = product._chain;
    const levels = [0, 1, 2, 3].map((level) => chain[level]?.name ?? null);
    const titles = variantsOf(product.code).map((variant) => variant.title);
    return {
      product_id: product.code,
      product_name_vn: product.name,
      product_name_en: product.name_en,
      brand: product.brand,
      origin: product.origin,
      category_group: chain[1].name,
      category: chain.at(-1).name,
      category_level_1: levels[0],
      category_level_2: levels[1],
      category_level_3: levels[2],
      category_level_4: levels[3],
      skin_type: product.skin_types.length ? product.skin_types.join(', ') : null,
      main_ingredients: null,
      benefits: product.benefits,
      highlights: product.short_description,
      volume: product.volume,
      original_price: product.original_price,
      sale_price: product.sale_price,
      rating: null,
      review_count: 0,
      qa_count: 0,
      usage_instructions: product.usage_instructions,
      description: product.description,
      full_ingredients: null,
      contains: null,
      image_url: product._image,
      stock_quantity: product.stock_quantity,
      is_active: product.is_active,
      sold_count: sold.get(product.code) ?? 0,
      variant_names: titles.length > 1 ? titles.join(' | ') : null,
      product_url: `${FRONTEND_URL}/products/${product.slug}`,
      image_urls: product._image,
      discontinued_at: null,
    };
  });
  const variants = catalog.variants.map((variant) => {
    const product = catalog.products.find((row) => row.code === variant.product);
    const available = variant.is_sellable && variant.stock_quantity > 0 && product.is_active;
    return {
      variant_id: variant.id,
      product_id: variant.product,
      variant_title: variant.title,
      option1: variant.title,
      option2: null,
      option3: null,
      sale_price: variant.sale_price,
      original_price: variant.original_price,
      available,
      inventory_quantity: available ? variant.stock_quantity : 0,
      barcode: null,
      sku: variant.sku,
      image_url: product._image,
      image_is_fallback: true,
      variant_url: `${FRONTEND_URL}/products/${product.slug}?variant=${variant.id}`,
    };
  });

  const chatbotOrders = orders.map((order) => {
    const merged = new Map();
    for (const item of order.items) {
      const row = merged.get(item.product_code) ?? {
        product_id: item.product_code,
        product_name: item.name_snapshot,
        quantity: 0,
        unit_price: item.unit_price,
        line_total: 0,
      };
      row.quantity += item.quantity;
      row.line_total += item.line_total;
      row.unit_price = Math.round(row.line_total / row.quantity);
      merged.set(item.product_code, row);
    }
    const items = [...merged.values()];
    return {
      order_id: order.order_code,
      customer_id: order.customer_code,
      order_date: vnDate(Date.parse(order.created_at.replace(' ', 'T').replace('+00', 'Z'))),
      status: CHATBOT_STATUS[order.order_status],
      channel: 'Website',
      payment_method: PAYMENT_LABEL[order.payment_method],
      payment_status: order.payment_status,
      refund_required: order.refund_required,
      shipping_address: [order.ship_address_line, order.ship_ward, order.ship_district, order.ship_province]
        .filter(Boolean)
        .join(', '),
      item_count: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotal: order.subtotal,
      voucher_code: order.voucher_code,
      discount: order.voucher_discount + order.item_discount,
      shipping_fee: order.shipping_fee,
      total: order.total_amount,
      items,
    };
  });

  const chatbotCustomers = customers.map((customer) => {
    const done = chatbotOrders.filter(
      (order) => order.customer_id === customer.customer_code && order.status === 'Hoàn thành',
    );
    const spent = done.reduce((sum, order) => sum + order.total, 0);
    const address = customer.addresses[0];
    return {
      customer_id: customer.customer_code,
      full_name: customer.name,
      gender: customer._gender,
      date_of_birth: customer._birthday,
      phone: customer.phone,
      email: customer.email,
      address: [address.address_line, address.district, address.province].join(', '),
      city: address.province,
      joined_at: customer.created_at.slice(0, 10),
      membership_tier: TIERS.find(([, min]) => spent >= min)[0],
      total_spent: spent,
      order_count: done.length,
      last_order_date: done.length
        ? done
            .map((order) => order.order_date)
            .sort()
            .at(-1)
        : null,
    };
  });
  return { products, variants, customers: chatbotCustomers, orders: chatbotOrders };
};

/** Bỏ các khoá nội bộ (bắt đầu bằng `_`). */
const clean = (rows) =>
  rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('_'))));

/** Toàn bộ bộ dữ liệu thử: { shop: {tệp: bản ghi}, chatbot: {tệp: bản ghi} }. */
const buildSample = () => {
  const catalog = buildCatalog();
  const customers = buildCustomers();
  const orders = buildOrders(catalog, customers);
  // "Đã bán" do hệ thống duy trì = số lượng trên các đơn đã giao; tồn kho của biến thể là số còn lại sau các đơn đó.
  for (const product of catalog.products)
    product.sold_count = orders
      .filter((order) => order.order_status === 'DELIVERED')
      .flatMap((order) => order.items)
      .filter((item) => item.product_code === product.code)
      .reduce((sum, item) => sum + item.quantity, 0);
  const chatbot = buildChatbot(catalog, customers, orders);
  return {
    shop: {
      'shop/skin_types.ndjson': catalog.skinTypes,
      'shop/brands.ndjson': catalog.brands,
      'shop/categories.ndjson': catalog.categories,
      'shop/products.ndjson': clean(catalog.products),
      'shop/product_variants.ndjson': catalog.variants,
      'shop/customers.ndjson': clean(customers),
      'shop/orders.ndjson': orders,
    },
    chatbot: {
      'chatbot/products.ndjson': chatbot.products,
      'chatbot/product_variants.ndjson': chatbot.variants,
      'chatbot/customers.ndjson': chatbot.customers,
      'chatbot/orders.ndjson': chatbot.orders,
    },
  };
};

const SCHEMA_NOTE =
  'Bộ dữ liệu THỬ, tự soạn (tools/seed/sample-data-build.js), cùng định dạng với bộ dữ liệu đầy đủ ' +
  '(tools/seed/seed-data-export.js): mỗi dòng NDJSON một bản ghi, tham chiếu nhau bằng khoá nghiệp vụ. ' +
  '{{STAFF_ID}} / {{STAFF_EMAIL}} = nhân viên (role STAFF) đầu tiên của database đích. Ảnh sản phẩm là SVG (data URI).';

/** Ghi các tệp và manifest vào `dir`; trả manifest. */
const writeSample = (dir, tables, part) => {
  const files = Object.entries(tables).map(([file, rows]) => {
    const buffer = toNdjson(file, rows);
    return { file, buffer, entry: { path: file, bytes: buffer.length, sha256: sha256Of(buffer), rows: rows.length } };
  });
  const counts = Object.fromEntries(files.map(({ file, entry }) => [file.replace(/^.*\/|\.ndjson$/g, ''), entry.rows]));
  const manifest = {
    version: SAMPLE_VERSION,
    createdAt: CREATED_AT,
    sample: true,
    part,
    counts,
    schemaNote: SCHEMA_NOTE,
    files: files.map(({ entry }) => entry),
  };
  fs.rmSync(dir, { recursive: true, force: true });
  for (const { file, buffer } of files) writeAtomic(path.join(dir, file), buffer);
  writeAtomic(path.join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  return manifest;
};

const chatbotDir = () => {
  const candidates = process.env.CHATBOT_DIR
    ? [path.resolve(process.env.CHATBOT_DIR)]
    : ['smart-cosmetics-chatbot', 'chatbot'].map((name) => path.join(ROOT, '..', name));
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'pyproject.toml'))) ?? null;
};

const main = () => {
  const check = process.argv.includes('--check');
  const sample = buildSample();
  if (check) {
    const manifest = readManifest(SAMPLE_DIR);
    const expected = Object.entries(sample.shop).map(([file, rows]) => [file, sha256Of(toNdjson(file, rows))]);
    const stale = expected.filter(
      ([file, sha]) => manifest?.files.find((entry) => entry.path === file)?.sha256 !== sha,
    );
    if (stale.length || manifest?.version !== SAMPLE_VERSION) {
      console.error(`Bộ dữ liệu thử chưa sinh lại (${stale.map(([file]) => file).join(', ') || 'phiên bản'}).`);
      process.exitCode = 1;
      return;
    }
    console.log(`Bộ dữ liệu thử ${SAMPLE_VERSION} khớp với script.`);
    return;
  }
  const shop = writeSample(SAMPLE_DIR, sample.shop, 'shop');
  console.log(`Đã ghi ${path.relative(ROOT, SAMPLE_DIR)} (${SAMPLE_VERSION}): ${JSON.stringify(shop.counts)}`);
  const target = chatbotDir();
  if (!target) {
    console.log('Không thấy repo chatbot nằm cạnh (đặt CHATBOT_DIR): bỏ qua phần chatbot.');
    return;
  }
  const bot = writeSample(path.join(target, 'sample-data'), sample.chatbot, 'chatbot');
  console.log(`Đã ghi ${path.join(target, 'sample-data')} (${SAMPLE_VERSION}): ${JSON.stringify(bot.counts)}`);
};

if (require.main === module) main();

module.exports = { SAMPLE_VERSION, buildSample, productImage, slugify };
