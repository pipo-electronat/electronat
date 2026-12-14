import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { parse as parseCookieHeader } from "cookie";
import { z } from "zod";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { generateCSRFToken } from "./_core/csrf";
import { createRateLimiter, getClientIp, sanitizeUserForClient } from "./_core/security";
import { ordersRouter } from "./routers/orders";
import { inventoryRouter } from "./routers/inventory";
import { trackingRouter } from "./routers/tracking";
import { customersRouter } from "./routers/customers";
import { statsRouter } from "./routers/stats";
import { usersRouter } from "./routers/users";
import { suppliersRouter } from "./routers/suppliers";
import { purchasesRouter } from "./routers/purchases";
import { financeRouter } from "./routers/finance";
import { salesRouter } from "./routers/sales";
import { auditRouter } from "./routers/audit";
import { reportsRouter } from "./routers/reports";
import { expensesRouter } from "./routers/expenses";
import { quotationsRouter } from "./routers/quotations";
import { branchesRouter } from "./routers/branches";
import { creditRouter } from "./routers/credit";
import { unitsRouter } from "./routers/units";
import { repairsRouter } from "./routers/repairs";
import { warrantiesRouter } from "./routers/warranties";
import { returnsRouter } from "./routers/returns";
import { codesRouter } from "./routers/codes";
import { dashboardRouter } from "./routers/dashboard";
import { analyticsRouter } from "./routers/analytics";
import { reportsExcelRouter } from "./routers/reports";
import { settingsRouter } from "./routers/settings";
import { employeesRouter } from "./routers/employees";
import { transfersRouter } from "./routers/transfers";
import { deviceCatalogsRouter } from "./routers/deviceCatalogs";
import { adminMigrationRouter } from "./routers/admin-migration";
import { sellerCashRouter } from "./routers/sellerCash";
import { adminMigrationSellerCashRouter } from "./routers/admin-migration-seller-cash";
import { kpisRouter } from "./routers/kpis";
import { profitabilityRouter } from "./routers/profitability";
import { reconciliationRouter } from "./routers/reconciliation";
import { cashflowRouter } from "./routers/cashflow";
import { notificationsRouter } from "./routers/notifications";
import { alertsRouter } from "./routers/alerts";
import { storeRouter } from "./routers/store";
import { authenticateUser, createSession, deleteSession, SESSION_DURATION_MS } from "./auth";

const authLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyPrefix: "auth_login",
});

const verifyAdminLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: "auth_verify_admin",
});

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => sanitizeUserForClient(opts.ctx.user)),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      try {
        const cookieHeader = ctx.req.headers?.cookie;
        const cookiesMap = cookieHeader ? parseCookieHeader(cookieHeader) : {};
        const sid = (ctx.req as any)?.cookies?.[COOKIE_NAME] || cookiesMap[COOKIE_NAME];
        if (sid) {
          await deleteSession(sid);
        }
      } catch {
        // continuar limpieza de cookie incluso si falla la sesión remota
      }
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
    loginTraditional: publicProcedure
      .input(
        z.object({
          username: z.string().min(1, "Usuario requerido"),
          password: z.string().min(1, "Contraseña requerida"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const ip = getClientIp(ctx.req);
        const limitCheck = authLoginLimiter.consume(`${ip}:${input.username.toLowerCase()}`);
        if (!limitCheck.allowed) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: `Demasiados intentos de inicio de sesión. Intenta nuevamente en ${Math.ceil(limitCheck.retryAfterSec / 60)} minuto(s).`,
          });
        }

        const user = await authenticateUser(input.username, input.password);

        if (!user) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Usuario o contraseña incorrectos",
          });
        }

        const sessionId = await createSession(user.id);
        const cookieOptions = getSessionCookieOptions(ctx.req);

        ctx.res.cookie(COOKIE_NAME, sessionId, {
          ...cookieOptions,
          maxAge: SESSION_DURATION_MS,
        });
        if (typeof ctx.res.setHeader === "function") {
          ctx.res.setHeader("X-CSRF-Token", generateCSRFToken(sessionId));
        }

        return {
          success: true,
          user: {
            id: user.id,
            username: user.username,
            name: user.name,
            role: user.role,
          },
        };
      }),

    verifyAdminCredentials: protectedProcedure
      .input(
        z.object({
          username: z.string().min(1),
          password: z.string().min(1),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const ip = getClientIp(ctx.req);
        const limitCheck = verifyAdminLimiter.consume(`${ip}:${ctx.user.id}`);
        if (!limitCheck.allowed) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Demasiados intentos de autorización. Espera unos minutos.",
          });
        }

        const user = await authenticateUser(input.username, input.password);

        if (!user) {
          return {
            valid: false,
            message: "Usuario o contraseña incorrectos",
          };
        }

        if (user.role !== "admin") {
          return {
            valid: false,
            message: "Solo los administradores pueden autorizar esta acción",
          };
        }

        return {
          valid: true,
          message: "Credenciales válidas",
          user: {
            id: user.id,
            username: user.username,
            name: user.name,
            role: user.role,
          },
        };
      }),
  }),

  orders: ordersRouter,
  inventory: inventoryRouter,
  tracking: trackingRouter,
  customers: customersRouter,
  stats: statsRouter,
  users: usersRouter,
  suppliers: suppliersRouter,
  purchases: purchasesRouter,
  finance: financeRouter,
  expenses: expensesRouter,
  sales: salesRouter,
  quotations: quotationsRouter,
  audit: auditRouter,
  reports: reportsRouter,
  branches: branchesRouter,
  credit: creditRouter,
  units: unitsRouter,
  repairs: repairsRouter,
  warranties: warrantiesRouter,
  returns: returnsRouter,
  codes: codesRouter,
  dashboard: dashboardRouter,
  analytics: analyticsRouter,
  reportsExcel: reportsExcelRouter,
  settings: settingsRouter,
  employees: employeesRouter,
  transfers: transfersRouter,
  deviceCatalogs: deviceCatalogsRouter,
  adminMigration: adminMigrationRouter,
  sellerCash: sellerCashRouter,
  adminMigrationSellerCash: adminMigrationSellerCashRouter,
  kpis: kpisRouter,
  profitability: profitabilityRouter,
  reconciliation: reconciliationRouter,
  cashflow: cashflowRouter,
  notifications: notificationsRouter,
  alerts: alertsRouter,
  store: storeRouter,
});

export type AppRouter = typeof appRouter;
