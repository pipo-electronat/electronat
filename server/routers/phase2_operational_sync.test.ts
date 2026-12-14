import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { expensesRouter } from "./expenses";
import { financeRouter } from "./finance";
import { unitsRouter } from "./units";
import { purchasesRouter } from "./purchases";
import { salesRouter } from "./sales";
import { sellerCashRouter } from "./sellerCash";
import { creditRouter } from "./credit";
import { ordersRouter } from "./orders";
import { getLocalDateKey } from "../_core/date_utils";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createContext = (role: "admin" | "seller" | "user", userId = 999, branchId = 1): TrpcContext => ({
  user: {
    id: userId,
    openId: `${role}-phase2-test-${userId}`,
    username: `${role}_p2_${userId}`,
    email: `${role}@test.local`,
    name: `${role} Test ${userId}`,
    loginMethod: "traditional",
    role,
    status: "active",
    allowedModules: null,
    assignedBranchIds: '["all"]',
    passwordHash: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  } as any,
  req: { protocol: "http", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  branchId,
});

describe("Phase 2 Operational Sync: Expenses->Cash, Branch Isolation, SellerCash Idempotency & Purchase/AP Sync", () => {
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  let originalDemoSnapshot: string | null = null;

  const initLen = {
    users: dbModule.MOCK_USERS.length,
    tx: dbModule.MOCK_FINANCIAL_TRANSACTIONS.length,
    openings: dbModule.MOCK_CASH_OPENINGS.length,
    closures: dbModule.MOCK_CASH_CLOSURES.length,
    sellerBoxes: dbModule.MOCK_SELLER_CASH_REGISTERS.length,
    partialDel: dbModule.MOCK_SELLER_PARTIAL_DELIVERIES.length,
    sellerExp: dbModule.MOCK_SELLER_CASH_EXPENSES.length,
    opExp: dbModule.MOCK_OPERATIONAL_EXPENSES.length,
    purchases: dbModule.MOCK_PURCHASES.length,
    purchaseItems: dbModule.MOCK_PURCHASE_ITEMS.length,
    ap: dbModule.MOCK_ACCOUNTS_PAYABLE.length,
    ar: dbModule.MOCK_ACCOUNTS_RECEIVABLE.length,
    creditPay: dbModule.MOCK_CREDIT_PAYMENTS.length,
    units: dbModule.MOCK_UNITS.length,
    unitEvents: dbModule.MOCK_UNIT_EVENTS.length,
    sales: dbModule.MOCK_SALES.length,
    saleItems: dbModule.MOCK_SALE_ITEMS.length,
    orders: dbModule.MOCK_ORDERS.length,
    orderItems: dbModule.MOCK_ORDER_ITEMS.length,
    movements: dbModule.MOCK_MOVEMENTS.length,
    warranties: dbModule.MOCK_WARRANTIES.length,
  };

  function resetMocksToInit() {
    dbModule.MOCK_USERS.length = initLen.users;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = initLen.tx;
    dbModule.MOCK_CASH_OPENINGS.length = initLen.openings;
    dbModule.MOCK_CASH_CLOSURES.length = initLen.closures;
    dbModule.MOCK_SELLER_CASH_REGISTERS.length = initLen.sellerBoxes;
    dbModule.MOCK_SELLER_PARTIAL_DELIVERIES.length = initLen.partialDel;
    dbModule.MOCK_SELLER_CASH_EXPENSES.length = initLen.sellerExp;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = initLen.opExp;
    dbModule.MOCK_PURCHASES.length = initLen.purchases;
    dbModule.MOCK_PURCHASE_ITEMS.length = initLen.purchaseItems;
    dbModule.MOCK_ACCOUNTS_PAYABLE.length = initLen.ap;
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.length = initLen.ar;
    dbModule.MOCK_CREDIT_PAYMENTS.length = initLen.creditPay;
    dbModule.MOCK_UNITS.length = initLen.units;
    dbModule.MOCK_UNIT_EVENTS.length = initLen.unitEvents;
    dbModule.MOCK_SALES.length = initLen.sales;
    dbModule.MOCK_SALE_ITEMS.length = initLen.saleItems;
    dbModule.MOCK_ORDERS.length = initLen.orders;
    dbModule.MOCK_ORDER_ITEMS.length = initLen.orderItems;
    dbModule.MOCK_MOVEMENTS.length = initLen.movements;
    dbModule.MOCK_WARRANTIES.length = initLen.warranties;
  }

  beforeAll(() => {
    if (fs.existsSync(demoFilePath)) {
      originalDemoSnapshot = fs.readFileSync(demoFilePath, "utf8");
    }
  });

  beforeEach(() => {
    vi.spyOn(dbModule, "syncMocksToDisk").mockImplementation(() => {});
  });

  afterEach(() => {
    resetMocksToInit();
    vi.restoreAllMocks();
  });

  afterAll(() => {
    resetMocksToInit();
    vi.restoreAllMocks();
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf8");
    }
  });

  it("syncs operationalExpenses lifecycle with financialTransactions, preserves branchId, avoids referenceId collisions, and supports branchId:0 consolidation", async () => {
    const adminCtxBranch1 = createContext("admin", 999, 1);
    const expensesCaller = expensesRouter.createCaller(adminCtxBranch1);
    const financeCaller = financeRouter.createCaller(adminCtxBranch1);

    const beforeB2 = await financeCaller.getGlobalBalances({ branchId: 2 });

    // 1. Create pending expense in Branch 2 -> must NOT touch cash ledger
    const createdPending = await expensesCaller.create({
      description: "Alquiler Sucursal 2",
      category: "rent",
      amount: 15000,
      paymentMethod: "cash",
      status: "pending",
      branchId: 2,
    });
    const expId = Number(createdPending.insertId);
    const afterPendingB2 = await financeCaller.getGlobalBalances({ branchId: 2 });
    expect(afterPendingB2.cash).toBe(beforeB2.cash);

    // Unrelated purchase transaction sharing the SAME numeric referenceId as expId (must NEVER be touched!)
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.push({
      id: 95001,
      branchId: 1,
      type: "expense",
      category: "purchase",
      amount: 99900,
      paymentMethod: "cash",
      referenceId: expId,
      userId: 999,
      notes: "Compra no relacionada con mismo ID",
      createdAt: new Date(),
    });

    // 2. Mark as paid from adminCtxBranch1 -> MUST preserve Branch 2 & decrement Branch 2 cash!
    await expensesCaller.markAsPaid({ id: expId });
    const afterPaidB2 = await financeCaller.getGlobalBalances({ branchId: 2 });
    expect(afterPaidB2.cash).toBe(beforeB2.cash - 15000);

    // Calling markAsPaid a second time is idempotent
    const secondPay: any = await expensesCaller.markAsPaid({ id: expId });
    expect(secondPay.alreadyPaid).toBe(true);
    expect((await financeCaller.getGlobalBalances({ branchId: 2 })).cash).toBe(beforeB2.cash - 15000);

    // 3. Edit amount while paid -> updates linked cash transaction & keeps branch 2
    await expensesCaller.update({ id: expId, amount: 22000, paymentMethod: "qr" });
    const updatedB2 = await financeCaller.getGlobalBalances({ branchId: 2 });
    expect(updatedB2.cash).toBe(beforeB2.cash);
    expect(updatedB2.qr).toBe(beforeB2.qr - 22000);

    // 4. Consolidated list(branchId: 0) sees Branch 2 expense even when ctx.branchId is 1
    await expensesCaller.create({
      description: "Luz Sucursal 1",
      category: "electricity",
      amount: 5000,
      paymentMethod: "cash",
      status: "paid",
      branchId: 1,
    });
    const allBranchExpenses: any[] = await expensesCaller.list({ branchId: 0, period: "all" });
    expect(allBranchExpenses.some((e) => e.id === expId)).toBe(true);

    // 5. Delete expense -> reverts its financialTransaction WITHOUT touching unrelated purchase tx #95001
    await expensesCaller.delete({ id: expId });
    expect((await financeCaller.getGlobalBalances({ branchId: 2 })).qr).toBe(beforeB2.qr);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS.some((t: any) => t.id === 95001)).toBe(true);
  });

  it("isolates cashOpenings by branchId, persists branchId in units->purchases, allows consolidated purchases.listAll(0), and prevents cross-branch multi-qty fungible sales", async () => {
    const adminB1 = financeRouter.createCaller(createContext("admin", 999, 1));
    const adminB2 = financeRouter.createCaller(createContext("admin", 999, 2));
    const unitsB2 = unitsRouter.createCaller(createContext("admin", 999, 2));
    const purchasesB1 = purchasesRouter.createCaller(createContext("admin", 999, 1));
    const salesB2 = salesRouter.createCaller(createContext("admin", 999, 2));
    const today = getLocalDateKey() || new Date().toISOString().split("T")[0];

    const b1Before = await adminB1.getGlobalBalances({ branchId: 1 });
    const b2Before = await adminB2.getGlobalBalances({ branchId: 2 });

    // Open cash register specifically on Branch 2 for user 999
    await adminB2.openCashRegister({
      openingAmount: 50000,
      paymentMethod: "cash",
      openingDate: today,
      responsibleUserId: 999,
      branchId: 2,
    });

    // Branch 2 gets +50000 opening; Branch 1 MUST remain isolated
    expect((await adminB2.getGlobalBalances({ branchId: 2 })).cash).toBe(b2Before.cash + 50000);
    expect((await adminB1.getGlobalBalances({ branchId: 1 })).cash).toBe(b1Before.cash);

    const b2History = await adminB2.getBoxHistory({ paymentMethod: "cash", branchId: 2 });
    expect(b2History.summary.finalBalance).toBe((await adminB2.getGlobalBalances({ branchId: 2 })).cash);

    // Register 1 charger in Branch 1 and 1 charger in Branch 2 with purchasePrice > 0
    await unitsRouter.createCaller(createContext("admin", 999, 1)).create({
      code: "P2-CHG-B1",
      type: "charger",
      brand: "Lenovo",
      model: "USB-C 65W P2",
      purchasePrice: 6000,
      salePrice: 12000,
      status: "available",
      paymentMethod: "cash",
      branchId: 1,
    });
    await unitsB2.create({
      code: "P2-CHG-B2-1",
      type: "charger",
      brand: "Lenovo",
      model: "USB-C 65W P2",
      purchasePrice: 6000,
      salePrice: 12000,
      status: "available",
      paymentMethod: "cash",
      branchId: 2,
    });

    // Purchase created via units.create on Branch 2 has branchId = 2
    const pB2 = dbModule.MOCK_PURCHASES[dbModule.MOCK_PURCHASES.length - 1];
    expect(pB2.branchId).toBe(2);

    // purchases.listAll({ branchId: 0 }) consolidates purchases from both branches even from ctx.branchId=1
    const allPurchases = await purchasesB1.listAll({ branchId: 0 });
    expect(allPurchases.some((p: any) => p.purchaseNumber === pB2.purchaseNumber)).toBe(true);

    // Attempting to sell quantity 2 on Branch 2 when Branch 2 has 1 and Branch 1 has 1 MUST fail
    const chgB2 = dbModule.MOCK_UNITS.find((u: any) => u.code === "P2-CHG-B2-1");
    await expect(
      salesB2.create({
        branchId: 2,
        paymentMethod: "cash",
        items: [{ unitId: chgB2.id, pricingType: "unit", quantity: 2, basePrice: 12000 }],
      })
    ).rejects.toThrow(/en esta sucursal/i);

    // Adding a 2nd charger in Branch 2 allows selling quantity: 2 and marks BOTH Branch 2 units sold!
    await unitsB2.create({
      code: "P2-CHG-B2-2",
      type: "charger",
      brand: "Lenovo",
      model: "USB-C 65W P2",
      purchasePrice: 6000,
      salePrice: 12000,
      status: "available",
      paymentMethod: "cash",
      branchId: 2,
    });
    const saleB2 = await salesB2.create({
      branchId: 2,
      paymentMethod: "cash",
      items: [{ unitId: chgB2.id, pricingType: "unit", quantity: 2, basePrice: 12000 }],
    });
    expect(saleB2.success).toBe(true);
    expect(dbModule.MOCK_UNITS.find((u: any) => u.code === "P2-CHG-B2-1")?.status).toBe("sold");
    expect(dbModule.MOCK_UNITS.find((u: any) => u.code === "P2-CHG-B2-2")?.status).toBe("sold");
    expect(dbModule.MOCK_UNITS.find((u: any) => u.code === "P2-CHG-B1")?.status).toBe("available");
  });

  it("enforces idempotency in sellerCash approvals, syncs Demo approved expenses to finance/expenses, and recalculates diffs in admin_editAmounts", async () => {
    const adminSellerCash = sellerCashRouter.createCaller(createContext("admin", 999, 2));
    const today = getLocalDateKey() || new Date().toISOString().split("T")[0];

    const boxId = 96001;
    const delId = 96101;
    const sExpId = 96201;
    dbModule.MOCK_SELLER_CASH_REGISTERS.push({
      id: boxId,
      sellerId: 999,
      branchId: 2,
      date: today,
      turnNumber: 1,
      initialCash: 10000,
      salesCash: 50000,
      salesQr: 0,
      salesTransfer: 0,
      partialDeliveriesCash: 0,
      totalExpenses: 0,
      reportedCash: 45000,
      reportedQr: 0,
      reportedTransfer: 0,
      differenceCash: 0,
      differenceQr: 0,
      differenceTransfer: 0,
      openingStatus: "approved",
      closingStatus: "pending",
      openedAt: new Date(),
    });
    dbModule.MOCK_SELLER_PARTIAL_DELIVERIES.push({
      id: delId,
      cashRegisterId: boxId,
      sellerId: 999,
      amount: 10000,
      status: "pending",
      requestedAt: new Date(),
    });
    dbModule.MOCK_SELLER_CASH_EXPENSES.push({
      id: sExpId,
      cashRegisterId: boxId,
      sellerId: 999,
      amount: 5000,
      concept: "Bolsa embalaje",
      status: "pending",
      requestedAt: new Date(),
    });

    // 1. Double approve partial delivery -> adds 10000 ONLY ONCE
    const del1: any = await adminSellerCash.admin_approvePartialDelivery({ deliveryId: delId });
    const del2: any = await adminSellerCash.admin_approvePartialDelivery({ deliveryId: delId });
    expect(del1.alreadyApproved).toBeUndefined();
    expect(del2.alreadyApproved).toBe(true);
    const box = dbModule.MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === boxId);
    expect(box.partialDeliveriesCash).toBe(10000);

    // 2. Demo approveExpense -> records in BOTH MOCK_OPERATIONAL_EXPENSES and MOCK_FINANCIAL_TRANSACTIONS (Branch 2)
    await adminSellerCash.admin_approveExpense({ expenseId: sExpId });
    expect(box.totalExpenses).toBe(5000);
    expect(
      dbModule.MOCK_OPERATIONAL_EXPENSES.some(
        (e: any) => e.referenceType === "seller_cash_expense" && e.referenceId === sExpId && e.branchId === 2
      )
    ).toBe(true);
    expect(
      dbModule.MOCK_FINANCIAL_TRANSACTIONS.some(
        (t: any) => t.category === "seller_expense" && t.referenceId === sExpId && t.branchId === 2
      )
    ).toBe(true);

    // 3. Edit amounts -> recalculates differenceCash (expected = 10000+50000-10000-5000 = 45000; if reportedCash=460 Bs => diff=+1000)
    await adminSellerCash.admin_editAmounts({
      cashRegisterId: boxId,
      reportedCash: 460,
      notes: "Ajuste conteo",
    });
    expect(box.reportedCash).toBe(46000);
    expect(box.differenceCash).toBe(1000);

    // 4. Double approve closing -> creates ONLY ONE cash closure entry
    const closuresBefore = dbModule.MOCK_CASH_CLOSURES.length;
    const c1: any = await adminSellerCash.admin_approveClosing({ cashRegisterId: boxId });
    const c2: any = await adminSellerCash.admin_approveClosing({ cashRegisterId: boxId });
    expect(c1.alreadyApproved).toBeUndefined();
    expect(c2.alreadyApproved).toBe(true);
    expect(dbModule.MOCK_CASH_CLOSURES.length).toBe(closuresBefore + 1);
  });

  it("syncs accountsPayable on updatePurchase, avoids phantom CXP in reconcilePurchases, preserves branchId on credit/orders & guards delivered order edits", async () => {
    const purchasesCaller = purchasesRouter.createCaller(createContext("admin", 999, 2));
    const creditCaller = creditRouter.createCaller(createContext("admin", 999, 2));
    const ordersCaller = ordersRouter.createCaller(createContext("admin", 999, 2));

    // 1. Create credit purchase -> creates AP; updatePurchase -> edit amount -> syncs AP
    const createdPurchase = await purchasesCaller.create({
      supplierId: 1,
      purchaseNumber: "CMP-P2-AP-1",
      totalAmount: 100000,
      status: "received",
      paymentStatus: "pending",
      paymentMethod: "credit",
      isCredit: 1,
      items: [{ productId: 1, quantity: 1, price: 100000 }],
    });
    const pId = Number(createdPurchase.insertId);
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE.find((a: any) => a.purchaseId === pId)?.balance).toBe(100000);

    await purchasesCaller.update({
      id: pId,
      supplierId: 1,
      purchaseNumber: "CMP-P2-AP-1",
      totalAmount: 140000,
      status: "received",
      paymentStatus: "pending",
      paymentMethod: "credit",
      isCredit: 1,
      items: [{ productId: 1, quantity: 1, price: 140000 }],
    });
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE.find((a: any) => a.purchaseId === pId)?.balance).toBe(140000);

    // Flip to cash -> deletes unpaid AP and creates purchase cash tx on Branch 2
    await purchasesCaller.update({
      id: pId,
      supplierId: 1,
      purchaseNumber: "CMP-P2-AP-1",
      totalAmount: 140000,
      status: "received",
      paymentStatus: "paid",
      paymentMethod: "cash",
      isCredit: 0,
      items: [{ productId: 1, quantity: 1, price: 140000 }],
    });
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE.some((a: any) => a.purchaseId === pId)).toBe(false);
    expect(
      dbModule.MOCK_FINANCIAL_TRANSACTIONS.some(
        (t: any) => t.category === "purchase" && t.referenceId === pId && t.branchId === 2 && t.amount === 140000
      )
    ).toBe(true);

    // 2. Unlinked unit with purchasePrice > 0 must NOT be turned into unpaid debt by reconcilePurchases
    const apCountBefore = dbModule.MOCK_ACCOUNTS_PAYABLE.length;
    dbModule.MOCK_UNITS.push({
      id: 97001,
      code: "P2-UNLINKED",
      brand: "HP",
      model: "ProBook",
      type: "laptop",
      status: "available",
      purchasePrice: 200000,
      salePrice: 300000,
      branchId: 2,
    });
    const recRes: any = await creditCaller.reconcilePurchases();
    expect(recRes.reconciledCount).toBe(0);
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE.length).toBe(apCountBefore);

    // 3. injectCashAdjustment & credit payment record real branchId (2)
    await creditCaller.injectCashAdjustment({ amount: 25000, paymentMethod: "cash", branchId: 2, notes: "Caja sucursal 2" });
    const injTx = dbModule.MOCK_FINANCIAL_TRANSACTIONS[dbModule.MOCK_FINANCIAL_TRANSACTIONS.length - 1];
    expect(injTx.branchId).toBe(2);

    // 4. Order delivery preserves Branch 2 + reference notes & orders.update blocks editing delivered order
    const orderId = 97501;
    dbModule.MOCK_ORDERS.push({
      id: orderId,
      orderNumber: "PED-P2-2",
      branchId: 2,
      customerId: 1,
      deliveryPersonId: 999,
      zone: "Norte",
      status: "assigned",
      totalPrice: 80000,
      paymentStatus: "pending",
      createdAt: new Date(),
    });
    await ordersCaller.recordPayment({
      orderId,
      amount: 80000,
      method: "qr",
      reference: "QR-REF-88",
      notes: "Cobrado en puerta",
    });
    const delivTx = dbModule.MOCK_FINANCIAL_TRANSACTIONS.find(
      (t: any) => t.category === "order_delivery" && t.referenceId === orderId
    );
    expect(delivTx?.branchId).toBe(2);
    expect(delivTx?.notes).toContain("QR-REF-88");

    await expect(
      ordersCaller.update({
        id: orderId,
        orderNumber: "PED-P2-2",
        clientNumber: "70000000",
        clientName: "Cliente",
        zone: "Norte",
        sourceChannel: "other",
        deliveryDate: "2026-12-12",
        items: [{ unitId: 97001, quantity: 1, price: 80000, pricingType: "unit" }],
        totalPrice: 80000,
      })
    ).rejects.toThrow(/ya entregado/i);
  });
});
