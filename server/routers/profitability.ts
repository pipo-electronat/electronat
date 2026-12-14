import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { financialProcedure, router } from "../_core/trpc";
import {
  getDb,
  MOCK_SALES,
  MOCK_SALE_ITEMS,
  MOCK_SALE_PAYMENTS,
  MOCK_UNITS,
  MOCK_OPERATIONAL_EXPENSES,
  MOCK_REPAIRS,
  MOCK_RETURNS,
} from "../db";
import { sales, saleItems, salePayments, units, operationalExpenses, repairs, returns } from "../../drizzle/schema";
import { eq, and, gte, lte, ne } from "drizzle-orm";
import {
  computePeriodPnl,
  parseBoliviaDateRange,
  resolveBranchFilter,
} from "../lib/pnl";

async function loadProfitabilityPnl(startDateStr: string, endDateStr: string, branchId?: number) {
  const { startDate, endDate } = parseBoliviaDateRange(startDateStr, endDateStr);
  const db = await getDb();

  if (!db) {
    return computePeriodPnl({
      startDate,
      endDate,
      branchId,
      salesList: MOCK_SALES as any[],
      saleItemsList: MOCK_SALE_ITEMS as any[],
      salePaymentsList: MOCK_SALE_PAYMENTS as any[],
      unitsList: MOCK_UNITS as any[],
      repairsList: MOCK_REPAIRS as any[],
      expensesList: MOCK_OPERATIONAL_EXPENSES as any[],
      returnsList: MOCK_RETURNS as any[],
    });
  }

  const saleConds = [
    gte(sales.createdAt, startDate),
    lte(sales.createdAt, endDate),
    ne(sales.status, "cancelled"),
    ...(branchId ? [eq(sales.branchId, branchId)] : []),
  ];
  const expConds = branchId ? [eq(operationalExpenses.branchId, branchId)] : [];

  const [dbSales, dbSaleItems, dbSalePayments, dbUnits, dbRepairs, dbExpenses, dbReturns] = await Promise.all([
    db.select().from(sales).where(and(...saleConds)),
    db.select().from(saleItems),
    db.select().from(salePayments),
    branchId ? db.select().from(units).where(eq(units.branchId, branchId)) : db.select().from(units),
    db.select().from(repairs),
    expConds.length ? db.select().from(operationalExpenses).where(and(...expConds)) : db.select().from(operationalExpenses),
    db.select().from(returns),
  ]);

  return computePeriodPnl({
    startDate,
    endDate,
    branchId,
    salesList: dbSales,
    saleItemsList: dbSaleItems,
    salePaymentsList: dbSalePayments,
    unitsList: dbUnits,
    repairsList: dbRepairs,
    expensesList: dbExpenses,
    returnsList: dbReturns,
  });
}

