import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { unitsRouter } from "./units";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createAdminContext = (branchId = 1): TrpcContext => ({
  user: {
    id: 1,
    openId: "admin-batch-test",
    username: "admin_batch",
    email: "admin@test.local",
    name: "Admin Batch",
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
  req: { protocol: "http", headers: {} } as any,
  res: {} as any,
  branchId,
});

describe("Bulk Heterogeneous Batch Unit Registration (units.createBatch)", () => {
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  let originalDemoSnapshot: string | null = null;

  beforeAll(() => {
    originalDemoSnapshot = fs.existsSync(demoFilePath) ? fs.readFileSync(demoFilePath, "utf-8") : null;
  });

  beforeEach(() => {
    dbModule.MOCK_UNITS.length = 0;
    dbModule.MOCK_UNIT_EVENTS.length = 0;
    dbModule.MOCK_PURCHASES.length = 0;
    dbModule.MOCK_PURCHASE_ITEMS.length = 0;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = 0;
    dbModule.MOCK_ACCOUNTS_PAYABLE.length = 0;
  });

  afterAll(() => {
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf-8");
    }
  });

  it("1. Registra múltiples laptops y accesorios distintos en USD con flete prorrateado y códigos automáticos", async () => {
    const caller = unitsRouter.createCaller(createAdminContext(1));

    const res = await caller.createBatch({
      branchId: 1,
      paymentMethod: "credit",
      purchaseCurrency: "USD",
      exchangeRate: 10,
      freightTotalBob: 200, // 200 Bs / 4 unidades totales = +50 Bs por unidad
      defaultStatus: "available",
      items: [
        {
          type: "laptop",
          brand: "Lenovo",
          model: "ThinkPad T490",
          cpu: "Core i5-8365U",
          ram: "16GB",
          storage: "256GB NVMe",
          condition: 9,
          batteryHealth: "90",
          unitCostOriginal: 200, // 200 USD * 10 = 2000 Bs + 50 Bs flete = 2050 Bs (205000 cts)
          salePriceBob: 3100,
          quantity: 1,
          usageTags: ["office", "study"],
          showInStore: true,
        },
        {
          type: "laptop",
          brand: "Asus",
          model: "ROG Strix G15",
          cpu: "Ryzen 7 6800H",
          ram: "16GB",
          storage: "1TB NVMe",
          gpu: "RTX 3060",
          condition: 9,
          batteryHealth: "100",
          unitCostOriginal: 500, // 500 * 10 = 5000 Bs + 50 Bs = 5050 Bs (505000 cts)
          salePriceBob: 7200,
          quantity: 1,
          usageTags: ["gaming", "design"],
          showInStore: true,
        },
        {
          type: "accessory",
          brand: "Logitech",
          model: "Mouse MX",
          condition: 10,
          batteryHealth: "n_a",
          unitCostOriginal: 20, // 20 * 10 = 200 + 50 = 250 Bs * 2 = 500 Bs
          salePriceBob: 450,
          quantity: 2, // 2 unidades fungibles comparten código ACC-0001
          showInStore: true,
        },
      ],
    });

    expect(res.success).toBe(true);
    expect(res.count).toBe(4);
    expect(res.items.map((i) => i.code)).toEqual([
      "LT-0001",
      "LT-0002",
      "ACC-0001",
      "ACC-0001",
    ]);

    expect(dbModule.MOCK_UNITS).toHaveLength(4);
    expect(dbModule.MOCK_UNITS[0].purchasePrice).toBe(205000);
    expect(dbModule.MOCK_UNITS[1].purchasePrice).toBe(505000);
    expect(dbModule.MOCK_UNITS[2].purchasePrice).toBe(25000);

    const parsedSpecs0 = JSON.parse(dbModule.MOCK_UNITS[0].specs);
    expect(parsedSpecs0.storeUsageTags).toEqual(["office", "study"]);
    expect(parsedSpecs0.currencyInfo.currency).toBe("USD");
    expect(parsedSpecs0.currencyInfo.freightPerUnitBob).toBe(50);

    // 1 sola compra consolidada y 1 cuenta por pagar FX
    expect(dbModule.MOCK_PURCHASES).toHaveLength(1);
    expect(dbModule.MOCK_PURCHASES[0].totalAmount).toBe(205000 + 505000 + 50000);
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE).toHaveLength(1);
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE[0].originalCurrency).toBe("USD");
    expect(dbModule.MOCK_ACCOUNTS_PAYABLE[0].originalTotalAmount).toBe(740);
  });

  it("2. Rechaza códigos duplicados y exige costo de compra para laptops", async () => {
    const caller = unitsRouter.createCaller(createAdminContext(1));

    await expect(
      caller.createBatch({
        branchId: 1,
        paymentMethod: "cash",
        purchaseCurrency: "BOB",
        exchangeRate: 1,
        items: [
          {
            type: "laptop",
            brand: "Dell",
            model: "Latitude 5420",
            unitCostOriginal: 0,
            quantity: 1,
          },
        ],
      })
    ).rejects.toThrow(/costo de compra/i);

    await expect(
      caller.createBatch({
        branchId: 1,
        paymentMethod: "credit",
        purchaseCurrency: "BOB",
        exchangeRate: 1,
        items: [
          { code: "DUP-1", type: "laptop", brand: "HP", model: "ProBook", unitCostOriginal: 1500, quantity: 1 },
          { code: "DUP-1", type: "laptop", brand: "HP", model: "EliteBook", unitCostOriginal: 1800, quantity: 1 },
        ],
      })
    ).rejects.toThrow(/ya está en uso o repetido/i);
  });

  it("3. Registra egreso en caja para lote en efectivo y no sobrescribe el total del lote al editar/aprobar QC de una unidad", async () => {
    const caller = unitsRouter.createCaller(createAdminContext(1));

    const batchRes = await caller.createBatch({
      branchId: 1,
      paymentMethod: "cash",
      purchaseCurrency: "BOB",
      exchangeRate: 1,
      items: [
        { type: "laptop", brand: "Lenovo", model: "ThinkPad T490", unitCostOriginal: 2100, salePriceBob: 3100, quantity: 1 },
        { type: "laptop", brand: "Asus", model: "ROG Strix G15", unitCostOriginal: 5600, salePriceBob: 7500, quantity: 1 },
        { type: "laptop", brand: "Dell", model: "Latitude 5420", unitCostOriginal: 2080, salePriceBob: 3000, quantity: 1 },
      ],
    });

    expect(batchRes.count).toBe(3);
    const expectedTotalCents = (2100 + 5600 + 2080) * 100; // 978,000 cts (9,780 Bs)
    expect(dbModule.MOCK_PURCHASES).toHaveLength(1);
    expect(dbModule.MOCK_PURCHASES[0].totalAmount).toBe(expectedTotalCents);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS).toHaveLength(1);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS[0].type).toBe("expense");
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS[0].category).toBe("purchase");
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS[0].amount).toBe(expectedTotalCents);

    // Simular aprobación QC / edición en Asus ROG Strix G15 sin cambiar su costo
    const asusUnit = dbModule.MOCK_UNITS.find((u: any) => u.model === "ROG Strix G15");
    expect(asusUnit).toBeDefined();

    await caller.update({
      id: asusUnit.id,
      status: "available",
      condition: 9,
      salePrice: 780000,
    });

    // El total de la compra y el descuento de caja deben mantenerse intactos en 9,780.00 Bs
    expect(dbModule.MOCK_PURCHASES[0].totalAmount).toBe(expectedTotalCents);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS[0].amount).toBe(expectedTotalCents);

    // Si realmente se edita el costo de una unidad del lote (+400 Bs en ThinkPad T490), recalcula todo el lote
    const lenovoUnit = dbModule.MOCK_UNITS.find((u: any) => u.model === "ThinkPad T490");
    await caller.update({
      id: lenovoUnit.id,
      purchasePrice: 250000,
    });

    const recomputedTotalCents = (2500 + 5600 + 2080) * 100; // 1,018,000 cts (10,180 Bs)
    expect(dbModule.MOCK_PURCHASES[0].totalAmount).toBe(recomputedTotalCents);
    expect(dbModule.MOCK_FINANCIAL_TRANSACTIONS[0].amount).toBe(recomputedTotalCents);

    // Verificar detalle de compra muestra nombre y código real de las unidades
    const items = await dbModule.getPurchaseItems(dbModule.MOCK_PURCHASES[0].id);
    expect(items).toHaveLength(3);
    expect(items[0].productName).toBe("Lenovo ThinkPad T490");
    expect(items[0].productCode).toBe("LT-0001");
  });
});
