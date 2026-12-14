export type PurchaseCurrency = "BOB" | "USD" | "CLP";

export interface CurrencyRates {
  usdToBob: number;      // Bs por 1 USD (ej. 11.50)
  clp1000ToBob: number;  // Bs por 1.000 CLP (ej. 12.00)
}

export interface UnitCurrencyInfo {
  currency: PurchaseCurrency;
  originalUnitPrice: number;  // monto numérico en divisa origen (ej. 450 USD o 350000 CLP)
  exchangeRate: number;       // tasa usada al comprar (BOB/USD o BOB/1000 CLP; 1 para BOB)
  freightTotalBob: number;    // flete total del lote en BOB (ej. 150)
  freightPerUnitBob: number;  // flete prorrateado por unidad en BOB
  recordedAt: string;
}

export function convertUnitCostToBob(params: {
  amountOriginal: number;
  currency: PurchaseCurrency;
  exchangeRate: number;
  freightTotalBob?: number;
  quantity?: number;
}): {
  baseBobPerUnit: number;
  freightPerUnitBob: number;
  totalBobPerUnit: number;
  totalBobPerUnitCents: number;
} {
  const amount = Math.max(0, Number(params.amountOriginal) || 0);
  const qty = Math.max(1, Number(params.quantity) || 1);
  const freightTotal = Math.max(0, Number(params.freightTotalBob) || 0);
  const rate = Math.max(0, Number(params.exchangeRate) || 0);

  let baseBobPerUnit = amount;
  if (params.currency === "USD") {
    baseBobPerUnit = amount * rate;
  } else if (params.currency === "CLP") {
    baseBobPerUnit = (amount / 1000) * rate;
  }

  const freightPerUnitBob = freightTotal / qty;
  const totalBobPerUnit = baseBobPerUnit + freightPerUnitBob;

  return {
    baseBobPerUnit,
    freightPerUnitBob,
    totalBobPerUnit,
    totalBobPerUnitCents: Math.round(totalBobPerUnit * 100),
  };
}

/**
 * Calcula el costo de reposición actual en centavos de BOB para una unidad
 * comprada originalmente en USD o CLP. Devuelve null si fue comprada en BOB
 * o si no tiene metadatos de divisa.
 */
export function computeReplacementCostCents(
  specs: any,
  currentRates: CurrencyRates
): {
  replacementCents: number;
  currency: PurchaseCurrency;
  originalUnitPrice: number;
  purchaseRate: number;
  currentRate: number;
} | null {
  const parsed = typeof specs === "string"
    ? (() => { try { return JSON.parse(specs); } catch { return {}; } })()
    : (specs || {});

  const info = parsed?.currencyInfo as UnitCurrencyInfo | undefined;
  if (!info || !info.currency || info.currency === "BOB" || !info.originalUnitPrice) {
    return null;
  }

  const currentRate =
    info.currency === "USD" ? currentRates.usdToBob : currentRates.clp1000ToBob;

  if (!currentRate || currentRate <= 0) return null;

  const baseBob =
    info.currency === "USD"
      ? info.originalUnitPrice * currentRate
      : (info.originalUnitPrice / 1000) * currentRate;

  const totalBob = baseBob + Number(info.freightPerUnitBob || 0);

  return {
    replacementCents: Math.round(totalBob * 100),
    currency: info.currency,
    originalUnitPrice: info.originalUnitPrice,
    purchaseRate: info.exchangeRate,
    currentRate,
  };
}

export function formatOriginalCurrencyLabel(info?: UnitCurrencyInfo | null): string | null {
  if (!info || !info.currency || info.currency === "BOB" || !info.originalUnitPrice) return null;
  if (info.currency === "USD") {
    return `$${info.originalUnitPrice.toLocaleString("es-BO", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD @ ${info.exchangeRate}`;
  }
  return `${info.originalUnitPrice.toLocaleString("es-BO", { maximumFractionDigits: 0 })} CLP @ ${info.exchangeRate}/1k`;
}
