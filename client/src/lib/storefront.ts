export const STORE_TYPE_LABELS: Record<string, string> = {
  all: "Todos",
  laptop: "Laptops",
  phone: "Celulares",
  tablet: "Tablets",
  monitor: "Monitores",
  charger: "Cargadores",
  accessory: "Accesorios",
  other: "Otros",
};

export const STORE_BATTERY_LABELS: Record<string, string> = {
  "100": "Batería 100%",
  "90": "Batería 90%",
  "80": "Batería 80%",
  "70": "Batería 70%",
  "60": "Batería 60%",
  "50": "Batería 50%",
  "40": "Batería 40%",
  plugged_only: "Solo conectada",
  bad_plugged_only: "Solo conectada",
  good: "Batería óptima",
  fair: "Batería media",
  n_a: "",
};

export const STORE_SPEC_LABELS: Record<string, string> = {
  cpu: "Procesador",
  ram: "Memoria RAM",
  storage: "Almacenamiento",
  screenSize: "Pantalla",
  gpu: "Gráficos / GPU",
  resolution: "Resolución",
  panelType: "Tipo de Panel",
  refreshRate: "Tasa de Refresco",
  batteryDuration: "Autonomía",
  os: "Sistema Operativo",
  androidVersion: "Android",
  iosVersion: "iOS",
  camera: "Cámara",
  wattage: "Potencia",
  voltage: "Voltaje",
  amperage: "Amperaje",
  connector: "Conector",
  connectivity: "Conectividad",
  color: "Color",
  weight: "Peso",
};

export function formatBsPrice(cents: number | null | undefined): string {
  const val = Math.round(Number(cents || 0)) / 100;
  return `Bs. ${val.toLocaleString("es-BO", {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function sanitizeWhatsappDigits(raw?: string | null): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "59170000000";
  if (digits.length === 8) return `591${digits}`;
  return digits;
}

export function buildStoreShareUrl(code?: string): string {
  if (typeof window === "undefined") {
    return code ? `/tienda/equipo/${encodeURIComponent(code)}` : "/tienda";
  }
  const base = window.location.origin;
  return code ? `${base}/tienda/equipo/${encodeURIComponent(code)}` : `${base}/tienda`;
}

export function buildWhatsappInquiryUrl(params: {
  whatsapp?: string | null;
  product?: {
    brand: string;
    model: string;
    code: string;
    effectivePrice: number;
    status?: string;
    grade?: string;
  };
  customPrompt?: string;
}): string {
  const phone = sanitizeWhatsappDigits(params.whatsapp);
  let text = params.customPrompt || "Hola! Quiero asesoría sobre los equipos disponibles en la tienda.";

  if (params.product && !params.customPrompt) {
    const p = params.product;
    const priceText = p.effectivePrice > 0 ? formatBsPrice(p.effectivePrice) : "precio a consultar";
    const url = buildStoreShareUrl(p.code);

    if (p.status === "sold") {
      text = `Hola! Vi el equipo *${p.brand} ${p.model}* (Código: *${p.code}*) publicado como VENDIDO. ¿Tienes otro equipo similar disponible? Link: ${url}`;
    } else if (p.status === "reserved") {
      text = `Hola! Vi el equipo *${p.brand} ${p.model}* (Código: *${p.code}*, ${priceText}) como RESERVADO. Avísame por favor si se libera o si tienes un modelo similar. Link: ${url}`;
    } else {
      const gradeTxt = p.grade ? ` · Grado ${p.grade}` : "";
      text = `Hola! Me interesa el equipo *${p.brand} ${p.model}* (Código: *${p.code}*${gradeTxt}) publicado en *${priceText}*. ¿Sigue disponible para coordinar la compra? Link: ${url}`;
    }
  }

  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function getHighlightSpecs(specs: Record<string, any> | null | undefined, limit = 4) {
  if (!specs || typeof specs !== "object") return [];
  const priorityOrder = [
    "cpu",
    "ram",
    "storage",
    "gpu",
    "screenSize",
    "resolution",
    "wattage",
    "connector",
    "camera",
    "connectivity",
  ];
  const result: Array<{ key: string; label: string; value: string }> = [];

  for (const key of priorityOrder) {
    const val = specs[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      result.push({ key, label: STORE_SPEC_LABELS[key] || key, value: String(val) });
      if (result.length >= limit) break;
    }
  }

  return result;
}
