import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { dashboardRouter } from "./dashboard";
import { profitabilityRouter } from "./profitability";
import { statsRouter } from "./stats";
import { reportsRouter, reportsExcelRouter } from "./reports";
import { cashflowRouter } from "./cashflow";
import { unitsRouter } from "./units";
import { creditRouter } from "./credit";
import { salesRouter } from "./sales";
import { getLocalDateKey } from "../_core/date_utils";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createContext = (role: "admin" | "seller" | "user", userId = 999, branchId = 1): TrpcContext => ({
  user: {
    id: userId,
    openId: `${role}-phase3-test-${userId}`,
    username: `${role}_p3_${userId}`,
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

describe("Phase 3 Accounting Unification, Cashflow, AP FX Exposure & POS Mixed Payments", () => {
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  const companyCfgPath = path.resolve(process.cwd(), "server/company_config.json");
  let originalDemoSnapshot: string | null = null;
  let originalConfigSnapshot: string | null = null;

  const initLen = {
    users: dbModule.MOCK_USERS.length,
    tx: dbModule.MOCK_FINANCIAL_TRANSACTIONS.length,
    openings: dbModule.MOCK_CASH_OPENINGS.length,
    closures: dbModule.MOCK_CASH_CLOSURES.length,
    sellerBoxes: dbModule.MOCK_SELLER_CASH_REGISTERS.length,
    opExp: dbModule.MOCK_OPERATIONAL_EXPENSES.length,
    purchases: dbModule.MOCK_PURCHASES.length,
    purchaseItems: dbModule.MOCK_PURCHASE_ITEMS.length,
    ap: dbModule.MOCK_ACCOUNTS_PAYABLE.length,
    ar: dbModule.MOCK_ACCOUNTS_RECEIVABLE.length,
    creditPay: dbModule.MOCK_CREDIT_PAYMENTS.length,
    units: dbModule.MOCK_UNITS.length,
    unitEvents: dbModule.MOCK_UNIT_EVENTS.length,
    repairs: dbModule.MOCK_REPAIRS.length,
    returns: dbModule.MOCK_RETURNS.length,
    sales: dbModule.MOCK_SALES.length,
    saleItems: dbModule.MOCK_SALE_ITEMS.length,
    salePayments: dbModule.MOCK_SALE_PAYMENTS.length,
    warranties: dbModule.MOCK_WARRANTIES.length,
    customers: dbModule.MOCK_CUSTOMERS.length,
    suppliers: dbModule.MOCK_SUPPLIERS.length,
  };

  function resetMocksToInit() {
    dbModule.MOCK_USERS.length = initLen.users;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = initLen.tx;
    dbModule.MOCK_CASH_OPENINGS.length = initLen.openings;
    dbModule.MOCK_CASH_CLOSURES.length = initLen.closures;
    dbModule.MOCK_SELLER_CASH_REGISTERS.length = initLen.sellerBoxes;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = initLen.opExp;
    dbModule.MOCK_PURCHASES.length = initLen.purchases;
    dbModule.MOCK_PURCHASE_ITEMS.length = initLen.purchaseItems;
    dbModule.MOCK_ACCOUNTS_PAYABLE.length = initLen.ap;
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.length = initLen.ar;
    dbModule.MOCK_CREDIT_PAYMENTS.length = initLen.creditPay;
    dbModule.MOCK_UNITS.length = initLen.units;
    dbModule.MOCK_UNIT_EVENTS.length = initLen.unitEvents;
    dbModule.MOCK_REPAIRS.length = initLen.repairs;
    dbModule.MOCK_RETURNS.length = initLen.returns;
    dbModule.MOCK_SALES.length = initLen.sales;
    dbModule.MOCK_SALE_ITEMS.length = initLen.saleItems;
    dbModule.MOCK_SALE_PAYMENTS.length = initLen.salePayments;
    dbModule.MOCK_WARRANTIES.length = initLen.warranties;
    dbModule.MOCK_CUSTOMERS.length = initLen.customers;
    dbModule.MOCK_SUPPLIERS.length = initLen.suppliers;
  }

  function clearFinancialAndInventoryMocks() {
    dbModule.MOCK_UNITS.length = 0;
    dbModule.MOCK_UNIT_EVENTS.length = 0;
    dbModule.MOCK_REPAIRS.length = 0;
    dbModule.MOCK_RETURNS.length = 0;
    dbModule.MOCK_SALES.length = 0;
    dbModule.MOCK_SALE_ITEMS.length = 0;
    dbModule.MOCK_SALE_PAYMENTS.length = 0;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = 0;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = 0;
    dbModule.MOCK_CASH_OPENINGS.length = 0;
    dbModule.MOCK_CASH_CLOSURES.length = 0;
    dbModule.MOCK_SELLER_CASH_REGISTERS.length = 0;
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.length = 0;
    dbModule.MOCK_ACCOUNTS_PAYABLE.length = 0;
    dbModule.MOCK_PURCHASES.length = 0;
    dbModule.MOCK_PURCHASE_ITEMS.length = 0;
    dbModule.MOCK_CREDIT_PAYMENTS.length = 0;
  }

  beforeAll(() => {
    originalDemoSnapshot = fs.existsSync(demoFilePath) ? fs.readFileSync(demoFilePath, "utf-8") : null;
    originalConfigSnapshot = fs.existsSync(companyCfgPath) ? fs.readFileSync(companyCfgPath, "utf-8") : null;
  });

  beforeEach(() => {
    resetMocksToInit();
    if (originalConfigSnapshot !== null) {
      fs.writeFileSync(companyCfgPath, originalConfigSnapshot, "utf-8");
    }
  });

  afterAll(() => {
    resetMocksToInit();
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf-8");
    }
    if (originalConfigSnapshot !== null) {
      fs.writeFileSync(companyCfgPath, originalConfigSnapshot, "utf-8");
    } else if (fs.existsSync(companyCfgPath)) {
      fs.unlinkSync(companyCfgPath);
    }
  });

  it("1. Fuente única de verdad P&L y valuación de inventario coincide entre Dashboard, Profitability, Stats y Excel", async () => {
    clearFinancialAndInventoryMocks();
    const todayStr = getLocalDateKey(new Date());
    const nowNoon = new Date(`${todayStr}T12:00:00-04:00`);

    // Unidades en sucursal 1:
    // - #1 Vendida con reparación completada
    // - #2 Disponible con reparación completada (debe contar en inventario)
    // - #3 Desechada ("scrapped") (NO debe contar en inventario)
    dbModule.MOCK_UNITS.push(
      {
        id: 1,
        code: "UNI-P3-001",
        type: "laptop",
        brand: "Lenovo",
        model: "T14",
        status: "sold",
        purchasePrice: 100000,
        salePrice: 200000,
        branchId: 1,
        createdAt: nowNoon,
      },
      {
        id: 2,
        code: "UNI-P3-002",
        type: "laptop",
        brand: "Dell",
        model: "7420",
        status: "available",
        purchasePrice: 80000,
        salePrice: 150000,
        branchId: 1,
        createdAt: nowNoon,
      },
      {
        id: 3,
        code: "UNI-P3-003",
        type: "laptop",
        brand: "HP",
        model: "Dead",
        status: "scrapped",
        purchasePrice: 90000,
        salePrice: 0,
        branchId: 1,
        createdAt: nowNoon,
      }
    );

    dbModule.MOCK_REPAIRS.push(
      {
        id: 1,
        unitId: 1,
        status: "completed",
        laborCost: 15000,
        partsCost: 5000,
        endDate: nowNoon,
      },
      {
        id: 2,
        unitId: 2,
        status: "completed",
        laborCost: 10000,
        partsCost: 5000,
        endDate: nowNoon,
      }
    );

    // Venta por Bs 2000.00 (200000) menos reembolso Bs 100.00 (10000) => Ingreso neto = 190000
    // COGS = 100000 + 20000 = 120000 => Ganancia bruta = 70000
    dbModule.MOCK_SALES.push({
      id: 1,
      branchId: 1,
      saleNumber: "VTA-P3-1",
      status: "completed",
      soldBy: 999,
      subtotal: 200000,
      discountAmount: 0,
      total: 200000,
      paymentMethod: "cash",
      paymentStatus: "completed",
      createdAt: nowNoon,
    });
    dbModule.MOCK_SALE_ITEMS.push({
      id: 1,
      saleId: 1,
      unitId: 1,
      pricingType: "unit",
      quantity: 1,
      basePrice: 200000,
      discountAmount: 0,
      finalUnitPrice: 200000,
      subtotal: 200000,
      createdAt: nowNoon,
    });
    dbModule.MOCK_RETURNS.push({
      id: 1,
      saleId: 1,
      unitId: 99,
      resolution: "refund",
      refundAmount: 10000,
      returnDate: nowNoon,
      createdAt: nowNoon,
    });

    // Gastos:
    // - paid rent 25000 (cuenta)
    // - pending rent 15000 (NO cuenta en P&L)
    // - paid transfer_between_registers 40000 (NO cuenta en P&L)
    dbModule.MOCK_OPERATIONAL_EXPENSES.push(
      {
        id: 1,
        branchId: 1,
        category: "rent",
        description: "Alquiler sucursal",
        amount: 25000,
        status: "paid",
        expenseDate: nowNoon,
        createdAt: nowNoon,
      },
      {
        id: 2,
        branchId: 1,
        category: "rent",
        description: "Alquiler pendiente",
        amount: 15000,
        status: "pending",
        expenseDate: nowNoon,
        createdAt: nowNoon,
      },
      {
        id: 3,
        branchId: 1,
        category: "transfer_between_registers",
        description: "Traspaso interno",
        amount: 40000,
        status: "paid",
        expenseDate: nowNoon,
        createdAt: nowNoon,
      }
    );

    const adminCtx = createContext("admin", 1, 1);
    const dashCaller = dashboardRouter.createCaller(adminCtx);
    const profCaller = profitabilityRouter.createCaller(adminCtx);
    const statsCaller = statsRouter.createCaller(adminCtx);
    const reportsCaller = reportsRouter.createCaller(adminCtx);
    const reportsExcelCaller = reportsExcelRouter.createCaller(adminCtx);

    const [dashRes, profRes, statsRes, excelRes, invRes] = await Promise.all([
      dashCaller.getBusinessDashboard({ startDate: todayStr, endDate: todayStr, branchId: 1 }),
      profCaller.getCompleteProfitability({ startDate: todayStr, endDate: todayStr, branchId: 1 }),
      statsCaller.getProfitability({ period: "custom", from: todayStr, to: todayStr, branchId: 1 }),
      reportsExcelCaller.financialExcel({ from: todayStr, to: todayStr, branchId: 1 }),
      reportsCaller.inventoryReport({ branchId: 1 }),
    ]);

    // Net Revenue = 190000, COGS = 120000, Gross = 70000, OpExp = 25000, Net = 45000
    expect(dashRes.kpis.totalRevenue).toBe(190000);
    expect(dashRes.kpis.totalCOGS).toBe(120000);
    expect(dashRes.kpis.grossProfit).toBe(70000);
    expect(dashRes.kpis.operationalExpenses).toBe(25000);
    expect(dashRes.kpis.netProfit).toBe(45000);

    expect(profRes.summary.revenue).toBe(190000);
    expect(profRes.summary.cogs).toBe(120000);
    expect(profRes.summary.grossProfit).toBe(70000);
    expect(profRes.summary.operationalExpenses).toBe(25000);
    expect(profRes.summary.netProfit).toBe(45000);

    expect(statsRes.totalIngresos).toBe(190000);
    expect(statsRes.totalCOGS).toBe(120000);
    expect(statsRes.margenBruto).toBe(70000);
    expect(statsRes.totalOpExpenses).toBe(25000);
    expect(statsRes.utilidadNeta).toBe(45000);

    // Verificar hoja "Resumen" del Excel financiero
    const wb = XLSX.read(Buffer.from(excelRes.base64, "base64"), { type: "buffer" });
    const summaryRows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Resumen"], { header: 1 });
    const findMetric = (label: string) => summaryRows.find((r) => r[0] === label)?.[1];
    expect(findMetric("Ventas Netas (Bs)")).toBe(1900);
    expect(findMetric("(-) Costo de Ventas + Taller (Bs)")).toBe(1200);
    expect(findMetric("= Utilidad Bruta (Bs)")).toBe(700);
    expect(findMetric("(-) Gastos Operativos Pagados (Bs)")).toBe(250);
    expect(findMetric("= Utilidad Neta Real (Bs)")).toBe(450);

    // Inventario disponible excluye "scrapped" y suma costo de reparación (80000 + 15000 = 95000)
    expect(dashRes.kpis.inventoryValue).toBe(95000);
    expect(statsRes.inventoryValue).toBe(95000);
    expect(invRes.stats.availableCount).toBe(1);
    expect(invRes.stats.availableCostCents).toBe(95000);
  });

  it("2. Cashflow Forecast parte del saldo real de cajas y aísla CXC/CXP por sucursal en Modo Demo", async () => {
    clearFinancialAndInventoryMocks();
    const todayStr = getLocalDateKey(new Date());
    const in5Days = new Date(Date.now() + 5 * 86400000).toISOString().split("T")[0];

    if (!dbModule.MOCK_USERS.some((u: any) => u.id === 1)) {
      dbModule.MOCK_USERS.push({ id: 1, name: "Admin Cashflow", username: "admin_cf", role: "admin" });
    }

    // Saldo real actual Sucursal 1: apertura 100000 cash + ingreso 50000 qr - egreso 20000 cash = 130000
    dbModule.MOCK_CASH_OPENINGS.push({
      id: 1,
      branchId: 1,
      responsibleUserId: 1,
      paymentMethod: "cash",
      openingAmount: 100000,
      status: "open",
      openingDate: new Date(),
    });
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.push(
      {
        id: 1,
        branchId: 1,
        type: "income",
        category: "sale_local",
        amount: 50000,
        paymentMethod: "qr",
        createdAt: new Date(),
      },
      {
        id: 2,
        branchId: 1,
        type: "expense",
        category: "operating_expense",
        amount: 20000,
        paymentMethod: "cash",
        createdAt: new Date(),
      }
    );

    // Sucursal 1 vs Sucursal 2 en CXC y CXP
    dbModule.MOCK_SALES.push(
      { id: 101, branchId: 1, saleNumber: "V1", total: 60000, status: "completed", createdAt: new Date(`${todayStr}T10:00:00-04:00`) },
      { id: 102, branchId: 2, saleNumber: "V2", total: 99000, status: "completed", createdAt: new Date(`${todayStr}T10:00:00-04:00`) }
    );
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.push(
      { id: 1, saleId: 101, customerId: 1, totalAmount: 60000, paidAmount: 0, balance: 60000, dueDate: in5Days, status: "unpaid" },
      { id: 2, saleId: 102, customerId: 1, totalAmount: 99000, paidAmount: 0, balance: 99000, dueDate: in5Days, status: "unpaid" }
    );

    dbModule.MOCK_PURCHASES.push(
      { id: 201, branchId: 1, purchaseNumber: "C1", totalAmount: 35000, status: "received", isCredit: 1 },
      { id: 202, branchId: 2, purchaseNumber: "C2", totalAmount: 88000, status: "received", isCredit: 1 }
    );
    dbModule.MOCK_ACCOUNTS_PAYABLE.push(
      { id: 1, purchaseId: 201, supplierId: 1, totalAmount: 35000, paidAmount: 0, balance: 35000, dueDate: in5Days, status: "unpaid" },
      { id: 2, purchaseId: 202, supplierId: 1, totalAmount: 88000, paidAmount: 0, balance: 88000, dueDate: in5Days, status: "unpaid" }
    );

    const caller = cashflowRouter.createCaller(createContext("admin", 1, 1));
    const forecast = await caller.getForecast({
      horizonDays: "30",
      branchId: 1,
      includeHistoricalAverage: false,
    });

    expect(forecast.kpis.openingBalance).toBe(130000);
    expect(forecast.kpis.pendingCxcTotal).toBe(60000);
    expect(forecast.kpis.pendingCxpTotal).toBe(35000);
    // 130000 + 60000 - 35000 = 155000
    expect(forecast.kpis.projectedClosingBalance).toBe(155000);
  });

  it("3. CXP registra exposición cambiaria en USD, recalcula diferencia con TC vivo y reduce saldo original proporcionalmente", async () => {
    clearFinancialAndInventoryMocks();
    fs.writeFileSync(
      companyCfgPath,
      JSON.stringify({ name: "MPShop Test", exchangeRateUsdToBob: 11.5, exchangeRate1000ClpToBob: 12.0 }),
      "utf-8"
    );

    dbModule.MOCK_SUPPLIERS.push({ id: 50, name: "Importadora Andes", phone: "77700011" });
    const adminCtx = createContext("admin", 1, 1);
    const unitsCaller = unitsRouter.createCaller(adminCtx);
    const creditCaller = creditRouter.createCaller(adminCtx);

    // Compra a crédito por USD 200 @ 11.50 = Bs. 2300.00 (230000 cents)
    const created = await unitsCaller.create({
      code: "FX-USD-001",
      type: "laptop",
      brand: "Apple",
      model: "MacBook Pro",
      purchasePrice: 230000,
      salePrice: 320000,
      supplierId: 50,
      paymentMethod: "credit",
      branchId: 1,
      quantity: 1,
      specs: {
        currencyInfo: {
          currency: "USD",
          originalUnitPrice: 200,
          exchangeRate: 11.5,
        },
      },
    });
    expect(created.success).toBe(true);

    const list1 = await creditCaller.listPayable();
    expect(list1.length).toBe(1);
    expect(list1[0].originalCurrency).toBe("USD");
    expect(list1[0].originalTotalAmount).toBe(200);
    expect(list1[0].originalBalance).toBe(200);
    expect(list1[0].agreedExchangeRate).toBe(11.5);
    expect(list1[0].currentBobEquivalentCents).toBe(230000);
    expect(list1[0].fxVarianceCents).toBe(0);

    // Sube el TC USD->BOB a 12.50: la deuda equivalente pasa de 2300 a 2500 (+20000 cents)
    fs.writeFileSync(
      companyCfgPath,
      JSON.stringify({ name: "MPShop Test", exchangeRateUsdToBob: 12.5, exchangeRate1000ClpToBob: 12.0 }),
      "utf-8"
    );

    const list2 = await creditCaller.listPayable();
    expect(list2[0].currentExchangeRate).toBe(12.5);
    expect(list2[0].currentBobEquivalentCents).toBe(250000);
    expect(list2[0].fxVarianceCents).toBe(20000);

    // Abono del 50% en Bs pactados (115000 cents) => saldo original baja de 200 a 100 USD
    await creditCaller.registerPayment({
      type: "payable",
      accountsPayableId: list2[0].id,
      amount: 115000,
      paymentMethod: "transfer",
      notes: "Abono 50%",
    });

    const list3 = await creditCaller.listPayable();
    expect(list3[0].balance).toBe(115000);
    expect(list3[0].originalPaidAmount).toBe(100);
    expect(list3[0].originalBalance).toBe(100);
    expect(list3[0].currentBobEquivalentCents).toBe(125000);
    expect(list3[0].fxVarianceCents).toBe(10000);
  });

  it("4. POS Pago Mixto (Efectivo + QR + Crédito) registra splitPayments, distribuye caja, refleja en Stats y revierte completo al anular", async () => {
    clearFinancialAndInventoryMocks();
    const todayStr = getLocalDateKey(new Date());

    // Vendedor ID 7 con caja abierta y aprobada
    dbModule.MOCK_USERS.push({
      id: 7,
      username: "vendedor_mixto",
      name: "Vendedor Mixto",
      role: "seller",
      status: "active",
    });
    dbModule.MOCK_SELLER_CASH_REGISTERS.push({
      id: 1,
      sellerId: 7,
      branchId: 1,
      date: todayStr,
      turnNumber: 1,
      openingStatus: "approved",
      closingStatus: "open",
      openingAmount: 10000,
      salesCash: 0,
      salesQr: 0,
      salesTransfer: 0,
      partialDeliveriesTotal: 0,
      expensesTotal: 0,
    });

    dbModule.MOCK_UNITS.push({
      id: 10,
      code: "MIX-001",
      type: "laptop",
      brand: "Asus",
      model: "Zenbook",
      status: "available",
      purchasePrice: 18000,
      salePrice: 30000,
      branchId: 1,
      createdAt: new Date(),
    });

    const sellerCaller = salesRouter.createCaller(createContext("seller", 7, 1));
    const adminCaller = salesRouter.createCaller(createContext("admin", 1, 1));
    const statsCaller = statsRouter.createCaller(createContext("admin", 1, 1));

    // Validar rechazo si suma de desglose no cuadra con total (30000)
    await expect(
      sellerCaller.create({
        branchId: 1,
        paymentMethod: "mixed",
        paymentStatus: "completed",
        splitPayments: [
          { method: "cash", amount: 10000 },
          { method: "qr", amount: 5000 },
        ],
        items: [{ unitId: 10, pricingType: "unit", quantity: 1, basePrice: 30000 }],
      })
    ).rejects.toThrow(/coincidir exactamente/);

    // Unidad debe seguir disponible tras error de validación
    expect(dbModule.MOCK_UNITS[0].status).toBe("available");

    // Crear venta mixta válida: 100 Efectivo + 50 QR + 150 Crédito = 300 Bs (30000 cents)
    const saleRes = await sellerCaller.create({
      branchId: 1,
      customerName: "Cliente Mixto",
      customerPhone: "71122334",
      customerTaxId: "4567890",
      paymentMethod: "mixed",
      paymentStatus: "pending",
      creditDays: 15,
      splitPayments: [
        { method: "cash", amount: 10000 },
        { method: "qr", amount: 5000 },
        { method: "credit", amount: 15000 },
      ],
      items: [{ unitId: 10, pricingType: "unit", quantity: 1, basePrice: 30000 }],
    });

    expect(saleRes.success).toBe(true);
    expect(dbModule.MOCK_SALE_PAYMENTS.filter((sp: any) => sp.saleId === saleRes.saleId)).toHaveLength(3);

    // Movimientos de caja inmediatos: 10000 cash + 5000 qr (sin ingreso de crédito)
    const incomes = dbModule.MOCK_FINANCIAL_TRANSACTIONS.filter(
      (t: any) => t.referenceId === saleRes.saleId && t.type === "income"
    );
    expect(incomes).toHaveLength(2);
    expect(incomes.find((t: any) => t.paymentMethod === "cash")?.amount).toBe(10000);
    expect(incomes.find((t: any) => t.paymentMethod === "qr")?.amount).toBe(5000);

    // Caja del vendedor actualizada solo por montos inmediatos
    expect(dbModule.MOCK_SELLER_CASH_REGISTERS[0].salesCash).toBe(10000);
    expect(dbModule.MOCK_SELLER_CASH_REGISTERS[0].salesQr).toBe(5000);
    expect(dbModule.MOCK_SELLER_CASH_REGISTERS[0].salesTransfer).toBe(0);

    // Cuenta por cobrar creada únicamente por el saldo a crédito (15000)
    expect(dbModule.MOCK_ACCOUNTS_RECEIVABLE).toHaveLength(1);
    expect(dbModule.MOCK_ACCOUNTS_RECEIVABLE[0].totalAmount).toBe(15000);
    expect(dbModule.MOCK_ACCOUNTS_RECEIVABLE[0].balance).toBe(15000);

    // getDetails devuelve desglose de pagos
    const detail = await sellerCaller.getDetails({ saleId: saleRes.saleId });
    expect(detail.payments).toHaveLength(3);
    expect(detail.sale.paymentStatus).toBe("pending");

    // Stats atribuye desglose inmediato a methodStats y totalIngresos completo a P&L
    const statsRes = await statsCaller.getProfitability({
      period: "custom",
      from: todayStr,
      to: todayStr,
      branchId: 1,
    });
    expect(statsRes.totalIngresos).toBe(30000);
    expect(statsRes.methodStats.cash).toBe(10000);
    expect(statsRes.methodStats.qr).toBe(5000);
    expect(statsRes.methodStats.transfer).toBe(0);

    // Anular venta mixta: debe revertir los cobros inmediatos (cash y QR), caja del vendedor, CXC y stock
    await adminCaller.cancel({ saleId: saleRes.saleId, reason: "Prueba reversión mixta" });

    expect(dbModule.MOCK_UNITS[0].status).toBe("available");
    expect(dbModule.MOCK_ACCOUNTS_RECEIVABLE[0].status).toBe("cancelled");
    expect(dbModule.MOCK_ACCOUNTS_RECEIVABLE[0].balance).toBe(0);
    expect(dbModule.MOCK_SELLER_CASH_REGISTERS[0].salesCash).toBe(0);
    expect(dbModule.MOCK_SELLER_CASH_REGISTERS[0].salesQr).toBe(0);

    const cancelExpenses = dbModule.MOCK_FINANCIAL_TRANSACTIONS.filter(
      (t: any) => t.referenceId === saleRes.saleId && t.type === "expense" && t.category === "sale_cancellation"
    );
    expect(cancelExpenses).toHaveLength(2);
    expect(cancelExpenses.find((t: any) => t.paymentMethod === "cash")?.amount).toBe(10000);
    expect(cancelExpenses.find((t: any) => t.paymentMethod === "qr")?.amount).toBe(5000);
  });
});
