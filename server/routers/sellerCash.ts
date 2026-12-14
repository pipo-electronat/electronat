import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import {
  getDb,
  syncMocksToDisk,
  MOCK_SELLER_CASH_REGISTERS,
  MOCK_SELLER_PARTIAL_DELIVERIES,
  MOCK_SELLER_CASH_EXPENSES,
  MOCK_OPERATIONAL_EXPENSES,
  MOCK_FINANCIAL_TRANSACTIONS,
  MOCK_USERS,
  MOCK_BRANCHES,
  MOCK_CASH_CLOSURES,
  MOCK_SALES,
} from "../db";
import { toPlainObject } from "../_core/serialize";
import { 
  sellerCashRegisters, 
  sellerPartialDeliveries, 
  sellerCashExpenses,
  financialTransactions,
  operationalExpenses,
  sales,
  users,
  branches,
  cashClosures,
} from "../../drizzle/schema";
import { eq, and, desc, ne, sql } from "drizzle-orm";
import { getLocalDateKey } from "../_core/date_utils";

function buildRawBoxSalesWindowSql(box: { date: string; openedAt?: Date | string | null; closedAt?: Date | string | null }) {
  const openedAtStr = box.openedAt ? new Date(box.openedAt).toISOString().slice(0, 19).replace("T", " ") : null;
  const closedAtStr = box.closedAt ? new Date(box.closedAt).toISOString().slice(0, 19).replace("T", " ") : null;
  if (openedAtStr && closedAtStr) {
    return sql`AND createdAt >= ${openedAtStr} AND createdAt <= ${closedAtStr}`;
  }
  return sql`
    AND DATE(DATE_SUB(createdAt, INTERVAL 4 HOUR)) = ${box.date}
    ${openedAtStr ? sql`AND createdAt >= ${openedAtStr}` : sql``}
  `;
}

function computeBoxExpectedAndDiff(box: {
  initialCash?: number | null;
  salesCash?: number | null;
  salesQr?: number | null;
  salesTransfer?: number | null;
  partialDeliveriesCash?: number | null;
  totalExpenses?: number | null;
  reportedCash?: number | null;
  reportedQr?: number | null;
  reportedTransfer?: number | null;
}) {
  const expectedCash = (box.initialCash || 0) + (box.salesCash || 0) - (box.partialDeliveriesCash || 0) - (box.totalExpenses || 0);
  const expectedQr = box.salesQr || 0;
  const expectedTransfer = box.salesTransfer || 0;
  return {
    expectedCash,
    expectedQr,
    expectedTransfer,
    differenceCash: (box.reportedCash || 0) - expectedCash,
    differenceQr: (box.reportedQr || 0) - expectedQr,
    differenceTransfer: (box.reportedTransfer || 0) - expectedTransfer,
  };
}

function resolveTargetBranchId(inputBranchId: number | undefined, ctxBranchId: number | undefined): number | null {
  if (inputBranchId !== undefined) {
    return inputBranchId > 0 ? inputBranchId : null;
  }
  if (ctxBranchId && ctxBranchId > 0) {
    return ctxBranchId;
  }
  return null;
}

/**
 * Router para el sistema de cajas de vendedores
 * Gestiona aperturas, cierres, entregas parciales y gastos
 */
