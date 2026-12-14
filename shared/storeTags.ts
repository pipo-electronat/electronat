export type StoreUsageTag = "office" | "study" | "design" | "gaming";

export type StoreTaskPreset = "none" | StoreUsageTag;

export interface StoreUsageTagMeta {
  id: StoreUsageTag;
  label: string;
  shortLabel: string;
  desc: string;
  keywords: string[];
}

export const STORE_USAGE_TAGS: StoreUsageTagMeta[] = [
  {
    id: "office",
    label: "Trabajo & Oficina",
    shortLabel: "Trabajo",
    desc: "Equipos ágiles para Excel, gestión y videoconferencias",
    keywords: ["i5", "i3", "ryzen 5", "8gb", "16gb", "thinkpad", "latitude", "elitebook", "probook"],
  },
  {
    id: "study",
    label: "Estudio & Clases",
    shortLabel: "Estudio",
    desc: "Portátiles livianos y tablets con buena batería",
    keywords: ["8gb", "256gb", "i3", "i5", "tablet", "ipad", "celeron", "air"],
  },
  {
    id: "design",
    label: "Diseño & Pro",
    shortLabel: "Diseño",
    desc: "Alto rendimiento, pantallas nítidas y +16GB RAM",
    keywords: ["16gb", "32gb", "i7", "ryzen 7", "macbook", "pro", "rtx", "gtx", "quadro", "retina"],
  },
  {
    id: "gaming",
    label: "Gaming & GPU",
    shortLabel: "Gaming",
    desc: "Gráficos dedicados y pantallas de alta frecuencia",
    keywords: ["rtx", "gtx", "gaming", "rog", "nitro", "legion", "tuf", "victus", "omen", "144hz", "radeon rx"],
  },
];

const VALID_USAGE_SET = new Set<string>(STORE_USAGE_TAGS.map((t) => t.id));

export const INTERNAL_UNIT_SPEC_KEYS = new Set([
  "currencyInfo",
  "freightTotalBob",
  "exchangeRate",
  "serialNumber",
  "internalNotes",
  "storeUsageTags",
]);

export function parseRawSpecsObject(rawSpecs: unknown): Record<string, any> {
  if (!rawSpecs) return {};
  if (typeof rawSpecs === "string") {
    try {
      const parsed = JSON.parse(rawSpecs);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof rawSpecs === "object" ? { ...(rawSpecs as Record<string, any>) } : {};
}

export function normalizeUsageTags(input: unknown): StoreUsageTag[] {
  if (!Array.isArray(input)) return [];
  const out: StoreUsageTag[] = [];
  for (const val of input) {
    const clean = String(val || "").trim().toLowerCase();
    if (VALID_USAGE_SET.has(clean) && !out.includes(clean as StoreUsageTag)) {
      out.push(clean as StoreUsageTag);
    }
  }
  return out;
}

export function extractUnitUsageTags(rawSpecs: unknown): {
  tags: StoreUsageTag[];
  hasExplicitTags: boolean;
} {
  const specs = parseRawSpecsObject(rawSpecs);
  if (Array.isArray(specs.storeUsageTags)) {
    return {
      tags: normalizeUsageTags(specs.storeUsageTags),
      hasExplicitTags: true,
    };
  }
  return { tags: [], hasExplicitTags: false };
}

export function matchesUsageTask(
  item: {
    brand?: string | null;
    model?: string | null;
    type?: string | null;
    specs?: unknown;
    usageTags?: string[] | null;
    hasExplicitUsageTags?: boolean;
  },
  task: StoreTaskPreset
): boolean {
  if (!task || task === "none") return true;

  if (item.hasExplicitUsageTags || Array.isArray((parseRawSpecsObject(item.specs)).storeUsageTags)) {
    const tags = Array.isArray(item.usageTags)
      ? normalizeUsageTags(item.usageTags)
      : extractUnitUsageTags(item.specs).tags;
    return tags.includes(task);
  }

  const preset = STORE_USAGE_TAGS.find((t) => t.id === task);
  if (!preset) return true;
  const hay = `${item.brand || ""} ${item.model || ""} ${item.type || ""} ${JSON.stringify(item.specs || {})}`.toLowerCase();
  return preset.keywords.some((kw) => hay.includes(kw));
}
