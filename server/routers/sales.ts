import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  cancelSaleRecord,
  createSaleWithItems,
  getAllSales,
  getNextSaleNumber,
  getSaleById,
  getSaleItemsBySaleId,
  getSalePaymentsBySaleId,
  markSalePaymentCompleted,
  resolveSalePaymentPlan,
  getDb,
  MOCK_UNITS,
  MOCK_SELLER_CASH_REGISTERS,
  syncMocksToDisk,
} from "../db";
import { units, sellerCashRegisters } from "../../drizzle/schema";
import { eq, inArray, and, sql, desc } from "drizzle-orm";
import { ensureCustomerRecord } from "./customer_utils";
import { getLocalDateKey } from "../_core/date_utils";

const discountTypeSchema = z.enum(["none", "percentage", "fixed"]);
const paymentMethodSchema = z.enum(["cash", "qr", "transfer", "credit", "mixed"]);
const paymentStatusSchema = z.enum(["pending", "completed"]);
const splitPaymentInputSchema = z.object({
  method: z.enum(["cash", "qr", "transfer", "credit"]),
  amount: z.number().int().min(0),
  reference: z.string().optional(),
});

function getLinePricing(basePrice: number, quantity: number, discountType: "none" | "percentage" | "fixed", discountValue: number) {
  const safeBasePrice = Math.max(0, Math.round(basePrice));
  const safeQuantity = Math.max(1, Math.round(quantity)); // Usar el quantity recibido
  const safeDiscountValue = Math.max(0, Math.round(discountValue));

  let finalUnitPrice = safeBasePrice;

  if (discountType === "percentage") {
    const percentage = Math.min(100, safeDiscountValue);
    finalUnitPrice = Math.max(0, Math.round(safeBasePrice * (1 - percentage / 100)));
  }

  if (discountType === "fixed") {
    finalUnitPrice = Math.max(0, safeBasePrice - safeDiscountValue);
  }

  const subtotal = finalUnitPrice * safeQuantity;
  const discountAmount = Math.max(0, safeBasePrice * safeQuantity - subtotal);

  return {
    basePrice: safeBasePrice,
    quantity: safeQuantity,
    discountValue: safeDiscountValue,
    discountAmount,
    finalUnitPrice,
    subtotal,
  };
}

function getGlobalDiscountAmount(subtotal: number, discountType: "none" | "percentage" | "fixed", discountValue: number) {
  const safeSubtotal = Math.max(0, Math.round(subtotal));
  const safeDiscountValue = Math.max(0, Math.round(discountValue));

  if (discountType === "percentage") {
    return Math.min(safeSubtotal, Math.round(safeSubtotal * (Math.min(100, safeDiscountValue) / 100)));
  }

  if (discountType === "fixed") {
    return Math.min(safeSubtotal, safeDiscountValue);
  }

  return 0;
}

