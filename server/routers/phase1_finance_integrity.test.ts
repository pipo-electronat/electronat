import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { financeRouter } from "./finance";
import { reportsRouter } from "./reports";
import { returnsRouter } from "./returns";
import { repairsRouter } from "./repairs";
import { salesRouter } from "./sales";
import { analyticsRouter } from "./analytics";
import { creditRouter } from "./credit";
import { getLocalDateKey } from "../_core/date_utils";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createContext = (role: "admin" | "seller" | "technician", userId = 999, branchId = 1): TrpcContext => ({
  user: {
    id: userId,
    openId: `${role}-phase1-test-${userId}`,
    username: `${role}_test_${userId}`,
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

describe("Phase 1 Financial Integrity, RBAC, Returns, Repairs & Cancellations", () => {
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  let originalDemoSnapshot: string | null = null;

  const initLen = {
    users: dbModule.MOCK_USERS.length,
    tx: dbModule.MOCK_FINANCIAL_TRANSACTIONS.length,
    openings: dbModule.MOCK_CASH_OPENINGS.length,
    closures: dbModule.MOCK_CASH_CLOSURES.length,
    sellerBoxes: dbModule.MOCK_SELLER_CASH_REGISTERS.length,
    units: dbModule.MOCK_UNITS.length,
    unitEvents: dbModule.MOCK_UNIT_EVENTS.length,
    repairs: dbModule.MOCK_REPAIRS.length,
    returns: dbModule.MOCK_RETURNS.length,
    opExp: dbModule.MOCK_OPERATIONAL_EXPENSES.length,
    sales: dbModule.MOCK_SALES.length,
    saleItems: dbModule.MOCK_SALE_ITEMS.length,
    ar: dbModule.MOCK_ACCOUNTS_RECEIVABLE.length,
    warranties: dbModule.MOCK_WARRANTIES.length,
  };

  beforeAll(() => {
    if (fs.existsSync(demoFilePath)) {
      originalDemoSnapshot = fs.readFileSync(demoFilePath, "utf8");
    }
  });

  beforeEach(() => {
    vi.spyOn(dbModule, "syncMocksToDisk").mockImplementation(() => {});
  });

  afterAll(() => {
    dbModule.MOCK_USERS.length = initLen.users;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = initLen.tx;
    dbModule.MOCK_CASH_OPENINGS.length = initLen.openings;
    dbModule.MOCK_CASH_CLOSURES.length = initLen.closures;
    dbModule.MOCK_SELLER_CASH_REGISTERS.length = initLen.sellerBoxes;
    dbModule.MOCK_UNITS.length = initLen.units;
    dbModule.MOCK_UNIT_EVENTS.length = initLen.unitEvents;
    dbModule.MOCK_REPAIRS.length = initLen.repairs;
    dbModule.MOCK_RETURNS.length = initLen.returns;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = initLen.opExp;
    dbModule.MOCK_SALES.length = initLen.sales;
    dbModule.MOCK_SALE_ITEMS.length = initLen.saleItems;
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.length = initLen.ar;
    dbModule.MOCK_WARRANTIES.length = initLen.warranties;
    vi.restoreAllMocks();
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf8");
    }
  });

  it("blocks non-admin access to addExtraordinaryIncome and sensitive reports", async () => {
    const sellerCtx = createContext("seller", 9101, 1);
    const finSeller = financeRouter.createCaller(sellerCtx);
    await expect(
      finSeller.addExtraordinaryIncome({ amount: 5000, paymentMethod: "cash", category: "donation" })
    ).rejects.toThrow();

    const repSeller = reportsRouter.createCaller(sellerCtx);
    await expect(repSeller.salesReport({})).rejects.toThrow();
    await expect(repSeller.financeReport({})).rejects.toThrow();
    await expect(repSeller.inventoryReport({})).rejects.toThrow();
    await expect(repSeller.customersReport()).rejects.toThrow();
  });

  it("aligns getGlobalBalances with getBoxHistory (excludes seller closures and isolates branch closures) & resolves multi-turn seller status", async () => {
    const adminCaller = financeRouter.createCaller(createContext("admin", 999, 2));
    const sellerId = 9102;
    const today = getLocalDateKey() || new Date().toISOString().split("T")[0];
    // Anchor times deterministically within Bolivia's current calendar day so tests work at any hour (incl. 00:00-04:00)
    const middayMs = new Date(`${today}T12:00:00-04:00`).getTime();

    dbModule.MOCK_USERS.push({ id: sellerId, name: "Vendedor MultiTurno", username: "vend_mt", role: "seller" });

    // 2 turns today: Turn 1 approved (08:00-11:00), Turn 2 open (13:00-...)
    dbModule.MOCK_SELLER_CASH_REGISTERS.push(
      {
        id: 91001,
        sellerId,
        branchId: 2,
        date: today,
        turnNumber: 1,
        openingStatus: "approved",
        closingStatus: "approved",
        openedAt: new Date(middayMs - 4 * 3600 * 1000),
        closedAt: new Date(middayMs - 1 * 3600 * 1000),
      },
      {
        id: 91002,
        sellerId,
        branchId: 2,
        date: today,
        turnNumber: 2,
        openingStatus: "approved",
        closingStatus: "open",
        openedAt: new Date(middayMs + 1 * 3600 * 1000),
        closedAt: null,
      }
    );

    // Seller closure record in MOCK_CASH_CLOSURES (must NOT be subtracted from global balances)
    dbModule.MOCK_CASH_CLOSURES.push({
      id: 91050,
      branchId: 2,
      userId: sellerId,
      date: today,
      reportedCash: 50000,
      reportedQr: 10000,
      reportedTransfer: 0,
      status: "approved",
      createdAt: new Date(middayMs - 1 * 3600 * 1000),
    });

    // Tx during Turn 1 (approved) & Tx during Turn 2 (open) & Historical tx on older day with no box
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.push(
      {
        id: 91101,
        branchId: 2,
        type: "income",
        category: "sale_local",
        paymentMethod: "cash",
        amount: 50000,
        userId: sellerId,
        notes: "Venta Turno 1",
        createdAt: new Date(middayMs - 2 * 3600 * 1000),
      },
      {
        id: 91102,
        branchId: 2,
        type: "income",
        category: "sale_local",
        paymentMethod: "cash",
        amount: 30000,
        userId: sellerId,
        notes: "Venta Turno 2",
        createdAt: new Date(middayMs + 2 * 3600 * 1000),
      },
      {
        id: 91103,
        branchId: 2,
        type: "income",
        category: "sale_local",
        paymentMethod: "cash",
        amount: 20000,
        userId: sellerId,
        notes: "Venta Antigua Sin Caja",
        createdAt: new Date(middayMs - 5 * 24 * 3600 * 1000),
      }
    );

    const balances: any = await adminCaller.getGlobalBalances({ branchId: 2 });
    const history: any = await adminCaller.getBoxHistory({ paymentMethod: "cash", branchId: 2 });

    // Branch 2 cash must match between getGlobalBalances and getBoxHistory finalBalance
    expect(balances.cash).toBe(history.summary.finalBalance);
    // Seller closure of 50000 was NOT subtracted
    expect(history.summary.finalBalance).toBeGreaterThanOrEqual(100000);

    const turn1Row = history.transactions.find((t: any) => t.id === 91101);
    const turn2Row = history.transactions.find((t: any) => t.id === 91102);
    const oldRow = history.transactions.find((t: any) => t.id === 91103);

    expect(turn1Row.isPendingSellerDelivery).toBe(false);
    expect(turn1Row.sellerBoxTurn).toBe(1);
    expect(turn2Row.isPendingSellerDelivery).toBe(true);
    expect(turn2Row.sellerBoxTurn).toBe(2);
    expect(oldRow.isPendingSellerDelivery).toBe(false);
    expect(oldRow.sellerDeliveryStatus).toBe("no_box");

    // Reject transfer exceeding cash balance
    await expect(
      adminCaller.transferFunds({
        fromMethod: "cash",
        toMethod: "transfer",
        amount: balances.cash + 500000,
        branchId: 2,
      })
    ).rejects.toThrow(/Saldo insuficiente/);
  });

  it("prevents cash deductions on unit-replacement RMA & zero-outlay stock-part repairs, and cancels AR on credit returns", async () => {
    const adminCtx = createContext("admin", 999, 1);
    const returnsCaller = returnsRouter.createCaller(adminCtx);
    const repairsCaller = repairsRouter.createCaller(adminCtx);
    const creditCaller = creditRouter.createCaller(adminCtx);

    const soldUnitId = 92001;
    const replUnitId = 92002;
    const repairLaptopId = 92003;
    const stockPartId = 92004;
    const creditUnitId = 92005;

    dbModule.MOCK_UNITS.push(
      { id: soldUnitId, code: "RMA-SOLD-1", brand: "HP", model: "EliteBook", type: "laptop", status: "sold", purchasePrice: 150000, salePrice: 250000, branchId: 1 },
      { id: replUnitId, code: "RMA-REPL-1", brand: "HP", model: "ProBook", type: "laptop", status: "available", purchasePrice: 140000, salePrice: 250000, branchId: 1 },
      { id: repairLaptopId, code: "REP-ZERO-1", brand: "Dell", model: "XPS 13", type: "laptop", status: "in_repair", purchasePrice: 200000, salePrice: 350000, branchId: 1 },
      { id: stockPartId, code: "PRT-RAM-1", brand: "Kingston", model: "16GB DDR4", type: "accessory", status: "available", purchasePrice: 20000, salePrice: 30000, branchId: 1 },
      { id: creditUnitId, code: "CRED-RET-1", brand: "Lenovo", model: "IdeaPad", type: "laptop", status: "sold", purchasePrice: 100000, salePrice: 180000, branchId: 1 }
    );

    const txCountBeforeReplace = dbModule.MOCK_FINANCIAL_TRANSACTIONS.length;
    await returnsCaller.create({
      unitId: soldUnitId,
      reason: "Falla placa madre - cambio directo",
      reenteredRepair: false,
      replacementUnitId: replUnitId,
    });

    // Physical unit swap MUST NOT deduct cash from MOCK_FINANCIAL_TRANSACTIONS
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS.length).toBe(txCountBeforeReplace);
    expect(dbModule.MOCK_UNITS.find((u: any) => u.id === replUnitId)?.status).toBe("sold");

    // Zero-outlay repair using 100% own inventory part
    const repId = 92101;
    dbModule.MOCK_REPAIRS.push({
      id: repId,
      otNumber: "OT-ZERO-1",
      unitId: repairLaptopId,
      technicianId: 999,
      status: "in_progress",
      laborCost: 0,
      partsCost: 20000,
      startDate: new Date().toISOString(),
    });
    const txBeforeRepair = dbModule.MOCK_FINANCIAL_TRANSACTIONS.length;
    const expBeforeRepair = dbModule.MOCK_OPERATIONAL_EXPENSES.length;

    await repairsCaller.update({
      id: repId,
      status: "completed",
      resolutionType: "return_to_inventory",
      targetUnitStatus: "available",
      laborCost: 0,
      partsCost: 20000,
      partsUsed: [{ unitId: stockPartId, code: "PRT-RAM-1", name: "Kingston 16GB DDR4", costCents: 20000, isInventoryPart: true }],
      updatedCondition: 9,
      qualityGrade: "A",
      updatedSalePrice: 350000,
    });

    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS.length).toBe(txBeforeRepair);
    expect(dbModule.MOCK_OPERATIONAL_EXPENSES.length).toBe(expBeforeRepair);
    expect(dbModule.MOCK_UNITS.find((u: any) => u.id === stockPartId)?.status).toBe("scrapped");

    // Credit return offsets & cancels pending AR
    const creditSaleId = 92201;
    dbModule.MOCK_SALES.push({ id: creditSaleId, saleNumber: "VTA-CRED-RET", status: "completed", paymentMethod: "credit", total: 180000, soldBy: 999, branchId: 1, createdAt: new Date() });
    dbModule.MOCK_SALE_ITEMS.push({ id: 92201, saleId: creditSaleId, unitId: creditUnitId, quantity: 1, finalUnitPrice: 180000, subtotal: 180000 });
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.push({
      id: 92301,
      saleId: creditSaleId,
      customerId: 1,
      totalAmount: 180000,
      paidAmount: 0,
      balance: 180000,
      dueDate: "2020-01-01",
      status: "unpaid",
    });

    await returnsCaller.create({
      unitId: creditUnitId,
      saleId: creditSaleId,
      reason: "Cliente devolvió equipo vendido a crédito",
      reenteredRepair: false,
    });

    const arRow = dbModule.MOCK_ACCOUNTS_RECEIVABLE.find((a: any) => a.id === 92301);
    expect(arRow.balance).toBe(0);
    expect(arRow.status).toBe("cancelled");

    // listReceivable must keep cancelled status, NOT mark it overdue even with old dueDate
    const arList = await creditCaller.listReceivable();
    const fetchedAr = arList.find((a: any) => a.id === 92301);
    expect(fetchedAr.status).toBe("cancelled");
  });

  it("restores fungible & unit stock, cancels AR, and reverses seller cash box on sale cancellation (Demo Mode) and computes accurate analytics COGS", async () => {
    const adminCtx = createContext("admin", 999, 1);
    const salesCaller = salesRouter.createCaller(adminCtx);
    const analyticsCaller = analyticsRouter.createCaller(adminCtx);
    const today = getLocalDateKey() || new Date().toISOString().split("T")[0];

    const sellerId = 9301;
    dbModule.MOCK_USERS.push({ id: sellerId, name: "Vendedor Anulación", role: "seller" });
    dbModule.MOCK_SELLER_CASH_REGISTERS.push({
      id: 93001,
      sellerId,
      branchId: 1,
      date: today,
      turnNumber: 1,
      openingStatus: "approved",
      closingStatus: "open",
      initialCash: 0,
      salesCash: 0,
      salesQr: 0,
      salesTransfer: 0,
      openedAt: new Date(),
    });

    // Two fungible chargers
    const c1 = 93101;
    const c2 = 93102;
    dbModule.MOCK_UNITS.push(
      { id: c1, code: "CHG-CAN-1", brand: "Apple", model: "USB-C 65W", type: "charger", status: "available", purchasePrice: 8000, salePrice: 15000, branchId: 1 },
      { id: c2, code: "CHG-CAN-2", brand: "Apple", model: "USB-C 65W", type: "charger", status: "available", purchasePrice: 8000, salePrice: 15000, branchId: 1 }
    );

    const sellerCaller = salesRouter.createCaller(createContext("seller", sellerId, 1));
    const saleRes = await sellerCaller.create({
      branchId: 1,
      paymentMethod: "cash",
      items: [{ unitId: c1, pricingType: "unit", quantity: 2, basePrice: 15000 }],
    });

    const boxAfterSale = dbModule.MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === 93001);
    expect(boxAfterSale.salesCash).toBe(30000);

    // Analytics financialSummary on a completed sale (let's verify COGS before cancelling, or on another completed sale)
    const uSold = 93103;
    dbModule.MOCK_UNITS.push({
      id: uSold,
      code: "ANA-LAP-1",
      brand: "Dell",
      model: "Latitude 7420",
      type: "laptop",
      status: "available",
      purchasePrice: 200000,
      salePrice: 350000,
      branchId: 1,
    });
    await salesCaller.create({
      branchId: 1,
      paymentMethod: "cash",
      items: [{ unitId: uSold, pricingType: "unit", quantity: 1, basePrice: 350000 }],
    });

    // Now cancel the seller's charger sale
    await salesCaller.cancel({ saleId: saleRes.saleId, reason: "Cliente canceló pedido en mostrador" });

    // Charger c1 (stored in saleItem) returns to available, and seller box cash reverses to 0
    expect(dbModule.MOCK_UNITS.find((u: any) => u.id === c1)?.status).toBe("available");
    expect(boxAfterSale.salesCash).toBe(0);

    const finSummary = await analyticsCaller.financialSummary({ from: today, to: today, branchId: 1 });
    // Revenue from ANA-LAP-1 = 350000, COGS = 200000 => grossMargin = 150000 -> netProfitCents reflects real COGS, not 0!
    expect(finSummary.salesCents).toBeGreaterThanOrEqual(350000);
    expect(finSummary.netProfitCents).toBeLessThan(finSummary.salesCents);
  });
});
