import { z } from "zod";
import { router, protectedProcedure } from "../_core/trpc.js";
import {
  getDb,
  MOCK_CUSTOMERS,
  MOCK_OPERATIONAL_EXPENSES,
  MOCK_ORDERS,
  MOCK_ORDER_ITEMS,
  MOCK_PURCHASES,
  MOCK_PURCHASE_ITEMS,
  MOCK_SUPPLIERS,
  MOCK_SALES,
  MOCK_SALE_ITEMS,
  MOCK_SALE_PAYMENTS,
  MOCK_FINANCIAL_TRANSACTIONS,
  MOCK_UNITS,
  MOCK_UNIT_EVENTS,
  MOCK_REPAIRS,
  MOCK_RETURNS,
  MOCK_WARRANTIES,
  MOCK_BRANCHES,
} from "../db.js";
import {
  orders,
  customers,
  sales,
  financialTransactions,
  cashClosures,
  users,
  operationalExpenses,
  purchases,
  purchaseItems,
  suppliers,
  orderItems,
  saleItems,
  salePayments,
  units,
  unitEvents,
  repairs,
  returns,
  generatedCodes,
  warranties,
  branches,
} from "../../drizzle/schema";
import { desc, eq, and, gte, lte, lt, sql, ne, inArray } from "drizzle-orm";
import * as XLSX from "xlsx";
import { TRPCError } from "@trpc/server";
import {
  computePeriodPnl,
  parseBoliviaDateRange,
  ACTIVE_INVENTORY_STATUSES,
  buildUnitRepairCostMap,
} from "../lib/pnl";

function resolveTargetBranchId(inputBranchId: number | undefined, ctxBranchId: number | undefined): number | null {
  if (inputBranchId !== undefined) {
    return inputBranchId > 0 ? inputBranchId : null; // 0 o -1 = consolidado global
  }
  if (ctxBranchId && ctxBranchId > 0) {
    return ctxBranchId;
  }
  return null;
}

