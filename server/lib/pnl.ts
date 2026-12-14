import { getLocalDateKey } from "../_core/date_utils";

export const NON_PNL_OPERATING_EXPENSE_CATEGORIES = new Set([
  "cogs",
  "repair_cost",
  "warranty_repair_cost",
  "warranty_replacement_cost",
  "warranty_refund",
  "purchase",
  "ap_payment",
  "transfer_between_registers",
  "cash_closure",
  "sale_cancellation",
  "cash_opening",
  "extraordinary_income",
  "capital_injection",
  "ar_payment",
  "order_delivery",
  "sale_local",
  "sale_delivery",
  "sale",
]);

export const WARRANTY_COST_CATEGORIES = new Set([
  "warranty_repair_cost",
  "warranty_replacement_cost",
]);

export const ACTIVE_INVENTORY_STATUSES = new Set([
  "available",
  "in_repair",
  "in_diagnosis",
  "reserved",
]);

export function resolveBranchFilter(
  inputBranchId?: number | null,
  ctxBranchId?: number | null
): number | undefined {
  if (inputBranchId !== undefined && inputBranchId !== null) {
    return inputBranchId > 0 ? inputBranchId : undefined;
  }
  return ctxBranchId && ctxBranchId > 0 ? ctxBranchId : undefined;
}

export function parseBoliviaDateRange(startDateStr: string, endDateStr: string): {
  startDate: Date;
  endDate: Date;
} {
  return {
    startDate: new Date(`${startDateStr}T00:00:00-04:00`),
    endDate: new Date(`${endDateStr}T23:59:59.999-04:00`),
  };
}

export function matchRecordBranch(recordBranchId: unknown, targetBranchId?: number): boolean {
  if (!targetBranchId || targetBranchId <= 0) return true;
  const bid = Number(recordBranchId || 1);
  return bid === targetBranchId;
}

export function buildUnitRepairCostMap(repairsList: any[], includeActive = false): Map<number, {
  completedCostCents: number;
  allCostCents: number;
  laborCostCents: number;
  partsCostCents: number;
}> {
  const map = new Map<number, {
    completedCostCents: number;
    allCostCents: number;
    laborCostCents: number;
    partsCostCents: number;
  }>();

  for (const r of repairsList || []) {
    if (!r || !r.unitId || r.status === "cancelled") continue;
    const isCompleted = r.status === "completed";
    if (!isCompleted && !includeActive) continue;

    const labor = Number(r.laborCost || 0);
    const parts = Number(r.partsCost || 0);
    const total = labor + parts;
    const prev = map.get(r.unitId) || {
      completedCostCents: 0,
      allCostCents: 0,
      laborCostCents: 0,
      partsCostCents: 0,
    };

    if (isCompleted) prev.completedCostCents += total;
    prev.allCostCents += total;
    prev.laborCostCents += labor;
    prev.partsCostCents += parts;
    map.set(r.unitId, prev);
  }

  return map;
}

export interface SoldItemPnlDetail {
  saleId: number;
  saleCode: string;
  unitId: number | null;
  code: string;
  type: string;
  brand: string;
  model: string;
  quantity: number;
  paymentMethod: string;
  customerName: string;
  saleDate: any;
  allocatedRevenueCents: number;
  purchaseCostCents: number;
  repairCostCents: number;
  totalCostCents: number;
  grossMarginCents: number;
  grossMarginPct: number;
}

export interface PeriodPnlResult {
  grossRevenueCents: number;
  refundsCents: number;
  netRevenueCents: number;
  cogsPurchaseCents: number;
  cogsRepairCents: number;
  totalCogsCents: number;
  grossProfitCents: number;
  grossMarginPct: number;
  warrantyCostCents: number;
  operationalExpensesCents: number;
  operatingProfitCents: number;
  netProfitCents: number;
  netMarginPct: number;
  salesCount: number;
  unitsSoldCount: number;
  expensesByCategory: Record<string, number>;
  methodStats: { cash: number; qr: number; transfer: number; credit: number };
  brandStats: Record<string, { brand: string; count: number; ingresos: number; cogs: number; repairCost: number; margenBruto: number }>;
  typeStats: Record<string, { category: string; salesCount: number; unitsSold: number; revenue: number; totalCost: number; grossProfit: number }>;
  productStats: Record<string, { brand: string; model: string; type: string; salesCount: number; unitsSold: number; revenue: number; totalCost: number; grossProfit: number }>;
  soldItemsDetail: SoldItemPnlDetail[];
  paidOpExpenses: any[];
  warrantyExpenses: any[];
}

