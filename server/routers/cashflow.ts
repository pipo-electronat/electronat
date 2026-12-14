/**
 * 🟡 MEDIO #3: Flujo de caja proyectado (Cash Flow Forecast)
 *
 * Proyecta ingresos y egresos esperados para los próximos 30/60/90 días partiendo del
 * saldo real actual de las cajas (efectivo + QR + transferencia), soportando tanto MySQL como Modo Demo:
 *   - CXC pendientes de cobro filtradas por sucursal
 *   - CXP pendientes de pago filtradas por sucursal
 *   - Gastos operacionales pendientes
 *   - Promedio histórico de ventas (últimos 30 días, días hábiles)
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  getDb,
  MOCK_ACCOUNTS_RECEIVABLE,
  MOCK_ACCOUNTS_PAYABLE,
  MOCK_OPERATIONAL_EXPENSES,
  MOCK_SALES,
  MOCK_CUSTOMERS,
  MOCK_SUPPLIERS,
  MOCK_PURCHASES,
  MOCK_FINANCIAL_TRANSACTIONS,
  MOCK_CASH_OPENINGS,
  MOCK_CASH_CLOSURES,
  MOCK_USERS,
} from "../db";
import {
  accountsReceivable,
  accountsPayable,
  operationalExpenses,
  sales,
  purchases,
  customers,
  suppliers,
  financialTransactions,
  cashOpenings,
  cashClosures,
  users,
} from "../../drizzle/schema";
import { eq, and, sql, gte, lte, ne } from "drizzle-orm";
import { getLocalDateKey } from "../_core/date_utils";
import { computeAllMethodsBalances } from "../lib/cashBalances";

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function toBoliviaDateStr(d: Date): string {
  return getLocalDateKey(d) || d.toISOString().split("T")[0];
}

/** Agrupa items por semana (ISO week YYYY-Www) */
function weekKey(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  const jan1 = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

function resolveTargetBranchId(inputBranchId: number | undefined, ctxBranchId: number | undefined): number | undefined {
  if (inputBranchId !== undefined) {
    return inputBranchId > 0 ? inputBranchId : undefined;
  }
  if (ctxBranchId && ctxBranchId > 0) return ctxBranchId;
  return undefined;
}

export const cashflowRouter = router({
  /**
   * Obtener el flujo de caja proyectado para los próximos días.
   */
  getForecast: protectedProcedure
    .input(
      z.object({
        horizonDays: z.enum(["30", "60", "90"]).default("30"),
        branchId: z.number().optional(),
        includeHistoricalAverage: z.boolean().default(true),
      })
    )
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();

      const bid = resolveTargetBranchId(input.branchId, ctx.branchId);
      const horizon = parseInt(input.horizonDays, 10);
      const today = new Date();
      const todayStr = toBoliviaDateStr(today);
      const endDate = addDays(today, horizon);
      const endStr = toBoliviaDateStr(endDate);

      try {
        let openingBalance = 0;
        let cxcRows: any[] = [];
        let cxpRows: any[] = [];
        let opRows: any[] = [];
        let avgDailySales = 0;

        if (!db) {
          // ── MODO DEMO: saldo inicial real desde balances de caja + CXC/CXP/Gastos por sucursal ──
          const txFiltered = (MOCK_FINANCIAL_TRANSACTIONS as any[]).filter(
            (t: any) => !bid || (t.branchId || 1) === bid
          );
          const bal = computeAllMethodsBalances({
            transactions: txFiltered,
            openings: MOCK_CASH_OPENINGS as any[],
            closures: MOCK_CASH_CLOSURES as any[],
            allUsers: MOCK_USERS as any[],
            branchId: bid,
          });
          openingBalance = bal.total;

          cxcRows = (MOCK_ACCOUNTS_RECEIVABLE as any[])
            .filter((ar: any) => {
              if (!["unpaid", "partially_paid", "overdue"].includes(ar.status)) return false;
              const sale = (MOCK_SALES as any[]).find((s: any) => s.id === ar.saleId);
              if (bid && (sale?.branchId || 1) !== bid) return false;
              return !ar.dueDate || String(ar.dueDate).slice(0, 10) <= endStr;
            })
            .map((ar: any) => {
              const cust = (MOCK_CUSTOMERS as any[]).find((c: any) => c.id === ar.customerId);
              return {
                id: ar.id,
                dueDate: ar.dueDate ? String(ar.dueDate).slice(0, 10) : null,
                balance: Number(ar.balance || 0),
                status: ar.status,
                customerName: cust?.name || ar.customerName || null,
              };
            });

          cxpRows = (MOCK_ACCOUNTS_PAYABLE as any[])
            .filter((ap: any) => {
              if (!["unpaid", "partially_paid", "overdue"].includes(ap.status)) return false;
              const pur = (MOCK_PURCHASES as any[]).find((p: any) => p.id === ap.purchaseId);
              if (bid && (pur?.branchId || 1) !== bid) return false;
              return !ap.dueDate || String(ap.dueDate).slice(0, 10) <= endStr;
            })
            .map((ap: any) => {
              const sup = (MOCK_SUPPLIERS as any[]).find((s: any) => s.id === ap.supplierId);
              return {
                id: ap.id,
                dueDate: ap.dueDate ? String(ap.dueDate).slice(0, 10) : null,
                balance: Number(ap.balance || 0),
                status: ap.status,
                supplierName: sup?.name || ap.supplierName || null,
              };
            });

          opRows = (MOCK_OPERATIONAL_EXPENSES as any[]).filter((e: any) => {
            if (e.status !== "pending" || e.isAutomatic === 1) return false;
            if (bid && (e.branchId || 1) !== bid) return false;
            if (!e.dueDate) return true;
            return toBoliviaDateStr(new Date(e.dueDate)) <= endStr;
          });

          if (input.includeHistoricalAverage) {
            const histStart = addDays(today, -30);
            const histTotal = (MOCK_SALES as any[])
              .filter((s: any) => {
                if (s.status !== "completed" || s.paymentMethod === "credit") return false;
                if (bid && (s.branchId || 1) !== bid) return false;
                const d = new Date(s.createdAt);
                return d >= histStart && d <= today;
              })
              .reduce((sum: number, s: any) => sum + Number(s.total || 0), 0);
            avgDailySales = Math.round(histTotal / 30);
          }
        } else {
          // ── MODO DB MYSQL ──
          const [txRows, openingRows, closureRows, userRows] = await Promise.all([
            bid
              ? db.select().from(financialTransactions).where(eq(financialTransactions.branchId, bid))
              : db.select().from(financialTransactions),
            db.select().from(cashOpenings),
            db.select().from(cashClosures),
            db.select().from(users),
          ]);
          const bal = computeAllMethodsBalances({
            transactions: txRows,
            openings: openingRows,
            closures: closureRows,
            allUsers: userRows,
            branchId: bid,
          });
          openingBalance = bal.total;

          cxcRows = await db
            .select({
              id: accountsReceivable.id,
              dueDate: accountsReceivable.dueDate,
              balance: accountsReceivable.balance,
              status: accountsReceivable.status,
              customerName: customers.name,
            })
            .from(accountsReceivable)
            .leftJoin(sales, eq(accountsReceivable.saleId, sales.id))
            .leftJoin(customers, eq(accountsReceivable.customerId, customers.id))
            .where(
              and(
                sql`${accountsReceivable.status} IN ('unpaid','partially_paid','overdue')`,
                sql`(${accountsReceivable.dueDate} IS NULL OR ${accountsReceivable.dueDate} <= ${endStr})`,
                ...(bid ? [eq(sales.branchId, bid)] : [])
              )
            );

          cxpRows = await db
            .select({
              id: accountsPayable.id,
              dueDate: accountsPayable.dueDate,
              balance: accountsPayable.balance,
              status: accountsPayable.status,
              supplierName: suppliers.name,
            })
            .from(accountsPayable)
            .leftJoin(purchases, eq(accountsPayable.purchaseId, purchases.id))
            .leftJoin(suppliers, eq(accountsPayable.supplierId, suppliers.id))
            .where(
              and(
                sql`${accountsPayable.status} IN ('unpaid','partially_paid','overdue')`,
                sql`(${accountsPayable.dueDate} IS NULL OR ${accountsPayable.dueDate} <= ${endStr})`,
                ...(bid ? [eq(purchases.branchId, bid)] : [])
              )
            );

          opRows = await db
            .select({
              id: operationalExpenses.id,
              dueDate: operationalExpenses.dueDate,
              amount: operationalExpenses.amount,
              category: operationalExpenses.category,
              description: operationalExpenses.description,
            })
            .from(operationalExpenses)
            .where(
              and(
                eq(operationalExpenses.status, "pending"),
                eq(operationalExpenses.isAutomatic, 0),
                ...(bid ? [eq(operationalExpenses.branchId, bid)] : []),
                sql`(${operationalExpenses.dueDate} IS NULL OR DATE(DATE_SUB(${operationalExpenses.dueDate}, INTERVAL 4 HOUR)) <= ${endStr})`
              )
            );

          if (input.includeHistoricalAverage) {
            const histStart = addDays(today, -30);
            const histResult = await db
              .select({ total: sql<number>`COALESCE(SUM(${sales.total}), 0)` })
              .from(sales)
              .where(
                and(
                  eq(sales.status, "completed"),
                  ...(bid ? [eq(sales.branchId, bid)] : []),
                  gte(sales.createdAt, histStart),
                  lte(sales.createdAt, today),
                  ne(sales.paymentMethod, "credit")
                )
              );
            avgDailySales = Math.round((Number(histResult[0]?.total) || 0) / 30);
          }
        }

        type DayEntry = {
          date: string;
          week: string;
          inflows: { type: string; label: string; amount: number; ref?: number }[];
          outflows: { type: string; label: string; amount: number; ref?: number }[];
          netDay: number;
          runningBalance: number;
        };

        const timeline: DayEntry[] = [];
        let runningBalance = openingBalance;
        let pendingCxcUnscheduled = 0;
        let pendingCxpUnscheduled = 0;

        for (let d = 0; d <= horizon; d++) {
          const dayDate = addDays(today, d);
          const dayStr = toBoliviaDateStr(dayDate);

          const inflows: DayEntry["inflows"] = [];
          const outflows: DayEntry["outflows"] = [];

          // Ingresos proyectados por ventas promedio (lunes a sábado en hora Bolivia)
          const boDay = new Date(dayDate.getTime() - 4 * 3600 * 1000).getUTCDay();
          if (input.includeHistoricalAverage && boDay !== 0 && d > 0 && avgDailySales > 0) {
            inflows.push({ type: "projected_sales", label: "Ventas proyectadas (promedio)", amount: avgDailySales });
          }

          for (const cxc of cxcRows) {
            if (!cxc.dueDate) {
              if (d === 0) {
                pendingCxcUnscheduled += Number(cxc.balance || 0);
                inflows.push({
                  type: "cxc_unscheduled",
                  label: `Cobro CXC sin fecha${cxc.customerName ? ` — ${cxc.customerName}` : ""}`,
                  amount: Number(cxc.balance || 0),
                  ref: cxc.id,
                });
              }
              continue;
            }
            if (cxc.dueDate === dayStr) {
              inflows.push({
                type: "cxc",
                label: `Cobro CXC${cxc.customerName ? ` — ${cxc.customerName}` : ""}`,
                amount: Number(cxc.balance || 0),
                ref: cxc.id,
              });
            } else if (d === 0 && (cxc.status === "overdue" || cxc.dueDate < todayStr)) {
              inflows.push({
                type: "cxc_overdue",
                label: `Cobro VENCIDO${cxc.customerName ? ` — ${cxc.customerName}` : ""} (venció ${cxc.dueDate})`,
                amount: Number(cxc.balance || 0),
                ref: cxc.id,
              });
            }
          }

          for (const cxp of cxpRows) {
            if (!cxp.dueDate) {
              if (d === 0) {
                pendingCxpUnscheduled += Number(cxp.balance || 0);
                outflows.push({
                  type: "cxp_unscheduled",
                  label: `Pago proveedor sin fecha${cxp.supplierName ? ` — ${cxp.supplierName}` : ""}`,
                  amount: Number(cxp.balance || 0),
                  ref: cxp.id,
                });
              }
              continue;
            }
            if (cxp.dueDate === dayStr) {
              outflows.push({
                type: "cxp",
                label: `Pago a proveedor${cxp.supplierName ? ` — ${cxp.supplierName}` : ""}`,
                amount: Number(cxp.balance || 0),
                ref: cxp.id,
              });
            } else if (d === 0 && (cxp.status === "overdue" || cxp.dueDate < todayStr)) {
              outflows.push({
                type: "cxp_overdue",
                label: `Pago VENCIDO${cxp.supplierName ? ` — ${cxp.supplierName}` : ""} (venció ${cxp.dueDate})`,
                amount: Number(cxp.balance || 0),
                ref: cxp.id,
              });
            }
          }

          for (const op of opRows) {
            if (!op.dueDate) {
              if (d === 0) {
                outflows.push({
                  type: "expense",
                  label: `Gasto pendiente sin fecha: ${op.description}`,
                  amount: Number(op.amount || 0),
                  ref: op.id,
                });
              }
              continue;
            }
            const opDayStr = toBoliviaDateStr(new Date(op.dueDate));
            if (opDayStr === dayStr) {
              outflows.push({
                type: "expense",
                label: `Gasto: ${op.description}`,
                amount: Number(op.amount || 0),
                ref: op.id,
              });
            }
          }

          const totalIn = inflows.reduce((s, i) => s + i.amount, 0);
          const totalOut = outflows.reduce((s, o) => s + o.amount, 0);
          const netDay = totalIn - totalOut;
          runningBalance += netDay;

          if (inflows.length > 0 || outflows.length > 0 || d === 0) {
            timeline.push({ date: dayStr, week: weekKey(dayStr), inflows, outflows, netDay, runningBalance });
          }
        }

        const weekSummary: Record<string, { totalIn: number; totalOut: number; net: number }> = {};
        for (const day of timeline) {
          if (!weekSummary[day.week]) weekSummary[day.week] = { totalIn: 0, totalOut: 0, net: 0 };
          weekSummary[day.week].totalIn += day.inflows.reduce((s, i) => s + i.amount, 0);
          weekSummary[day.week].totalOut += day.outflows.reduce((s, o) => s + o.amount, 0);
          weekSummary[day.week].net += day.netDay;
        }

        const criticalDays = timeline.filter((d) => d.runningBalance < 0).map((d) => d.date);
        const totalIn = timeline.reduce((s, d) => s + d.inflows.reduce((x: number, i: any) => x + i.amount, 0), 0);
        const totalOut = timeline.reduce((s, d) => s + d.outflows.reduce((x: number, o: any) => x + o.amount, 0), 0);
        const lowestProjectedBalance =
          timeline.length > 0 ? Math.min(...timeline.map((d) => d.runningBalance)) : openingBalance;

        return {
          horizon: input.horizonDays,
          period: { startDate: todayStr, endDate: endStr },
          kpis: {
            openingBalance,
            projectedClosingBalance: runningBalance,
            totalProjectedInflows: totalIn,
            totalProjectedOutflows: totalOut,
            netCashflow: totalIn - totalOut,
            lowestProjectedBalance,
            criticalDaysCount: criticalDays.length,
            avgDailySalesUsed: avgDailySales,
            pendingCxcTotal: cxcRows.reduce((s: number, r: any) => s + (r.balance ?? 0), 0),
            pendingCxpTotal: cxpRows.reduce((s: number, r: any) => s + (r.balance ?? 0), 0),
            pendingCxcUnscheduled,
            pendingCxpUnscheduled,
          },
          timeline,
          weekSummary,
          criticalDays,
          warnings: [
            ...(criticalDays.length > 0
              ? [`⚠️ ${criticalDays.length} día(s) con saldo proyectado negativo`] : []),
            ...(cxpRows.filter((r: any) => r.status === "overdue" || (r.dueDate && r.dueDate < todayStr)).length > 0
              ? [`🔴 ${cxpRows.filter((r: any) => r.status === "overdue" || (r.dueDate && r.dueDate < todayStr)).length} CXP vencidas sin pagar`] : []),
            ...(cxcRows.filter((r: any) => r.status === "overdue" || (r.dueDate && r.dueDate < todayStr)).length > 0
              ? [`🟡 ${cxcRows.filter((r: any) => r.status === "overdue" || (r.dueDate && r.dueDate < todayStr)).length} CXC vencidas sin cobrar`] : []),
          ],
        };
      } catch (err: any) {
        console.error("[cashflow.getForecast] Error:", err?.message);
        return {
          horizon: input.horizonDays,
          period: { startDate: todayStr, endDate: endStr },
          kpis: {
            openingBalance: 0,
            projectedClosingBalance: 0,
            totalProjectedInflows: 0,
            totalProjectedOutflows: 0,
            netCashflow: 0,
            lowestProjectedBalance: 0,
            criticalDaysCount: 0,
            avgDailySalesUsed: 0,
            pendingCxcTotal: 0,
            pendingCxpTotal: 0,
            pendingCxcUnscheduled: 0,
            pendingCxpUnscheduled: 0,
          },
          timeline: [],
          weekSummary: {},
          criticalDays: [],
          warnings: [`Error al calcular proyección: ${err?.message}`],
        };
      }
    }),
});