export const reportsRouter = router({
  // Reporte de Pedidos
  ordersReport: protectedProcedure
    .input(z.object({
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      status: z.string().optional(),
      customerId: z.number().optional(),
      branchId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        let list = [...(MOCK_ORDERS || [])];
        if (targetBranchId) {
          list = list.filter((o: any) => o.branchId === targetBranchId);
        }
        if (input?.startDate) {
          list = list.filter((o: any) => new Date(o.createdAt) >= new Date(input.startDate!));
        }
        if (input?.endDate) {
          list = list.filter((o: any) => new Date(o.createdAt) <= new Date(input.endDate! + " 23:59:59"));
        }
        if (input?.status) {
          list = list.filter((o: any) => o.status === input.status);
        }
        if (input?.customerId) {
          list = list.filter((o: any) => o.customerId === input.customerId);
        }
        return list;
      }

      let conditions: any[] = [];

      if (targetBranchId) {
        conditions.push(eq(orders.branchId, targetBranchId));
      }
      if (input?.startDate) {
        conditions.push(gte(orders.createdAt, new Date(input.startDate)));
      }
      if (input?.endDate) {
        conditions.push(lte(orders.createdAt, new Date(input.endDate + " 23:59:59")));
      }
      if (input?.status) {
        conditions.push(eq(orders.status, input.status as any));
      }
      if (input?.customerId) {
        conditions.push(eq(orders.customerId, input.customerId));
      }

      const result = await db.query.orders.findMany({
        where: conditions.length > 0 ? and(...conditions) : undefined,
        with: {
          customer: true,
          deliveryPerson: true,
          items: true,
          payments: true,
        },
        orderBy: [desc(orders.createdAt)],
      });

      return result;
    }),

  // Reporte de Ventas
  salesReport: protectedProcedure
    .input(z.object({
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      soldBy: z.number().optional(),
      branchId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        let list = [...(MOCK_SALES || [])];
        if (targetBranchId) {
          list = list.filter((s: any) => s.branchId === targetBranchId);
        }
        if (input?.startDate) {
          list = list.filter((s: any) => new Date(s.createdAt) >= new Date(input.startDate!));
        }
        if (input?.endDate) {
          list = list.filter((s: any) => new Date(s.createdAt) <= new Date(input.endDate! + " 23:59:59"));
        }
        if (input?.soldBy) {
          list = list.filter((s: any) => s.soldBy === input.soldBy);
        }
        return list.map((s: any) => {
          const customer = (MOCK_CUSTOMERS || []).find((c: any) => c.id === s.customerId);
          const items = (MOCK_SALE_ITEMS || []).filter((si: any) => si.saleId === s.id);
          return { ...s, customer, items };
        });
      }

      let conditions: any[] = [];

      if (targetBranchId) {
        conditions.push(eq(sales.branchId, targetBranchId));
      }
      if (input?.startDate) {
        conditions.push(gte(sales.createdAt, new Date(input.startDate)));
      }
      if (input?.endDate) {
        conditions.push(lte(sales.createdAt, new Date(input.endDate + " 23:59:59")));
      }
      if (input?.soldBy) {
        conditions.push(eq(sales.soldBy, input.soldBy));
      }

      const result = await db.query.sales.findMany({
        where: conditions.length > 0 ? and(...conditions) : undefined,
        with: {
          customer: true,
          seller: true,
          items: true,
        },
        orderBy: [desc(sales.createdAt)],
      });

      return result;
    }),

  // Reporte de Compras
  purchasesReport: protectedProcedure
    .input(z.object({
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      supplierId: z.number().optional(),
      status: z.string().optional(),
      branchId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        let list = MOCK_PURCHASES || [];
        if (targetBranchId) {
          list = list.filter((p: any) => p.branchId === targetBranchId || (!p.branchId && targetBranchId === 1));
        }
        if (input?.startDate) {
          list = list.filter((p: any) => new Date(p.orderDate || p.createdAt) >= new Date(input.startDate!));
        }
        if (input?.endDate) {
          list = list.filter((p: any) => new Date(p.orderDate || p.createdAt) <= new Date(input.endDate! + " 23:59:59"));
        }
        if (input?.supplierId) {
          list = list.filter((p: any) => p.supplierId === input.supplierId);
        }
        if (input?.status) {
          list = list.filter((p: any) => p.status === input.status);
        }
        return list.map((p: any) => {
          const supplier = (MOCK_SUPPLIERS || []).find((s: any) => s.id === p.supplierId);
          return {
            ...p,
            supplier: supplier || { name: "Proveedor General" },
            items: [],
          };
        });
      }

      let conditions: any[] = [];
      if (targetBranchId) {
        conditions.push(eq(purchases.branchId, targetBranchId));
      }
      if (input?.startDate) {
        conditions.push(gte(purchases.orderDate, new Date(input.startDate)));
      }
      if (input?.endDate) {
        conditions.push(lte(purchases.orderDate, new Date(input.endDate + " 23:59:59")));
      }
      if (input?.supplierId) {
        conditions.push(eq(purchases.supplierId, input.supplierId));
      }
      if (input?.status) {
        conditions.push(eq(purchases.status, input.status as any));
      }

      const purchaseList = await db
        .select({
          id: purchases.id,
          purchaseNumber: purchases.purchaseNumber,
          orderDate: purchases.orderDate,
          totalAmount: purchases.totalAmount,
          status: purchases.status,
          paymentStatus: purchases.paymentStatus,
          paymentMethod: purchases.paymentMethod,
          isCredit: purchases.isCredit,
          branchId: purchases.branchId,
          createdAt: purchases.createdAt,
          supplierId: purchases.supplierId,
          supplierName: suppliers.name,
          supplierPhone: suppliers.phone,
        })
        .from(purchases)
        .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(purchases.orderDate));

      const purchaseIds = purchaseList.map((p: any) => p.id);
      let itemsByPurchase = new Map<number, any[]>();

      if (purchaseIds.length > 0) {
        const rawItems = await db
          .select({
            id: purchaseItems.id,
            purchaseId: purchaseItems.purchaseId,
            quantity: purchaseItems.quantity,
            price: purchaseItems.price,
            unitCode: units.code,
            unitBrand: units.brand,
            unitModel: units.model,
          })
          .from(purchaseItems)
          .leftJoin(units, eq(purchaseItems.unitId, units.id))
          .where(sql`${purchaseItems.purchaseId} IN (${sql.join(purchaseIds, sql`, `)})`);

        rawItems.forEach((item: any) => {
          const list = itemsByPurchase.get(item.purchaseId) || [];
          list.push(item);
          itemsByPurchase.set(item.purchaseId, list);
        });
      }

      return purchaseList.map((p: any) => ({
        ...p,
        supplier: {
          name: p.supplierName || "Proveedor General",
          phone: p.supplierPhone || "-",
        },
        items: itemsByPurchase.get(p.id) || [],
      }));
    }),

  // KPIs específicos para Electrónica Reacondicionada y Reparaciones
  electronicsKpis: protectedProcedure
    .input(z.object({ branchId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        let soldUnits = (MOCK_UNITS as any[]).filter((u: any) => u.status === "sold");
        if (targetBranchId) {
          soldUnits = soldUnits.filter((u: any) => u.branchId === targetBranchId || (!u.branchId && targetBranchId === 1));
        }

        const unitMargins = soldUnits.map((u: any) => {
          const pPrice = u.purchasePrice || 0;
          const sPrice = u.salePrice || 0;
          const marginCents = sPrice - pPrice;
          const marginPct = pPrice > 0 ? Math.round((marginCents / pPrice) * 100) : 0;
          return {
            id: u.id,
            code: u.code,
            brand: u.brand,
            model: u.model,
            purchasePrice: pPrice,
            salePrice: sPrice,
            marginCents,
            marginPct,
          };
        });

        return {
          unitMargins,
          marginByBrand: [],
          avgInventoryDays: 14,
          avgRepairHours: 24,
          returnRatePercentage: 0,
          totalWarrantyCostCents: 0,
          codesStats: { generated: 0, assigned: 0, unassigned: 0 },
        };
      }

      let conditions = [eq(units.status, "sold")];
      if (targetBranchId) {
        conditions.push(eq(units.branchId, targetBranchId));
      }

      // 1. Unidades vendidas (márgenes)
      const soldUnits = await db
        .select({
          id: units.id,
          code: units.code,
          brand: units.brand,
          model: units.model,
          purchasePrice: units.purchasePrice,
          salePrice: units.salePrice,
          supplierId: units.supplierId,
          createdAt: units.createdAt,
        })
        .from(units)
        .where(and(...conditions));

      const unitMargins = soldUnits.map((u: any) => {
        const pPrice = u.purchasePrice || 0;
        const sPrice = u.salePrice || 0;
        const marginCents = sPrice - pPrice;
        const marginPct = pPrice > 0 ? Math.round((marginCents / pPrice) * 100) : 0;
        return {
          id: u.id,
          code: u.code,
          brand: u.brand,
          model: u.model,
          purchasePrice: pPrice,
          salePrice: sPrice,
          marginCents,
          marginPct,
        };
      });

      // Agrupado por marca
      const brandMap = new Map<string, { totalRevenue: number; totalCost: number; count: number }>();
      soldUnits.forEach((u: any) => {
        const b = u.brand || "Sin marca";
        const curr = brandMap.get(b) || { totalRevenue: 0, totalCost: 0, count: 0 };
        curr.totalRevenue += u.salePrice || 0;
        curr.totalCost += u.purchasePrice || 0;
        curr.count += 1;
        brandMap.set(b, curr);
      });

      const marginByBrand = Array.from(brandMap.entries()).map(([brand, data]) => ({
        brand,
        count: data.count,
        marginCents: data.totalRevenue - data.totalCost,
        marginPct: data.totalCost > 0 ? Math.round(((data.totalRevenue - data.totalCost) / data.totalCost) * 100) : 0,
      }));

      // 2. Rotación de inventario (días promedio)
      const soldEvents = await db
        .select({
          unitId: unitEvents.unitId,
          soldAt: unitEvents.createdAt,
        })
        .from(unitEvents)
        .where(eq(unitEvents.toStatus, "sold"));

      let totalDaysSum = 0;
      let rotationCount = 0;

      soldEvents.forEach((ev: any) => {
        const matchedUnit = soldUnits.find((u: any) => u.id === ev.unitId);
        if (matchedUnit && matchedUnit.createdAt && ev.soldAt) {
          const diffMs = new Date(ev.soldAt).getTime() - new Date(matchedUnit.createdAt).getTime();
          const diffDays = Math.max(0, Math.round(diffMs / (1000 * 60 * 60 * 24)));
          totalDaysSum += diffDays;
          rotationCount++;
        }
      });

      const avgInventoryDays = rotationCount > 0 ? Math.round(totalDaysSum / rotationCount) : 0;

      // 3. Tiempo promedio en taller
      const completedRepairs = await db
        .select()
        .from(repairs)
        .where(eq(repairs.status, "completed"));

      let totalRepairHoursSum = 0;
      let repairCount = 0;
      let totalWarrantyCostCents = 0;

      completedRepairs.forEach((rep: any) => {
        totalWarrantyCostCents += (rep.laborCost || 0) + (rep.partsCost || 0);
        if (rep.startDate && rep.endDate) {
          const diffMs = new Date(rep.endDate).getTime() - new Date(rep.startDate).getTime();
          const hours = Math.max(0, diffMs / (1000 * 60 * 60));
          totalRepairHoursSum += hours;
          repairCount++;
        }
      });

      const avgRepairHours = repairCount > 0 ? Math.round(totalRepairHoursSum / repairCount) : 0;

      // 4. Tasa de devolución
      const totalReturnsCount = await db
        .select({ count: sql<number>`count(*)` })
        .from(returns);

      const returnsNum = Number(totalReturnsCount[0]?.count || 0);
      const soldNum = soldUnits.length;
      const returnRatePercentage = soldNum > 0 ? Number(((returnsNum / soldNum) * 100).toFixed(1)) : 0;

      // 5. Estadísticas de Códigos (generados vs asignados)
      const codeCounts = await db
        .select({
          status: generatedCodes.status,
          count: sql<number>`count(*)`,
        })
        .from(generatedCodes)
        .groupBy(generatedCodes.status);

      let assigned = 0;
      let unassigned = 0;
      codeCounts.forEach((c: any) => {
        if (c.status === "assigned") assigned = Number(c.count);
        if (c.status === "unassigned") unassigned = Number(c.count);
      });

      return {
        unitMargins,
        marginByBrand,
        avgInventoryDays,
        avgRepairHours,
        returnRatePercentage,
        totalWarrantyCostCents,
        codesStats: {
          generated: assigned + unassigned,
          assigned,
          unassigned,
        },
      };
    }),

  // Reporte integral de inventario (unidades, taller, valuación, marcas y rotación)
  inventoryReport: protectedProcedure
    .input(z.object({ branchId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      let allUnits: any[] = [];
      let allRepairs: any[] = [];
      let allPurchases: any[] = [];

      if (!db) {
        allUnits = [...(MOCK_UNITS as any[])] || [];
        allRepairs = [...(MOCK_REPAIRS as any[])] || [];
        allPurchases = [...(MOCK_PURCHASES as any[])] || [];
      } else {
        const unitConditions = targetBranchId ? [eq(units.branchId, targetBranchId)] : [];
        [allUnits, allRepairs, allPurchases] = await Promise.all([
          db.select().from(units).where(unitConditions.length > 0 ? and(...unitConditions) : undefined),
          db.select().from(repairs),
          db.select().from(purchases),
        ]);
      }

      if (!db && targetBranchId) {
        allUnits = allUnits.filter((u: any) => u.branchId === targetBranchId || (!u.branchId && targetBranchId === 1));
      }

      const purchaseMap = new Map<number, any>();
      allPurchases.forEach((p: any) => purchaseMap.set(p.id, p));

      allUnits = allUnits.map((u: any) => {
        const p = u.purchaseId ? purchaseMap.get(u.purchaseId) : null;
        const effectivePurchaseDate = u.purchaseDate || (p ? (p.orderDate || p.createdAt) : u.createdAt);
        return {
          ...u,
          purchaseDate: effectivePurchaseDate,
          purchaseNumber: p?.purchaseNumber || null,
        };
      });

      const todayMs = Date.now();

      // Mapeo de costos de taller por unidad
      const repairCostMap = new Map<number, { laborCost: number; partsCost: number; totalRepairCost: number; activeOT?: string; activeStatus?: string; startDate?: Date }>();
      allRepairs.forEach((r: any) => {
        const uId = r.unitId;
        if (!uId) return;
        const prev = repairCostMap.get(uId) || { laborCost: 0, partsCost: 0, totalRepairCost: 0 };
        const labor = Number(r.laborCost || 0);
        const parts = Number(r.partsCost || 0);
        const total = labor + parts;
        prev.laborCost += labor;
        prev.partsCost += parts;
        prev.totalRepairCost += total;
        if (r.status === "in_progress") {
          prev.activeOT = r.otNumber || `OT-#${r.id}`;
          prev.activeStatus = r.status;
          prev.startDate = r.startDate ? new Date(r.startDate) : new Date(r.createdAt);
        }
        repairCostMap.set(uId, prev);
      });

      // Unidades disponibles para la venta (incluyendo costo de adquisición + reacondicionamiento)
      const availableUnits = allUnits.filter((u: any) => u.status === "available");
      const availablePurchaseCostCents = availableUnits.reduce((sum: number, u: any) => sum + (Number(u.purchasePrice) || 0), 0);
      const availableRepairCostCents = availableUnits.reduce((sum: number, u: any) => sum + (repairCostMap.get(u.id)?.totalRepairCost || 0), 0);
      const availableCostCents = availablePurchaseCostCents + availableRepairCostCents;
      const availableSaleValueCents = availableUnits.reduce((sum: number, u: any) => sum + (Number(u.salePrice) || 0), 0);
      const availablePotentialProfitCents = Math.max(0, availableSaleValueCents - availableCostCents);
      const availableMarginPct = availableCostCents > 0 ? (availablePotentialProfitCents / availableCostCents) * 100 : 0;

      // Unidades en taller (reparación o diagnóstico)
      const workshopUnits = allUnits.filter((u: any) => ["in_repair", "in_diagnosis"].includes(u.status));
      const workshopUnitsCostCents = workshopUnits.reduce((sum: number, u: any) => sum + (Number(u.purchasePrice) || 0), 0);

      let workshopLaborCostCents = 0;
      let workshopPartsCostCents = 0;

      const workshopDetail = workshopUnits.map((u: any) => {
        const rep = repairCostMap.get(u.id);
        const labor = rep?.laborCost || 0;
        const parts = rep?.partsCost || 0;
        const repairCost = labor + parts;
        workshopLaborCostCents += labor;
        workshopPartsCostCents += parts;
        const purchasePrice = Number(u.purchasePrice || 0);
        const totalTiedCapital = purchasePrice + repairCost;
        const startDate = rep?.startDate || (u.updatedAt ? new Date(u.updatedAt) : new Date(u.createdAt));
        const daysInWorkshop = Math.max(0, Math.floor((todayMs - startDate.getTime()) / 86400000));

        return {
          id: u.id,
          code: u.code || `UNI-${u.id}`,
          brand: u.brand || "—",
          model: u.model || "—",
          type: u.type || "other",
          status: u.status,
          otNumber: rep?.activeOT || "—",
          purchasePrice,
          repairCost,
          totalTiedCapital,
          daysInWorkshop,
        };
      });

      const workshopTotalTiedCapitalCents = workshopUnitsCostCents + workshopLaborCostCents + workshopPartsCostCents;

      // Unidades vendidas
      const soldUnits = allUnits.filter((u: any) => u.status === "sold");
      const soldCostCents = soldUnits.reduce((sum: number, u: any) => sum + (Number(u.purchasePrice) || 0), 0);
      const soldRevenueCents = soldUnits.reduce((sum: number, u: any) => sum + (Number(u.salePrice) || 0), 0);

      // Unidades en garantía activa
      const inWarrantyUnits = allUnits.filter((u: any) => u.warrantyStatus === "active" || (u.warrantyMonths && u.warrantyMonths > 0 && u.status !== "scrapped"));

      // Desglose por Estado
      const STATUS_LABELS: Record<string, string> = {
        available: "Disponible para Venta",
        in_repair: "En Taller (Reparación)",
        in_diagnosis: "En Diagnóstico",
        sold: "Vendido",
        reserved: "Reservado",
        returned: "Devuelto / En Garantía",
        scrapped: "Baja / Desecho",
      };

      const byStatusMap = new Map<string, { count: number; costCents: number; saleValueCents: number }>();
      allUnits.forEach((u: any) => {
        const st = u.status || "unknown";
        const curr = byStatusMap.get(st) || { count: 0, costCents: 0, saleValueCents: 0 };
        curr.count += 1;
        curr.costCents += Number(u.purchasePrice || 0);
        curr.saleValueCents += Number(u.salePrice || 0);
        byStatusMap.set(st, curr);
      });

      const byStatus = Array.from(byStatusMap.entries()).map(([statusKey, val]) => ({
        statusKey,
        label: STATUS_LABELS[statusKey] || statusKey,
        count: val.count,
        pctOfTotal: allUnits.length > 0 ? Math.round((val.count / allUnits.length) * 1000) / 10 : 0,
        costCents: val.costCents,
        saleValueCents: val.saleValueCents,
      }));

      // Desglose por Tipo de Equipo
      const TYPE_LABELS: Record<string, string> = {
        laptop: "Laptops / Portátiles",
        tablet: "Tablets",
        phone: "Celulares / Teléfonos",
        monitor: "Monitores / Pantallas",
        charger: "Cargadores y Fuentes",
        accessory: "Accesorios y Periféricos",
        other: "Otros Equipos",
      };

      const byTypeMap = new Map<string, { totalCount: number; availableCount: number; workshopCount: number; costCents: number; saleValueCents: number }>();
      allUnits.forEach((u: any) => {
        const t = u.type || "other";
        const curr = byTypeMap.get(t) || { totalCount: 0, availableCount: 0, workshopCount: 0, costCents: 0, saleValueCents: 0 };
        curr.totalCount += 1;
        if (u.status === "available") {
          curr.availableCount += 1;
          curr.costCents += Number(u.purchasePrice || 0) + (repairCostMap.get(u.id)?.totalRepairCost || 0);
          curr.saleValueCents += Number(u.salePrice || 0);
        } else if (["in_repair", "in_diagnosis"].includes(u.status)) {
          curr.workshopCount += 1;
        }
        byTypeMap.set(t, curr);
      });

      const byType = Array.from(byTypeMap.entries()).map(([typeKey, val]) => {
        const potentialProfit = Math.max(0, val.saleValueCents - val.costCents);
        const marginPct = val.costCents > 0 ? Math.round((potentialProfit / val.costCents) * 1000) / 10 : 0;
        return {
          typeKey,
          label: TYPE_LABELS[typeKey] || typeKey,
          totalCount: val.totalCount,
          availableCount: val.availableCount,
          workshopCount: val.workshopCount,
          costCents: val.costCents,
          saleValueCents: val.saleValueCents,
          potentialProfitCents: potentialProfit,
          marginPct,
        };
      }).sort((a, b) => b.costCents - a.costCents);

      // Desglose por Marca
      const brandMap = new Map<string, { availableCount: number; costCents: number; saleValueCents: number }>();
      availableUnits.forEach((u: any) => {
        const b = (u.brand || "Sin marca").trim();
        const curr = brandMap.get(b) || { availableCount: 0, costCents: 0, saleValueCents: 0 };
        curr.availableCount += 1;
        curr.costCents += Number(u.purchasePrice || 0) + (repairCostMap.get(u.id)?.totalRepairCost || 0);
        curr.saleValueCents += Number(u.salePrice || 0);
        brandMap.set(b, curr);
      });

      const byBrand = Array.from(brandMap.entries()).map(([brand, val]) => {
        const profit = Math.max(0, val.saleValueCents - val.costCents);
        const marginPct = val.costCents > 0 ? Math.round((profit / val.costCents) * 1000) / 10 : 0;
        return {
          brand,
          availableCount: val.availableCount,
          costCents: val.costCents,
          saleValueCents: val.saleValueCents,
          potentialProfitCents: profit,
          marginPct,
        };
      }).sort((a, b) => b.costCents - a.costCents);

      // Análisis de Antigüedad (sólo inventario activo: excluyendo sold, returned y scrapped)
      const unsoldUnits = allUnits.filter((u: any) => ACTIVE_INVENTORY_STATUSES.has(u.status));
      let totalDaysSum = 0;
      const agingBuckets = {
        fresh: { label: "0 - 30 días (Rotación Rápida)", count: 0, costCents: 0, saleValueCents: 0 },
        normal: { label: "31 - 60 días (Stock Normal)", count: 0, costCents: 0, saleValueCents: 0 },
        attention: { label: "61 - 90 días (Atención / Observación)", count: 0, costCents: 0, saleValueCents: 0 },
        aging: { label: "+90 días (Inmovilizado / Envejecido)", count: 0, costCents: 0, saleValueCents: 0 },
      };

      unsoldUnits.forEach((u: any) => {
        const purchaseDate = u.purchaseDate ? new Date(u.purchaseDate) : new Date(u.createdAt);
        const days = Math.max(0, Math.floor((todayMs - purchaseDate.getTime()) / 86400000));
        totalDaysSum += days;

        const pCost = Number(u.purchasePrice || 0) + (repairCostMap.get(u.id)?.totalRepairCost || 0);
        const sVal = Number(u.salePrice || 0);

        if (days <= 30) {
          agingBuckets.fresh.count++;
          agingBuckets.fresh.costCents += pCost;
          agingBuckets.fresh.saleValueCents += sVal;
        } else if (days <= 60) {
          agingBuckets.normal.count++;
          agingBuckets.normal.costCents += pCost;
          agingBuckets.normal.saleValueCents += sVal;
        } else if (days <= 90) {
          agingBuckets.attention.count++;
          agingBuckets.attention.costCents += pCost;
          agingBuckets.attention.saleValueCents += sVal;
        } else {
          agingBuckets.aging.count++;
          agingBuckets.aging.costCents += pCost;
          agingBuckets.aging.saleValueCents += sVal;
        }
      });

      const avgDaysInStock = unsoldUnits.length > 0 ? Math.round(totalDaysSum / unsoldUnits.length) : 0;

      const stats = {
        total: allUnits.length,
        availableCount: availableUnits.length,
        availableCostCents,
        availableSaleValueCents,
        availablePotentialProfitCents,
        availableMarginPct: Math.round(availableMarginPct * 10) / 10,
        
        workshopCount: workshopUnits.length,
        inRepairCount: allUnits.filter((u: any) => u.status === "in_repair").length,
        inDiagnosisCount: allUnits.filter((u: any) => u.status === "in_diagnosis").length,
        workshopUnitsCostCents,
        workshopLaborCostCents,
        workshopPartsCostCents,
        workshopTotalTiedCapitalCents,
        workshopDetail,

        soldCount: soldUnits.length,
        soldCostCents,
        soldRevenueCents,
        inWarrantyCount: inWarrantyUnits.length,

        avgDaysInStock,
        agingBuckets,
        byStatus,
        byType,
        byBrand,

        totalCost: availableCostCents,
        totalSaleValue: availableSaleValueCents,
        potentialProfit: availablePotentialProfitCents,
        inRepair: workshopUnits.length,
        inWarranty: inWarrantyUnits.length,
        byStatusMap: Object.fromEntries(byStatusMap),
        byTypeMap: Object.fromEntries(byTypeMap),
      };

      return {
        units: allUnits,
        stats,
      };
    }),

  inventoryMovementsReport: protectedProcedure
    .input(z.object({
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      branchId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        return (MOCK_UNIT_EVENTS as any[]) || [];
      }
      return await db.select().from(unitEvents).orderBy(desc(unitEvents.createdAt));
    }),

  financeReport: protectedProcedure
    .input(z.object({
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      branchId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      if (!db) {
        let list = (MOCK_FINANCIAL_TRANSACTIONS as any[]) || [];
        if (targetBranchId) {
          list = list.filter((t: any) => t.branchId === targetBranchId || (!t.branchId && targetBranchId === 1));
        }
        return list;
      }

      let conditions: any[] = [];
      if (targetBranchId) {
        conditions.push(eq(financialTransactions.branchId, targetBranchId));
      }
      if (input?.startDate) {
        conditions.push(gte(financialTransactions.createdAt, new Date(input.startDate)));
      }
      if (input?.endDate) {
        conditions.push(lte(financialTransactions.createdAt, new Date(input.endDate + " 23:59:59")));
      }

      return await db
        .select()
        .from(financialTransactions)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(financialTransactions.createdAt));
    }),

  customersReport: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
    const db = await getDb();
    if (!db) return (MOCK_CUSTOMERS as any[]) || [];
    return await db.select().from(customers);
  }),
});