export function computePeriodPnl(params: {
  startDate: Date;
  endDate: Date;
  branchId?: number | null;
  salesList: any[];
  saleItemsList: any[];
  unitsList: any[];
  repairsList: any[];
  expensesList: any[];
  returnsList?: any[];
  salePaymentsList?: any[];
  paymentMethodFilter?: string;
  brandFilter?: string;
  priceTypeFilter?: string;
}): PeriodPnlResult {
  const {
    startDate,
    endDate,
    branchId,
    salesList,
    saleItemsList,
    unitsList,
    repairsList,
    expensesList,
    returnsList = [],
    salePaymentsList = [],
    paymentMethodFilter,
    brandFilter,
    priceTypeFilter,
  } = params;

  const targetBranchId = branchId && branchId > 0 ? branchId : undefined;
  const normBrand = brandFilter?.toLowerCase().trim() || undefined;

  const inPeriod = (val: unknown) => {
    if (!val) return false;
    const d = val instanceof Date ? val : new Date(val as any);
    if (Number.isNaN(d.getTime())) return false;
    return d >= startDate && d <= endDate;
  };

  const unitsById = new Map<number, any>();
  for (const u of unitsList || []) {
    if (u?.id) unitsById.set(u.id, u);
  }

  const completedRepairMap = buildUnitRepairCostMap(repairsList, false);

  const itemsBySaleId = new Map<number, any[]>();
  for (const si of saleItemsList || []) {
    if (!si?.saleId) continue;
    const arr = itemsBySaleId.get(si.saleId) || [];
    arr.push(si);
    itemsBySaleId.set(si.saleId, arr);
  }

  const paymentsBySaleId = new Map<number, any[]>();
  for (const sp of salePaymentsList || []) {
    if (!sp?.saleId) continue;
    const arr = paymentsBySaleId.get(sp.saleId) || [];
    arr.push(sp);
    paymentsBySaleId.set(sp.saleId, arr);
  }

  const completedSalesInPeriod = (salesList || []).filter((s: any) => {
    if (!s || s.status === "cancelled") return false;
    if (!matchRecordBranch(s.branchId, targetBranchId)) return false;
    return inPeriod(s.createdAt);
  });

  const countedRepairUnitIds = new Set<number>();
  let grossRevenueCents = 0;
  let cogsPurchaseCents = 0;
  let cogsRepairCents = 0;
  let unitsSoldCount = 0;
  let matchingSalesCount = 0;

  const methodStats = { cash: 0, qr: 0, transfer: 0, credit: 0 };
  const brandStats: PeriodPnlResult["brandStats"] = {};
  const typeStats: PeriodPnlResult["typeStats"] = {};
  const productStats: PeriodPnlResult["productStats"] = {};
  const soldItemsDetail: SoldItemPnlDetail[] = [];

  const typeSaleSeen = new Map<string, Set<number>>();
  const prodSaleSeen = new Map<string, Set<number>>();

  for (const sale of completedSalesInPeriod) {
    const saleTotal = Number(sale.total || 0);
    const saleSplits = paymentsBySaleId.get(sale.id) || [];

    // Filter by payment method (accounting for mixed sales split payments)
    let methodRatio = 1;
    if (paymentMethodFilter) {
      if (sale.paymentMethod === "mixed" && saleSplits.length > 0) {
        const matchedSplitAmount = saleSplits
          .filter((sp: any) => sp.method === paymentMethodFilter)
          .reduce((sum: number, sp: any) => sum + Number(sp.amount || 0), 0);
        if (matchedSplitAmount <= 0 || saleTotal <= 0) continue;
        methodRatio = Math.min(1, matchedSplitAmount / saleTotal);
      } else if (sale.paymentMethod !== paymentMethodFilter) {
        continue;
      }
    }

    const effectiveSaleTotal = Math.round(saleTotal * methodRatio);
    const rawItems = itemsBySaleId.get(sale.id) || [];

    // Allocate payment method buckets cleanly at sale level when no item filter splits it
    const allocateMethodBuckets = (revCents: number) => {
      if (paymentMethodFilter) {
        if (paymentMethodFilter in methodStats) {
          methodStats[paymentMethodFilter as keyof typeof methodStats] += revCents;
        }
        return;
      }
      if (sale.paymentMethod === "mixed" && saleSplits.length > 0 && saleTotal > 0) {
        let allocated = 0;
        saleSplits.forEach((sp: any, idx: number) => {
          const share = idx === saleSplits.length - 1
            ? Math.max(0, revCents - allocated)
            : Math.round((Number(sp.amount || 0) / saleTotal) * revCents);
          allocated += share;
          const m = sp.method as keyof typeof methodStats;
          if (m in methodStats) methodStats[m] += share;
        });
      } else {
        const m = (sale.paymentMethod || "cash") as keyof typeof methodStats;
        if (m in methodStats) methodStats[m] += revCents;
      }
    };

    const mappedItems = rawItems
      .map((item: any) => {
        const uId = item.unitId || item.productId;
        const unit = uId ? unitsById.get(uId) : undefined;
        return { item, unit, uId };
      })
      .filter(({ unit }) => Boolean(unit));

    if (mappedItems.length === 0) {
      if (!normBrand && !priceTypeFilter) {
        matchingSalesCount++;
        grossRevenueCents += effectiveSaleTotal;
        unitsSoldCount += 1;
        allocateMethodBuckets(effectiveSaleTotal);
        soldItemsDetail.push({
          saleId: sale.id,
          saleCode: sale.saleNumber || `VENTA-#${sale.id}`,
          unitId: null,
          code: "—",
          type: "other",
          brand: "Venta General",
          model: "—",
          quantity: 1,
          paymentMethod: sale.paymentMethod || "cash",
          customerName: sale.customerDisplayName || sale.customerName || "Cliente Mostrador",
          saleDate: sale.createdAt,
          allocatedRevenueCents: effectiveSaleTotal,
          purchaseCostCents: 0,
          repairCostCents: 0,
          totalCostCents: 0,
          grossMarginCents: effectiveSaleTotal,
          grossMarginPct: 100,
        });
      }
      continue;
    }

    const matchingItems = mappedItems.filter(({ item, unit }) => {
      const brand = (unit?.brand || "Desconocida").trim();
      if (normBrand && brand.toLowerCase() !== normBrand) return false;
      if (priceTypeFilter && item.pricingType !== priceTypeFilter && item.priceType !== priceTypeFilter) return false;
      return true;
    });

    if (matchingItems.length === 0) continue;

    matchingSalesCount++;
    const rawSubtotalAll = mappedItems.reduce(
      (sum: number, { item }) => sum + Number(item.subtotal || item.finalUnitPrice || item.basePrice || 0),
      0
    );
    const priceRatio = rawSubtotalAll > 0 && effectiveSaleTotal > 0 ? effectiveSaleTotal / rawSubtotalAll : 1;
    const isFullSale = matchingItems.length === mappedItems.length;

    let allocatedSum = 0;
    let saleMatchedRevenue = 0;

    matchingItems.forEach(({ item, unit, uId }, idx: number) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const rawLineRev = Number(item.subtotal || item.finalUnitPrice || item.basePrice || unit?.salePrice || 0);
      let lineRevenue: number;
      if (isFullSale && idx === matchingItems.length - 1 && rawSubtotalAll > 0) {
        lineRevenue = Math.max(0, effectiveSaleTotal - allocatedSum);
      } else {
        lineRevenue = Math.round(rawLineRev * priceRatio);
        allocatedSum += lineRevenue;
      }

      const unitPurchase = Number(unit?.purchasePrice || item.purchasePrice || 0) * qty;
      let unitRepair = 0;
      if (uId && !countedRepairUnitIds.has(uId)) {
        countedRepairUnitIds.add(uId);
        unitRepair = completedRepairMap.get(uId)?.completedCostCents || 0;
      }
      const lineTotalCost = unitPurchase + unitRepair;
      const lineGrossMargin = lineRevenue - lineTotalCost;
      const lineMarginPct = lineRevenue > 0 ? Math.round((lineGrossMargin / lineRevenue) * 1000) / 10 : 0;

      grossRevenueCents += lineRevenue;
      saleMatchedRevenue += lineRevenue;
      cogsPurchaseCents += unitPurchase;
      cogsRepairCents += unitRepair;
      unitsSoldCount += qty;

      const brand = (unit?.brand || "Desconocida").trim();
      const type = unit?.type || "other";
      const model = unit?.model || "—";

      if (!brandStats[brand]) {
        brandStats[brand] = { brand, count: 0, ingresos: 0, cogs: 0, repairCost: 0, margenBruto: 0 };
      }
      brandStats[brand].count += qty;
      brandStats[brand].ingresos += lineRevenue;
      brandStats[brand].cogs += unitPurchase;
      brandStats[brand].repairCost += unitRepair;
      brandStats[brand].margenBruto += lineGrossMargin;

      if (!typeStats[type]) {
        typeStats[type] = { category: type, salesCount: 0, unitsSold: 0, revenue: 0, totalCost: 0, grossProfit: 0 };
        typeSaleSeen.set(type, new Set());
      }
      if (!typeSaleSeen.get(type)!.has(sale.id)) {
        typeSaleSeen.get(type)!.add(sale.id);
        typeStats[type].salesCount += 1;
      }
      typeStats[type].unitsSold += qty;
      typeStats[type].revenue += lineRevenue;
      typeStats[type].totalCost += lineTotalCost;
      typeStats[type].grossProfit += lineGrossMargin;

      const prodKey = `${brand}|||${model}|||${type}`;
      if (!productStats[prodKey]) {
        productStats[prodKey] = { brand, model, type, salesCount: 0, unitsSold: 0, revenue: 0, totalCost: 0, grossProfit: 0 };
        prodSaleSeen.set(prodKey, new Set());
      }
      if (!prodSaleSeen.get(prodKey)!.has(sale.id)) {
        prodSaleSeen.get(prodKey)!.add(sale.id);
        productStats[prodKey].salesCount += 1;
      }
      productStats[prodKey].unitsSold += qty;
      productStats[prodKey].revenue += lineRevenue;
      productStats[prodKey].totalCost += lineTotalCost;
      productStats[prodKey].grossProfit += lineGrossMargin;

      soldItemsDetail.push({
        saleId: sale.id,
        saleCode: sale.saleNumber || `VENTA-#${sale.id}`,
        unitId: unit?.id || uId || null,
        code: unit?.code || "—",
        type,
        brand,
        model,
        quantity: qty,
        paymentMethod: sale.paymentMethod || "cash",
        customerName: sale.customerDisplayName || sale.customerName || "Cliente Mostrador",
        saleDate: sale.createdAt,
        allocatedRevenueCents: lineRevenue,
        purchaseCostCents: unitPurchase,
        repairCostCents: unitRepair,
        totalCostCents: lineTotalCost,
        grossMarginCents: lineGrossMargin,
        grossMarginPct: lineMarginPct,
      });
    });

    allocateMethodBuckets(saleMatchedRevenue);
  }

  // Refunds from returns in period (excluding duplicate counting with warranty_refund opExpense)
  const matchedReturnsInPeriod = (returnsList || []).filter((ret: any) => {
    if (!ret || !inPeriod(ret.createdAt)) return false;
    if (targetBranchId) {
      const retUnit = ret.unitId ? unitsById.get(ret.unitId) : undefined;
      const retBranchId = ret.branchId || retUnit?.branchId || 1;
      if (retBranchId !== targetBranchId) return false;
    }
    if (normBrand && ret.unitId) {
      const retUnit = unitsById.get(ret.unitId);
      if (retUnit && (retUnit.brand || "").trim().toLowerCase() !== normBrand) return false;
    }
    return Number(ret.refundAmount || 0) > 0;
  });

  const countedReturnIds = new Set<number>();
  let refundsCents = 0;
  for (const ret of matchedReturnsInPeriod) {
    refundsCents += Number(ret.refundAmount || 0);
    if (ret.id) countedReturnIds.add(Number(ret.id));
  }

  // Also check operationalExpenses for warranty_refund not linked to a counted return in returnsList
  for (const e of expensesList || []) {
    if (!e || e.category !== "warranty_refund" || e.status !== "paid") continue;
    if (!matchRecordBranch(e.branchId, targetBranchId)) continue;
    if (!inPeriod(e.expenseDate || e.createdAt)) continue;
    if (e.referenceType === "return" && e.referenceId && countedReturnIds.has(Number(e.referenceId))) {
      continue;
    }
    refundsCents += Number(e.amount || 0);
  }

  // Filter operational expenses (paid only, non-COGS / non-cashflow noise)
  const paidOpExpenses: any[] = [];
  const warrantyExpenses: any[] = [];
  const expensesByCategory: Record<string, number> = {};
  let operationalExpensesCents = 0;
  let warrantyCostCents = 0;

  for (const e of expensesList || []) {
    if (!e || e.status !== "paid") continue;
    if (!matchRecordBranch(e.branchId, targetBranchId)) continue;
    if (!inPeriod(e.expenseDate || e.createdAt)) continue;

    const amt = Number(e.amount || 0);
    if (WARRANTY_COST_CATEGORIES.has(e.category)) {
      warrantyCostCents += amt;
      warrantyExpenses.push(e);
      continue;
    }
    if (NON_PNL_OPERATING_EXPENSE_CATEGORIES.has(e.category)) continue;

    paidOpExpenses.push(e);
    operationalExpensesCents += amt;
    const cat = e.category || "other";
    expensesByCategory[cat] = (expensesByCategory[cat] || 0) + amt;
  }

  const netRevenueCents = grossRevenueCents - refundsCents;
  const totalCogsCents = cogsPurchaseCents + cogsRepairCents;
  const grossProfitCents = netRevenueCents - totalCogsCents;
  const operatingProfitCents = grossProfitCents - warrantyCostCents - operationalExpensesCents;
  const netProfitCents = operatingProfitCents;

  const grossMarginPct = netRevenueCents > 0 ? Math.round((grossProfitCents / netRevenueCents) * 1000) / 10 : 0;
  const netMarginPct = netRevenueCents > 0 ? Math.round((netProfitCents / netRevenueCents) * 1000) / 10 : 0;

  return {
    grossRevenueCents,
    refundsCents,
    netRevenueCents,
    cogsPurchaseCents,
    cogsRepairCents,
    totalCogsCents,
    grossProfitCents,
    grossMarginPct,
    warrantyCostCents,
    operationalExpensesCents,
    operatingProfitCents,
    netProfitCents,
    netMarginPct,
    salesCount: matchingSalesCount,
    unitsSoldCount,
    expensesByCategory,
    methodStats,
    brandStats,
    typeStats,
    productStats,
    soldItemsDetail,
    paidOpExpenses,
    warrantyExpenses,
  };
}

