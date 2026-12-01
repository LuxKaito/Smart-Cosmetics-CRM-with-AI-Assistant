import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  BannerDetailResponseDto,
  BannerListQueryDto,
  BannerListResponseDto,
  BannerSlotDto,
  ContentDeleteResponseDto,
} from '@common/interfaces/gateway/content/content.dto';
import { AdminBannerReorderTcpRequest, AdminBannerUpdateTcpRequest } from '@common/interfaces/tcp/content';
import { rpcError } from '@common/utils/rpc.util';
import { Brand } from '../../product/entities/brand.entity';
import { Category } from '../../product/entities/category.entity';
import { Banner } from '../entities/banner.entity';
import { toBannerResponse } from '../mappers/content.mapper';
import {
  ALL_COLLECTION_SLUG,
  BANNER_POSITIONS,
  BANNER_SLOTS,
  BannerPosition,
  bannerDisplayStatus,
  BannerWindow,
  bestSellerTabOf,
  maxConcurrent,
  parseHotLink,
  slotOf,
} from '../utils/banner-slots';
import { normalizeBannerInput, parseBannerPosition } from '../utils/content-input.util';

const isBannerId = (id: unknown): id is string => typeof id === 'string' && /^\d{1,18}$/.test(id);
const ORDER = { position: 'ASC', sortOrder: 'ASC', id: 'ASC' } as const;

const windowOf = (banner: Pick<Banner, 'startsAt' | 'endsAt'>): BannerWindow => ({
  startsAt: banner.startsAt ?? null,
  endsAt: banner.endsAt ?? null,
});

/** Chuỗi so khớp nguyên văn cho ILIKE (không phân biệt hoa thường): thoát `\`, `%`, `_`. */
const exactLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/**
 * Cột thêm sau khi bảng `banners` đã có trên production (NODE_ENV=production tắt synchronize). Cùng kiểu với entity để
 * synchronize ở môi trường dev không thấy khác biệt; chạy lại nhiều lần không sao.
 */
const ADD_LATER_COLUMNS_SQL = 'ALTER TABLE IF EXISTS banners ADD COLUMN IF NOT EXISTS mobile_image_url varchar(1000)';

/** Theo thứ tự trên trang chủ (BANNER_POSITIONS), rồi sortOrder, rồi khoá chính (bigint dạng chuỗi). */
const byHomepageOrder = (a: Banner, b: Banner) =>
  BANNER_POSITIONS.indexOf(a.position) - BANNER_POSITIONS.indexOf(b.position) ||
  a.sortOrder - b.sortOrder ||
  a.id.length - b.id.length ||
  a.id.localeCompare(b.id);

/**
 * Banner trang chủ theo ô (utils/banner-slots.ts). Khách chỉ thấy banner đang hiện (bật và trong khung giờ), cắt theo
 * giới hạn của ô; quản trị viên thấy tất cả kèm trạng thái tính ra.
 *
 * Giới hạn ô tính tại mọi thời điểm: số banner đang bật cùng hiện với banner mới, ở bất kỳ lúc nào trong khoảng hiển
 * thị của nó, không được vượt `limit`. Nhờ vậy xếp lịch thay thế trước được (ảnh A đến 30/11, ảnh B từ 01/12).
 * Ô BESTSELLER thêm luật theo tab: hai ảnh đang bật cùng một tab (slug trong liên kết) không được hiện cùng lúc.
 */
@Injectable()
export class BannerService implements OnModuleInit {
  private readonly logger = new Logger(BannerService.name);

