import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getAllPurchases, createPurchase, getPurchaseItems, getPurchaseById, updatePurchase, getAllUnits } from "../db";
import { TRPCError } from "@trpc/server";

function resolveTargetBranchId(inputBranchId?: number, ctxBranchId?: number): number | undefined {
  if (inputBranchId !== undefined) {
    return inputBranchId > 0 ? inputBranchId : undefined;
  }
  return ctxBranchId && ctxBranchId > 0 ? ctxBranchId : undefined;
}

export const purchasesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return await getAllPurchases(ctx.branchId);
  }),

  /**
   * Lista unificada de compras: combina compras tradicionales (COM-*)
   * con compras de unidades registradas desde RegisterUnit (COMP-UNIT-*).
   * Cada entrada incluye un campo `source` para distinguir el origen.
   */
  listAll: protectedProcedure
    .input(z.object({ branchId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const branchId = resolveTargetBranchId(input?.branchId, ctx.branchId);

      const [traditional, units] = await Promise.all([
        getAllPurchases(branchId),
        getAllUnits(branchId),
      ]);

    // Compras tradicionales
    const tradRows = (traditional as any[]).map((p: any) => ({
      id: p.id,
      purchaseNumber: p.purchaseNumber,
      supplierName: p.supplierName || "Sin proveedor",
      status: p.status,
      paymentStatus: p.paymentStatus,
      paymentMethod: p.paymentMethod,
      totalAmount: p.totalAmount,
      isCredit: p.isCredit,
      createdAt: p.createdAt,
      orderDate: p.orderDate,
      source: "purchase" as const,      // compra tradicional
      unitCode: null,
      unitBrand: null,
      unitModel: null,
      unitId: null,
    }));

    // Compras de unidades (tienen purchasePrice > 0 y purchaseId o purchaseNumber COMP-UNIT-*)
    const unitRows = (units as any[])
      .filter((u: any) => u.purchasePrice > 0)
      .map((u: any) => {
        const specsObj = typeof u.specs === "string"
          ? (() => { try { return JSON.parse(u.specs); } catch { return {}; } })()
          : (u.specs || {});
        return {
          id: u.purchaseId ? `unit-${u.id}` : `unit-${u.id}`,
          purchaseNumber: u.purchaseId
            ? `COMP-UNIT-${String(u.purchaseId).padStart(6, "0")}`
            : `REG-${u.code}`,
          supplierName: "Registro Directo de Unidad",
          status: "received" as const,
          paymentStatus: "paid" as const,
          paymentMethod: "cash",
          totalAmount: u.purchasePrice,
          isCredit: 0,
          createdAt: u.createdAt,
          orderDate: u.purchaseDate || u.createdAt,
          source: "unit_purchase" as const, // compra de unidad
          unitCode: u.code,
          unitBrand: u.brand,
          unitModel: u.model,
          unitId: u.id,
          currencyInfo: specsObj?.currencyInfo || null,
        };
      });

    // Unir y ordenar por fecha desc, sin duplicar (si la unidad ya tiene purchaseId en tradRows, omitirla)
    const traditionalPurchaseIds = new Set(
      (traditional as any[]).map((p: any) => p.id)
    );

    const filteredUnitRows = unitRows.filter((u) => {
      // Si ya existe una compra tradicional para esta unidad (via purchaseId), no duplicar
      const unit = (units as any[]).find((x: any) => x.id === u.unitId);
      if (unit?.purchaseId && traditionalPurchaseIds.has(unit.purchaseId)) return false;
      return true;
    });

    const all = [...tradRows, ...filteredUnitRows].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return all;
  }),

  /**
   * Resumen mensual de inversión en compras desglosado por moneda (BOB / USD / CLP)
   */
  getMonthlyCurrencySummary: protectedProcedure
    .input(
      z.object({
        month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        branchId: z.number().optional(),
      }).optional()
    )
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const targetMonth = input?.month || new Date().toISOString().slice(0, 7);
      const branchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const [traditional, allUnits] = await Promise.all([
        getAllPurchases(branchId),
        getAllUnits(branchId),
      ]);

      let usdTotal = 0;
      let usdUnitsCount = 0;
      let clpTotal = 0;
      let clpUnitsCount = 0;
      let bobDirectCents = 0;
      let totalBobEquivalentCents = 0;
      const unitPurchaseIdsWithFx = new Set<number>();

      for (const u of (allUnits as any[])) {
        if (!u.purchasePrice || u.purchasePrice <= 0) continue;
        const dateVal = u.purchaseDate || u.createdAt;
        const isoMonth = dateVal ? new Date(dateVal).toISOString().slice(0, 7) : "";
        if (isoMonth !== targetMonth) continue;

        const specsObj = typeof u.specs === "string"
          ? (() => { try { return JSON.parse(u.specs); } catch { return {}; } })()
          : (u.specs || {});
        const cInfo = specsObj?.currencyInfo;

        totalBobEquivalentCents += Number(u.purchasePrice || 0);

        if (cInfo?.currency === "USD" && Number(cInfo.originalUnitPrice) > 0) {
          usdTotal += Number(cInfo.originalUnitPrice);
          usdUnitsCount += 1;
          if (u.purchaseId) unitPurchaseIdsWithFx.add(Number(u.purchaseId));
        } else if (cInfo?.currency === "CLP" && Number(cInfo.originalUnitPrice) > 0) {
          clpTotal += Number(cInfo.originalUnitPrice);
          clpUnitsCount += 1;
          if (u.purchaseId) unitPurchaseIdsWithFx.add(Number(u.purchaseId));
        } else {
          bobDirectCents += Number(u.purchasePrice || 0);
          if (u.purchaseId) unitPurchaseIdsWithFx.add(Number(u.purchaseId));
        }
      }

      for (const p of (traditional as any[])) {
        if (unitPurchaseIdsWithFx.has(Number(p.id))) continue;
        const dateVal = p.orderDate || p.createdAt;
        const isoMonth = dateVal ? new Date(dateVal).toISOString().slice(0, 7) : "";
        if (isoMonth !== targetMonth || p.status === "cancelled") continue;

        const amt = Number(p.totalAmount || 0);
        bobDirectCents += amt;
        totalBobEquivalentCents += amt;
      }

      return {
        month: targetMonth,
        usdTotal: Math.round(usdTotal * 100) / 100,
        usdUnitsCount,
        clpTotal: Math.round(clpTotal),
        clpUnitsCount,
        bobDirectCents,
        totalBobEquivalentCents,
      };
    }),

  getItems: protectedProcedure
    .input(z.object({ purchaseId: z.number() }))
    .query(async ({ input }) => {
      return await getPurchaseItems(input.purchaseId);
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      return await getPurchaseById(input.id);
    }),

  create: protectedProcedure
    .input(z.object({
      supplierId: z.number().optional().nullable(),
      purchaseNumber: z.string().min(1),
      orderDate: z.string().optional(),
      totalAmount: z.number(),
      status: z.enum(["pending", "received", "cancelled"]).default("pending"),
      paymentStatus: z.enum(["pending", "paid"]).default("pending"),
      paymentMethod: z.enum(["cash", "qr", "transfer", "credit"]).optional(),
      isCredit: z.number().default(0),
      dueDate: z.string().optional(),
      originalCurrency: z.enum(["BOB", "USD", "CLP"]).optional(),
      originalTotalAmount: z.number().optional(),
      agreedExchangeRate: z.number().optional(),
      items: z.array(z.object({
        productId: z.number(),
        quantity: z.number(),
        price: z.number(),
        expiryDate: z.string().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      const { items, ...purchaseData } = input;
      return await createPurchase({ ...purchaseData, branchId: (ctx.branchId && ctx.branchId > 0) ? ctx.branchId : 1 }, items, ctx.user!.id);
    }),

  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      supplierId: z.number().optional().nullable(),
      purchaseNumber: z.string().min(1),
      orderDate: z.string().optional(),
      totalAmount: z.number(),
      status: z.enum(["pending", "received", "cancelled"]).default("pending"),
      paymentStatus: z.enum(["pending", "paid"]).default("pending"),
      paymentMethod: z.enum(["cash", "qr", "transfer", "credit"]).optional(),
      isCredit: z.number().default(0),
      dueDate: z.string().optional(),
      originalCurrency: z.enum(["BOB", "USD", "CLP"]).optional(),
      originalTotalAmount: z.number().optional(),
      agreedExchangeRate: z.number().optional(),
      items: z.array(z.object({
        productId: z.number(),
        quantity: z.number(),
        price: z.number(),
        expiryDate: z.string().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      const { id, items, ...purchaseData } = input;
      return await updatePurchase(id, purchaseData, items, ctx.user!.id);
    }),
});