export const profitabilityRouter = router({
  /**
   * Obtener rentabilidad completa de un período
   */
  getCompleteProfitability: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const targetBranchId = resolveBranchFilter(input.branchId, ctx.branchId);
      try {
        const pnl = await loadProfitabilityPnl(input.startDate, input.endDate, targetBranchId);
        return {
          period: { startDate: input.startDate, endDate: input.endDate },
          branchId: targetBranchId ?? null,
          summary: {
            revenue: pnl.netRevenueCents,
            grossRevenue: pnl.grossRevenueCents,
            refunds: pnl.refundsCents,
            salesCount: pnl.salesCount,
            cogs: pnl.totalCogsCents,
            cogsPurchase: pnl.cogsPurchaseCents,
            cogsRepair: pnl.cogsRepairCents,
            grossProfit: pnl.grossProfitCents,
            grossMarginPercent: pnl.grossMarginPct,
            warrantyCost: pnl.warrantyCostCents,
            operationalExpenses: pnl.operationalExpensesCents,
            operatingProfit: pnl.operatingProfitCents,
            operatingMarginPercent: pnl.netMarginPct,
            netProfit: pnl.netProfitCents,
            netMarginPercent: pnl.netMarginPct,
          },
          breakdown: { expensesByCategory: pnl.expensesByCategory },
        };
      } catch (err: any) {
        console.error("[profitability.getCompleteProfitability] Error:", err?.message);
        return {
          period: { startDate: input.startDate, endDate: input.endDate },
          branchId: targetBranchId ?? null,
          summary: {
            revenue: 0,
            grossRevenue: 0,
            refunds: 0,
            salesCount: 0,
            cogs: 0,
            cogsPurchase: 0,
            cogsRepair: 0,
            grossProfit: 0,
            grossMarginPercent: 0,
            warrantyCost: 0,
            operationalExpenses: 0,
            operatingProfit: 0,
            operatingMarginPercent: 0,
            netProfit: 0,
            netMarginPercent: 0,
          },
          breakdown: { expensesByCategory: {} },
          error: err?.message,
        };
      }
    }),

  /**
   * Rentabilidad por producto (Top más vendidos — incluye costo de taller en ambos modos Demo/DB)
   */
  getProductProfitability: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
        limit: z.number().min(1).max(100).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      const targetBranchId = resolveBranchFilter(input.branchId, ctx.branchId);
      const pnl = await loadProfitabilityPnl(input.startDate, input.endDate, targetBranchId);

      const products = Object.values(pnl.productStats)
        .map((row) => ({
          brand: row.brand,
          model: row.model,
          type: row.type,
          salesCount: row.salesCount,
          unitsSold: row.unitsSold,
          revenue: row.revenue,
          totalCost: row.totalCost,
          grossProfit: row.grossProfit,
          marginPercent: row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 10000) / 100 : 0,
          avgRevenue: row.unitsSold > 0 ? Math.round(row.revenue / row.unitsSold) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, input.limit);

      return {
        period: { startDate: input.startDate, endDate: input.endDate },
        branchId: targetBranchId ?? null,
        products,
        total: products.length,
      };
    }),

  /**
   * Rentabilidad por categoría (tipo de producto)
   */
  getCategoryProfitability: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const targetBranchId = resolveBranchFilter(input.branchId, ctx.branchId);
      const pnl = await loadProfitabilityPnl(input.startDate, input.endDate, targetBranchId);

      const categories = Object.values(pnl.typeStats)
        .map((row) => ({
          category: row.category,
          salesCount: row.salesCount,
          unitsSold: row.unitsSold,
          revenue: row.revenue,
          totalCost: row.totalCost,
          grossProfit: row.grossProfit,
          marginPercent: row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 10000) / 100 : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue);

      return {
        period: { startDate: input.startDate, endDate: input.endDate },
        branchId: targetBranchId ?? null,
        categories,
        total: categories.length,
      };
    }),

  /**
   * Rentabilidad por marca
   */
  getBrandProfitability: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
        limit: z.number().min(1).max(50).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      const targetBranchId = resolveBranchFilter(input.branchId, ctx.branchId);
      const pnl = await loadProfitabilityPnl(input.startDate, input.endDate, targetBranchId);

      const brands = Object.values(pnl.brandStats)
        .map((row) => {
          const totalCost = row.cogs + row.repairCost;
          return {
            brand: row.brand,
            salesCount: row.count,
            unitsSold: row.count,
            revenue: row.ingresos,
            totalCost,
            grossProfit: row.margenBruto,
            marginPercent: row.ingresos > 0 ? Math.round((row.margenBruto / row.ingresos) * 10000) / 100 : 0,
          };
        })
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, input.limit);

      return {
        period: { startDate: input.startDate, endDate: input.endDate },
        branchId: targetBranchId ?? null,
        brands,
        total: brands.length,
      };
    }),

  /**
   * Alertas de productos con margen bajo
   */
  getLowMarginProducts: financialProcedure
    .input(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        branchId: z.number().optional(),
        marginThreshold: z.number().min(0).max(100).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      const targetBranchId = resolveBranchFilter(input.branchId, ctx.branchId);
      const pnl = await loadProfitabilityPnl(input.startDate, input.endDate, targetBranchId);

      const lowMarginProducts = Object.values(pnl.productStats)
        .map((row) => {
          const marginPercent = row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 10000) / 100 : 0;
          return {
            brand: row.brand,
            model: row.model,
            type: row.type,
            unitsSold: row.unitsSold,
            revenue: row.revenue,
            totalCost: row.totalCost,
            grossProfit: row.grossProfit,
            marginPercent,
          };
        })
        .filter((p) => p.marginPercent < input.marginThreshold)
        .sort((a, b) => a.marginPercent - b.marginPercent);

      return {
        period: { startDate: input.startDate, endDate: input.endDate },
        branchId: targetBranchId ?? null,
        marginThreshold: input.marginThreshold,
        products: lowMarginProducts,
        total: lowMarginProducts.length,
      };
    }),
});