export const sellerCashRouter = router({
  
  // ═══════════════════════════════════════════════════════════════
  // ENDPOINTS PARA VENDEDOR
  // ═══════════════════════════════════════════════════════════════
  
  /**
   * Obtener estado de mi caja del día actual
   */
  getMyBoxStatus: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    const userId = ctx.user?.id;
    if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
    
    const today = getLocalDateKey();

    if (!db) {
      const cashRegisters = MOCK_SELLER_CASH_REGISTERS
        .filter((cr: any) => cr.sellerId === userId && cr.date === today)
        .sort((a: any, b: any) => (b.turnNumber || 1) - (a.turnNumber || 1));

      const activeCashRegister = cashRegisters.find(
        (cr: any) => cr.closingStatus !== "approved" && cr.closingStatus !== "forced_closed"
      );

      if (!activeCashRegister) {
        return { hasBox: false, box: null };
      }

      const initialCash = activeCashRegister.initialCash || 0;
      const salesCash = activeCashRegister.salesCash || 0;
      const partialDeliveriesCash = activeCashRegister.partialDeliveriesCash || 0;
      const totalExpenses = activeCashRegister.totalExpenses || 0;

      const expectedCash = initialCash + salesCash - partialDeliveriesCash - totalExpenses;
      const expectedQr = activeCashRegister.salesQr || 0;
      const expectedTransfer = activeCashRegister.salesTransfer || 0;

      return {
        hasBox: true,
        box: {
          ...activeCashRegister,
          expectedCash,
          expectedQr,
          expectedTransfer,
        },
      };
    }
    
    // Buscar la ÚLTIMA caja del día que NO esté cerrada (open o pending)
    // O si todas están cerradas, retornar que no tiene caja activa
    const cashRegisters = await db
      .select()
      .from(sellerCashRegisters)
      .where(
        and(
          eq(sellerCashRegisters.sellerId, userId),
          eq(sellerCashRegisters.date, today)
        )
      )
      .orderBy(desc(sellerCashRegisters.turnNumber));
    
    // Buscar la primera caja que no esté cerrada (approved o forced_closed)
    const activeCashRegister = cashRegisters.find(
      (cr: any) => cr.closingStatus !== "approved" && cr.closingStatus !== "forced_closed"
    );
    
    if (!activeCashRegister) {
      return { hasBox: false, box: null };
    }
    
    // Calcular totales esperados
    const expectedCash = activeCashRegister.initialCash + activeCashRegister.salesCash - activeCashRegister.partialDeliveriesCash - activeCashRegister.totalExpenses;
    const expectedQr = activeCashRegister.salesQr;
    const expectedTransfer = activeCashRegister.salesTransfer;
    
    return toPlainObject({
      hasBox: true,
      box: {
        ...activeCashRegister,
        expectedCash,
        expectedQr,
        expectedTransfer,
      }
    });
  }),
  
  /**
   * Solicitar apertura de caja
   */
  requestOpening: protectedProcedure
    .input(z.object({
      initialCash: z.number().min(0),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      const userId = ctx.user?.id;
      if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
      
      // Verificar que el usuario es vendedor
      if (ctx.user?.role !== "seller" && ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo vendedores pueden solicitar apertura de caja" });
      }
      
      const today = getLocalDateKey();
      const branchId = ctx.branchId || 1;

      if (!db) {
        const existingBoxes = MOCK_SELLER_CASH_REGISTERS
          .filter((b: any) => b.sellerId === userId && b.date === today)
          .sort((a: any, b: any) => (b.turnNumber || 1) - (a.turnNumber || 1));

        const activeBox = existingBoxes.find(
          (box: any) => box.closingStatus !== "approved" && box.closingStatus !== "forced_closed"
        );

        if (activeBox) {
          if (activeBox.openingStatus === "rejected") {
            const idx = MOCK_SELLER_CASH_REGISTERS.findIndex((b: any) => b.id === activeBox.id);
            if (idx >= 0) MOCK_SELLER_CASH_REGISTERS.splice(idx, 1);
          } else {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Ya tienes una caja activa (Turno #${activeBox.turnNumber}). Debes cerrarla antes de abrir una nueva.`
            });
          }
        }

        const maxTurnNumber = existingBoxes.length > 0 
          ? Math.max(...existingBoxes.map((b: any) => b.turnNumber || 1))
          : 0;
        const nextTurnNumber = maxTurnNumber + 1;

        const newId = MOCK_SELLER_CASH_REGISTERS.length > 0
          ? Math.max(...MOCK_SELLER_CASH_REGISTERS.map((b: any) => b.id || 0)) + 1
          : 1;

        const newBox = {
          id: newId,
          sellerId: userId,
          branchId,
          date: today,
          turnNumber: nextTurnNumber,
          openingStatus: "pending",
          initialCash: Math.round(input.initialCash * 100),
          openedAt: new Date(),
          openingNotes: input.notes || null,
          closingStatus: "open",
          salesCash: 0,
          salesQr: 0,
          salesTransfer: 0,
          partialDeliveriesCash: 0,
          totalExpenses: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        MOCK_SELLER_CASH_REGISTERS.push(newBox);
        syncMocksToDisk();
        return { 
          success: true, 
          message: "Solicitud de apertura enviada. Espera la aprobación del administrador.",
          cashRegisterId: newId 
        };
      }
      
      // Calcular el siguiente turnNumber para hoy
      const existingBoxes = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            eq(sellerCashRegisters.sellerId, userId),
            eq(sellerCashRegisters.date, today)
          )
        )
        .orderBy(desc(sellerCashRegisters.turnNumber));

      // Verificar si hay alguna caja activa (no cerrada)
      const activeBox = existingBoxes.find(
        (box: any) => box.closingStatus !== "approved" && box.closingStatus !== "forced_closed"
      );

      if (activeBox) {
        // Si hay una caja activa y fue rechazada, eliminarla para permitir nueva solicitud
        if (activeBox.openingStatus === "rejected") {
          await db.delete(sellerCashRegisters).where(eq(sellerCashRegisters.id, activeBox.id));
        } else {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Ya tienes una caja activa (Turno #${activeBox.turnNumber}). Debes cerrarla antes de abrir una nueva.`
          });
        }
      }

      // Calcular el siguiente número de turno
      const maxTurnNumber = existingBoxes.length > 0 
        ? Math.max(...existingBoxes.map((b: any) => b.turnNumber || 1))
        : 0;
      const nextTurnNumber = maxTurnNumber + 1;
      
      // Crear solicitud de apertura
      const [result] = await db.insert(sellerCashRegisters).values({
        sellerId: userId,
        branchId: branchId,
        date: today,
        turnNumber: nextTurnNumber,
        openingStatus: "pending",
        initialCash: Math.round(input.initialCash * 100), // Convertir a centavos
        openedAt: new Date(),
        openingNotes: input.notes || null,
        closingStatus: "open",
      });
      
      return { 
        success: true, 
        message: "Solicitud de apertura enviada. Espera la aprobación del administrador.",
        cashRegisterId: Number((result as any).insertId ?? 0)
      };
    }),
  
  /**
   * Solicitar entrega parcial de efectivo
   */
  requestPartialDelivery: protectedProcedure
    .input(z.object({
      amount: z.number().min(1),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      const userId = ctx.user?.id;
      if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
      
      const today = getLocalDateKey();

      if (!db) {
        const cashRegister = MOCK_SELLER_CASH_REGISTERS.find(
          (cr: any) => cr.sellerId === userId && cr.date === today && cr.closingStatus === "open"
        );
        if (!cashRegister) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
        }
        if (cashRegister.openingStatus !== "approved") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada" });
        }
        const availableCash = (cashRegister.initialCash || 0) + (cashRegister.salesCash || 0) - (cashRegister.partialDeliveriesCash || 0) - (cashRegister.totalExpenses || 0);
        if (input.amount * 100 > availableCash) {
          throw new TRPCError({ 
            code: "BAD_REQUEST", 
            message: `No tienes suficiente efectivo. Disponible: Bs. ${(availableCash / 100).toFixed(2)}` 
          });
        }
        const newId = MOCK_SELLER_PARTIAL_DELIVERIES.length > 0
          ? Math.max(...MOCK_SELLER_PARTIAL_DELIVERIES.map((d: any) => d.id || 0)) + 1
          : 1;
        MOCK_SELLER_PARTIAL_DELIVERIES.push({
          id: newId,
          cashRegisterId: cashRegister.id,
          sellerId: userId,
          amount: Math.round(input.amount * 100),
          status: "pending",
          notes: input.notes || null,
          requestedAt: new Date(),
        });
        syncMocksToDisk();
        return { 
          success: true, 
          message: "Solicitud de entrega parcial enviada. Espera la aprobación del administrador." 
        };
      }
      
      // Obtener caja actual
      const [cashRegister] = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            eq(sellerCashRegisters.sellerId, userId),
            eq(sellerCashRegisters.date, today),
            eq(sellerCashRegisters.closingStatus, "open")
          )
        )
        .limit(1);
      
      if (!cashRegister) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
      }
      
      if (cashRegister.openingStatus !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada" });
      }
      
      // Verificar que tenga suficiente efectivo
      const availableCash = cashRegister.initialCash + cashRegister.salesCash - cashRegister.partialDeliveriesCash - cashRegister.totalExpenses;
      if (input.amount * 100 > availableCash) {
        throw new TRPCError({ 
          code: "BAD_REQUEST", 
          message: `No tienes suficiente efectivo. Disponible: Bs. ${(availableCash / 100).toFixed(2)}` 
        });
      }
      
      // Crear solicitud de entrega parcial
      await db.insert(sellerPartialDeliveries).values({
        cashRegisterId: cashRegister.id,
        sellerId: userId,
        amount: Math.round(input.amount * 100),
        status: "pending",
        notes: input.notes || null,
      });
      
      return { 
        success: true, 
        message: "Solicitud de entrega parcial enviada. Espera la aprobación del administrador." 
      };
    }),
  
  /**
   * Solicitar gasto desde caja
   */
  requestExpense: protectedProcedure
    .input(z.object({
      amount: z.number().min(1),
      concept: z.string().min(1),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      const userId = ctx.user?.id;
      if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
      
      const today = getLocalDateKey();

      if (!db) {
        const cashRegister = MOCK_SELLER_CASH_REGISTERS.find(
          (cr: any) => cr.sellerId === userId && cr.date === today && cr.closingStatus === "open"
        );
        if (!cashRegister) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
        }
        if (cashRegister.openingStatus !== "approved") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada" });
        }
        const newId = MOCK_SELLER_CASH_EXPENSES.length > 0
          ? Math.max(...MOCK_SELLER_CASH_EXPENSES.map((e: any) => e.id || 0)) + 1
          : 1;
        MOCK_SELLER_CASH_EXPENSES.push({
          id: newId,
          cashRegisterId: cashRegister.id,
          sellerId: userId,
          amount: Math.round(input.amount * 100),
          concept: input.concept,
          status: "pending",
          notes: input.notes || null,
          requestedAt: new Date(),
        });
        syncMocksToDisk();
        return { 
          success: true, 
          message: "Solicitud de gasto enviada. Espera la aprobación del administrador." 
        };
      }
      
      // Obtener caja actual
      const [cashRegister] = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            eq(sellerCashRegisters.sellerId, userId),
            eq(sellerCashRegisters.date, today),
            eq(sellerCashRegisters.closingStatus, "open")
          )
        )
        .limit(1);
      
      if (!cashRegister) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
      }
      
      if (cashRegister.openingStatus !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada" });
      }
      
      // Crear solicitud de gasto
      await db.insert(sellerCashExpenses).values({
        cashRegisterId: cashRegister.id,
        sellerId: userId,
        amount: Math.round(input.amount * 100),
        concept: input.concept,
        status: "pending",
        notes: input.notes || null,
      });
      
      return { 
        success: true, 
        message: "Solicitud de gasto enviada. Espera la aprobación del administrador." 
      };
    }),
  
  /**
   * Solicitar cierre de caja
   */
  requestClosing: protectedProcedure
    .input(z.object({
      reportedCash: z.number().min(0),
      reportedQr: z.number().min(0),
      reportedTransfer: z.number().min(0),
      differenceJustification: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      const userId = ctx.user?.id;
      if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
      
      const today = getLocalDateKey();

      if (!db) {
        const cashRegister = MOCK_SELLER_CASH_REGISTERS.find(
          (cr: any) => cr.sellerId === userId && cr.date === today && cr.closingStatus === "open"
        );
        if (!cashRegister) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
        }
        if (cashRegister.openingStatus !== "approved") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada para poder cerrarla" });
        }
        const expectedCash = (cashRegister.initialCash || 0) + (cashRegister.salesCash || 0) - (cashRegister.partialDeliveriesCash || 0) - (cashRegister.totalExpenses || 0);
        const expectedQr = cashRegister.salesQr || 0;
        const expectedTransfer = cashRegister.salesTransfer || 0;

        const reportedCashCents = Math.round(input.reportedCash * 100);
        const reportedQrCents = Math.round(input.reportedQr * 100);
        const reportedTransferCents = Math.round(input.reportedTransfer * 100);

        const differenceCash = reportedCashCents - expectedCash;
        const differenceQr = reportedQrCents - expectedQr;
        const differenceTransfer = reportedTransferCents - expectedTransfer;

        const totalDifference = Math.abs(differenceCash) + Math.abs(differenceQr) + Math.abs(differenceTransfer);
        if (totalDifference > 1000 && !input.differenceJustification) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Diferencia significativa detectada (Bs. ${(totalDifference/100).toFixed(2)}). Debes proporcionar una justificación.`
          });
        }

        cashRegister.closingStatus = "pending";
        cashRegister.reportedCash = reportedCashCents;
        cashRegister.reportedQr = reportedQrCents;
        cashRegister.reportedTransfer = reportedTransferCents;
        cashRegister.differenceCash = differenceCash;
        cashRegister.differenceQr = differenceQr;
        cashRegister.differenceTransfer = differenceTransfer;
        cashRegister.differenceJustification = input.differenceJustification || null;
        cashRegister.closedAt = new Date();
        cashRegister.updatedAt = new Date();

        syncMocksToDisk();

        return { 
          success: true, 
          message: "Solicitud de cierre enviada. Espera la aprobación del administrador.",
          differences: {
            cash: differenceCash / 100,
            qr: differenceQr / 100,
            transfer: differenceTransfer / 100,
            total: totalDifference / 100,
          },
          expected: {
            cash: expectedCash / 100,
            qr: expectedQr / 100,
            transfer: expectedTransfer / 100,
          },
        };
      }
      
      // Obtener caja actual
      const [cashRegister] = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            eq(sellerCashRegisters.sellerId, userId),
            eq(sellerCashRegisters.date, today),
            eq(sellerCashRegisters.closingStatus, "open")
          )
        )
        .limit(1);
      
      if (!cashRegister) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No tienes una caja abierta" });
      }
      
      if (cashRegister.openingStatus !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Tu caja aún no ha sido aprobada para poder cerrarla" });
      }
      
      // ═══════════════════════════════════════════════════════════════
      // CÁLCULO AUTOMÁTICO DE DIFERENCIAS (CRÍTICO #1 - AUDITORÍA)
      // ═══════════════════════════════════════════════════════════════
      
      // Efectivo esperado en sistema
      const expectedCash = cashRegister.initialCash 
        + cashRegister.salesCash 
        - cashRegister.partialDeliveriesCash 
        - cashRegister.totalExpenses;
      
      // QR esperado (solo ventas, sin deducciones)
      const expectedQr = cashRegister.salesQr;
      
      // Transfer esperado (solo ventas, sin deducciones)
      const expectedTransfer = cashRegister.salesTransfer;
      
      // Calcular diferencias (reportado - esperado)
      const reportedCashCents = Math.round(input.reportedCash * 100);
      const reportedQrCents = Math.round(input.reportedQr * 100);
      const reportedTransferCents = Math.round(input.reportedTransfer * 100);
      
      const differenceCash = reportedCashCents - expectedCash;
      const differenceQr = reportedQrCents - expectedQr;
      const differenceTransfer = reportedTransferCents - expectedTransfer;
      
      // Validación: diferencias mayores a Bs. 10 requieren justificación
      const totalDifference = Math.abs(differenceCash) + Math.abs(differenceQr) + Math.abs(differenceTransfer);
      const significantDifference = totalDifference > 1000; // > Bs. 10.00
      
      if (significantDifference && !input.differenceJustification) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Diferencia significativa detectada (Bs. ${(totalDifference/100).toFixed(2)}). Debes proporcionar una justificación.`
        });
      }
      
      // Actualizar con datos de cierre y diferencias calculadas
      await db
        .update(sellerCashRegisters)
        .set({
          closingStatus: "pending",
          reportedCash: reportedCashCents,
          reportedQr: reportedQrCents,
          reportedTransfer: reportedTransferCents,
          differenceCash,              // ✅ Calculado automáticamente
          differenceQr,                // ✅ NUEVO
          differenceTransfer,          // ✅ NUEVO
          differenceJustification: input.differenceJustification || null,
          closedAt: new Date(),
        })
        .where(eq(sellerCashRegisters.id, cashRegister.id));
      
      return { 
        success: true, 
        message: "Solicitud de cierre enviada. Espera la aprobación del administrador.",
        differences: {
          cash: differenceCash / 100,
          qr: differenceQr / 100,
          transfer: differenceTransfer / 100,
          total: totalDifference / 100,
        },
        expected: {
          cash: expectedCash / 100,
          qr: expectedQr / 100,
          transfer: expectedTransfer / 100,
        },
      };
    }),
  
  /**
   * Obtener historial de mis cajas
   */
  getMyHistory: protectedProcedure
    .input(z.object({
      limit: z.number().optional().default(10),
    }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      const userId = ctx.user?.id;
      if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });

      if (!db) {
        const history = MOCK_SELLER_CASH_REGISTERS
          .filter((b: any) => b.sellerId === userId)
          .sort((a: any, b: any) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime())
          .slice(0, input.limit);
        return toPlainObject(history);
      }
      
      const history = await db
        .select()
        .from(sellerCashRegisters)
        .where(eq(sellerCashRegisters.sellerId, userId))
        .orderBy(desc(sellerCashRegisters.date))
        .limit(input.limit);
      
      return toPlainObject(history);
    }),
  
  /**
   * Obtener solicitudes pendientes (entregas y gastos)
   */
  getMyPendingRequests: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    const userId = ctx.user?.id;
    if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });

    if (!db) {
      const pendingDeliveries = MOCK_SELLER_PARTIAL_DELIVERIES
        .filter((d: any) => d.sellerId === userId && d.status === "pending");
      const pendingExpenses = MOCK_SELLER_CASH_EXPENSES
        .filter((e: any) => e.sellerId === userId && e.status === "pending");
      return toPlainObject({ pendingDeliveries, pendingExpenses });
    }
    
    const [pendingDeliveries, pendingExpenses] = await Promise.all([
      db.select().from(sellerPartialDeliveries)
        .where(
          and(
            eq(sellerPartialDeliveries.sellerId, userId),
            eq(sellerPartialDeliveries.status, "pending")
          )
        ),
      db.select().from(sellerCashExpenses)
        .where(
          and(
            eq(sellerCashExpenses.sellerId, userId),
            eq(sellerCashExpenses.status, "pending")
          )
        ),
    ]);
    
    return toPlainObject({
      pendingDeliveries,
      pendingExpenses,
    });
  }),

  // ═══════════════════════════════════════════════════════════════
  // ENDPOINTS PARA ADMINISTRADOR
  // ═══════════════════════════════════════════════════════════════
  
  /**
   * Listar todas las cajas (filtradas por fecha y sucursal)
   */
  admin_listAllBoxes: protectedProcedure
    .input(z.object({
      date: z.string().optional(),
      branchId: z.number().optional(),
      status: z.enum(["all", "open", "pending", "approved", "rejected"]).optional().default("all"),
    }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden ver todas las cajas" });
      }

      if (!db) {
        const today = input.date || getLocalDateKey();
        const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);

        let list = MOCK_SELLER_CASH_REGISTERS;
        if (today) {
          list = list.filter((b: any) => b.date === today);
        }
        if (targetBranchId) {
          list = list.filter((b: any) => (b.branchId || 1) === targetBranchId);
        }
        if (input.status && input.status !== "all") {
          list = list.filter((b: any) => b.closingStatus === input.status);
        }

        const boxes = list.map((b: any) => {
          const seller = MOCK_USERS.find((u: any) => u.id === b.sellerId);
          const branch = MOCK_BRANCHES.find((br: any) => br.id === b.branchId) || { id: b.branchId || 1, name: "Sucursal" };
          return {
            cashRegister: b,
            seller: {
              id: seller?.id || b.sellerId,
              name: seller?.name || "Vendedor",
              username: seller?.username || "vendedor",
            },
            branch: {
              id: branch.id,
              name: branch.name,
            },
          };
        }).sort((a: any, b: any) => (b.cashRegister.turnNumber || 1) - (a.cashRegister.turnNumber || 1));

        return toPlainObject(boxes);
      }
      
      const today = input.date || getLocalDateKey();
      
      let conditions = [eq(sellerCashRegisters.date, today)];
      
      const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);
      if (targetBranchId) {
        conditions.push(eq(sellerCashRegisters.branchId, targetBranchId));
      }
      
      if (input.status !== "all") {
        conditions.push(eq(sellerCashRegisters.closingStatus, input.status));
      }
      
      const boxes = await db
        .select({
          cashRegister: sellerCashRegisters,
          seller: {
            id: users.id,
            name: users.name,
            username: users.username,
          },
          branch: {
            id: branches.id,
            name: branches.name,
          },
        })
        .from(sellerCashRegisters)
        .leftJoin(users, eq(sellerCashRegisters.sellerId, users.id))
        .leftJoin(branches, eq(sellerCashRegisters.branchId, branches.id))
        .where(and(...conditions))
        .orderBy(desc(sellerCashRegisters.turnNumber), desc(sellerCashRegisters.createdAt));
      
      return toPlainObject(boxes);
    }),
  
  /**
   * Obtener todas las solicitudes pendientes de aprobación
   */
  admin_getPendingRequests: protectedProcedure
    .input(z.object({ branchId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      if (!db) {
        const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);

        let boxes = MOCK_SELLER_CASH_REGISTERS;
        if (targetBranchId) {
          boxes = boxes.filter((b: any) => (b.branchId || 1) === targetBranchId);
        }

        const pendingOpenings = boxes
          .filter((b: any) => b.openingStatus === "pending")
          .map((b: any) => {
            const seller = MOCK_USERS.find((u: any) => u.id === b.sellerId);
            return {
              cashRegister: b,
              seller: { id: seller?.id || b.sellerId, name: seller?.name || "Vendedor", username: seller?.username || "vendedor" }
            };
          });

        const pendingClosings = boxes
          .filter((b: any) => b.closingStatus === "pending")
          .map((b: any) => {
            const seller = MOCK_USERS.find((u: any) => u.id === b.sellerId);
            return {
              cashRegister: b,
              seller: { id: seller?.id || b.sellerId, name: seller?.name || "Vendedor", username: seller?.username || "vendedor" }
            };
          });

        const pendingDeliveries = MOCK_SELLER_PARTIAL_DELIVERIES
          .filter((d: any) => d.status === "pending")
          .map((d: any) => {
            const seller = MOCK_USERS.find((u: any) => u.id === d.sellerId);
            return {
              delivery: d,
              seller: { id: seller?.id || d.sellerId, name: seller?.name || "Vendedor", username: seller?.username || "vendedor" }
            };
          });

        const pendingExpenses = MOCK_SELLER_CASH_EXPENSES
          .filter((e: any) => e.status === "pending")
          .map((e: any) => {
            const seller = MOCK_USERS.find((u: any) => u.id === e.sellerId);
            return {
              expense: e,
              seller: { id: seller?.id || e.sellerId, name: seller?.name || "Vendedor", username: seller?.username || "vendedor" }
            };
          });

        const totalPending = pendingOpenings.length + pendingClosings.length + pendingDeliveries.length + pendingExpenses.length;

        return toPlainObject({
          pendingOpenings,
          pendingClosings,
          pendingDeliveries,
          pendingExpenses,
          totalPending,
        });
      }

      const targetBranchId = resolveTargetBranchId(input?.branchId, ctx.branchId);
      
      const openingCond = targetBranchId
        ? and(eq(sellerCashRegisters.openingStatus, "pending"), eq(sellerCashRegisters.branchId, targetBranchId))
        : eq(sellerCashRegisters.openingStatus, "pending");

      const closingCond = targetBranchId
        ? and(eq(sellerCashRegisters.closingStatus, "pending"), eq(sellerCashRegisters.branchId, targetBranchId))
        : eq(sellerCashRegisters.closingStatus, "pending");

      const [pendingOpenings, pendingClosings, pendingDeliveries, pendingExpenses] = await Promise.all([
        // Aperturas pendientes
        db.select({
          cashRegister: sellerCashRegisters,
          seller: {
            id: users.id,
            name: users.name,
            username: users.username,
          },
        })
          .from(sellerCashRegisters)
          .leftJoin(users, eq(sellerCashRegisters.sellerId, users.id))
          .where(openingCond),
        
        // Cierres pendientes
        db.select({
          cashRegister: sellerCashRegisters,
          seller: {
            id: users.id,
            name: users.name,
            username: users.username,
          },
        })
          .from(sellerCashRegisters)
          .leftJoin(users, eq(sellerCashRegisters.sellerId, users.id))
          .where(closingCond),
        
        // Entregas parciales pendientes
        db.select({
          delivery: sellerPartialDeliveries,
          seller: {
            id: users.id,
            name: users.name,
            username: users.username,
          },
        })
          .from(sellerPartialDeliveries)
          .innerJoin(sellerCashRegisters, eq(sellerPartialDeliveries.cashRegisterId, sellerCashRegisters.id))
          .leftJoin(users, eq(sellerPartialDeliveries.sellerId, users.id))
          .where(
            targetBranchId
              ? and(eq(sellerPartialDeliveries.status, "pending"), eq(sellerCashRegisters.branchId, targetBranchId))
              : eq(sellerPartialDeliveries.status, "pending")
          ),
        
        // Gastos pendientes
        db.select({
          expense: sellerCashExpenses,
          seller: {
            id: users.id,
            name: users.name,
            username: users.username,
          },
        })
          .from(sellerCashExpenses)
          .innerJoin(sellerCashRegisters, eq(sellerCashExpenses.cashRegisterId, sellerCashRegisters.id))
          .leftJoin(users, eq(sellerCashExpenses.sellerId, users.id))
          .where(
            targetBranchId
              ? and(eq(sellerCashExpenses.status, "pending"), eq(sellerCashRegisters.branchId, targetBranchId))
              : eq(sellerCashExpenses.status, "pending")
          ),
      ]);
      
      return toPlainObject({
        pendingOpenings,
        pendingClosings,
        pendingDeliveries,
        pendingExpenses,
        totalPending: pendingOpenings.length + pendingClosings.length + pendingDeliveries.length + pendingExpenses.length,
      });
    }),
  
  /**
   * Aprobar apertura de caja
   */
  admin_approveOpening: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        box.openingStatus = "approved";
        box.openingApprovedBy = ctx.user.id;
        box.openingApprovedAt = new Date();
        box.openedAt = box.openedAt || new Date();
        if (input.notes) box.openingNotes = input.notes;
        box.updatedAt = new Date();
        syncMocksToDisk();
        return { success: true, message: "Apertura aprobada correctamente" };
      }

      const now = new Date();
      
      // Actualizar con query builder de Drizzle
      await db
        .update(sellerCashRegisters)
        .set({
          openingStatus: "approved",
          openingApprovedBy: ctx.user.id,
          openingApprovedAt: now,
          openingNotes: input.notes || null,
        })
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));
      
      return { success: true, message: "Apertura aprobada correctamente" };
    }),

  admin_rejectOpening: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        box.openingStatus = "rejected";
        box.openingApprovedBy = ctx.user.id;
        box.openingApprovedAt = new Date();
        box.closingNotes = input.notes;
        box.updatedAt = new Date();
        syncMocksToDisk();
        return { success: true, message: "Apertura rechazada" };
      }

      const now = new Date();
      
      await db
        .update(sellerCashRegisters)
        .set({
          openingStatus: "rejected",
          openingApprovedBy: ctx.user.id,
          openingApprovedAt: now,
          closingNotes: input.notes,
        })
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));
      
      return { success: true, message: "Apertura rechazada" };
    }),

  admin_approveClosing: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        if (box.closingStatus === "approved" || box.closingStatus === "forced_closed") {
          return { success: true, alreadyApproved: true, message: "El cierre ya se encontraba aprobado" };
        }
        const now = new Date();
        box.closingStatus = "approved";
        box.closingApprovedBy = ctx.user.id;
        box.closingApprovedAt = now;
        box.closedAt = box.closedAt || now;
        if (input.notes) box.closingNotes = input.notes;
        box.updatedAt = now;

        const { expectedCash, expectedQr, expectedTransfer } = computeBoxExpectedAndDiff(box);

        const closureId = MOCK_CASH_CLOSURES.length > 0
          ? Math.max(...MOCK_CASH_CLOSURES.map((c: any) => c.id || 0)) + 1
          : 1;

        MOCK_CASH_CLOSURES.push({
          id: closureId,
          branchId: box.branchId || 1,
          userId: box.sellerId,
          date: box.date,
          initialCash: box.initialCash,
          reportedCash: box.reportedCash,
          reportedQr: box.reportedQr,
          reportedTransfer: box.reportedTransfer,
          expectedCash,
          expectedQr,
          expectedTransfer,
          expenses: box.totalExpenses,
          status: "approved",
          adminNotes: `Cierre Caja Vendedor #${box.id} (Turno #${box.turnNumber || 1})${input.notes ? ` - ${input.notes}` : ""}`,
          createdAt: now,
        });

        syncMocksToDisk();
        return { success: true, message: "Cierre aprobado y registrado en el módulo de Finanzas" };
      }

      return await db.transaction(async (tx: any) => {
        const [cashRegister] = await tx
          .select()
          .from(sellerCashRegisters)
          .where(eq(sellerCashRegisters.id, input.cashRegisterId))
          .limit(1);

        if (!cashRegister) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        }
        if (cashRegister.closingStatus === "approved" || cashRegister.closingStatus === "forced_closed") {
          return { success: true, alreadyApproved: true, message: "El cierre ya se encontraba aprobado" };
        }

        const now = new Date();

        const updateRes: any = await tx
          .update(sellerCashRegisters)
          .set({
            closingStatus: "approved",
            closingApprovedBy: ctx.user.id,
            closingApprovedAt: now,
            closedAt: cashRegister.closedAt || now,
            closingNotes: input.notes || null,
          })
          .where(and(
            eq(sellerCashRegisters.id, input.cashRegisterId),
            ne(sellerCashRegisters.closingStatus, "approved")
          ));

        const affectedRows = updateRes?.[0]?.affectedRows ?? updateRes?.affectedRows ?? 1;
        if (affectedRows === 0) {
          return { success: true, alreadyApproved: true, message: "El cierre ya se encontraba aprobado" };
        }

        // ── Conexión a Finanzas: Registrar Cierre de Caja en cash_closures ──
        const { expectedCash, expectedQr, expectedTransfer } = computeBoxExpectedAndDiff(cashRegister);

        await tx.insert(cashClosures).values({
          branchId: cashRegister.branchId || 1,
          userId: cashRegister.sellerId,
          date: cashRegister.date,
          initialCash: cashRegister.initialCash,
          reportedCash: cashRegister.reportedCash,
          reportedQr: cashRegister.reportedQr,
          reportedTransfer: cashRegister.reportedTransfer,
          expectedCash,
          expectedQr,
          expectedTransfer,
          expenses: cashRegister.totalExpenses,
          status: "approved",
          adminNotes: `Cierre Caja Vendedor #${cashRegister.id} (Turno #${cashRegister.turnNumber || 1})${input.notes ? ` - ${input.notes}` : ""}`,
        });

        return { success: true, message: "Cierre aprobado y registrado en el módulo de Finanzas" };
      });
    }),

  admin_rejectClosing: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        box.closingStatus = "open";
        box.closingNotes = input.notes;
        box.updatedAt = new Date();
        syncMocksToDisk();
        return { success: true, message: "Cierre rechazado, caja reabierta para corrección" };
      }

      await db
        .update(sellerCashRegisters)
        .set({
          closingStatus: "open",
          closingNotes: input.notes,
        })
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));
      
      return { success: true, message: "Cierre rechazado. El vendedor debe corregir." };
    }),

  admin_approvePartialDelivery: protectedProcedure
    .input(z.object({
      deliveryId: z.number(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const delivery = MOCK_SELLER_PARTIAL_DELIVERIES.find((d: any) => d.id === input.deliveryId);
        if (!delivery) throw new TRPCError({ code: "NOT_FOUND", message: "Entrega no encontrada" });
        if (delivery.status === "approved") {
          return { success: true, alreadyApproved: true, message: "Esta entrega parcial ya fue aprobada" };
        }
        if (delivery.status === "rejected") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede aprobar una entrega parcial ya rechazada" });
        }
        delivery.status = "approved";
        delivery.approvedBy = ctx.user.id;
        delivery.approvedAt = new Date();
        delivery.adminNotes = input.notes || null;

        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === delivery.cashRegisterId);
        if (box) {
          box.partialDeliveriesCash = (box.partialDeliveriesCash || 0) + delivery.amount;
          box.updatedAt = new Date();
        }
        syncMocksToDisk();
        return { success: true, message: "Entrega parcial aprobada" };
      }

      return await db.transaction(async (tx: any) => {
        const [delivery] = await tx.select().from(sellerPartialDeliveries).where(eq(sellerPartialDeliveries.id, input.deliveryId)).limit(1);
        if (!delivery) throw new TRPCError({ code: "NOT_FOUND", message: "Entrega no encontrada" });
        if (delivery.status === "approved") {
          return { success: true, alreadyApproved: true, message: "Esta entrega parcial ya fue aprobada" };
        }
        if (delivery.status === "rejected") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede aprobar una entrega parcial ya rechazada" });
        }

        const now = new Date();
        const updRes: any = await tx.execute(sql`
          UPDATE seller_partial_deliveries
          SET status='approved', approvedBy=${ctx.user.id}, approvedAt=${now}, adminNotes=${input.notes || null}
          WHERE id=${input.deliveryId} AND status='pending'
        `);
        const affectedRows = updRes?.[0]?.affectedRows ?? updRes?.affectedRows ?? 1;
        if (affectedRows === 0) {
          return { success: true, alreadyApproved: true, message: "Esta entrega parcial ya fue aprobada" };
        }
        await tx.execute(sql`
          UPDATE seller_cash_registers
          SET partialDeliveriesCash = partialDeliveriesCash + ${delivery.amount}
          WHERE id=${delivery.cashRegisterId}
        `);
        return { success: true, message: "Entrega parcial aprobada" };
      });
    }),

  admin_rejectPartialDelivery: protectedProcedure
    .input(z.object({
      deliveryId: z.number(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const delivery = MOCK_SELLER_PARTIAL_DELIVERIES.find((d: any) => d.id === input.deliveryId);
        if (!delivery) throw new TRPCError({ code: "NOT_FOUND", message: "Entrega no encontrada" });
        delivery.status = "rejected";
        delivery.approvedBy = ctx.user.id;
        delivery.approvedAt = new Date();
        delivery.adminNotes = input.notes;
        syncMocksToDisk();
        return { success: true, message: "Entrega parcial rechazada" };
      }

      const now = new Date();
      await db.execute(sql`
        UPDATE seller_partial_deliveries
        SET status='rejected', approvedBy=${ctx.user.id}, approvedAt=${now}, adminNotes=${input.notes}
        WHERE id=${input.deliveryId}
      `);
      return { success: true, message: "Entrega parcial rechazada" };
    }),

  admin_approveExpense: protectedProcedure
    .input(z.object({
      expenseId: z.number(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const expense = MOCK_SELLER_CASH_EXPENSES.find((e: any) => e.id === input.expenseId);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado" });
        if (expense.status === "approved") {
          return { success: true, message: "El gasto ya se encuentra aprobado" };
        }
        const now = new Date();
        expense.status = "approved";
        expense.approvedBy = ctx.user.id;
        expense.approvedAt = now;
        expense.adminNotes = input.notes || null;

        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === expense.cashRegisterId);
        if (box) {
          box.totalExpenses = (box.totalExpenses || 0) + expense.amount;
          box.updatedAt = now;
        }
        const branchId = box?.branchId || 1;

        MOCK_OPERATIONAL_EXPENSES.push({
          id: MOCK_OPERATIONAL_EXPENSES.length > 0 ? Math.max(...MOCK_OPERATIONAL_EXPENSES.map((e: any) => Number(e.id) || 0)) + 1 : 1,
          branchId,
          description: `Gasto vendedor: ${expense.concept}`,
          category: "other",
          costType: "operational_expense",
          referenceType: "seller_cash_expense",
          referenceId: expense.id,
          isAutomatic: 1,
          amount: expense.amount,
          paymentMethod: "cash",
          status: "paid",
          userId: expense.sellerId,
          notes: input.notes || expense.notes || null,
          expenseDate: now,
          createdAt: now,
          updatedAt: now,
        });

        MOCK_FINANCIAL_TRANSACTIONS.push({
          id: MOCK_FINANCIAL_TRANSACTIONS.length > 0 ? Math.max(...MOCK_FINANCIAL_TRANSACTIONS.map((t: any) => Number(t.id) || 0)) + 1 : 1,
          branchId,
          type: "expense",
          category: "seller_expense",
          paymentMethod: "cash",
          amount: expense.amount,
          userId: expense.sellerId,
          referenceId: expense.id,
          notes: `Gasto aprobado caja vendedor #${expense.cashRegisterId}: ${expense.concept}`,
          createdAt: now,
        });

        syncMocksToDisk();
        return { success: true, message: "Gasto aprobado y registrado en finanzas" };
      }

      const [expense] = await db.select().from(sellerCashExpenses).where(eq(sellerCashExpenses.id, input.expenseId)).limit(1);
      if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado" });
      if (expense.status === "approved") {
        return { success: true, message: "El gasto ya se encuentra aprobado" };
      }

      const now = new Date();
      // Obtener branchId de la caja del vendedor
      const [cashReg] = await db
        .select({ branchId: sellerCashRegisters.branchId })
        .from(sellerCashRegisters)
        .where(eq(sellerCashRegisters.id, expense.cashRegisterId))
        .limit(1);
      const branchId = cashReg?.branchId || 1;

      await db.transaction(async (tx: any) => {
        await tx.execute(sql`
          UPDATE seller_cash_expenses
          SET status='approved', approvedBy=${ctx.user.id}, approvedAt=${now}, adminNotes=${input.notes || null}
          WHERE id=${input.expenseId}
        `);
        await tx.execute(sql`
          UPDATE seller_cash_registers
          SET totalExpenses = totalExpenses + ${expense.amount}
          WHERE id=${expense.cashRegisterId}
        `);

        // Registrar en Gastos Operacionales (para P&L y reportes)
        await tx.insert(operationalExpenses).values({
          branchId,
          description: `Gasto vendedor: ${expense.concept}`,
          category: "other",
          costType: "operational_expense",
          referenceType: "seller_cash_expense",
          referenceId: expense.id,
          isAutomatic: 1,
          amount: expense.amount,
          paymentMethod: "cash",
          status: "paid",
          userId: expense.sellerId,
          notes: input.notes || expense.notes || null,
          expenseDate: now,
        });

        // Registrar egreso en Transacciones Financieras (Libro Diario)
        await tx.insert(financialTransactions).values({
          branchId,
          type: "expense",
          category: "seller_expense",
          paymentMethod: "cash",
          amount: expense.amount,
          userId: expense.sellerId,
          referenceId: expense.id,
          notes: `Gasto aprobado caja vendedor #${expense.cashRegisterId}: ${expense.concept}`,
          createdAt: now,
        });
      });

      return { success: true, message: "Gasto aprobado y registrado en finanzas" };
    }),

  admin_rejectExpense: protectedProcedure
    .input(z.object({
      expenseId: z.number(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const expense = MOCK_SELLER_CASH_EXPENSES.find((e: any) => e.id === input.expenseId);
        if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado" });
        if (expense.status === "approved") {
          const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === expense.cashRegisterId);
          if (box) {
            box.totalExpenses = Math.max(0, (box.totalExpenses || 0) - expense.amount);
            box.updatedAt = new Date();
          }
        }
        expense.status = "rejected";
        expense.approvedBy = ctx.user.id;
        expense.approvedAt = new Date();
        expense.adminNotes = input.notes;
        syncMocksToDisk();
        return { success: true, message: "Gasto rechazado" };
      }

      const [expense] = await db.select().from(sellerCashExpenses).where(eq(sellerCashExpenses.id, input.expenseId)).limit(1);
      if (!expense) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado" });

      const now = new Date();

      await db.transaction(async (tx: any) => {
        // Si estaba aprobado, revertir de caja, operationalExpenses y financialTransactions
        if (expense.status === "approved") {
          await tx.execute(sql`
            UPDATE seller_cash_registers
            SET totalExpenses = GREATEST(0, totalExpenses - ${expense.amount})
            WHERE id=${expense.cashRegisterId}
          `);

          await tx.delete(operationalExpenses).where(
            and(
              eq(operationalExpenses.referenceType, "seller_cash_expense"),
              eq(operationalExpenses.referenceId, expense.id)
            )
          );

          await tx.delete(financialTransactions).where(
            and(
              eq(financialTransactions.category, "seller_expense"),
              eq(financialTransactions.referenceId, expense.id)
            )
          );
        }

        await tx.execute(sql`
          UPDATE seller_cash_expenses
          SET status='rejected', approvedBy=${ctx.user.id}, approvedAt=${now}, adminNotes=${input.notes}
          WHERE id=${input.expenseId}
        `);
      });

      return { success: true, message: "Gasto rechazado" };
    }),

  admin_forceClose: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        const now = new Date();
        box.closingStatus = "forced_closed";
        box.closingApprovedBy = ctx.user.id;
        box.closingApprovedAt = now;
        box.closedAt = now;
        box.closingNotes = `CIERRE FORZOSO: ${input.notes}`;
        box.updatedAt = now;
        syncMocksToDisk();
        return { success: true, message: "Caja cerrada forzosamente" };
      }

      const now = new Date();
      
      await db
        .update(sellerCashRegisters)
        .set({
          closingStatus: "forced_closed",
          closingApprovedBy: ctx.user.id,
          closingApprovedAt: now,
          closedAt: now,
          closingNotes: `CIERRE FORZOSO: ${input.notes}`,
        })
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));
      
      return { success: true, message: "Caja cerrada forzosamente" };
    }),

  /**
   * Editar montos de caja (admin)
   */
  admin_editAmounts: protectedProcedure
    .input(z.object({
      cashRegisterId: z.number(),
      initialCash: z.number().optional(),
      reportedCash: z.number().optional(),
      reportedQr: z.number().optional(),
      reportedTransfer: z.number().optional(),
      notes: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (!box) throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
        if (input.initialCash !== undefined) box.initialCash = Math.round(input.initialCash * 100);
        if (input.reportedCash !== undefined) box.reportedCash = Math.round(input.reportedCash * 100);
        if (input.reportedQr !== undefined) box.reportedQr = Math.round(input.reportedQr * 100);
        if (input.reportedTransfer !== undefined) box.reportedTransfer = Math.round(input.reportedTransfer * 100);
        const diffs = computeBoxExpectedAndDiff(box);
        box.differenceCash = diffs.differenceCash;
        box.differenceQr = diffs.differenceQr;
        box.differenceTransfer = diffs.differenceTransfer;
        box.closingNotes = `EDITADO POR ADMIN: ${input.notes}`;
        box.updatedAt = new Date();
        syncMocksToDisk();
        return { success: true, message: "Montos actualizados correctamente" };
      }

      const [existingBox] = await db
        .select()
        .from(sellerCashRegisters)
        .where(eq(sellerCashRegisters.id, input.cashRegisterId))
        .limit(1);
      if (!existingBox) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Caja no encontrada" });
      }

      const nextInitial = input.initialCash !== undefined ? Math.round(input.initialCash * 100) : existingBox.initialCash;
      const nextRepCash = input.reportedCash !== undefined ? Math.round(input.reportedCash * 100) : existingBox.reportedCash;
      const nextRepQr = input.reportedQr !== undefined ? Math.round(input.reportedQr * 100) : existingBox.reportedQr;
      const nextRepTransfer = input.reportedTransfer !== undefined ? Math.round(input.reportedTransfer * 100) : existingBox.reportedTransfer;
      const diffs = computeBoxExpectedAndDiff({
        ...existingBox,
        initialCash: nextInitial,
        reportedCash: nextRepCash,
        reportedQr: nextRepQr,
        reportedTransfer: nextRepTransfer,
      });

      const updateData: any = {
        closingNotes: `EDITADO POR ADMIN: ${input.notes}`,
        differenceCash: diffs.differenceCash,
        differenceQr: diffs.differenceQr,
        differenceTransfer: diffs.differenceTransfer,
      };
      
      if (input.initialCash !== undefined) updateData.initialCash = nextInitial;
      if (input.reportedCash !== undefined) updateData.reportedCash = nextRepCash;
      if (input.reportedQr !== undefined) updateData.reportedQr = nextRepQr;
      if (input.reportedTransfer !== undefined) updateData.reportedTransfer = nextRepTransfer;
      
      await db
        .update(sellerCashRegisters)
        .set(updateData)
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));
      
      return { success: true, message: "Montos actualizados correctamente" };
    }),

  /**
   * Apertura directa de caja por admin (sin solicitud previa del vendedor)
   */
  admin_openBoxForSeller: protectedProcedure
    .input(z.object({
      sellerId: z.number(),
      initialCash: z.number().min(0).default(0),
      notes: z.string().optional(),
      date: z.string().optional(), // YYYY-MM-DD, default hoy
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden abrir cajas directamente" });
      }

      if (!db) {
        const today = input.date || getLocalDateKey();
        const seller = MOCK_USERS.find((u: any) => u.id === input.sellerId);
        if (!seller) throw new TRPCError({ code: "NOT_FOUND", message: "Vendedor no encontrado" });

        const existingBoxes = MOCK_SELLER_CASH_REGISTERS
          .filter((b: any) => b.sellerId === input.sellerId && b.date === today)
          .sort((a: any, b: any) => (b.turnNumber || 1) - (a.turnNumber || 1));

        const activeBox = existingBoxes.find(
          (box: any) => box.closingStatus !== "approved" && box.closingStatus !== "forced_closed"
        );
        if (activeBox) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `El vendedor ya tiene una caja activa (Turno #${activeBox.turnNumber}) para el ${today}. Debe cerrarla primero.`
          });
        }

        const maxTurnNumber = existingBoxes.length > 0 
          ? Math.max(...existingBoxes.map((b: any) => b.turnNumber || 1))
          : 0;
        const nextTurnNumber = maxTurnNumber + 1;

        const newId = MOCK_SELLER_CASH_REGISTERS.length > 0
          ? Math.max(...MOCK_SELLER_CASH_REGISTERS.map((b: any) => b.id || 0)) + 1
          : 1;

        const branchId = ctx.branchId || seller.branchId || 1;

        MOCK_SELLER_CASH_REGISTERS.push({
          id: newId,
          sellerId: input.sellerId,
          branchId,
          date: today,
          turnNumber: nextTurnNumber,
          openingStatus: "approved",
          openingApprovedBy: ctx.user.id,
          openingApprovedAt: new Date(),
          initialCash: Math.round(input.initialCash * 100),
          openedAt: new Date(),
          openingNotes: input.notes
            ? `Apertura directa por admin: ${input.notes}`
            : `Apertura directa realizada por administrador`,
          closingStatus: "open",
          salesCash: 0,
          salesQr: 0,
          salesTransfer: 0,
          partialDeliveriesCash: 0,
          totalExpenses: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        syncMocksToDisk();
        return { success: true, message: `Caja abierta correctamente para el vendedor` };
      }

      const today = input.date || getLocalDateKey();

      // Verificar que el vendedor existe
      const [seller] = await db
        .select({ id: users.id, name: users.name, role: users.role, branchId: users.id })
        .from(users)
        .where(eq(users.id, input.sellerId))
        .limit(1);

      if (!seller) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Vendedor no encontrado" });
      }

      // Verificar que no tenga una caja activa para ese día
      const existingBoxes = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            eq(sellerCashRegisters.sellerId, input.sellerId),
            eq(sellerCashRegisters.date, today)
          )
        )
        .orderBy(desc(sellerCashRegisters.turnNumber));

      const activeBox = existingBoxes.find(
        (box: any) => box.closingStatus !== "approved" && box.closingStatus !== "forced_closed"
      );

      if (activeBox) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `El vendedor ya tiene una caja activa (Turno #${activeBox.turnNumber}) para el ${today}. Debe cerrarla primero.`
        });
      }

      // Calcular el siguiente número de turno
      const maxTurnNumber = existingBoxes.length > 0 
        ? Math.max(...existingBoxes.map((b: any) => b.turnNumber || 1))
        : 0;
      const nextTurnNumber = maxTurnNumber + 1;

      // Obtener branchId del vendedor (o usar la del contexto del admin)
      const [sellerBranch] = await db
        .select({ branchId: users.id }) // placeholder — usamos ctx.branchId
        .from(users)
        .where(eq(users.id, input.sellerId))
        .limit(1);

      const branchId = ctx.branchId || 1;

      // Crear caja directamente aprobada
      await db.insert(sellerCashRegisters).values({
        sellerId: input.sellerId,
        branchId,
        date: today,
        turnNumber: nextTurnNumber,
        openingStatus: "approved",          // ya aprobada — el admin la abre directamente
        openingApprovedBy: ctx.user.id,
        openingApprovedAt: new Date(),
        initialCash: Math.round(input.initialCash * 100),
        openedAt: new Date(),
        openingNotes: input.notes
          ? `Apertura directa por admin: ${input.notes}`
          : `Apertura directa realizada por administrador`,
        closingStatus: "open",
      });

      return { success: true, message: `Caja abierta correctamente para el vendedor` };
    }),

  /**
   * Obtener lista de vendedores (para el selector del admin)
   */
  admin_listSellers: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }

    if (!db) {
      const sellers = MOCK_USERS
        .filter((u: any) => u.role === "seller")
        .map((u: any) => ({ id: u.id, name: u.name, username: u.username }));
      return toPlainObject(sellers);
    }

    const sellers = await db
      .select({ id: users.id, name: users.name, username: users.username })
      .from(users)
      .where(eq(users.role, "seller"));

    return toPlainObject(sellers);
  }),

  // ═══════════════════════════════════════════════════════════════
  // ENDPOINT DE PRUEBA (TEMPORAL - REMOVER EN PRODUCCIÓN)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Eliminar caja incorrecta por ID (admin) — para limpiar registros con montos erróneos
   */
  admin_deleteBox: protectedProcedure
    .input(z.object({ cashRegisterId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const idx = MOCK_SELLER_CASH_REGISTERS.findIndex((b: any) => b.id === input.cashRegisterId);
        if (idx >= 0) MOCK_SELLER_CASH_REGISTERS.splice(idx, 1);
        syncMocksToDisk();
        return { success: true, message: "Registro eliminado" };
      }

      await db.delete(sellerCashRegisters).where(eq(sellerCashRegisters.id, input.cashRegisterId));
      return { success: true, message: "Registro eliminado" };
    }),

  /**
   * Resetear montos de ventas de una caja a 0 (para corregir datos mal sincronizados)
   */
  admin_resetBoxSales: protectedProcedure
    .input(z.object({ cashRegisterId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      if (!db) {
        const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === input.cashRegisterId);
        if (box) {
          box.salesCash = 0;
          box.salesQr = 0;
          box.salesTransfer = 0;
          box.updatedAt = new Date();
          syncMocksToDisk();
        }
        return { success: true, message: "Ventas de la caja reseteadas a 0" };
      }

      await db
        .update(sellerCashRegisters)
        .set({
          salesCash: 0,
          salesQr: 0,
          salesTransfer: 0,
        })
        .where(eq(sellerCashRegisters.id, input.cashRegisterId));

      return { success: true, message: "Montos reseteados a 0. Ahora ejecuta Sincronizar Ventas." };
    }),

  // ═══════════════════════════════════════════════════════════════
  // CRÍTICO #2: AUDITORÍA Y LIMPIEZA DE DATOS HISTÓRICOS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Auditar inconsistencias en cajas históricas
   * Identifica cajas con ventas que no coinciden con las ventas reales en DB
   */
  admin_auditHistoricalData: protectedProcedure
    .input(z.object({ 
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      sellerId: z.number().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      try {
        // Obtener todas las cajas aprobadas en el rango
        let query = db
          .select()
          .from(sellerCashRegisters)
          .where(eq(sellerCashRegisters.openingStatus, "approved"));

        if (input.sellerId) {
          query = query.where(eq(sellerCashRegisters.sellerId, input.sellerId)) as any;
        }

        const boxes = await query;

        const inconsistencies: any[] = [];
        let totalBoxes = 0;
        let inconsistentBoxes = 0;

        for (const box of boxes) {
          // Filtrar por fecha si se especificó
          if (input.startDate && box.date < input.startDate) continue;
          if (input.endDate && box.date > input.endDate) continue;

          totalBoxes++;

          const windowSql = buildRawBoxSalesWindowSql(box);
          
          const [salesData] = await db.execute(sql`
            SELECT 
              COALESCE(SUM(CASE WHEN paymentMethod = 'cash' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalCash,
              COALESCE(SUM(CASE WHEN paymentMethod = 'qr' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalQr,
              COALESCE(SUM(CASE WHEN paymentMethod = 'transfer' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalTransfer,
              COUNT(*) as ventasCount
            FROM sales
            WHERE soldBy = ${box.sellerId}
              ${windowSql}
          `) as any;

          if (salesData && Array.isArray(salesData) && salesData[0]) {
            const row = salesData[0];
            const realCash = Number(row.totalCash || 0);
            const realQr = Number(row.totalQr || 0);
            const realTransfer = Number(row.totalTransfer || 0);

            const diffCash = Math.abs(box.salesCash - realCash);
            const diffQr = Math.abs(box.salesQr - realQr);
            const diffTransfer = Math.abs(box.salesTransfer - realTransfer);

            // Inconsistencia si hay diferencia mayor a Bs. 1
            if (diffCash > 100 || diffQr > 100 || diffTransfer > 100) {
              inconsistentBoxes++;
              inconsistencies.push({
                boxId: box.id,
                sellerId: box.sellerId,
                date: box.date,
                turnNumber: box.turnNumber,
                openedAt: box.openedAt,
                registered: {
                  cash: box.salesCash / 100,
                  qr: box.salesQr / 100,
                  transfer: box.salesTransfer / 100,
                  total: (box.salesCash + box.salesQr + box.salesTransfer) / 100,
                },
                real: {
                  cash: realCash / 100,
                  qr: realQr / 100,
                  transfer: realTransfer / 100,
                  total: (realCash + realQr + realTransfer) / 100,
                },
                differences: {
                  cash: diffCash / 100,
                  qr: diffQr / 100,
                  transfer: diffTransfer / 100,
                  total: (diffCash + diffQr + diffTransfer) / 100,
                },
                salesCount: Number(row.ventasCount || 0),
              });
            }
          }
        }

        return {
          success: true,
          summary: {
            totalBoxes,
            inconsistentBoxes,
            consistentBoxes: totalBoxes - inconsistentBoxes,
            percentageInconsistent: totalBoxes > 0 ? (inconsistentBoxes / totalBoxes * 100).toFixed(2) : 0,
          },
          inconsistencies: inconsistencies.sort((a, b) => b.differences.total - a.differences.total),
        };
      } catch (error: any) {
        throw new TRPCError({ 
          code: "INTERNAL_SERVER_ERROR", 
          message: `Error auditando datos: ${error.message}` 
        });
      }
    }),

  /**
   * Corregir automáticamente inconsistencias en datos históricos
   * Recalcula y actualiza los montos de ventas basándose en las ventas reales
   */
  admin_fixHistoricalData: protectedProcedure
    .input(z.object({
      boxIds: z.array(z.number()).optional(), // Si no se especifica, corrige todas las inconsistencias
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      dryRun: z.boolean().optional().default(false), // Si true, solo muestra qué se haría sin ejecutar
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      try {
        let query = db
          .select()
          .from(sellerCashRegisters)
          .where(eq(sellerCashRegisters.openingStatus, "approved"));

        const boxes = await query;
        const corrections: any[] = [];
        let correctedCount = 0;

        for (const box of boxes) {
          // Filtrar por IDs específicos si se proporcionaron
          if (input.boxIds && input.boxIds.length > 0 && !input.boxIds.includes(box.id)) {
            continue;
          }

          // Filtrar por rango de fechas
          if (input.startDate && box.date < input.startDate) continue;
          if (input.endDate && box.date > input.endDate) continue;

          const windowSql = buildRawBoxSalesWindowSql(box);
          
          const [salesData] = await db.execute(sql`
            SELECT 
              COALESCE(SUM(CASE WHEN paymentMethod = 'cash' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalCash,
              COALESCE(SUM(CASE WHEN paymentMethod = 'qr' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalQr,
              COALESCE(SUM(CASE WHEN paymentMethod = 'transfer' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalTransfer
            FROM sales
            WHERE soldBy = ${box.sellerId}
              ${windowSql}
          `) as any;

          if (salesData && Array.isArray(salesData) && salesData[0]) {
            const row = salesData[0];
            const realCash = Number(row.totalCash || 0);
            const realQr = Number(row.totalQr || 0);
            const realTransfer = Number(row.totalTransfer || 0);

            // Solo corregir si hay diferencias
            if (box.salesCash !== realCash || box.salesQr !== realQr || box.salesTransfer !== realTransfer) {
              corrections.push({
                boxId: box.id,
                date: box.date,
                before: {
                  cash: box.salesCash / 100,
                  qr: box.salesQr / 100,
                  transfer: box.salesTransfer / 100,
                },
                after: {
                  cash: realCash / 100,
                  qr: realQr / 100,
                  transfer: realTransfer / 100,
                },
              });

              // Aplicar corrección si no es dry-run
              if (!input.dryRun) {
                await db
                  .update(sellerCashRegisters)
                  .set({
                    salesCash: realCash,
                    salesQr: realQr,
                    salesTransfer: realTransfer,
                  })
                  .where(eq(sellerCashRegisters.id, box.id));

                correctedCount++;
              }
            }
          }
        }

        return {
          success: true,
          dryRun: input.dryRun,
          correctedCount: input.dryRun ? 0 : correctedCount,
          potentialCorrections: corrections.length,
          corrections,
          message: input.dryRun 
            ? `Simulación: Se corregirían ${corrections.length} cajas`
            : `${correctedCount} cajas corregidas exitosamente`,
        };
      } catch (error: any) {
        throw new TRPCError({ 
          code: "INTERNAL_SERVER_ERROR", 
          message: `Error corrigiendo datos: ${error.message}` 
        });
      }
    }),

  test_checkTables: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { error: "Database not available" };
    
    try {
      // SHOW TABLES devuelve [rows, fields] — extraer solo las filas
      const tablesRaw = await db.execute(sql`SHOW TABLES LIKE 'seller_%'`);
      const tableRows = Array.isArray((tablesRaw as any)[0])
        ? (tablesRaw as any)[0]
        : (Array.isArray(tablesRaw) ? tablesRaw : []);

      // COUNT(*) devuelve BigInt en mysql2 — convertir explícitamente con Number()
      const [crRaw] = await db.execute(sql`SELECT COUNT(*) as count FROM seller_cash_registers`) as any;
      const [delRaw] = await db.execute(sql`SELECT COUNT(*) as count FROM seller_partial_deliveries`) as any;
      const [expRaw] = await db.execute(sql`SELECT COUNT(*) as count FROM seller_cash_expenses`) as any;

      const parseCount = (raw: any) => {
        const rows = Array.isArray(raw[0]) ? raw[0] : raw;
        return Number(rows?.[0]?.count ?? 0);
      };

      return {
        success: true,
        tablesFound: tableRows.length,
        counts: {
          cashRegisters: parseCount([crRaw]),
          deliveries: parseCount([delRaw]),
          expenses: parseCount([expRaw]),
        },
        user: {
          id: ctx.user?.id,
          role: ctx.user?.role,
          username: ctx.user?.username,
        },
      };
    } catch (error: any) {
      return {
        error: error.message,
        errorCode: error.code,
      };
    }
  }),

  // ═══════════════════════════════════════════════════════════════════════════
  // NUEVO: Endpoint para listar TODOS los gastos (con filtros)
  // ═══════════════════════════════════════════════════════════════════════════
  admin_listAllExpenses: protectedProcedure
    .input(z.object({
      date: z.string().optional(),
      status: z.enum(["all", "pending", "approved", "rejected"]).optional(),
      sellerId: z.number().optional(),
      branchId: z.number().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        let list = MOCK_SELLER_CASH_EXPENSES;
        const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);

        if (targetBranchId) {
          list = list.filter((e: any) => {
            const box = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === e.cashRegisterId);
            return (box?.branchId || 1) === targetBranchId;
          });
        }
        if (input.sellerId) {
          list = list.filter((e: any) => e.sellerId === input.sellerId);
        }
        if (input.status && input.status !== "all") {
          list = list.filter((e: any) => e.status === input.status);
        }

        const enriched = list.map((expense: any) => {
          const cashRegister = MOCK_SELLER_CASH_REGISTERS.find((b: any) => b.id === expense.cashRegisterId) || null;
          const seller = MOCK_USERS.find((u: any) => u.id === (cashRegister?.sellerId || expense.sellerId)) || null;
          return {
            expense,
            seller,
            cashRegister,
          };
        });

        const totals = {
          pending: enriched.filter((e: any) => e.expense.status === "pending").length,
          approved: enriched.filter((e: any) => e.expense.status === "approved").length,
          rejected: enriched.filter((e: any) => e.expense.status === "rejected").length,
          totalAmount: enriched
            .filter((e: any) => e.expense.status === "approved")
            .reduce((sum: number, e: any) => sum + (e.expense.amount || 0), 0),
        };

        return { expenses: enriched, totals };
      }
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      const conditions = [];
      
      const targetBranchId = resolveTargetBranchId(input.branchId, ctx.branchId);
      if (targetBranchId) {
        conditions.push(eq(sellerCashRegisters.branchId, targetBranchId));
      }
      
      if (input.date) {
        conditions.push(sql`DATE(DATE_SUB(${sellerCashExpenses.requestedAt}, INTERVAL 4 HOUR)) = ${input.date}`);
      }
      
      if (input.status && input.status !== "all") {
        conditions.push(eq(sellerCashExpenses.status, input.status));
      }
      
      if (input.sellerId) {
        // Buscar via cashRegisterId → sellerId
        const sellerBoxIds = await db
          .select({ id: sellerCashRegisters.id })
          .from(sellerCashRegisters)
          .where(eq(sellerCashRegisters.sellerId, input.sellerId));
        const ids = sellerBoxIds.map((b: any) => b.id);
        if (ids.length > 0) {
          conditions.push(sql`${sellerCashExpenses.cashRegisterId} IN (${sql.join(ids.map((id: any) => sql`${id}`), sql`, `)})`);
        } else {
          // Sin boxes → sin gastos
          return { expenses: [], totals: { pending: 0, approved: 0, rejected: 0, totalAmount: 0 } };
        }
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const expenses = await db
        .select({
          expense: sellerCashExpenses,
          cashRegister: sellerCashRegisters,
        })
        .from(sellerCashExpenses)
        .leftJoin(sellerCashRegisters, eq(sellerCashExpenses.cashRegisterId, sellerCashRegisters.id))
        .where(whereClause)
        .orderBy(desc(sellerCashExpenses.requestedAt));

      // Obtener sellers
      const sellerIds = [...new Set(expenses.map((e: any) => e.cashRegister?.sellerId).filter(Boolean))];
      const sellers = sellerIds.length > 0
        ? await db.select().from(users).where(sql`${users.id} IN (${sql.join(sellerIds.map(id => sql`${id}`), sql`, `)})`)
        : [];

      const result = expenses.map(({ expense, cashRegister }: any) => ({
        expense,
        seller: sellers.find((s: any) => s.id === cashRegister?.sellerId) || null,
        cashRegister,
      }));

      // Calcular totales
      const totals = {
        pending: expenses.filter((e: any) => e.expense.status === "pending").length,
        approved: expenses.filter((e: any) => e.expense.status === "approved").length,
        rejected: expenses.filter((e: any) => e.expense.status === "rejected").length,
        totalAmount: expenses
          .filter((e: any) => e.expense.status === "approved")
          .reduce((sum: number, e: any) => sum + (e.expense.amount || 0), 0),
      };

      return { expenses: result, totals };
    }),

  // ═══════════════════════════════════════════════════════════════════════════
  // DEBUG: Diagnóstico de ventas y caja
  // ═══════════════════════════════════════════════════════════════════════════
  admin_debugSellerSales: protectedProcedure
    .input(z.object({ cashRegisterId: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      // Obtener info de la caja
      const [box] = await db
        .select()
        .from(sellerCashRegisters)
        .where(eq(sellerCashRegisters.id, input.cashRegisterId))
        .limit(1);

      if (!box) {
        return { error: "Caja no encontrada" };
      }

      // Buscar ventas del vendedor dentro de la ventana de turno / hora local Bolivia
      const windowSql = buildRawBoxSalesWindowSql(box);
      const [salesRaw] = await db.execute(sql`
        SELECT 
          id, saleNumber, soldBy, paymentMethod, total, status, DATE(DATE_SUB(createdAt, INTERVAL 4 HOUR)) as saleDate, createdAt
        FROM sales
        WHERE soldBy = ${box.sellerId}
          ${windowSql}
        ORDER BY createdAt DESC
      `) as any;

      const salesList = Array.isArray(salesRaw) ? salesRaw : [];

      // Calcular totales
      const [totalsRaw] = await db.execute(sql`
        SELECT 
          COALESCE(SUM(CASE WHEN paymentMethod = 'cash' THEN total ELSE 0 END), 0) as totalCash,
          COALESCE(SUM(CASE WHEN paymentMethod = 'qr' THEN total ELSE 0 END), 0) as totalQr,
          COALESCE(SUM(CASE WHEN paymentMethod = 'transfer' THEN total ELSE 0 END), 0) as totalTransfer,
          COUNT(*) as count
        FROM sales
        WHERE soldBy = ${box.sellerId}
          ${windowSql}
          AND status != 'cancelled'
      `) as any;

      const totals = Array.isArray(totalsRaw) ? totalsRaw[0] : {};

      return {
        box: {
          id: box.id,
          sellerId: box.sellerId,
          date: box.date,
          turnNumber: box.turnNumber,
          salesCash: box.salesCash,
          salesQr: box.salesQr,
          salesTransfer: box.salesTransfer,
        },
        sales: salesList,
        totals: {
          totalCash: Number(totals.totalCash || 0),
          totalQr: Number(totals.totalQr || 0),
          totalTransfer: Number(totals.totalTransfer || 0),
          count: Number(totals.count || 0),
        },
      };
    }),

  // ═══════════════════════════════════════════════════════════════════════════
  // TEMPORAL: Sincronizar ventas antiguas con seller_cash_registers
  // ═══════════════════════════════════════════════════════════════════════════
  admin_syncSalesWithBoxes: protectedProcedure
    .mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      if (ctx.user?.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });

      try {
        // Obtener todas las cajas aprobadas
        const boxes = await db
          .select()
          .from(sellerCashRegisters)
          .where(eq(sellerCashRegisters.openingStatus, "approved"));

        let updated = 0;
        const errors: string[] = [];

        for (const box of boxes) {
          try {
            // Calcular ventas respetando ventana [openedAt, closedAt] y hora local Bolivia
            const openedAtStr = box.openedAt ? box.openedAt.toISOString().slice(0, 19).replace('T', ' ') : null;
            const windowSql = buildRawBoxSalesWindowSql(box);
            
            const [salesData] = await db.execute(sql`
              SELECT 
                COALESCE(SUM(CASE WHEN paymentMethod = 'cash' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalCash,
                COALESCE(SUM(CASE WHEN paymentMethod = 'qr' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalQr,
                COALESCE(SUM(CASE WHEN paymentMethod = 'transfer' AND status != 'cancelled' THEN total ELSE 0 END), 0) as totalTransfer,
                COUNT(*) as ventasCount
              FROM sales
              WHERE soldBy = ${box.sellerId}
                ${windowSql}
            `) as any;

            if (salesData && Array.isArray(salesData) && salesData[0]) {
              const row = salesData[0];
              // Los totales YA están en centavos, solo convertir a número
              const totalCash = Number(row.totalCash || 0);
              const totalQr = Number(row.totalQr || 0);
              const totalTransfer = Number(row.totalTransfer || 0);
              const ventasCount = Number(row.ventasCount || 0);
              
              // Actualizar siempre (incluso si es 0 para limpiar datos incorrectos)
              await db
                .update(sellerCashRegisters)
                .set({
                  salesCash: totalCash,
                  salesQr: totalQr,
                  salesTransfer: totalTransfer,
                })
                .where(eq(sellerCashRegisters.id, box.id));

              updated++;
              console.log(`[Sync] Caja #${box.id} Vendedor=${box.sellerId} Fecha=${box.date} AbiertaEn=${openedAtStr} - ${ventasCount} ventas: Efectivo=${totalCash/100}, QR=${totalQr/100}, Transfer=${totalTransfer/100}`);
            }
          } catch (boxError: any) {
            errors.push(`Caja #${box.id}: ${boxError.message}`);
            console.error(`[Sync Error] Caja #${box.id}:`, boxError);
          }
        }

        return { 
          success: true, 
          message: errors.length > 0 
            ? `${updated} cajas sincronizadas. ${errors.length} errores.`
            : `${updated} cajas sincronizadas con ventas existentes`,
          boxesUpdated: updated,
          errors: errors.length > 0 ? errors : undefined
        };
      } catch (error: any) {
        throw new TRPCError({ 
          code: "INTERNAL_SERVER_ERROR", 
          message: `Error sincronizando: ${error.message}` 
        });
      }
    }),
});
