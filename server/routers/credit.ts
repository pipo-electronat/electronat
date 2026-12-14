import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  getAllAccountsReceivable,
  getAllAccountsPayable,
  createCreditPayment,
  getAllCreditPayments,
  getCustomerCreditStatus,
  getDb,
  MOCK_FINANCIAL_TRANSACTIONS,
  syncMocksToDisk,
} from "../db";
import { accountsPayable, financialTransactions, purchases, purchaseItems, suppliers, units } from "../../drizzle/schema";
import { eq, sql } from "drizzle-orm";
import { getLocalDateKey } from "../_core/date_utils";

export const creditRouter = router({
  // ------ CUENTAS POR COBRAR (CXC) ------
  listReceivable: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return await getAllAccountsReceivable();
  }),

  // ------ CUENTAS POR PAGAR (CXP) ------
  listPayable: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return await getAllAccountsPayable();
  }),

  // ------ HISTORIAL DE ABONOS ------
  listPayments: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return await getAllCreditPayments();
  }),

  // ------ ESTADO DE CRÉDITO DE UN CLIENTE ------
  getCustomerCreditStatus: protectedProcedure
    .input(z.object({ customerId: z.number() }))
    .query(async ({ input }) => {
      return await getCustomerCreditStatus(input.customerId);
    }),

  // ------ REGISTRAR ABONO (CXC o CXP) ------
  registerPayment: protectedProcedure
    .input(z.object({
      type: z.enum(["receivable", "payable"]),
      accountsReceivableId: z.number().optional(),
      accountsPayableId: z.number().optional(),
      amount: z.number().min(1, "El monto debe ser mayor a 0"),
      paymentMethod: z.enum(["cash", "qr", "transfer"]),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden registrar abonos." });
      }

      if (input.type === "receivable" && !input.accountsReceivableId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Debe especificar la cuenta por cobrar a abonar." });
      }
      if (input.type === "payable" && !input.accountsPayableId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Debe especificar la cuenta por pagar a abonar." });
      }

      try {
        const result = await createCreditPayment({
          type: input.type,
          accountsReceivableId: input.accountsReceivableId,
          accountsPayableId: input.accountsPayableId,
          amount: input.amount,
          paymentMethod: input.paymentMethod,
          notes: input.notes,
          userId: ctx.user!.id,
        });
        return { success: true, payment: result };
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "No se pudo registrar el abono.",
        });
      }
    }),

  // ------ CONCILIACIÓN AUTOMÁTICA DE COMPRAS Y DEUDAS (CXP) ------
  reconcilePurchases: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }

    const db = await getDb();
    if (!db) {
      const { MOCK_PURCHASES, MOCK_ACCOUNTS_PAYABLE, MOCK_SUPPLIERS, MOCK_UNITS } = await import("../db");
      let reconciledCount = 0;
      const details: string[] = [];

      for (const p of MOCK_PURCHASES as any[]) {
        const hasAP = (MOCK_ACCOUNTS_PAYABLE as any[]).some((ap: any) => ap.purchaseId === p.id);
        if (p.isCredit === 1 && !hasAP && (p.totalAmount || 0) > 0 && p.status !== "cancelled") {
          const dueDate = new Date(p.orderDate || new Date());
          dueDate.setDate(dueDate.getDate() + 30);
          const dueDateStr = getLocalDateKey(dueDate) || dueDate.toISOString().split("T")[0];
          const supplier = (MOCK_SUPPLIERS as any[]).find((s: any) => s.id === p.supplierId);
          (MOCK_ACCOUNTS_PAYABLE as any[]).push({
            id: MOCK_ACCOUNTS_PAYABLE.length > 0 ? Math.max(...MOCK_ACCOUNTS_PAYABLE.map((a: any) => Number(a.id) || 0)) + 1 : 1,
            purchaseId: p.id,
            supplierId: p.supplierId || null,
            supplierName: supplier?.name || "Sin Proveedor",
            purchaseNumber: p.purchaseNumber,
            totalAmount: p.totalAmount,
            paidAmount: 0,
            balance: p.totalAmount,
            dueDate: dueDateStr,
            status: "unpaid",
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          reconciledCount++;
          details.push(`Compra a crédito #${p.purchaseNumber} (Bs. ${(p.totalAmount / 100).toFixed(2)}) registrada en CXP.`);
        }
      }

      const unlinkedUnitsCount = (MOCK_UNITS as any[]).filter((u: any) => (u.purchasePrice || 0) > 0 && !u.purchaseId).length;
      if (reconciledCount > 0) syncMocksToDisk();
      return {
        success: true,
        reconciledCount,
        unlinkedUnitsCount,
        details,
        message: reconciledCount > 0
          ? `Se conciliaron ${reconciledCount} compras a crédito faltantes en CXP.`
          : "Todas las compras a crédito ya cuentan con su Cuenta por Pagar.",
      };
    }

    let reconciledCount = 0;
    const details: string[] = [];

    // Conciliar SOLO compras marcadas explícitamente a crédito (isCredit === 1) sin CXP asociada
    const allPurchases = await db.select().from(purchases);
    const allAPs = await db.select().from(accountsPayable);

    for (const p of allPurchases) {
      const hasAP = allAPs.some((ap: any) => ap.purchaseId === p.id);

      if (p.isCredit === 1 && !hasAP && p.totalAmount > 0 && p.status !== "cancelled") {
        const dueDate = new Date(p.orderDate || new Date());
        dueDate.setDate(dueDate.getDate() + 30);
        const dueDateStr = getLocalDateKey(dueDate) || dueDate.toISOString().split("T")[0];

        await db.insert(accountsPayable).values({
          purchaseId: p.id,
          supplierId: p.supplierId || 1,
          totalAmount: p.totalAmount,
          paidAmount: 0,
          balance: p.totalAmount,
          dueDate: dueDateStr,
          status: "unpaid",
        });

        reconciledCount++;
        details.push(`Compra a crédito #${p.purchaseNumber} (Bs. ${(p.totalAmount / 100).toFixed(2)}) registrada en Cuentas por Pagar.`);
      }
    }

    // Solo contabilizar unidades sin compra vinculada de forma informativa (sin convertir compras al contado/cargas iniciales en deudas)
    const [unlinkedRow] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(units)
      .where(sql`${units.purchasePrice} > 0 AND ${units.purchaseId} IS NULL`);
    const unlinkedUnitsCount = Number(unlinkedRow?.count || 0);

    return {
      success: true,
      reconciledCount,
      unlinkedUnitsCount,
      details,
      message: reconciledCount > 0
        ? `Se conciliaron ${reconciledCount} compras a crédito exitosamente.`
        : "Todas las compras a crédito y cuentas por pagar ya se encuentran conciliadas.",
    };
  }),

  // ------ INYECCIÓN O AJUSTE DE EFECTIVO A CAJA ------
  injectCashAdjustment: protectedProcedure
    .input(z.object({
      amount: z.number().min(1, "El monto debe ser mayor a 0"),
      paymentMethod: z.enum(["cash", "qr", "transfer"]).default("cash"),
      notes: z.string().optional(),
      branchId: z.number().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const targetBranchId = (input.branchId && input.branchId > 0)
        ? input.branchId
        : (ctx.branchId && ctx.branchId > 0 ? ctx.branchId : 1);

      const db = await getDb();
      if (!db) {
        MOCK_FINANCIAL_TRANSACTIONS.push({
          id: MOCK_FINANCIAL_TRANSACTIONS.length + 1,
          branchId: targetBranchId,
          type: "income",
          category: "capital_injection",
          amount: input.amount,
          paymentMethod: input.paymentMethod,
          userId: ctx.user!.id,
          notes: input.notes || "Ajuste / Inyección de Capital a Caja",
          createdAt: new Date(),
        });
        syncMocksToDisk();
        return { success: true };
      }

      await db.insert(financialTransactions).values({
        branchId: targetBranchId,
        type: "income",
        category: "capital_injection",
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        userId: ctx.user!.id,
        notes: input.notes || "Ajuste / Inyección de Capital a Caja",
      });

      return { success: true };
    }),

  // ------ TRANSFERIR GASTO DE REPARACIÓN A CUENTA POR PAGAR (CXP) ------
  reconcileRepairToPayable: protectedProcedure
    .input(z.object({
      transactionId: z.number(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const db = await getDb();
      if (!db) {
        return { success: true, message: "Modo demo" };
      }

      const [txRow] = await db
        .select()
        .from(financialTransactions)
        .where(eq(financialTransactions.id, input.transactionId))
        .limit(1);

      if (!txRow) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Transacción no encontrada" });
      }

      // Eliminar el egreso en efectivo de la caja
      await db.delete(financialTransactions).where(eq(financialTransactions.id, input.transactionId));

      // Crear una compra tipo servicio/taller con cuenta por pagar
      const [genericSup] = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.name, "Servicio Técnico / Taller Especializado")).limit(1);
      let supplierId = genericSup?.id;
      if (!supplierId) {
        const created = await db.insert(suppliers).values({ name: "Servicio Técnico / Taller Especializado" });
        supplierId = (created as any)[0]?.insertId || (created as any)?.insertId || 1;
      }

      const pNumber = `REP-CXP-${Date.now()}`;
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 15);
      const dueDateStr = getLocalDateKey(dueDate) || dueDate.toISOString().split("T")[0];

      const purchaseRes: any = await db.insert(purchases).values({
        supplierId: supplierId!,
        purchaseNumber: pNumber,
        orderDate: txRow.createdAt || new Date(),
        totalAmount: txRow.amount,
        status: "received",
        paymentStatus: "pending",
        paymentMethod: "credit",
        isCredit: 1,
        branchId: txRow.branchId || 1,
      });
      const purchaseId = purchaseRes?.insertId || purchaseRes?.[0]?.insertId;

      await db.insert(accountsPayable).values({
        purchaseId: purchaseId!,
        supplierId: supplierId!,
        totalAmount: txRow.amount,
        paidAmount: 0,
        balance: txRow.amount,
        dueDate: dueDateStr,
        status: "unpaid",
      });

      return {
        success: true,
        message: `Egreso de Bs. ${(txRow.amount / 100).toFixed(2)} revertido de la caja de efectivo y transferido a Cuentas por Pagar (CXP).`,
      };
    }),
});
