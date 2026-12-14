import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { unitsRouter } from "./units";
import { repairsRouter } from "./repairs";
import { purchasesRouter } from "./purchases";
import * as settingsModule from "./settings";
import { settingsRouter } from "./settings";
import { convertUnitCostToBob, computeReplacementCostCents } from "../../shared/currencyRates";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createAdminContext = (): TrpcContext => ({
  user: {
    id: 999,
    openId: "admin-fx-test",
    username: "admin_fx",
    email: "admin@test.local",
    name: "Admin FX",
    loginMethod: "traditional",
    role: "admin",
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
  branchId: 1,
});

describe("Spare Parts Consumption & Multi-Currency Purchases (Option 3)", () => {
  const initialUnitsLen = dbModule.MOCK_UNITS.length;
  const initialRepairsLen = dbModule.MOCK_REPAIRS.length;
  const initialEventsLen = dbModule.MOCK_UNIT_EVENTS.length;
  const initialPurchasesLen = dbModule.MOCK_PURCHASES.length;
  const initialPurchaseItemsLen = dbModule.MOCK_PURCHASE_ITEMS.length;
  const initialTxLen = dbModule.MOCK_FINANCIAL_TRANSACTIONS.length;
  const initialExpensesLen = dbModule.MOCK_OPERATIONAL_EXPENSES.length;

  beforeEach(() => {
    vi.spyOn(dbModule, "syncMocksToDisk").mockImplementation(() => {});
  });

  afterAll(async () => {
    dbModule.MOCK_UNITS.length = initialUnitsLen;
    dbModule.MOCK_REPAIRS.length = initialRepairsLen;
    dbModule.MOCK_UNIT_EVENTS.length = initialEventsLen;
    dbModule.MOCK_PURCHASES.length = initialPurchasesLen;
    dbModule.MOCK_PURCHASE_ITEMS.length = initialPurchaseItemsLen;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = initialTxLen;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = initialExpensesLen;
    vi.restoreAllMocks();
    const currentCfg = await settingsModule.readCompanyConfig();
    await settingsModule.writeCompanyConfig({
      ...currentCfg,
      exchangeRateUsdToBob: 11.5,
      exchangeRate1000ClpToBob: 12.0,
      exchangeRatesUpdatedAt: null,
    });
  });

  it("converts USD and CLP (per 1000) with prorated freight and computes replacement cost", () => {
    const usdRes = convertUnitCostToBob({
      amountOriginal: 400,
      currency: "USD",
      exchangeRate: 11.5,
      freightTotalBob: 200,
      quantity: 2,
    });
    expect(usdRes.baseBobPerUnit).toBe(4600);
    expect(usdRes.freightPerUnitBob).toBe(100);
    expect(usdRes.totalBobPerUnitCents).toBe(470000);

    const clpRes = convertUnitCostToBob({
      amountOriginal: 350000,
      currency: "CLP",
      exchangeRate: 12,
      freightTotalBob: 120,
      quantity: 4,
    });
    expect(clpRes.baseBobPerUnit).toBe(4200);
    expect(clpRes.freightPerUnitBob).toBe(30);
    expect(clpRes.totalBobPerUnitCents).toBe(423000);

    const rep = computeReplacementCostCents(
      {
        currencyInfo: {
          currency: "USD",
          originalUnitPrice: 400,
          exchangeRate: 11.5,
          freightTotalBob: 200,
          freightPerUnitBob: 100,
          recordedAt: new Date().toISOString(),
        },
      },
      { usdToBob: 13.0, clp1000ToBob: 12.0 }
    );
    expect(rep?.replacementCents).toBe(530000);
  });

  it("deducts inventory spare part on repair completion without double cash withdrawal and aggregates monthly currency summary", async () => {
    const ctx = createAdminContext();
    const unitsCaller = unitsRouter.createCaller(ctx);
    const repairsCaller = repairsRouter.createCaller(ctx);
    const purchasesCaller = purchasesRouter.createCaller(ctx);
    const settingsCaller = settingsRouter.createCaller(ctx);

    await settingsCaller.updateCompanyConfig({
      exchangeRateUsdToBob: 12.0,
      exchangeRate1000ClpToBob: 12.5,
    });
    const cfg = await settingsCaller.getCompanyConfig();
    expect((cfg as any).exchangeRateUsdToBob).toBe(12.0);
    expect((cfg as any).exchangeRate1000ClpToBob).toBe(12.5);

    // 1. Crear repuesto real en inventario
    const partUnit = await unitsCaller.create({
      code: `PART-SSD-${Date.now()}`,
      type: "accessory",
      brand: "Kingston",
      model: "SSD NVMe 512GB",
      status: "available",
      purchasePrice: 25000, // Bs 250
      salePrice: 38000,
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
    });

    // 2. Crear laptop comprada en USD + flete
    const laptop = await unitsCaller.create({
      code: `FX-LT-${Date.now()}`,
      type: "laptop",
      brand: "Lenovo",
      model: "ThinkPad X1",
      condition: 7,
      status: "in_diagnosis",
      purchasePrice: 470000,
      salePrice: 650000,
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
      specs: {
        currencyInfo: {
          currency: "USD",
          originalUnitPrice: 400,
          exchangeRate: 11.5,
          freightTotalBob: 100,
          freightPerUnitBob: 100,
          recordedAt: new Date().toISOString(),
        },
      },
    });

    // 3. Crear otra laptop comprada en CLP
    await unitsCaller.create({
      code: `FX-CLP-${Date.now()}`,
      type: "laptop",
      brand: "HP",
      model: "EliteBook 840",
      condition: 8,
      status: "in_diagnosis",
      purchasePrice: 360000,
      salePrice: 520000,
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
      specs: {
        currencyInfo: {
          currency: "CLP",
          originalUnitPrice: 300000,
          exchangeRate: 12,
          freightTotalBob: 0,
          freightPerUnitBob: 0,
          recordedAt: new Date().toISOString(),
        },
      },
    });

    // 4. Ingresar laptop a taller y cerrar usando el SSD del inventario + M.O. Bs 100
    const rep = await repairsCaller.create({
      unitId: laptop.unitId,
      notes: "Instalar SSD nuevo",
    });

    const txCountBefore = dbModule.MOCK_FINANCIAL_TRANSACTIONS.length;

    await repairsCaller.update({
      id: rep.repairId,
      status: "completed",
      targetUnitStatus: "available",
      resolutionType: "return_to_inventory",
      laborCost: 10000, // Bs 100 M.O.
      partsCost: 25000, // Bs 250 SSD de stock
      partsUsed: [
        {
          unitId: partUnit.unitId,
          code: partUnit.code,
          name: "Kingston SSD NVMe 512GB",
          costCents: 25000,
          isInventoryPart: true,
        },
      ],
      updatedCondition: 9,
      qualityGrade: "A",
      updatedSalePrice: 680000,
    });

    const consumedPart = dbModule.MOCK_UNITS.find((u: any) => u.id === partUnit.unitId);
    expect(consumedPart.status).toBe("scrapped");
    const partSpecs = JSON.parse(consumedPart.specs);
    expect(partSpecs.consumedInRepairId).toBe(rep.repairId);

    // Verificar que el egreso contable fue solo por la M.O. (10000), no duplicando el SSD (25000)
    const addedExpenses = dbModule.MOCK_OPERATIONAL_EXPENSES.slice(-1)[0];
    expect(addedExpenses.amount).toBe(10000);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS.length).toBeGreaterThanOrEqual(txCountBefore);

    // 5. Verificar resumen mensual por divisa
    const summary = await purchasesCaller.getMonthlyCurrencySummary({ branchId: 1 });
    expect(summary.usdTotal).toBeGreaterThanOrEqual(400);
    expect(summary.clpTotal).toBeGreaterThanOrEqual(300000);
    expect(summary.bobDirectCents).toBeGreaterThanOrEqual(25000);
  });
});
