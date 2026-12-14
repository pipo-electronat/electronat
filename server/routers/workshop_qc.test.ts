import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { unitsRouter } from "./units";
import { repairsRouter } from "./repairs";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createContextForRole = (role: "admin" | "technician", id = 999): TrpcContext => ({
  user: {
    id,
    openId: `${role}-test`,
    username: `${role}_test`,
    email: `${role}@test.local`,
    name: `Test ${role}`,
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
  branchId: 1,
});

describe("Workshop QC, Grades, Reserved & Scrapped States (Option 2)", () => {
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

  afterAll(() => {
    dbModule.MOCK_UNITS.length = initialUnitsLen;
    dbModule.MOCK_REPAIRS.length = initialRepairsLen;
    dbModule.MOCK_UNIT_EVENTS.length = initialEventsLen;
    dbModule.MOCK_PURCHASES.length = initialPurchasesLen;
    dbModule.MOCK_PURCHASE_ITEMS.length = initialPurchaseItemsLen;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = initialTxLen;
    dbModule.MOCK_OPERATIONAL_EXPENSES.length = initialExpensesLen;
    vi.restoreAllMocks();
  });

  it("applies exit quality control, grade A/B/C, refurbishment cost, and price update on repair completion", async () => {
    const adminCtx = createContextForRole("admin", 999);
    const unitsCaller = unitsRouter.createCaller(adminCtx);
    const repairsCaller = repairsRouter.createCaller(adminCtx);

    const code = `TEST-QC-${Date.now()}`;
    const created = await unitsCaller.create({
      code,
      type: "laptop",
      brand: "Lenovo",
      model: "ThinkPad T14",
      condition: 5,
      batteryHealth: "70",
      damageChecklist: { screen: true, keyboard: true, cosmetic: true },
      status: "in_diagnosis",
      purchasePrice: 150000, // Bs 1500
      salePrice: 200000, // Bs 2000
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
    });

    const rep = await repairsCaller.create({
      unitId: created.unitId,
      notes: "Cambio pantalla y teclado",
      laborCost: 10000,
      partsCost: 40000,
    });

    const res = await repairsCaller.update({
      id: rep.repairId,
      status: "completed",
      targetUnitStatus: "available",
      resolutionType: "return_to_inventory",
      laborCost: 10000,
      partsCost: 40000,
      updatedCondition: 9,
      qualityGrade: "A",
      updatedBatteryHealth: "90",
      updatedDamageChecklist: { screen: false, keyboard: false, cosmetic: true },
      updatedDamageNotes: "Pantalla y teclado nuevos, leve marca en tapa",
      updatedSalePrice: 280000,
    });

    expect(res.success).toBe(true);

    const updatedUnit = dbModule.MOCK_UNITS.find((u: any) => u.id === created.unitId);
    expect(updatedUnit.status).toBe("available");
    expect(updatedUnit.condition).toBe(9);
    expect(updatedUnit.batteryHealth).toBe("90");
    expect(updatedUnit.salePrice).toBe(280000);
    const parsedSpecs = JSON.parse(updatedUnit.specs);
    expect(parsedSpecs.qualityGrade).toBe("A");
    expect(parsedSpecs.refurbishmentCost).toBe(50000);
    const parsedChecklist = JSON.parse(updatedUnit.damageChecklist);
    expect(parsedChecklist.screen).toBe(false);
    expect(parsedChecklist.cosmetic).toBe(true);
  });

  it("prevents technician role from modifying salePrice during QC completion", async () => {
    const adminCaller = unitsRouter.createCaller(createContextForRole("admin", 999));
    const techCtx = createContextForRole("technician", 777);
    const techRepairs = repairsRouter.createCaller(techCtx);

    const created = await adminCaller.create({
      code: `TEST-TECH-${Date.now()}`,
      type: "laptop",
      brand: "Dell",
      model: "Latitude 5420",
      condition: 6,
      status: "in_diagnosis",
      purchasePrice: 180000,
      salePrice: 260000,
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
    });

    const rep = await techRepairs.create({
      unitId: created.unitId,
      notes: "Mantenimiento",
    });

    await techRepairs.update({
      id: rep.repairId,
      status: "completed",
      targetUnitStatus: "available",
      resolutionType: "return_to_inventory",
      updatedCondition: 8,
      qualityGrade: "B",
      updatedSalePrice: 100, // Debe ignorarse para técnico
    });

    const unit = dbModule.MOCK_UNITS.find((u: any) => u.id === created.unitId);
    expect(unit.status).toBe("available");
    expect(unit.condition).toBe(8);
    expect(unit.salePrice).toBe(260000);
  });

  it("supports reserved status and scrap_unit with harvested reusable parts", async () => {
    const adminCtx = createContextForRole("admin", 999);
    const unitsCaller = unitsRouter.createCaller(adminCtx);
    const repairsCaller = repairsRouter.createCaller(adminCtx);

    const created = await unitsCaller.create({
      code: `TEST-SCRAP-${Date.now()}`,
      type: "laptop",
      brand: "HP",
      model: "ProBook 450",
      condition: 4,
      status: "available",
      purchasePrice: 100000,
      salePrice: 150000,
      quantity: 1,
      paymentMethod: "cash",
      branchId: 1,
    });

    // Probar estado reserved
    await unitsCaller.changeStatus({
      unitId: created.unitId,
      toStatus: "reserved",
      notes: "Seña recibida Bs 200",
    });
    let unit = dbModule.MOCK_UNITS.find((u: any) => u.id === created.unitId);
    expect(unit.status).toBe("reserved");

    // Ingresar a taller y dar de baja con despiece
    const rep = await repairsCaller.create({
      unitId: created.unitId,
      notes: "Falla en placa",
    });

    const scrapRes = await repairsCaller.update({
      id: rep.repairId,
      status: "completed",
      targetUnitStatus: "scrapped",
      resolutionType: "scrap_unit",
      scrapReason: "Placa madre irreparable por corto",
      harvestedParts: [
        {
          name: "Memoria RAM 8GB",
          type: "accessory",
          estimatedValue: 15000,
          salePrice: 22000,
        },
        {
          name: "Cargador HP 65W",
          type: "charger",
          estimatedValue: 8000,
          salePrice: 14000,
        },
      ],
    });

    expect(scrapRes.success).toBe(true);
    expect(scrapRes.harvestedParts?.length).toBe(2);

    unit = dbModule.MOCK_UNITS.find((u: any) => u.id === created.unitId);
    expect(unit.status).toBe("scrapped");

    const ramPart = dbModule.MOCK_UNITS.find((u: any) => u.id === scrapRes.harvestedParts![0].id);
    expect(ramPart.status).toBe("available");
    expect(ramPart.type).toBe("accessory");
    expect(ramPart.salePrice).toBe(22000);
    expect(JSON.parse(ramPart.specs).donorUnitId).toBe(created.unitId);
  });
});
