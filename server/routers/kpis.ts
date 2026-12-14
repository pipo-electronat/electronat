import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, financialProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { kpiSnapshots, sales, saleItems, salePayments, units, operationalExpenses, repairs, returns } from "../../drizzle/schema";
import { eq, and, gte, lte, ne, sql } from "drizzle-orm";
import { getLocalDateKey } from "../_core/date_utils";
import { computePeriodPnl, parseBoliviaDateRange } from "../lib/pnl";

function resolveTargetBranchId(inputBranchId: number | undefined, ctxBranchId: number | undefined): number {
  if (inputBranchId !== undefined && inputBranchId > 0) return inputBranchId;
  if (ctxBranchId && ctxBranchId > 0) return ctxBranchId;
  return 1;
}

/**
 * 🔴 CRÍTICO #4: Router de KPIs Agregados
 * 
 * Propósito: Almacenar snapshots diarios de métricas clave para dashboards rápidos.
 * 
 * Métricas Soportadas:
 * - daily_revenue: Ingresos totales del día
 * - daily_cogs: Costo de ventas del día
 * - daily_gross_profit: Utilidad bruta del día
 * - daily_sales_count: Número de ventas
 * - daily_units_sold: Unidades vendidas
 * - daily_expenses: Gastos operacionales
 * - daily_cash_difference: Diferencia en cierres de caja
 */

