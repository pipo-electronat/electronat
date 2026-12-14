export function filterVisibleClosures(closures: any[], usersMap: Map<number, any>, branchId?: number) {
  return (closures as any[]).filter((c: any) => {
    const user = usersMap.get(c.userId);
    if (!user) return false;
    if (user.role === "seller") return false;
    if (branchId && branchId > 0 && (c.branchId || 1) !== branchId) return false;
    return true;
  });
}

export function filterVisibleOpenings(openings: any[], usersMap: Map<number, any>, branchId?: number) {
  return (openings as any[]).filter((o: any) => {
    if (!usersMap.has(o.responsibleUserId)) return false;
    if (branchId && branchId > 0 && (o.branchId || 1) !== branchId) return false;
    return true;
  });
}

export function computeMethodBalanceSummary(params: {
  method: "cash" | "qr" | "transfer";
  transactions: any[];
  openings: any[];
  visibleClosures: any[];
  activeUsersMap: Map<number, any>;
}) {
  const { method, transactions, openings, visibleClosures, activeUsersMap } = params;
  const txIncome = transactions
    .filter((t: any) => t.type === "income" && (t.paymentMethod === method || (method === "cash" && !t.paymentMethod)))
    .reduce((s: number, t: any) => s + (t.amount || 0), 0);

  const openingTotal = openings
    .filter((o: any) => (o.paymentMethod === method || (method === "cash" && !o.paymentMethod)) && activeUsersMap.has(o.responsibleUserId))
    .reduce((s: number, o: any) => s + (o.openingAmount || 0), 0);

  const txExpense = transactions
    .filter((t: any) => t.type === "expense" && (t.paymentMethod === method || (method === "cash" && !t.paymentMethod)))
    .reduce((s: number, t: any) => s + (t.amount || 0), 0);

  const closureTotal = visibleClosures.reduce((s: number, c: any) => {
    const amt = method === "cash" ? (c.reportedCash || 0) : method === "qr" ? (c.reportedQr || 0) : (c.reportedTransfer || 0);
    return s + amt;
  }, 0);

  const totalIncome = txIncome + openingTotal;
  const totalExpense = txExpense + closureTotal;
  return {
    balance: totalIncome - totalExpense,
    totalIncome,
    totalExpense,
    txIncome,
    txExpense,
    openingTotal,
    closureTotal,
  };
}

export function computeAllMethodsBalances(params: {
  transactions: any[];
  openings: any[];
  closures: any[];
  allUsers: any[];
  branchId?: number;
}) {
  const { transactions, openings, closures, allUsers, branchId } = params;
  const usersMap = new Map((allUsers as any[]).map((u: any) => [u.id, u]));
  const activeUsersMap = new Map((allUsers as any[]).map((u: any) => [u.id, u.name || u.username]));
  const visibleClosures = filterVisibleClosures(closures, usersMap, branchId);
  const visibleOpenings = filterVisibleOpenings(openings, usersMap, branchId);

  const calc = (method: "cash" | "qr" | "transfer") =>
    computeMethodBalanceSummary({
      method,
      transactions,
      openings: visibleOpenings,
      visibleClosures,
      activeUsersMap,
    });

  const cashData = calc("cash");
  const qrData = calc("qr");
  const transferData = calc("transfer");

  return {
    cash: cashData.balance,
    qr: qrData.balance,
    transfer: transferData.balance,
    total: cashData.balance + qrData.balance + transferData.balance,
    details: {
      cash: cashData,
      qr: qrData,
      transfer: transferData,
    },
  };
}