function buildXlsx(sheets: { name: string; data: any[][] }[]): string {
  const wb = XLSX.utils.book_new();
  for (const { name, data } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  return XLSX.write(wb, { type: "base64", bookType: "xlsx" });
}

function fmtCents(c: number): number { return Math.round(c) / 100; }
function dateHeader(from: string, to: string): string { return `Período: ${from} al ${to}`; }

export const reportsExcelRouter = router({
  financialExcel: protectedProcedure
    .input(z.object({ from: z.string(), to: z.string(), branchId: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      const { startDate: fromDate, endDate: toDate } = parseBoliviaDateRange(input.from, input.to);

      let txList: any[] = [];
      let opList: any[] = [];
      let salesList: any[] = [];
      let saleItemsList: any[] = [];
      let salePaymentsList: any[] = [];
      let unitsList: any[] = [];
      let repairsList: any[] = [];
      let returnsList: any[] = [];

      if (!db) {
        txList = (MOCK_FINANCIAL_TRANSACTIONS as any[]).filter((t: any) => {
          const d = new Date(t.createdAt);
          const branchMatch = !targetBranchId || t.branchId === targetBranchId || (!t.branchId && targetBranchId === 1);
          return d >= fromDate && d <= toDate && branchMatch;
        });
        opList = (MOCK_OPERATIONAL_EXPENSES as any[]) || [];
        salesList = (MOCK_SALES as any[]) || [];
        saleItemsList = (MOCK_SALE_ITEMS as any[]) || [];
        salePaymentsList = (MOCK_SALE_PAYMENTS as any[]) || [];
        unitsList = (MOCK_UNITS as any[]) || [];
        repairsList = (MOCK_REPAIRS as any[]) || [];
        returnsList = (MOCK_RETURNS as any[]) || [];
      } else {
        const txConditions = [gte(financialTransactions.createdAt, fromDate), lte(financialTransactions.createdAt, toDate)];
        const opConditions = targetBranchId ? [eq(operationalExpenses.branchId, targetBranchId)] : [];

        if (targetBranchId) {
          txConditions.push(eq(financialTransactions.branchId, targetBranchId));
        }

        [txList, opList, salesList, saleItemsList, salePaymentsList, unitsList, repairsList, returnsList] = await Promise.all([
          db.select().from(financialTransactions).where(and(...txConditions)),
          opConditions.length ? db.select().from(operationalExpenses).where(and(...opConditions)) : db.select().from(operationalExpenses),
          targetBranchId ? db.select().from(sales).where(eq(sales.branchId, targetBranchId)) : db.select().from(sales),
          db.select().from(saleItems),
          db.select().from(salePayments),
          targetBranchId ? db.select().from(units).where(eq(units.branchId, targetBranchId)) : db.select().from(units),
          db.select().from(repairs),
          db.select().from(returns),
        ]);
      }

      const pnl = computePeriodPnl({
        startDate: fromDate,
        endDate: toDate,
        branchId: targetBranchId,
        salesList,
        saleItemsList,
        salePaymentsList,
        unitsList,
        repairsList,
        expensesList: opList,
        returnsList,
      });

      const txHeaders = ["Fecha", "Tipo", "Categoría", "Método Pago", "Monto (Bs)", "Notas"];
      const txRows = txList.map((t: any) => [
        new Date(t.createdAt).toLocaleDateString("es-BO"),
        t.type === "income" ? "Ingreso" : "Egreso",
        t.category,
        t.paymentMethod || "cash",
        fmtCents(t.amount),
        t.notes || "",
      ]);

      const cashIncome = txList
        .filter((t: any) => t.type === "income" && t.category !== "transfer_between_registers")
        .reduce((s: number, t: any) => s + t.amount, 0);
      const cashExpense = txList
        .filter((t: any) => t.type === "expense" && t.category !== "transfer_between_registers")
        .reduce((s: number, t: any) => s + t.amount, 0);

      const summary = [
        [dateHeader(input.from, input.to)],
        [targetBranchId ? `Sucursal ID: ${targetBranchId}` : "Consolidado General (Todas las Sucursales)"],
        [],
        ["1. FLUJO DE CAJA REAL (SIN TRASPASOS INTERNOS)"],
        ["Entradas de Efectivo / QR / Banco (Bs)", fmtCents(cashIncome)],
        ["Salidas de Efectivo / QR / Banco (Bs)", fmtCents(cashExpense)],
        ["Flujo Neto de Caja (Bs)", fmtCents(cashIncome - cashExpense)],
        [],
        ["2. ESTADO DE RESULTADOS (P&L UNIFICADO)"],
        ["Ventas Netas (Bs)", fmtCents(pnl.netRevenueCents)],
        ["(-) Costo de Ventas + Taller (Bs)", fmtCents(pnl.totalCogsCents)],
        ["= Utilidad Bruta (Bs)", fmtCents(pnl.grossProfitCents)],
        ["(-) Garantías (Bs)", fmtCents(pnl.warrantyCostCents)],
        ["(-) Gastos Operativos Pagados (Bs)", fmtCents(pnl.operationalExpensesCents)],
        ["= Utilidad Neta Real (Bs)", fmtCents(pnl.netProfitCents)],
      ];

      const opRows = [
        ["Categoría", "Total (Bs)"],
        ...Object.entries(pnl.expensesByCategory).map(([cat, amt]) => [cat, fmtCents(amt)]),
      ];

      const base64 = buildXlsx([
        { name: "Transacciones", data: [txHeaders, ...txRows] },
        { name: "Resumen", data: summary },
        { name: "Gastos por Categoría", data: opRows },
      ]);

      return { base64, filename: `Reporte_Financiero_${input.from}_${input.to}.xlsx` };
    }),

  inventoryExcel: protectedProcedure
    .input(z.object({ cutoffDate: z.string().optional(), branchId: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      const cutoff = input.cutoffDate ? new Date(input.cutoffDate + "T23:59:59") : new Date();

      let unitList: any[] = [];
      let repairList: any[] = [];
      let purchaseList: any[] = [];

      if (!db) {
        unitList = (MOCK_UNITS as any[]).filter((u: any) => {
          const branchMatch = !targetBranchId || u.branchId === targetBranchId || (!u.branchId && targetBranchId === 1);
          return ACTIVE_INVENTORY_STATUSES.has(u.status) && new Date(u.createdAt) <= cutoff && branchMatch;
        });
        repairList = (MOCK_REPAIRS as any[]).filter((r: any) => r.status === "completed");
        purchaseList = (MOCK_PURCHASES as any[]) || [];
      } else {
        const activeStatusesArr = Array.from(ACTIVE_INVENTORY_STATUSES) as any[];
        const unitConditions = [inArray(units.status, activeStatusesArr), lte(units.createdAt, cutoff)];
        if (targetBranchId) {
          unitConditions.push(eq(units.branchId, targetBranchId));
        }

        [unitList, repairList, purchaseList] = await Promise.all([
          db.select().from(units).where(and(...unitConditions)),
          db.select({ unitId: repairs.unitId, laborCost: repairs.laborCost, partsCost: repairs.partsCost })
            .from(repairs).where(eq(repairs.status, "completed")),
          db.select().from(purchases),
        ]);
      }

      const purchaseMap = new Map<number, any>();
      for (const p of purchaseList as any[]) purchaseMap.set(p.id, p);

      const repMap = new Map<number, number>();
      for (const r of repairList as any[]) repMap.set(r.unitId, (repMap.get(r.unitId)||0)+(r.laborCost||0)+(r.partsCost||0));

      const today = cutoff.getTime();
      const headers = ["Código", "Marca", "Modelo", "Tipo", "Estado", "Cond.", "Fecha de Compra", "P. Compra (Bs)", "Costo Reparación (Bs)", "Costo Total (Bs)", "P. Venta (Bs)", "Días en Inventario", "Fecha Registro"];
      const rows = (unitList as any[]).map((u: any) => {
        const repCost = repMap.get(u.id) || 0;
        const p = u.purchaseId ? purchaseMap.get(u.purchaseId) : null;
        const rawDate = u.purchaseDate || (p ? (p.orderDate || p.createdAt) : u.createdAt);
        const pDate = rawDate ? new Date(rawDate) : null;
        const days = Math.max(0, Math.round((today - new Date(u.createdAt).getTime()) / 86400000));
        return [
          u.code, u.brand, u.model, u.type, u.status, u.condition || "—",
          pDate && !isNaN(pDate.getTime()) ? pDate.toLocaleDateString("es-BO") : "—",
          fmtCents(u.purchasePrice || 0), fmtCents(repCost),
          fmtCents((u.purchasePrice||0) + repCost),
          fmtCents(u.salePrice || 0), days,
          new Date(u.createdAt).toLocaleDateString("es-BO"),
        ];
      });

      const totalCost = (unitList as any[]).reduce((s:number,u:any)=>s+(u.purchasePrice||0)+(repMap.get(u.id)||0),0);
      const totalSalePotential = (unitList as any[]).reduce((s:number,u:any)=>s+(u.salePrice||0),0);
      const summary = [
        [`Inventario al ${cutoff.toLocaleDateString("es-BO")}`],
        [targetBranchId ? `Sucursal ID: ${targetBranchId}` : "Consolidado General"],
        [],
        ["Total unidades", unitList.length],
        ["Costo total inventario (Bs)", fmtCents(totalCost)],
        ["Potencial de venta (Bs)", fmtCents(totalSalePotential)],
        ["Margen potencial (Bs)", fmtCents(totalSalePotential - totalCost)],
      ];

      const base64 = buildXlsx([
        { name: "Inventario", data: [headers, ...rows] },
        { name: "Resumen", data: summary },
      ]);

      return { base64, filename: `Inventario_${cutoff.toISOString().split("T")[0]}.xlsx` };
    }),

  profitabilityExcel: protectedProcedure
    .input(z.object({ from: z.string(), to: z.string(), branchId: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      const db = await getDb();
      const { startDate: fromDate, endDate: toDate } = parseBoliviaDateRange(input.from, input.to);

      let saleData: any[] = [];
      let allRepairs: any[] = [];

      if (!db) {
        allRepairs = (MOCK_REPAIRS as any[]) || [];
        const repMap = buildUnitRepairCostMap(allRepairs, false);
        for (const si of (MOCK_SALE_ITEMS as any[])) {
          const s = (MOCK_SALES as any[]).find((sale: any) => sale.id === si.saleId && sale.status === "completed");
          if (!s) continue;
          const sDate = new Date(s.createdAt);
          if (sDate < fromDate || sDate > toDate) continue;
          if (targetBranchId && s.branchId !== targetBranchId && !(s.branchId === undefined && targetBranchId === 1)) continue;

          const u = (MOCK_UNITS as any[]).find((unit: any) => unit.id === si.unitId);
          const repCost = u?.id ? (repMap.get(u.id)?.completedCostCents || 0) : 0;
          saleData.push({
            saleId: s.id,
            saleNumber: s.saleNumber,
            saleDate: s.createdAt,
            paymentMethod: s.paymentMethod,
            brand: u?.brand,
            model: u?.model,
            type: u?.type,
            quantity: si.quantity || 1,
            revenue: si.subtotal || si.finalUnitPrice || 0,
            purchasePrice: u?.purchasePrice || 0,
            repairCost: repCost,
          });
        }
      } else {
        const conditions = [
          eq(sales.status, "completed"),
          gte(sales.createdAt, fromDate),
          lte(sales.createdAt, toDate),
        ];
        if (targetBranchId) {
          conditions.push(eq(sales.branchId, targetBranchId));
        }

        const [rawRows, dbRepairs] = await Promise.all([
          db
            .select({
              saleId: sales.id,
              unitId: saleItems.unitId,
              saleNumber: sales.saleNumber,
              saleDate: sales.createdAt,
              paymentMethod: sales.paymentMethod,
              brand: units.brand,
              model: units.model,
              type: units.type,
              quantity: saleItems.quantity,
              revenue: saleItems.subtotal,
              purchasePrice: units.purchasePrice,
            })
            .from(saleItems)
            .leftJoin(sales, eq(saleItems.saleId, sales.id))
            .leftJoin(units, eq(saleItems.unitId, units.id))
            .where(and(...conditions))
            .orderBy(desc(sales.createdAt)),
          db.select().from(repairs),
        ]);
        const repMap = buildUnitRepairCostMap(dbRepairs as any[], false);
        saleData = rawRows.map((r: any) => ({
          ...r,
          repairCost: r.unitId ? (repMap.get(r.unitId)?.completedCostCents || 0) : 0,
        }));
      }

      const detailHeaders = [
        "Nº Venta", "Fecha", "Marca", "Modelo", "Tipo",
        "Cant.", "Precio Venta (Bs)", "Costo Unit. (Bs)", "Costo Taller (Bs)",
        "Costo Total (Bs)", "Margen (Bs)", "Margen %", "Método Pago",
      ];
      const detailRows = saleData.map((r: any) => {
        const rev = r.revenue ?? 0;
        const cost = ((r.purchasePrice ?? 0) * (r.quantity ?? 1)) + (r.repairCost ?? 0);
        const margin = rev - cost;
        const pct = rev > 0 ? ((margin / rev) * 100).toFixed(2) : "0.00";
        return [
          r.saleNumber,
          new Date(r.saleDate).toLocaleDateString("es-BO"),
          r.brand ?? "—",
          r.model ?? "—",
          r.type ?? "—",
          r.quantity ?? 1,
          fmtCents(rev),
          fmtCents(r.purchasePrice ?? 0),
          fmtCents(r.repairCost ?? 0),
          fmtCents(cost),
          fmtCents(margin),
          pct + "%",
          r.paymentMethod ?? "cash",
        ];
      });

      const totalRev = saleData.reduce((s: number, r: any) => s + (r.revenue ?? 0), 0);
      const totalCost = saleData.reduce((s: number, r: any) => s + ((r.purchasePrice ?? 0) * (r.quantity ?? 1)) + (r.repairCost ?? 0), 0);
      const totalMargin = totalRev - totalCost;
      const avgMargin = totalRev > 0 ? ((totalMargin / totalRev) * 100).toFixed(2) : "0.00";

      const summaryData = [
        [dateHeader(input.from, input.to)],
        [targetBranchId ? `Sucursal ID: ${targetBranchId}` : "Consolidado General"],
        ["REPORTE DE RENTABILIDAD POR PRODUCTO"],
        [],
        ["Ingresos Totales (Bs)", fmtCents(totalRev)],
        ["Costo Total de Ventas (Bs)", fmtCents(totalCost)],
        ["Margen Bruto (Bs)", fmtCents(totalMargin)],
        ["Margen Bruto (%)", avgMargin + "%"],
        [],
        ["Total líneas de venta", saleData.length],
        ["Generado el", new Date().toLocaleString("es-BO")],
      ];

      const base64 = buildXlsx([
        { name: "Detalle Ventas", data: [detailHeaders, ...detailRows] },
        { name: "Resumen", data: summaryData },
      ]);

      return { base64, filename: `Rentabilidad_Productos_${input.from}_${input.to}.xlsx` };
    }),
});
