import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { appRouter } from "../routers";
import { authenticateUser, hashPassword } from "../auth";
import { generateCSRFToken, verifyCSRFToken, validateCSRF } from "../_core/csrf";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

function makeContext(opts: {
  role?: "admin" | "seller" | "cashier" | "technician" | "user" | null;
  userId?: number;
  specialPermissions?: Record<string, boolean>;
  passwordHash?: string;
}): TrpcContext {
  if (!opts.role) {
    return {
      user: null,
      req: { protocol: "http", headers: {} } as any,
      res: { clearCookie: () => {}, cookie: () => {}, setHeader: () => {} } as any,
      branchId: 1,
    };
  }
  return {
    user: {
      id: opts.userId ?? 50,
      openId: `sec-${opts.role}`,
      username: `sec_${opts.role}`,
      email: `${opts.role}@test.local`,
      name: `Sec ${opts.role}`,
      loginMethod: "traditional",
      role: opts.role,
      status: "active",
      allowedModules: "[]",
      specialPermissions: JSON.stringify(opts.specialPermissions ?? {}),
      assignedBranchIds: '["all"]',
      passwordHash: opts.passwordHash ?? "$2b$10$secretHashShouldNeverLeak",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as any,
    req: { protocol: "https", headers: {} } as any,
    res: { clearCookie: () => {}, cookie: () => {}, setHeader: () => {} } as any,
    branchId: 1,
  };
}

describe("Production Security Hardening Verification", () => {
  let savedMockUsers: any[] = [];

  beforeAll(() => {
    savedMockUsers = [...dbModule.MOCK_USERS];
  });

  afterAll(() => {
    dbModule.MOCK_USERS.length = 0;
    dbModule.MOCK_USERS.push(...savedMockUsers);
  });

  beforeEach(() => {
    dbModule.MOCK_USERS.length = 0;
  });

  it("1. Bloquea registro público (users.register) y gestión de usuarios para anónimos y no-admin", async () => {
    const anonCaller = appRouter.createCaller(makeContext({ role: null }));
    const sellerCaller = appRouter.createCaller(makeContext({ role: "seller", userId: 2 }));

    await expect(
      anonCaller.users.register({
        username: "hacker",
        password: "Password123!",
        name: "Attacker",
        role: "admin",
      })
    ).rejects.toThrow();

    await expect(
      sellerCaller.users.register({
        username: "hacker2",
        password: "Password123!",
        name: "Attacker 2",
        role: "admin",
      })
    ).rejects.toThrow();

    await expect(
      sellerCaller.users.update({ id: 2, role: "admin" })
    ).rejects.toThrow();

    await expect(sellerCaller.users.list()).rejects.toThrow();
  });

  it("2. Rechaza contraseñas maestras backdoor (admin123, usuario, MPShop2026Admin!) cuando admin tiene hash real", async () => {
    const realHash = await hashPassword("MiClaveSuperSegura#2026");
    dbModule.MOCK_USERS.push({
      id: 1,
      username: "admin",
      passwordHash: realHash,
      role: "admin",
      status: "active",
      name: "Admin Real",
    });

    expect(await authenticateUser("admin", "admin123")).toBeNull();
    expect(await authenticateUser("admin", "usuario")).toBeNull();
    expect(await authenticateUser("admin", "MPShop2026Admin!")).toBeNull();

    const valid = await authenticateUser("admin", "MiClaveSuperSegura#2026");
    expect(valid?.username).toBe("admin");
  });

  it("3. auth.me jamás expone passwordHash al cliente", async () => {
    const caller = appRouter.createCaller(
      makeContext({ role: "admin", passwordHash: "$2b$10$MUST_BE_STRIPPED" })
    );
    const me = await caller.auth.me();
    expect(me).not.toBeNull();
    expect((me as any).passwordHash).toBeUndefined();
    expect(me?.username).toBe("sec_admin");
  });

  it("4. Bloquea reportes financieros, P&L, KPIs y auditoría para vendedores sin permiso, permitiendo admin y cajero autorizado", async () => {
    const sellerCaller = appRouter.createCaller(makeContext({ role: "seller", userId: 10 }));
    const cashierWithAccess = appRouter.createCaller(
      makeContext({
        role: "cashier",
        userId: 11,
        specialPermissions: { canViewFinancialReports: true },
      })
    );
    const adminCaller = appRouter.createCaller(makeContext({ role: "admin", userId: 1 }));

    await expect(
      sellerCaller.profitability.getCompleteProfitability({
        startDate: "2026-12-01",
        endDate: "2026-12-31",
      })
    ).rejects.toThrow();

    await expect(sellerCaller.dashboard.getKPIs()).rejects.toThrow();
    await expect(sellerCaller.kpis.getSummary()).rejects.toThrow();
    await expect(sellerCaller.stats.getProfitability()).rejects.toThrow();
    await expect(sellerCaller.audit.list()).rejects.toThrow();

    const cashierKpis = await cashierWithAccess.dashboard.getKPIs();
    expect(cashierKpis).toBeDefined();

    const adminAudit = await adminCaller.audit.list();
    expect(Array.isArray(adminAudit)).toBe(true);
  });

  it("5. CSRF vincula el token al sessionId real y rechaza falsificación por header x-session-id", () => {
    const tokenA = generateCSRFToken("session-AAA");
    const tokenB = generateCSRFToken("session-BBB");

    expect(tokenA).not.toBe(tokenB);
    expect(verifyCSRFToken(tokenA, "session-AAA")).toBe(true);
    expect(verifyCSRFToken(tokenA, "session-BBB")).toBe(false);

    // Simular petición POST sin cookie real (solo header x-session-id) -> debe devolver 401
    let statusCode = 200;
    const req: any = {
      method: "POST",
      path: "/api/trpc/units.create",
      headers: {
        "x-session-id": "session-AAA",
        "x-csrf-token": tokenA,
      },
      cookies: {},
      query: {},
      body: {},
    };
    const res: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    };
    let nextCalled = false;
    validateCSRF(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(401);
  });
});
