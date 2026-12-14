import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { inArray, desc } from "drizzle-orm";
import { publicProcedure, router } from "../_core/trpc";
import { getDb, getAllUnits, getAllBranches } from "../db";
import { units, branches } from "../../drizzle/schema";
import { readCompanyConfig } from "./settings";
import { resolveUnitGrade } from "../../shared/businessRules";
import {
  extractUnitUsageTags,
  INTERNAL_UNIT_SPEC_KEYS,
  matchesUsageTask,
} from "../../shared/storeTags";

const STORE_VISIBLE_STATUSES = new Set(["available", "reserved", "sold"]);
const FUNGIBLE_TYPES = new Set(["charger", "accessory", "battery", "cable", "case", "other"]);

type TiktokMeta = {
  url: string;
  videoId: string | null;
  embedUrl: string | null;
  thumbnailUrl: string | null;
  title: string | null;
  authorName: string | null;
};

const tiktokCache = new Map<string, { expiresAt: number; data: TiktokMeta }>();

function extractTiktokVideoId(url: string): string | null {
  const match = String(url || "").match(/\/video\/(\d+)/i);
  return match ? match[1] : null;
}

async function resolveTiktokMetadata(rawUrl?: string | null): Promise<TiktokMeta | null> {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return null;
  const normalizedUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
  const cached = tiktokCache.get(normalizedUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let videoId = extractTiktokVideoId(normalizedUrl);
  let thumbnailUrl: string | null = null;
  let title: string | null = null;
  let authorName: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const resp = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(normalizedUrl)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const json: any = await resp.json();
      if (typeof json.thumbnail_url === "string" && json.thumbnail_url) {
        thumbnailUrl = json.thumbnail_url;
      }
      if (typeof json.title === "string" && json.title) {
        title = json.title;
      }
      if (typeof json.author_name === "string" && json.author_name) {
        authorName = json.author_name;
      }
      if (!videoId && typeof json.html === "string") {
        const htmlMatch = json.html.match(/\/video\/(\d+)/i);
        if (htmlMatch) videoId = htmlMatch[1];
      }
    }
  } catch {
    // Fallback silencioso sin bloquear la carga del producto
  }

  const data: TiktokMeta = {
    url: normalizedUrl,
    videoId,
    embedUrl: videoId ? `https://www.tiktok.com/embed/v2/${videoId}` : null,
    thumbnailUrl,
    title,
    authorName,
  };
  tiktokCache.set(normalizedUrl, { expiresAt: Date.now() + 6 * 3600 * 1000, data });
  return data;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw !== "string") return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizePublicSpecs(rawSpecs: unknown): Record<string, any> {
  const parsed = safeJsonParse<Record<string, any>>(rawSpecs, {});
  if (!parsed || typeof parsed !== "object") return {};
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (
      INTERNAL_UNIT_SPEC_KEYS.has(k) ||
      k.toLowerCase().includes("cost") ||
      k.toLowerCase().includes("purchase") ||
      k.toLowerCase().includes("supplier")
    ) {
      continue;
    }
    if (v !== null && v !== undefined && String(v).trim() !== "") {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

function parsePhotosArray(rawPhotos: unknown): string[] {
  const arr = safeJsonParse<any[]>(rawPhotos, []);
  if (!Array.isArray(arr)) return [];
  return arr.filter((p): p is string => typeof p === "string" && p.trim().length > 0).slice(0, 6);
}

function isUnitVisibleInStore(u: any): boolean {
  if (!u) return false;
  if (!STORE_VISIBLE_STATUSES.has(u.status)) return false;
  const show = u.showInStore === undefined || u.showInStore === null ? 1 : Number(u.showInStore);
  if (show === 0) return false;
  if (u.status === "sold" && Number(u.hideSoldFromStore || 0) === 1) return false;
  return true;
}

function getEffectiveSalePrice(u: { salePrice?: number | null; discountPrice?: number | null }) {
  const base = Number(u.salePrice || 0);
  const disc = Number(u.discountPrice || 0);
  const hasDeal = disc > 0 && base > 0 && disc < base;
  return {
    effectivePrice: hasDeal ? disc : base,
    originalPrice: base,
    discountPrice: hasDeal ? disc : null,
    discountPct: hasDeal ? Math.round(((base - disc) / base) * 100) : 0,
    hasDeal,
  };
}

function buildPublicCardItem(
  u: any,
  branchMap: Map<number, any>,
  opts: {
    includeAllPhotos?: boolean;
    includeExtraPhotos?: boolean;
    stockCount?: number;
    isGroupedFungible?: boolean;
  } = {}
) {
  const specs = sanitizePublicSpecs(u.specs);
  const usageInfo = extractUnitUsageTags(u.specs);
  const photos = parsePhotosArray(u.photos);
  const gradeInfo = resolveUnitGrade({ specs, condition: u.condition });
  const pricing = getEffectiveSalePrice(u);
  const branch = branchMap.get(u.branchId || 1);

  return {
    id: u.id,
    code: u.code,
    type: u.type,
    brand: u.brand,
    model: u.model,
    specs,
    usageTags: usageInfo.tags,
    hasExplicitUsageTags: usageInfo.hasExplicitTags,
    condition: u.condition ?? null,
    batteryHealth: u.batteryHealth || "n_a",
    damageNotes: u.damageNotes || null,
    functionalTestPassed: u.functionalTestPassed === undefined ? true : Number(u.functionalTestPassed) === 1,
    status: u.status as "available" | "reserved" | "sold",
    salePrice: pricing.originalPrice,
    discountPrice: pricing.discountPrice,
    effectivePrice: pricing.effectivePrice,
    discountPct: pricing.discountPct,
    hasDeal: pricing.hasDeal,
    mainPhoto: photos[0] || null,
    photoCount: photos.length,
    ...(opts.includeAllPhotos ? { photos } : {}),
    ...(opts.includeExtraPhotos ? { extraPhotos: photos.slice(1, 5) } : {}),
    tiktokUrl: u.tiktokUrl || null,
    branchId: u.branchId || 1,
    branchName: branch?.name || "Sucursal Principal",
    branchCity: branch?.city || null,
    branchAddress: branch?.address || null,
    grade: gradeInfo.grade,
    gradeLabel: gradeInfo.label,
    stockCount: opts.stockCount ?? 1,
    isFungible: opts.isGroupedFungible ?? FUNGIBLE_TYPES.has(u.type),
    createdAt: u.createdAt,
  };
}

async function loadPublicUnitsAndBranches() {
  const db = await getDb();
  if (!db) {
    const [rawUnits, rawBranches] = await Promise.all([getAllUnits(), getAllBranches()]);
    return { rawUnits: rawUnits as any[], rawBranches: rawBranches as any[] };
  }

  const [rawUnits, rawBranches] = await Promise.all([
    db
      .select({
        id: units.id,
        code: units.code,
        type: units.type,
        brand: units.brand,
        model: units.model,
        specs: units.specs,
        condition: units.condition,
        batteryHealth: units.batteryHealth,
        damageNotes: units.damageNotes,
        functionalTestPassed: units.functionalTestPassed,
        status: units.status,
        salePrice: units.salePrice,
        discountPrice: units.discountPrice,
        photos: units.photos,
        tiktokUrl: units.tiktokUrl,
        showInStore: units.showInStore,
        hideSoldFromStore: units.hideSoldFromStore,
        branchId: units.branchId,
        createdAt: units.createdAt,
        updatedAt: units.updatedAt,
      })
      .from(units)
      .where(inArray(units.status, ["available", "reserved", "sold"]))
      .orderBy(desc(units.id)),
    db.select().from(branches),
  ]);

  return { rawUnits: rawUnits as any[], rawBranches: rawBranches as any[] };
}

function buildStoreItems(rawUnits: any[], rawBranches: any[]) {
  const branchMap = new Map<number, any>((rawBranches || []).map((b: any) => [b.id, b]));
  const visible = (rawUnits || []).filter(isUnitVisibleInStore);

  const uniqueItems: any[] = [];
  const fungibleGroups = new Map<string, any[]>();

  for (const u of visible) {
    if (FUNGIBLE_TYPES.has(u.type)) {
      const key = `${u.type}|||${String(u.brand || "").trim().toLowerCase()}|||${String(u.model || "").trim().toLowerCase()}|||${u.branchId || 1}`;
      const list = fungibleGroups.get(key) || [];
      list.push(u);
      fungibleGroups.set(key, list);
    } else {
      uniqueItems.push(buildPublicCardItem(u, branchMap, { stockCount: 1, isGroupedFungible: false }));
    }
  }

  const fungibleItems: any[] = [];
  for (const groupUnits of Array.from(fungibleGroups.values())) {
    const availableUnits = groupUnits.filter((u) => u.status === "available");
    const reservedUnits = groupUnits.filter((u) => u.status === "reserved");
    const rep =
      availableUnits.find((u) => parsePhotosArray(u.photos).length > 0) ||
      availableUnits[0] ||
      reservedUnits[0] ||
      groupUnits[0];
    const resolvedStatus =
      availableUnits.length > 0 ? "available" : reservedUnits.length > 0 ? "reserved" : "sold";
    const card = buildPublicCardItem(
      { ...rep, status: resolvedStatus },
      branchMap,
      { stockCount: availableUnits.length, isGroupedFungible: true }
    );
    fungibleItems.push(card);
  }

  return [...uniqueItems, ...fungibleItems];
}

async function getPublicCompanyConfig() {
  const cfg = await readCompanyConfig();
  return {
    name: cfg.name,
    subName: cfg.subName,
    slogan: cfg.slogan,
    whatsapp: cfg.whatsapp,
    phone: cfg.phone,
    email: cfg.email,
    address: cfg.address,
    city: cfg.city,
    logo: cfg.logo,
    tiktokUrl: cfg.tiktokUrl,
    warrantyBadge: cfg.warrantyBadge,
    shippingBadge: cfg.shippingBadge,
    qualityBadge: cfg.qualityBadge,
    storeBanners: Array.isArray(cfg.storeBanners) ? cfg.storeBanners : [],
    storeCarouselIncludeUnits: cfg.storeCarouselIncludeUnits ?? true,
  };
}

export const storeRouter = router({
  getCatalog: publicProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          type: z.enum(["all", "laptop", "tablet", "phone", "monitor", "charger", "accessory", "other"]).optional(),
          brand: z.string().optional(),
          grade: z.enum(["all", "A", "B", "C"]).optional(),
          statusFilter: z.enum(["all", "available", "sold"]).default("all"),
          onlyDeals: z.boolean().optional(),
          usageTask: z.enum(["none", "office", "study", "design", "gaming"]).optional(),
          branchId: z.number().optional(),
          sort: z.enum(["featured", "price_asc", "price_desc", "newest"]).default("featured"),
          page: z.number().int().min(1).default(1),
          pageSize: z.number().int().min(4).max(48).default(12),
        })
        .optional()
    )
    .query(async ({ input }) => {
      const [{ rawUnits, rawBranches }, company] = await Promise.all([
        loadPublicUnitsAndBranches(),
        getPublicCompanyConfig(),
      ]);

      const allStoreItems = buildStoreItems(rawUnits, rawBranches);

      // Facetas calculadas sobre todo el inventario público visible antes de filtros
      const byType: Record<string, number> = {};
      const brandsSet = new Set<string>();
      let availableTotal = 0;
      let dealsTotal = 0;
      let soldTotal = 0;

      for (const item of allStoreItems) {
        byType[item.type] = (byType[item.type] || 0) + 1;
        if (item.brand) brandsSet.add(item.brand);
        if (item.status === "available") {
          availableTotal++;
          if (item.hasDeal) dealsTotal++;
        } else if (item.status === "sold") {
          soldTotal++;
        }
      }

      let filtered = allStoreItems;

      if (input?.statusFilter === "available") {
        filtered = filtered.filter((i) => i.status === "available");
      } else if (input?.statusFilter === "sold") {
        filtered = filtered.filter((i) => i.status === "sold");
      }

      if (input?.type && input.type !== "all") {
        filtered = filtered.filter((i) => i.type === input.type);
      }

      if (input?.brand && input.brand !== "all") {
        const bLower = input.brand.trim().toLowerCase();
        filtered = filtered.filter((i) => String(i.brand || "").toLowerCase() === bLower);
      }

      if (input?.grade && input.grade !== "all") {
        filtered = filtered.filter((i) => i.grade === input.grade);
      }

      if (input?.onlyDeals) {
        filtered = filtered.filter((i) => i.hasDeal && i.status === "available");
      }

      if (input?.branchId && input.branchId > 0) {
        filtered = filtered.filter((i) => i.branchId === input.branchId);
      }

      if (input?.usageTask && input.usageTask !== "none") {
        filtered = filtered.filter((item) => matchesUsageTask(item, input.usageTask!));
      }

      if (input?.search && input.search.trim()) {
        const words = input.search.trim().toLowerCase().split(/\s+/);
        filtered = filtered.filter((item) => {
          const haystack = `${item.code} ${item.brand} ${item.model} ${item.type} ${JSON.stringify(item.specs)}`.toLowerCase();
          return words.every((w) => haystack.includes(w));
        });
      }

      // Ordenamiento orientado a conversión
      const sortMode = input?.sort || "featured";
      const statusWeight = (s: string) => (s === "available" ? 0 : s === "reserved" ? 1 : 2);

      filtered = [...filtered].sort((a, b) => {
        if (sortMode === "price_asc") {
          return (a.effectivePrice || 999999999) - (b.effectivePrice || 999999999);
        }
        if (sortMode === "price_desc") {
          return (b.effectivePrice || 0) - (a.effectivePrice || 0);
        }
        if (sortMode === "newest") {
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        }
        // "featured": Disponibles primero -> con oferta -> con foto/TikTok -> más recientes
        const sw = statusWeight(a.status) - statusWeight(b.status);
        if (sw !== 0) return sw;
        const scoreA = (a.hasDeal ? 4 : 0) + (a.mainPhoto ? 2 : 0) + (a.tiktokUrl ? 1 : 0);
        const scoreB = (b.hasDeal ? 4 : 0) + (b.mainPhoto ? 2 : 0) + (b.tiktokUrl ? 1 : 0);
        if (scoreB !== scoreA) return scoreB - scoreA;
        return b.id - a.id;
      });

      const pageSize = input?.pageSize || 12;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(input?.page || 1, totalPages);
      const start = (page - 1) * pageSize;
      const pagedItems = filtered.slice(start, start + pageSize);

      // Si hay pocos equipos con foto en el catálogo, incluir sus fotos extra para que el carrusel rote suavemente
      const photoItemCount = pagedItems.filter((i) => Boolean(i.mainPhoto)).length;
      let enrichedPagedItems = pagedItems;
      if (page === 1 && photoItemCount > 0 && photoItemCount < 4) {
        const rawByCode = new Map(rawUnits.map((u: any) => [String(u.code || ""), u]));
        let expanded = 0;
        enrichedPagedItems = pagedItems.map((item) => {
          if (expanded < 2 && item.photoCount > 1) {
            const raw = rawByCode.get(String(item.code || ""));
            const allPhotos = raw ? parsePhotosArray(raw.photos) : [];
            if (allPhotos.length > 1) {
              expanded++;
              return { ...item, extraPhotos: allPhotos.slice(1, 5) };
            }
          }
          return item;
        });
      }

      return {
        items: enrichedPagedItems,
        total,
        page,
        pageSize,
        totalPages,
        stats: {
          totalVisible: allStoreItems.length,
          availableTotal,
          dealsTotal,
          soldTotal,
        },
        facets: {
          byType,
          brands: Array.from(brandsSet).sort((a, b) => a.localeCompare(b)),
          branches: rawBranches.map((b: any) => ({ id: b.id, name: b.name, city: b.city })),
        },
        company,
      };
    }),

  getUnitDetail: publicProcedure
    .input(z.object({ code: z.string().min(1) }))
    .query(async ({ input }) => {
      const [{ rawUnits, rawBranches }, company] = await Promise.all([
        loadPublicUnitsAndBranches(),
        getPublicCompanyConfig(),
      ]);

      const branchMap = new Map<number, any>((rawBranches || []).map((b: any) => [b.id, b]));
      const normCode = input.code.trim().toLowerCase();

      const targetUnit = rawUnits.find(
        (u: any) => String(u.code || "").trim().toLowerCase() === normCode && isUnitVisibleInStore(u)
      );

      if (!targetUnit) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Este equipo no se encuentra disponible o fue retirado de la tienda.",
        });
      }

      const isFungible = FUNGIBLE_TYPES.has(targetUnit.type);
      const sameModelUnits = isFungible
        ? rawUnits.filter(
            (u: any) =>
              isUnitVisibleInStore(u) &&
              u.type === targetUnit.type &&
              String(u.brand || "").trim().toLowerCase() === String(targetUnit.brand || "").trim().toLowerCase() &&
              String(u.model || "").trim().toLowerCase() === String(targetUnit.model || "").trim().toLowerCase() &&
              (u.branchId || 1) === (targetUnit.branchId || 1)
          )
        : [targetUnit];

      const stockCount = sameModelUnits.filter((u) => u.status === "available").length;
      const effectiveStatus = isFungible
        ? stockCount > 0
          ? "available"
          : sameModelUnits.some((u) => u.status === "reserved")
          ? "reserved"
          : "sold"
        : targetUnit.status;

      const product = buildPublicCardItem(
        { ...targetUnit, status: effectiveStatus },
        branchMap,
        {
          includeAllPhotos: true,
          stockCount: isFungible ? stockCount : targetUnit.status === "available" ? 1 : 0,
          isGroupedFungible: isFungible,
        }
      );

      // Equipos similares disponibles para retener al cliente incluso si este ya se vendió
      const allStoreItems = buildStoreItems(rawUnits, rawBranches);
      const similarUnits = allStoreItems
        .filter((i) => i.code.toLowerCase() !== normCode && i.status === "available")
        .map((i) => {
          let score = 0;
          if (i.type === product.type) score += 10;
          if (i.brand?.toLowerCase() === product.brand?.toLowerCase()) score += 5;
          const diff = Math.abs((i.effectivePrice || 0) - (product.effectivePrice || 0));
          score += Math.max(0, 3 - diff / 50000);
          return { item: i, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((x) => x.item);

      const videoMeta = product.tiktokUrl ? await resolveTiktokMetadata(product.tiktokUrl) : null;

      return {
        product,
        videoMeta,
        similarUnits,
        company,
      };
    }),
});