  constructor(
    @InjectRepository(Banner) private readonly banners: Repository<Banner>,
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Brand) private readonly brands: Repository<Brand>,
  ) {}

  /** Thêm cột mới của bảng banners khi database không tự đồng bộ (production); lỗi chỉ ghi log, không chặn khởi động. */
  async onModuleInit(): Promise<void> {
    try {
      await this.banners.query(ADD_LATER_COLUMNS_SQL);
    } catch (error) {
      this.logger.warn(`Không thêm được cột mới của bảng banners: ${(error as Error).message}`);
    }
  }

  async getPublicList(query: BannerListQueryDto, now: Date = new Date()): Promise<BannerListResponseDto> {
    const position = parseBannerPosition(query?.position);
    if (position === null) return { items: [] };

    const active = await this.banners.find({
      where: { isActive: true, ...(position ? { position } : {}) },
      order: ORDER,
    });
    // Cắt theo giới hạn của từng ô: phòng dữ liệu cũ (nhập trước khi có giới hạn) làm vỡ bố cục trang chủ. Ô theo tab
    // (BESTSELLER) chỉ giữ ảnh đầu tiên (theo thứ tự ô) của mỗi tab, bỏ ảnh không đọc được tab.
    const shown = new Map<BannerPosition, number>();
    const tabsShown = new Set<string>();
    const items = active
      .filter((banner) => bannerDisplayStatus(banner, now) === 'LIVE')
      .sort(byHomepageOrder)
      .filter((banner) => {
        const count = shown.get(banner.position) ?? 0;
        if (!(BANNER_POSITIONS as readonly string[]).includes(banner.position)) return false;
        const slot = slotOf(banner.position);
        if (count >= slot.limit) return false;
        if (slot.requiresTabLink) {
          const tab = bestSellerTabOf(banner.linkUrl);
          if (!tab || tabsShown.has(tab)) return false;
          tabsShown.add(tab);
        }
        shown.set(banner.position, count + 1);
        return true;
      });
    return { items: items.map((banner) => toBannerResponse(banner, now)) };
  }

  async getAdminList(query: BannerListQueryDto, now: Date = new Date()): Promise<BannerListResponseDto> {
    const position = parseBannerPosition(query?.position);
    if (position === null) return { items: [] };

    const banners = await this.banners.find({ where: position ? { position } : {}, order: ORDER });
    return { items: banners.sort(byHomepageOrder).map((banner) => toBannerResponse(banner, now)) };
  }

  /** Định nghĩa các ô theo thứ tự trang chủ, kèm số banner đang hiện và số banner đang bật nhưng chưa tới giờ. */
  async getSlots(now: Date = new Date()): Promise<BannerSlotDto[]> {
    const active = await this.banners.find({
      where: { isActive: true },
      select: { id: true, position: true, isActive: true, startsAt: true, endsAt: true },
    });
    const count = (position: BannerPosition, status: 'LIVE' | 'SCHEDULED') =>
      active.filter((banner) => banner.position === position && bannerDisplayStatus(banner, now) === status).length;

    return BANNER_SLOTS.map((slot) => ({
      ...slot,
      recommendedSize: { ...slot.recommendedSize },
      liveCount: count(slot.position, 'LIVE'),
      scheduledCount: count(slot.position, 'SCHEDULED'),
    }));
  }

  async create(payload: unknown, now: Date = new Date()): Promise<BannerDetailResponseDto> {
    const { value, errors } = normalizeBannerInput(payload, { partial: false });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    const banner = this.banners.create(value);
    await this.validate(banner, null, now, { checkLink: true, checkCapacity: true, checkTab: true });
    // Không gửi thứ tự thì xếp cuối ô, để ảnh mới không chen vào thứ tự admin đã sắp.
    if ((payload as Record<string, unknown>)['sortOrder'] === undefined) {
      const inSlot = await this.banners.find({
        where: { position: banner.position },
        select: { id: true, sortOrder: true },
      });
      banner.sortOrder = inSlot.reduce((max, other) => Math.max(max, other.sortOrder + 1), 0);
    }
    return { banner: toBannerResponse(await this.banners.save(banner), now) };
  }

  async update(request: AdminBannerUpdateTcpRequest, now: Date = new Date()): Promise<BannerDetailResponseDto> {
    const banner = await this.findById(request?.id);
    const { value, errors } = normalizeBannerInput(request?.payload, { partial: true });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    // Kiểm trên giá trị sau khi gộp: gửi riêng endsAt vẫn phải sau startsAt đang lưu, đổi sang ô HOT vẫn phải có
    // liên kết danh mục / thương hiệu hợp lệ.
    const next = Object.assign(Object.create(Banner.prototype) as Banner, banner, value);
    // Form gửi lại đủ trường khi sửa, nên so theo giá trị: chỉ kiểm khi đổi ô, đổi liên kết hoặc bật lại.
    const linkChanged =
      banner.position !== next.position ||
      (banner.linkUrl ?? null) !== (next.linkUrl ?? null) ||
      (!banner.isActive && next.isActive);
    // Chỉ kiểm giới hạn khi banner bật lên hoặc đổi ô / khung giờ: sửa chữ, ảnh của banner đang hiện không bị chặn
    // (kể cả khi ô đang vượt giới hạn do dữ liệu cũ); tắt thì luôn được.
    const occupiesNew = occupiesDifferently(banner, next);
    await this.validate(next, banner.id, now, {
      checkLink: linkChanged,
      checkCapacity: occupiesNew,
      // Đổi tab (liên kết) của ảnh đang bật cũng có thể chồng lên ảnh khác của tab mới.
      checkTab: linkChanged || occupiesNew,
    });

    Object.assign(banner, value);
    return { banner: toBannerResponse(await this.banners.save(banner), now) };
  }

  async remove(id: string): Promise<ContentDeleteResponseDto> {
    const banner = await this.findById(id);
    await this.banners.delete(banner.id);
    return { deleted: true };
  }

  /** Đổi thứ tự cả ô: `ids` phải đúng toàn bộ banner của ô (cả banner đang tắt), không thiếu, không thừa, không trùng. */
  async reorder(request: AdminBannerReorderTcpRequest, now: Date = new Date()): Promise<BannerListResponseDto> {
    const position = parseBannerPosition(request?.position);
    if (!position) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [
        `position: vị trí phải là một trong ${BANNER_POSITIONS.join(', ')}`,
      ]);
    }
    const ids = Array.isArray(request?.ids) ? request.ids.map((id) => String(id)) : null;
    const banners = await this.banners.find({ where: { position }, order: ORDER });
    const current = new Set(banners.map((banner) => banner.id));
    if (!ids || new Set(ids).size !== ids.length || ids.length !== current.size || ids.some((id) => !current.has(id))) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [
        `ids: phải gồm đúng ${current.size} banner của ô ${position}, mỗi banner một lần`,
      ]);
    }

    await this.banners.manager.transaction(async (manager) => {
      for (const [index, id] of ids.entries()) await manager.update(Banner, { id }, { sortOrder: index });
    });

    const byId = new Map(banners.map((banner) => [banner.id, banner]));
    const items = ids.map((id, index) => Object.assign(byId.get(id) as Banner, { sortOrder: index }));
    return { items: items.map((banner) => toBannerResponse(banner, now)) };
  }

  private async findById(id: unknown): Promise<Banner> {
    const banner = isBannerId(id) ? await this.banners.findOneBy({ id }) : null;
    if (!banner) throw rpcError(ERROR_CODE.BANNER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return banner;
  }

  /**
   * Kiểm banner (đã gộp thay đổi) trước khi ghi: khung giờ, liên kết của ô HOT / BESTSELLER, giới hạn ô, tab trùng.
   * @param selfId banner đang sửa, không tính vào số ảnh đang chiếm ô
   * @param now chỉ tính giới hạn từ thời điểm này trở đi: ảnh đã hết giờ (dù còn bật) không còn chiếm ô
   */
  private async validate(
    banner: Banner,
    selfId: string | null,
    now: Date,
    checks: { checkLink: boolean; checkCapacity: boolean; checkTab: boolean },
  ): Promise<void> {
    const window = windowOf(banner);
    if (window.startsAt && window.endsAt && window.endsAt.getTime() <= window.startsAt.getTime()) {
      throw rpcError(ERROR_CODE.BANNER_SCHEDULE_INVALID, HttpStatus.BAD_REQUEST, {
        startsAt: window.startsAt.toISOString(),
        endsAt: window.endsAt.toISOString(),
      });
    }

    const slot = slotOf(banner.position);
    if (checks.checkLink && (slot.requiresCollectionLink || slot.requiresTabLink)) {
      const valid = slot.requiresTabLink
        ? await this.isBestSellerTab(bestSellerTabOf(banner.linkUrl))
        : await this.isHotTarget(banner.linkUrl);
      if (!valid) {
        throw rpcError(ERROR_CODE.BANNER_LINK_INVALID, HttpStatus.BAD_REQUEST, {
          position: banner.position,
          linkUrl: banner.linkUrl ?? null,
        });
      }
    }

    const checkTab = checks.checkTab && slot.requiresTabLink;
    if (!banner.isActive || (!checks.checkCapacity && !checkTab)) return;

    // Phần quá khứ của khoảng hiển thị không còn ý nghĩa: cắt từ `now`, nếu không ảnh mới không hẹn giờ (bắt đầu
    // từ -vô hạn) sẽ "giao" với ảnh đã hết giờ nhưng chưa tắt, và ô trống lại báo đầy.
    const from = window.startsAt && window.startsAt.getTime() > now.getTime() ? window.startsAt : now;
    const upcoming = { startsAt: from, endsAt: window.endsAt };
    // Ảnh đã hết giờ ngay từ lúc lưu thì không còn hiện lúc nào nữa: không chiếm ô.
    if (upcoming.endsAt !== null && upcoming.endsAt.getTime() <= from.getTime()) return;

    const others = (
      await this.banners.find({
        where: { position: banner.position, isActive: true },
        select: { id: true, startsAt: true, endsAt: true, linkUrl: true },
      })
    ).filter((other) => other.id !== selfId);

    if (checks.checkCapacity && maxConcurrent(upcoming, others.map(windowOf)) >= slot.limit) {
      throw rpcError(ERROR_CODE.BANNER_SLOT_FULL, HttpStatus.CONFLICT, {
        position: banner.position,
        limit: slot.limit,
      });
    }

    if (checkTab) {
      const tab = bestSellerTabOf(banner.linkUrl);
      const sameTab = others.filter((other) => bestSellerTabOf(other.linkUrl) === tab).map(windowOf);
      if (tab && maxConcurrent(upcoming, sameTab) > 0) {
        throw rpcError(ERROR_CODE.BANNER_TAB_TAKEN, HttpStatus.CONFLICT, { position: banner.position, tab });
      }
    }
  }

  /** Tab "Toàn bộ" (`all`) hoặc danh mục đang bật. */
  private async isBestSellerTab(tab: string | null): Promise<boolean> {
    if (!tab) return false;
    return tab === ALL_COLLECTION_SLUG || this.categories.existsBy({ slug: tab, isActive: true });
  }

  /** Danh mục đang bật (`/collections/{slug}`) hoặc thương hiệu có thật, tên không phân biệt hoa thường. */
  private async isHotTarget(linkUrl: string | null): Promise<boolean> {
    const target = parseHotLink(linkUrl);
    if (!target) return false;
    if (target.kind === 'collection') return this.categories.existsBy({ slug: target.slug, isActive: true });
    return this.brands.exists({ where: { name: ILike(exactLike(target.brand)) } });
  }
}

const sameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Banner sau khi sửa chiếm ô khác trước không: vừa bật lên, đổi ô, hoặc đổi khung giờ. So theo giá trị (form gửi lại
 * đủ trường khi sửa), không theo việc payload có gửi trường hay không.
 */
const occupiesDifferently = (before: Banner, after: Banner) =>
  after.isActive &&
  (!before.isActive ||
    before.position !== after.position ||
    !sameTime(before.startsAt ?? null, after.startsAt ?? null) ||
    !sameTime(before.endsAt ?? null, after.endsAt ?? null));