export function computeInventoryValuation(params: {
  unitsList: any[];
  repairsList: any[];
  branchId?: number | null;
  brandFilter?: string;
}) {
  const { unitsList, repairsList, branchId, brandFilter } = params;
  const targetBranchId = branchId && branchId > 0 ? branchId : undefined;
  const normBrand = brandFilter?.toLowerCase().trim() || undefined;
  const repairMap = buildUnitRepairCostMap(repairsList, true);

  let availableCount = 0;
  let availablePurchaseCostCents = 0;
  let availableRepairCostCents = 0;
  let availableSaleValueCents = 0;

  let workshopCount = 0;
  let workshopPurchaseCostCents = 0;
  let workshopRepairCostCents = 0;

  let reservedCount = 0;
  let reservedTotalCostCents = 0;

  let excludedReturnedCount = 0;
  let excludedScrappedCount = 0;

  for (const u of unitsList || []) {
    if (!u || !matchRecordBranch(u.branchId, targetBranchId)) continue;
    if (normBrand && (u.brand || "").trim().toLowerCase() !== normBrand) continue;

    if (u.status === "returned") {
      excludedReturnedCount++;
      continue;
    }
    if (u.status === "scrapped") {
      excludedScrappedCount++;
      continue;
    }

    const rep = repairMap.get(u.id);
    const pCost = Number(u.purchasePrice || 0);
    const rCost = Number(rep?.completedCostCents || 0);
    const allRepCost = Number(rep?.allCostCents || 0);

    if (u.status === "available") {
      availableCount++;
      availablePurchaseCostCents += pCost;
      availableRepairCostCents += rCost;
      availableSaleValueCents += Number(u.salePrice || 0);
    } else if (u.status === "in_repair" || u.status === "in_diagnosis") {
      workshopCount++;
      workshopPurchaseCostCents += pCost;
      workshopRepairCostCents += allRepCost;
    } else if (u.status === "reserved") {
      reservedCount++;
      reservedTotalCostCents += pCost + rCost;
    }
  }

  const availableTotalCostCents = availablePurchaseCostCents + availableRepairCostCents;
  const availablePotentialProfitCents = Math.max(0, availableSaleValueCents - availableTotalCostCents);
  const availableMarginPct =
    availableTotalCostCents > 0 ? Math.round((availablePotentialProfitCents / availableTotalCostCents) * 1000) / 10 : 0;

  const workshopTotalTiedCapitalCents = workshopPurchaseCostCents + workshopRepairCostCents;
  const totalActiveCapitalCents =
    availableTotalCostCents + workshopTotalTiedCapitalCents + reservedTotalCostCents;

  return {
    availableCount,
    availablePurchaseCostCents,
    availableRepairCostCents,
    availableTotalCostCents,
    availableSaleValueCents,
    availablePotentialProfitCents,
    availableMarginPct,
    workshopCount,
    workshopPurchaseCostCents,
    workshopRepairCostCents,
    workshopTotalTiedCapitalCents,
    reservedCount,
    reservedTotalCostCents,
    totalActiveCapitalCents,
    excludedReturnedCount,
    excludedScrappedCount,
  };
}

export function safeBoliviaDateKey(val: unknown): string {
  return getLocalDateKey(val) || new Date().toISOString().split("T")[0];
}
