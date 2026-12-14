import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { dashboardRouter } from "./dashboard";
import { runNightlyReconciliation } from "../scripts/nightly-reconciliation";
import {
  evaluateRepairCostCap,
  resolveUnitGrade,
} from "../../shared/businessRules";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createAdminContext = (): TrpcContext => ({
  user: {
    id: 999,
    openId: "admin-kpi-test",
    username: "admin_kpi",
    email: "admin@test.local",
    name: "Admin KPI",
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

describe("Management Recommendations KPIs, 70% Repair Cap & Commercial Grades", () => {
  const initialUnitsLen = dbModule.MOCK_UNITS.length;
  const initialRepairsLen = dbModule.MOCK_REPAIRS.length;
  const initialSuppliersLen = dbModule.MOCK_SUPPLIERS.length;
  const initialReturnsLen = dbModule.MOCK_RETURNS.length;
  const initialUsersLen = dbModule.MOCK_USERS.length;
  const initialAlertsLen = dbModule.MOCK_RECONCILIATION_ALERTS.length;
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  let originalDemoSnapshot: string | null = null;

  beforeAll(() => {
    if (fs.existsSync(demoFilePath)) {
      originalDemoSnapshot = fs.readFileSync(demoFilePath, "utf8");
    }
  });

  beforeEach(() => {
    vi.spyOn(dbModule, "syncMocksToDisk").mockImplementation(() => {});
  });

  afterAll(() => {
    dbModule.MOCK_UNITS.length = initialUnitsLen;
    dbModule.MOCK_REPAIRS.length = initialRepairsLen;
    dbModule.MOCK_SUPPLIERS.length = initialSuppliersLen;
    dbModule.MOCK_RETURNS.length = initialReturnsLen;
    dbModule.MOCK_USERS.length = initialUsersLen;
    dbModule.MOCK_RECONCILIATION_ALERTS.length = initialAlertsLen;
    vi.restoreAllMocks();
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf8");
    }
  });

  it("evaluates the 70% integrated repair cost cap and recommends max workshop spend", () => {
    const ok = evaluateRepairCostCap({
      purchasePriceCents: 200000, // Bs 2000
      currentRepairCostCents: 50000, // Bs 500 -> 2500 / 4000 = 62.5%
      salePriceCents: 400000,
    });
    expect(ok.exceedsCap70).toBe(false);
    expect(ok.exceeds100).toBe(false);
    expect(ok.ratioPct).toBeCloseTo(62.5, 1);
    expect(ok.recommendedMaxRepairCents).toBe(80000); // 70% of 4000 = 2800 - 2000 = 800

    const warn = evaluateRepairCostCap({
      purchasePriceCents: 200000,
      currentRepairCostCents: 120000, // 3200 / 4000 = 80%
      salePriceCents: 400000,
    });
    expect(warn.exceedsCap70).toBe(true);
    expect(warn.exceeds100).toBe(false);
    expect(warn.ratioPct).toBeCloseTo(80, 1);

    const loss = evaluateRepairCostCap({
      purchasePriceCents: 300000,
      currentRepairCostCents: 150000, // 4500 / 4000 = 112.5%
      salePriceCents: 400000,
    });
    expect(loss.exceedsCap70).toBe(true);
    expect(loss.exceeds100).toBe(true);
    expect(loss.ratioPct).toBeCloseTo(112.5, 1);
  });

  it("resolves commercial grades A/B/C from explicit qualityGrade or condition fallback", () => {
    expect(resolveUnitGrade({ specs: { qualityGrade: "A" }, condition: 6 }).grade).toBe("A");
    expect(resolveUnitGrade({ specs: JSON.stringify({ qualityGrade: "c" }), condition: 9 }).grade).toBe("C");
    expect(resolveUnitGrade({ condition: 9 }).grade).toBe("A");
    expect(resolveUnitGrade({ condition: 8 }).grade).toBe("B");
    expect(resolveUnitGrade({ condition: 5 }).grade).toBe("C");
  });

  it("computes lead time, grade distribution, supplier/technician quality & 70% cap in getBusinessDashboard and nightly reconciliation", async () => {
    const now = Date.now();
    const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);

    const supId = 8801;
    const techId = 8802;
    const unitCapId = 88001;
    const unitOldAvailId = 88002;
    const unitGradeCId = 88003;

    dbModule.MOCK_SUPPLIERS.push({
      id: supId,
      name: "Proveedor Test Santiago",
    });

    dbModule.MOCK_USERS.push({
      id: techId,
      name: "Técnico Prueba",
      role: "technician",
    });

    // 1. Unit in_repair for 10 days, repair cap > 70%
    dbModule.MOCK_UNITS.push({
      id: unitCapId,
      code: "TEST-CAP-70",
      brand: "Lenovo",
      model: "ThinkPad T14",
      status: "in_repair",
      branchId: 1,
      supplierId: supId,
      purchasePrice: 200000, // Bs 2000
      refurbishmentCost: 120000, // Bs 1200
      salePrice: 400000, // Bs 4000 -> 80%
      condition: 8,
      specs: { qualityGrade: "B" },
      createdAt: daysAgo(12),
      updatedAt: daysAgo(10),
    });

    // 2. Unit available for 40 days, Grade A
    dbModule.MOCK_UNITS.push({
      id: unitOldAvailId,
      code: "TEST-OLD-40",
      brand: "Dell",
      model: "Latitude 5420",
      status: "available",
      branchId: 1,
      supplierId: supId,
      purchasePrice: 180000,
      salePrice: 300000,
      condition: 9,
      specs: {},
      createdAt: daysAgo(40),
      updatedAt: daysAgo(40),
    });

    // 3. Unit available Grade C
    dbModule.MOCK_UNITS.push({
      id: unitGradeCId,
      code: "TEST-GRADE-C",
      brand: "HP",
      model: "ProBook 440",
      status: "available",
      branchId: 1,
      supplierId: supId,
      purchasePrice: 120000,
      salePrice: 200000,
      condition: 5,
      specs: {},
      createdAt: daysAgo(5),
      updatedAt: daysAgo(5),
    });

    // 3 repairs on unitCapId assigned to techId -> 2 completed (1 reentry), 1 active
    dbModule.MOCK_REPAIRS.push(
      {
        id: 88101,
        unitId: unitCapId,
        technicianId: techId,
        status: "completed",
        laborCost: 20000,
        partsCost: 20000,
        startDate: daysAgo(15),
        endDate: daysAgo(12),
        createdAt: daysAgo(15),
      },
      {
        id: 88102,
        unitId: unitCapId,
        technicianId: techId,
        status: "completed",
        laborCost: 20000,
        partsCost: 20000,
        startDate: daysAgo(11),
        endDate: daysAgo(9),
        createdAt: daysAgo(11),
      },
      {
        id: 88103,
        unitId: unitCapId,
        technicianId: techId,
        status: "in_progress",
        laborCost: 20000,
        partsCost: 20000,
        startDate: daysAgo(9),
        createdAt: daysAgo(9),
      }
    );

    // 1 return on unitOldAvailId (linked to supplier)
    dbModule.MOCK_RETURNS.push({
      id: 88201,
      unitId: unitOldAvailId,
      status: "approved",
      createdAt: daysAgo(2),
    });

    const caller = dashboardRouter.createCaller(createAdminContext());
    const dash: any = await caller.getBusinessDashboard({ rangePreset: "month" });

    expect(dash.managementInsights).toBeDefined();
    expect(dash.managementInsights.leadTime.inRepair.count).toBeGreaterThanOrEqual(1);
    expect(dash.managementInsights.leadTime.inRepair.over7DaysCount).toBeGreaterThanOrEqual(1);
    expect(dash.managementInsights.leadTime.availableOver30Count).toBeGreaterThanOrEqual(1);

    const capAlert = dash.managementInsights.repairCostCapAlerts.find(
      (a: any) => a.unitId === unitCapId
    );
    expect(capAlert).toBeDefined();
    expect(capAlert.ratioPct).toBeCloseTo(80, 1);

    const gradeA = dash.managementInsights.gradeDistribution.find((g: any) => g.grade === "A");
    const gradeC = dash.managementInsights.gradeDistribution.find((g: any) => g.grade === "C");
    expect(gradeA.count).toBeGreaterThanOrEqual(1);
    expect(gradeC.count).toBeGreaterThanOrEqual(1);

    const supMetric = dash.managementInsights.supplierQuality.find(
      (s: any) => s.supplierId === supId
    );
    expect(supMetric).toBeDefined();
    expect(supMetric.totalUnits).toBe(3);
    expect(supMetric.repairedUnits).toBe(1);
    expect(supMetric.returnedUnits).toBe(1);

    const techMetric = dash.managementInsights.technicianQuality.find(
      (t: any) => t.technicianId === techId
    );
    expect(techMetric).toBeDefined();
    expect(techMetric.completedRepairs).toBe(2);
    expect(techMetric.activeRepairs).toBe(1);
    expect(techMetric.reentryCount).toBe(1); // 1 completed re-entry repair

    // Nightly reconciliation should create a repair_cost_cap alert for TEST-CAP-70
    const reconRes = await runNightlyReconciliation();
    expect(reconRes.errors).toEqual([]);
    const createdCapAlert = dbModule.MOCK_RECONCILIATION_ALERTS.find(
      (a: any) => a.type === "repair_cost_cap" && a.entityId === unitCapId
    );
    expect(createdCapAlert).toBeDefined();
    expect(createdCapAlert.severity).toBe("medium");
  });
});
