export type CashRegisterMethod = "cash" | "qr" | "transfer";

export interface CashOpeningLike {
  id?: number | string;
  branchId?: number | null;
  openingAmount?: number | null;
  paymentMethod?: string | null;
  openingDate?: string | null;
  responsibleUserId?: number | null;
  status?: string | null;
  createdAt?: string | Date | null;
}

export interface FinanceTransactionLike {
  type?: string | null;
  category?: string | null;
  amount?: number | null;
  paymentMethod?: string | null;
  createdAt?: string | Date | null;
  isOpening?: boolean | null;
  isClosure?: boolean | null;
}

export interface MethodDailySummary {
  opening: CashOpeningLike | null;
  openingAmount: number;
  openingSinceMs: number;
  income: number;
  expense: number;
  expected: number;
}

export interface DailyCashClosureSummary {
  cash: MethodDailySummary;
  qr: MethodDailySummary;
  transfer: MethodDailySummary;
  cashPurchases: number;
  otherCashExpenses: number;
}

function matchesMethod(rawMethod: string | null | undefined, method: CashRegisterMethod): boolean {
  if (method === "cash") return rawMethod === "cash" || !rawMethod;
  return rawMethod === method;
}

export function getOpeningTimestampMs(opening: CashOpeningLike | null | undefined): number {
  if (!opening) return 0;
  if (opening.createdAt) {
    const parsed = new Date(opening.createdAt).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (opening.openingDate) {
    const parsed = new Date(`${opening.openingDate}T00:00:00`).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

export function getLatestActiveOpeningForMethod(
  openings: CashOpeningLike[],
  method: CashRegisterMethod,
  options?: { userId?: number; branchId?: number }
): CashOpeningLike | null {
  const userId = options?.userId;
  const branchId = options?.branchId;

  const matches = openings.filter((o) => {
    if (o.status !== "open") return false;
    if (userId && o.responsibleUserId !== userId) return false;
    if (branchId && branchId > 0) {
      const openingBranchMatches = o.branchId === branchId || (!o.branchId && branchId === 1);
      if (!openingBranchMatches) return false;
    }
    return matchesMethod(o.paymentMethod, method);
  });

  if (matches.length === 0) return null;

  return matches.reduce<CashOpeningLike | null>((latest, current) => {
    if (!latest) return current;
    return getOpeningTimestampMs(current) >= getOpeningTimestampMs(latest) ? current : latest;
  }, null);
}

function computeMethodSummary(
  transactions: FinanceTransactionLike[],
  activeOpenings: CashOpeningLike[],
  method: CashRegisterMethod,
  options?: { userId?: number; branchId?: number }
): { summary: MethodDailySummary; periodTxs: FinanceTransactionLike[] } {
  const opening = getLatestActiveOpeningForMethod(activeOpenings, method, options);
  const openingSinceMs = getOpeningTimestampMs(opening);
  const openingAmount = Math.round(opening?.openingAmount || 0);

  const periodTxs = transactions.filter((t) => {
    if (t.isOpening || t.isClosure || t.category === "cash_opening" || t.category === "cash_closure") {
      return false;
    }
    if (!matchesMethod(t.paymentMethod, method)) return false;
    if (!openingSinceMs || !t.createdAt) return true;
    const txMs = new Date(t.createdAt).getTime();
    return Number.isNaN(txMs) || txMs >= openingSinceMs;
  });

  const income = periodTxs
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + (t.amount || 0), 0);
  const expense = periodTxs
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + (t.amount || 0), 0);

  return {
    summary: {
      opening,
      openingAmount,
      openingSinceMs,
      income,
      expense,
      expected: openingAmount + income - expense,
    },
    periodTxs,
  };
}

export function computeDailyCashClosureSummary(params: {
  transactions: FinanceTransactionLike[];
  activeOpenings: CashOpeningLike[];
  userId?: number;
  branchId?: number;
}): DailyCashClosureSummary {
  const options = { userId: params.userId, branchId: params.branchId };
  const cashRes = computeMethodSummary(params.transactions, params.activeOpenings, "cash", options);
  const qrRes = computeMethodSummary(params.transactions, params.activeOpenings, "qr", options);
  const transferRes = computeMethodSummary(params.transactions, params.activeOpenings, "transfer", options);

  const cashPurchases = cashRes.periodTxs
    .filter((t) => t.type === "expense" && t.category === "purchase")
    .reduce((sum, t) => sum + (t.amount || 0), 0);
  const otherCashExpenses = cashRes.periodTxs
    .filter((t) => t.type === "expense" && t.category !== "purchase" && t.category !== "transfer_between_registers")
    .reduce((sum, t) => sum + (t.amount || 0), 0);

  return {
    cash: cashRes.summary,
    qr: qrRes.summary,
    transfer: transferRes.summary,
    cashPurchases,
    otherCashExpenses,
  };
}