export const salesRouter = router({
  getNextSaleNumber: protectedProcedure.query(async () => {
    return { saleNumber: await getNextSaleNumber() };
  }),

  list: protectedProcedure
    .input(z.object({ branchId: z.number().optional(), soldBy: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const branchId = input?.branchId;
      // Si el usuario es vendedor (seller), forzar que solo vea sus propias ventas
      const soldBy = ctx.user?.role === "seller" ? ctx.user.id : input?.soldBy;
      const allSales = await getAllSales(branchId, soldBy);
      return allSales;
    }),

  getDetails: protectedProcedure
    .input(z.object({ saleId: z.number() }))
    .query(async ({ ctx, input }) => {
      const sale = await getSaleById(input.saleId);
      if (!sale) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Venta no encontrada" });
      }

      if (ctx.user?.role !== "admin" && sale.soldBy !== ctx.user?.id) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const [items, payments] = await Promise.all([
        getSaleItemsBySaleId(input.saleId),
        getSalePaymentsBySaleId(input.saleId),
      ]);
      return { sale, items, payments };
    }),

  create: protectedProcedure
    .input(
      z.object({
        branchId: z.number().optional(),
        customerId: z.number().optional(),
        customerName: z.string().optional(),
        customerPhone: z.string().optional(),
        customerTaxId: z.string().optional(),
        creditDays: z.number().default(30),
        warrantyDays: z.number().default(30),
        saleChannel: z.enum(["local", "delivery"]).default("local"),
        orderId: z.number().optional(),
        paymentMethod: paymentMethodSchema,
        paymentStatus: paymentStatusSchema.default("completed"),
        splitPayments: z.array(splitPaymentInputSchema).optional(),
        discountType: discountTypeSchema.default("none"),
        discountValue: z.number().default(0),
        notes: z.string().optional(),
        adminOverrideUserId: z.number().optional(),
        adminOverrideReason: z.string().optional(),
        items: z.array(
          z.object({
            unitId: z.number().int().positive("El ID de unidad debe ser un número positivo"),
            pricingType: z.enum(["unit", "wholesale", "discount"]).default("unit"),
            quantity: z.number().default(1),
            basePrice: z.number(),
            discountType: discountTypeSchema.default("none"),
            discountValue: z.number().default(0),
          })
        ).min(1, "Debes agregar al menos una unidad"),
        customerType: z.enum(["retail", "wholesale"]).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      const today = getLocalDateKey();

      const hasImmediateSplit =
        input.paymentMethod === "mixed"
          ? (input.splitPayments || []).some((sp) => sp.method !== "credit" && sp.amount > 0)
          : input.paymentMethod !== "credit";

      // ─── VALIDACIÓN: Vendedores DEBEN tener caja abierta y aprobada para hoy si hay cobro inmediato ───
      if (ctx.user?.role === "seller" && hasImmediateSplit) {
        if (!db) {
          const sellerBox = MOCK_SELLER_CASH_REGISTERS.find(
            (b: any) =>
              b.sellerId === ctx.user!.id &&
              b.date === today &&
              b.openingStatus === "approved" &&
              b.closingStatus === "open"
          );
          if (!sellerBox) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Caja no habilitada: No tienes una caja de vendedor abierta y aprobada para hoy. Por favor solicita la apertura de tu caja antes de realizar ventas.",
            });
          }
        } else {
          const [sellerBox] = await db
            .select({ id: sellerCashRegisters.id })
            .from(sellerCashRegisters)
            .where(
              and(
                eq(sellerCashRegisters.sellerId, ctx.user!.id),
                eq(sellerCashRegisters.date, today),
                eq(sellerCashRegisters.openingStatus, "approved"),
                eq(sellerCashRegisters.closingStatus, "open")
              )
            )
            .limit(1);
          if (!sellerBox) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Caja no habilitada: No tienes una caja de vendedor abierta y aprobada para hoy. Por favor solicita la apertura de tu caja antes de realizar ventas.",
            });
          }
        }
      }

      // ─── VALIDACIÓN SERVIDOR: expandir items con quantity > 1 a múltiples unidades (solo para no-fungibles) ───
      // Expandir items: si quantity > 1, buscar múltiples unidades del mismo modelo dentro de la sucursal de la venta
      const saleBranchId = (input.branchId && input.branchId > 0)
        ? input.branchId
        : (ctx.branchId && ctx.branchId > 0 ? ctx.branchId : 1);
      const expandedItems = [];
      
      for (const item of input.items) {
        if (!db) {
          // ── MODO DEMO: validar contra MOCK_UNITS ──────────────────────────
          const baseUnit = MOCK_UNITS.find((u: any) => u.id === item.unitId);
          if (!baseUnit) {
            throw new TRPCError({ code: "BAD_REQUEST", message: `La unidad ID ${item.unitId} no existe en el catálogo.` });
          }

          const unitType = (baseUnit.type || "").toLowerCase();
          const isFungible = ['charger', 'accessory', 'battery', 'cable', 'case', 'other'].includes(unitType);

          if (item.quantity === 1) {
            if (baseUnit.status !== "available") {
              throw new TRPCError({ code: "BAD_REQUEST", message: `La unidad ID ${item.unitId} no está disponible (estado: ${baseUnit.status}).` });
            }
            expandedItems.push(item);
          } else if (isFungible) {
            const stockCount = MOCK_UNITS.filter((u: any) =>
              u.brand === baseUnit.brand &&
              u.model === baseUnit.model &&
              u.status === "available" &&
              (u.branchId || 1) === saleBranchId
            ).length;
            if (stockCount < item.quantity) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Solo hay ${stockCount} unidades disponibles de ${baseUnit.brand} ${baseUnit.model} en esta sucursal. Solicitaste ${item.quantity}.`,
              });
            }
            expandedItems.push({ ...item, isFungible: true, brand: baseUnit.brand, model: baseUnit.model });
          } else {
            const availableUnits = MOCK_UNITS
              .filter((u: any) =>
                u.brand === baseUnit.brand &&
                u.model === baseUnit.model &&
                u.status === "available" &&
                (u.branchId || 1) === saleBranchId
              )
              .slice(0, item.quantity);
            if (availableUnits.length < item.quantity) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Solo hay ${availableUnits.length} unidades disponibles de ${baseUnit.brand} ${baseUnit.model} en esta sucursal. Solicitaste ${item.quantity}.`,
              });
            }
            for (const unit of availableUnits) {
              expandedItems.push({ unitId: unit.id, pricingType: item.pricingType, quantity: 1, basePrice: item.basePrice, discountType: item.discountType, discountValue: item.discountValue });
            }
          }
          continue; // siguiente item
        }

        // ── MODO BASE DE DATOS ────────────────────────────────────────────
        const [baseUnit] = await db.select().from(units).where(eq(units.id, item.unitId)).limit(1);
        if (!baseUnit) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `La unidad ID ${item.unitId} no existe en el catálogo.` });
        }
        
        // Determinar si es fungible
        const unitType = (baseUnit.type || "").toLowerCase();
        const isFungible = ['charger', 'accessory', 'battery', 'cable', 'case', 'other'].includes(unitType);
        
        if (item.quantity === 1) {
          // Cantidad 1: verificar que está disponible
          if (baseUnit.status !== "available") {
            throw new TRPCError({ code: "BAD_REQUEST", message: `La unidad ID ${item.unitId} no está disponible (estado: ${baseUnit.status}).` });
          }
          expandedItems.push(item);
        } else if (isFungible) {
          // ✅ Productos fungibles: NO expandir, mantener como un solo item con quantity > 1
          // Verificar que hay suficiente stock en la sucursal
          const availableCount = await db.select({ count: sql`count(*)` })
            .from(units)
            .where(
              and(
                eq(units.brand, baseUnit.brand),
                eq(units.model, baseUnit.model),
                eq(units.status, "available"),
                eq(units.branchId, saleBranchId)
              )
            );
          
          const stockCount = Number(availableCount[0]?.count || 0);
          if (stockCount < item.quantity) {
            throw new TRPCError({ 
              code: "BAD_REQUEST", 
              message: `Solo hay ${stockCount} unidades disponibles de ${baseUnit.brand} ${baseUnit.model} en esta sucursal. Solicitaste ${item.quantity}.` 
            });
          }
          
          // Mantener como un solo item con quantity (se procesará después)
          expandedItems.push({
            ...item,
            isFungible: true,
            brand: baseUnit.brand,
            model: baseUnit.model,
          });
        } else {
          // ❌ Productos únicos (laptops): expandir a múltiples unit IDs de la sucursal
          // Buscar unidades disponibles del mismo modelo
          const availableUnits = await db.select({ id: units.id })
            .from(units)
            .where(
              and(
                eq(units.brand, baseUnit.brand),
                eq(units.model, baseUnit.model),
                eq(units.status, "available"),
                eq(units.branchId, saleBranchId)
              )
            )
            .limit(item.quantity);
          
          if (availableUnits.length < item.quantity) {
            throw new TRPCError({ 
              code: "BAD_REQUEST", 
              message: `Solo hay ${availableUnits.length} unidades disponibles de ${baseUnit.brand} ${baseUnit.model}. Solicitaste ${item.quantity}.` 
            });
          }
          
          // Crear un item por cada unidad encontrada
          for (const unit of availableUnits) {
            expandedItems.push({
              unitId: unit.id,
              pricingType: item.pricingType,
              quantity: 1,
              basePrice: item.basePrice,
              discountType: item.discountType,
              discountValue: item.discountValue,
            });
          }
        }
      }
      
      // Continuar con los items expandidos
      const normalizedItems = expandedItems.map((item: any) => {
        const itemQuantity = item.isFungible ? item.quantity : 1;
        const pricing = getLinePricing(item.basePrice, itemQuantity, item.discountType, item.discountValue);

        return {
          unitId: item.unitId,
          pricingType: item.pricingType,
          quantity: itemQuantity,
          basePrice: pricing.basePrice,
          discountType: item.discountType,
          discountValue: pricing.discountValue,
          discountAmount: pricing.discountAmount,
          finalUnitPrice: pricing.finalUnitPrice,
          subtotal: pricing.subtotal,
          isFungible: item.isFungible || false,
          brand: item.brand,
          model: item.model,
        };
      });

      const subtotal = normalizedItems.reduce((sum, item) => sum + item.subtotal, 0);
      const discountAmount = getGlobalDiscountAmount(subtotal, input.discountType, input.discountValue);
      const total = Math.max(0, subtotal - discountAmount);
      const saleNumber = await getNextSaleNumber();

      let paymentPlan;
      try {
        paymentPlan = resolveSalePaymentPlan({
          paymentMethod: input.paymentMethod,
          paymentStatus: input.paymentStatus,
          total,
          splitPayments: input.splitPayments,
        });
      } catch (planError) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: planError instanceof Error ? planError.message : "Desglose de pago inválido",
        });
      }

      let customerId = input.customerId;

      if (!customerId && input.customerName && input.customerPhone) {
        const customer = await ensureCustomerRecord({
          clientNumber: input.customerPhone,
          clientName: input.customerName,
          phone: input.customerPhone,
          taxId: input.customerTaxId,
          zone: "Venta Directa",
          sourceChannel: "other",
          customerType: input.customerType
        });
        if (customer) {
          customerId = customer.id;
        }
      }

      try {
        const result = await createSaleWithItems({
          saleNumber,
          branchId: input.branchId || ctx.branchId,
          customerId,
          customerName: customerId ? undefined : input.customerName,
          saleChannel: input.saleChannel,
          orderId: input.orderId,
          soldBy: ctx.user!.id,
          subtotal,
          discountType: input.discountType,
          discountValue: Math.round(input.discountValue),
          discountAmount,
          total,
          paymentMethod: input.paymentMethod,
          paymentStatus: paymentPlan.effectivePaymentStatus,
          splitPayments: input.splitPayments,
          creditDays: input.creditDays,
          warrantyDays: input.warrantyDays,
          adminOverrideUserId: input.adminOverrideUserId,
          adminOverrideReason: input.adminOverrideReason,
          notes: input.notes,
          items: normalizedItems as any,
        });

        const saleId = (result as any).insertId;

        // ═══════════════════════════════════════════════════════════════
        // REGISTRAR VENTA EN CAJA DEL VENDEDOR (SI TIENE CAJA ABIERTA)
        // ═══════════════════════════════════════════════════════════════
        // Registrar la porción inmediata (contado o adelantos de venta mixta)
        const splitCash = paymentPlan.immediateSplits
          .filter((s) => s.method === "cash")
          .reduce((sum, s) => sum + s.amount, 0);
        const splitQr = paymentPlan.immediateSplits
          .filter((s) => s.method === "qr")
          .reduce((sum, s) => sum + s.amount, 0);
        const splitTransfer = paymentPlan.immediateSplits
          .filter((s) => s.method === "transfer")
          .reduce((sum, s) => sum + s.amount, 0);

        if (splitCash > 0 || splitQr > 0 || splitTransfer > 0) {
          try {
            const today = getLocalDateKey(); // Usar fecha de Bolivia
            const sellerId = ctx.user!.id; // El vendedor es quien está logueado

            if (!db) {
              // ─── MODO DEMO: buscar en MOCK_SELLER_CASH_REGISTERS ───
              const activeBoxes = MOCK_SELLER_CASH_REGISTERS
                .filter(b => b.sellerId === sellerId && b.date === today)
                .sort((a, b) => (b.turnNumber || 1) - (a.turnNumber || 1));
              
              const cashRegister = activeBoxes.find(
                cr => cr.openingStatus === "approved" && cr.closingStatus === "open"
              );

              if (cashRegister) {
                if (splitCash > 0) cashRegister.salesCash = (cashRegister.salesCash || 0) + splitCash;
                if (splitQr > 0) cashRegister.salesQr = (cashRegister.salesQr || 0) + splitQr;
                if (splitTransfer > 0) cashRegister.salesTransfer = (cashRegister.salesTransfer || 0) + splitTransfer;
                cashRegister.updatedAt = new Date();
                syncMocksToDisk();
                console.log(`[Sale->Box Demo] Registrada venta ${saleNumber} en caja #${cashRegister.id} - ${input.paymentMethod}: Cash=${(splitCash/100).toFixed(2)}, QR=${(splitQr/100).toFixed(2)}, Transf=${(splitTransfer/100).toFixed(2)}`);
              } else {
                console.log(`[Sale->Box Demo] Vendedor ${sellerId} no tiene caja abierta hoy ${today}`);
              }
            } else {
              // ─── MODO BASE DE DATOS REAL ───
              // Buscar la ÚLTIMA caja abierta del vendedor (puede tener múltiples turnos)
              const cashRegisters = await db
                .select()
                .from(sellerCashRegisters)
                .where(
                  and(
                    eq(sellerCashRegisters.sellerId, sellerId),
                    eq(sellerCashRegisters.date, today)
                  )
                )
                .orderBy(desc(sellerCashRegisters.turnNumber));
              
              // Buscar la primera caja que esté activa (aprobada y abierta)
              const cashRegister = cashRegisters.find(
                (cr: any) => cr.openingStatus === "approved" && cr.closingStatus === "open"
              );
              
              if (cashRegister) {
                // Actualizar ventas según montos inmediatos por método
                const updateData: any = {};
                
                if (splitCash > 0) {
                  updateData.salesCash = sql`${sellerCashRegisters.salesCash} + ${splitCash}`;
                }
                if (splitQr > 0) {
                  updateData.salesQr = sql`${sellerCashRegisters.salesQr} + ${splitQr}`;
                }
                if (splitTransfer > 0) {
                  updateData.salesTransfer = sql`${sellerCashRegisters.salesTransfer} + ${splitTransfer}`;
                }
                
                if (Object.keys(updateData).length > 0) {
                  await db
                    .update(sellerCashRegisters)
                    .set(updateData)
                    .where(eq(sellerCashRegisters.id, cashRegister.id));
                  
                  console.log(`[Sale->Box] Registrada venta ${saleNumber} en caja #${cashRegister.id} - ${input.paymentMethod}: Cash=${(splitCash/100).toFixed(2)}, QR=${(splitQr/100).toFixed(2)}, Transf=${(splitTransfer/100).toFixed(2)}`);
                }
              } else {
                console.log(`[Sale->Box] Vendedor ${sellerId} no tiene caja abierta hoy ${today}`);
              }
            }
          } catch (boxError) {
            console.error("[Sale->Box] Error registrando venta en caja:", boxError);
            // No fallar la venta si hay error en caja
          }
        }

        return { success: true, saleId, saleNumber };
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "No se pudo registrar la venta",
        });
      }
    }),

  markPaymentCompleted: protectedProcedure
    .input(z.object({ saleId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      try {
        return await markSalePaymentCompleted(input.saleId);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "No se pudo actualizar el pago",
        });
      }
    }),

  cancel: protectedProcedure
    .input(z.object({
      saleId: z.number(),
      reason: z.string().min(3, "Debes indicar el motivo"),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      try {
        return await cancelSaleRecord(input.saleId, ctx.user!.id, input.reason);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "No se pudo anular la venta",
        });
      }
    }),
});