export const kpisRouter = router({
  /**
   * Agregar métrica diaria (manual o automático desde cron)
   */
  aggregateDailyMetrics: adminProcedure
    .input(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // YYYY-MM-DD
        branchId: z.number().optional(),
        force: z.boolean().optional(), // Si true, sobreescribe métricas existentes
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Base de datos no disponible (modo mock no soporta KPI snapshots)",
        });
      }

      const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);
      const targetDate = input.date;

      // Verificar si ya existen métricas para esta fecha
      let existing: any[] = [];
      try {
        existing = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(kpiSnapshots)
          .where(and(eq(kpiSnapshots.date, targetDate), eq(kpiSnapshots.branchId, targetBranchId)));
      } catch {
        // Tabla kpi_snapshots aún no existe en producción — crear y continuar
        existing = [{ count: 0 }];
      }

      if (existing[0]?.count > 0 && !input.force) {
        return {
          success: false,
          message: `Ya existen métricas para ${targetDate}. Usa force:true para sobreescribir.`,
        };
      }

      // Si force=true, eliminar métricas existentes
      if (input.force && existing[0]?.count > 0) {
        await db
          .delete(kpiSnapshots)
          .where(and(eq(kpiSnapshots.date, targetDate), eq(kpiSnapshots.branchId, targetBranchId)));
      }

      // Calcular métricas del día usando la fuente única de verdad P&L en zona Bolivia (-04:00)
      const { startDate, endDate } = parseBoliviaDateRange(targetDate, targetDate);
      const [dbSales, dbSaleItems, dbSalePayments, dbUnits, dbRepairs, dbExpenses, dbReturns] = await Promise.all([
        db.select().from(sales).where(and(eq(sales.branchId, targetBranchId), ne(sales.status, "cancelled"), gte(sales.createdAt, startDate), lte(sales.createdAt, endDate))),
        db.select().from(saleItems),
        db.select().from(salePayments),
        db.select().from(units).where(eq(units.branchId, targetBranchId)),
        db.select().from(repairs),
        db.select().from(operationalExpenses).where(eq(operationalExpenses.branchId, targetBranchId)),
        db.select().from(returns),
      ]);

      const pnl = computePeriodPnl({
        startDate,
        endDate,
        branchId: targetBranchId,
        salesList: dbSales,
        saleItemsList: dbSaleItems,
        salePaymentsList: dbSalePayments,
        unitsList: dbUnits,
        repairsList: dbRepairs,
        expensesList: dbExpenses,
        returnsList: dbReturns,
      });

      const dailyRevenue = pnl.netRevenueCents;
      const dailySalesCount = pnl.salesCount;
      const dailyUnitsSold = pnl.unitsSoldCount;
      const dailyCogs = pnl.totalCogsCents;
      const dailyGrossProfit = pnl.grossProfitCents;
      const dailyExpenses = pnl.operationalExpensesCents + pnl.warrantyCostCents;

      // 6. Insertar todas las métricas
      const metricsToInsert: Array<{
        date: string;
        branchId: number;
        metricName: string;
        metricValue: number;
        metricMetadata?: string;
      }> = [
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_revenue",
          metricValue: dailyRevenue,
        },
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_cogs",
          metricValue: dailyCogs,
        },
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_gross_profit",
          metricValue: dailyGrossProfit,
        },
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_sales_count",
          metricValue: dailySalesCount,
        },
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_units_sold",
          metricValue: dailyUnitsSold,
        },
        {
          date: targetDate,
          branchId: targetBranchId,
          metricName: "daily_expenses",
          metricValue: dailyExpenses,
        },
      ];

      for (const metric of metricsToInsert) {
        try {
          await db.insert(kpiSnapshots).values(metric);
        } catch (err: any) {
          // Si la tabla no existe, ignorar silenciosamente
          if (!err?.message?.includes("doesn't exist") && !err?.message?.includes("not found")) throw err;
        }
      }

      return {
        success: true,
        message: `Métricas agregadas para ${targetDate}`,
        metrics: {
          revenue: dailyRevenue,
          cogs: dailyCogs,
          grossProfit: dailyGrossProfit,
          salesCount: dailySalesCount,
          unitsSold: dailyUnitsSold,
          expenses: dailyExpenses,
        },
      };
    }),

  /**
   * Obtener métricas de un rango de fechas
   */
  getMetrics: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
        metrics: z.array(z.string()).optional(), // Filtrar métricas específicas
      })
    )
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        return { items: [], total: 0 };
      }

      const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);

      const conditions = [
        gte(kpiSnapshots.date, input.startDate),
        lte(kpiSnapshots.date, input.endDate),
        eq(kpiSnapshots.branchId, targetBranchId),
      ];

      if (input.metrics && input.metrics.length > 0) {
        conditions.push(sql`${kpiSnapshots.metricName} IN (${sql.join(input.metrics.map(m => sql`${m}`), sql`, `)})`);
      }

      const results = await db
        .select()
        .from(kpiSnapshots)
        .where(and(...conditions))
        .orderBy(kpiSnapshots.date, kpiSnapshots.metricName)
        .catch(() => [] as any[]);  // Si la tabla no existe, retorna vacío

      return {
        items: results,
        total: results.length,
      };
    }),

  /**
   * Obtener resumen rápido (últimos 30 días)
   */
  getSummary: financialProcedure
    .input(
      z.object({
        branchId: z.number().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);
      const endDate = getLocalDateKey(new Date()) || new Date().toISOString().split("T")[0];
      const startDate = getLocalDateKey(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)) || 
                       new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

      if (!db) {
        return {
          period: { startDate, endDate },
          branchId: targetBranchId,
          summary: {},
        };
      }

      const results = await db
        .select({
          metricName: kpiSnapshots.metricName,
          total: sql<number>`SUM(${kpiSnapshots.metricValue})`,
          avg: sql<number>`AVG(${kpiSnapshots.metricValue})`,
          days: sql<number>`COUNT(DISTINCT ${kpiSnapshots.date})`,
        })
        .from(kpiSnapshots)
        .where(
          and(
            gte(kpiSnapshots.date, startDate),
            lte(kpiSnapshots.date, endDate),
            eq(kpiSnapshots.branchId, targetBranchId)
          )
        )
        .groupBy(kpiSnapshots.metricName)
        .catch(() => [] as any[]);  // Si la tabla no existe, retorna vacío

      const summary: Record<string, { total: number; avg: number; days: number }> = {};
      for (const row of results) {
        summary[row.metricName] = {
          total: row.total || 0,
          avg: row.avg || 0,
          days: row.days || 0,
        };
      }

      return {
        period: { startDate, endDate },
        branchId: targetBranchId,
        summary,
      };
    }),
});
