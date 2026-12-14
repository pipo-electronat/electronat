import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import {
  getDb,
  MOCK_INVENTORY_TRANSFERS,
  MOCK_INVENTORY_TRANSFER_ITEMS,
  MOCK_BRANCHES,
  MOCK_UNITS,
  MOCK_USERS,
  MOCK_UNIT_EVENTS,
  syncMocksToDisk,
} from "../db";
import {
  inventoryTransfers,
  inventoryTransferItems,
  units,
  branches,
  users,
  unitEvents,
} from "../../drizzle/schema";
import { eq, and, desc, sql, inArray } from "drizzle-orm";

export const transfersRouter = router({
  // ─── Valorización de Inventario por Sucursal ─────────────────────────────────
  valuationByBranch: protectedProcedure.query(async () => {
    const db = await getDb();
    if (!db) {
      return (MOCK_BRANCHES as any[]).map((b: any) => {
        const branchUnits = (MOCK_UNITS as any[]).filter(
          (u: any) =>
            (u.branchId === b.id || (!u.branchId && b.id === 1)) &&
            ["available", "reserved", "in_repair", "in_diagnosis"].includes(u.status)
        );
        const totalUnits = branchUnits.length;
        const totalCost = branchUnits.reduce((acc: number, u: any) => acc + (u.purchasePrice || 0), 0);
        const totalSaleValue = branchUnits.reduce((acc: number, u: any) => acc + (u.salePrice || 0), 0);

        return {
          branchId: b.id,
          branchName: b.name,
          isMainWarehouse: b.isMainWarehouse === 1,
          totalUnits,
          totalCost,
          totalSaleValue,
          potentialMargin: totalSaleValue - totalCost,
        };
      });
    }

    const allBranches = await db.select().from(branches).where(eq(branches.status, "active"));
    const allUnits = await db
      .select({
        id: units.id,
        branchId: units.branchId,
        purchasePrice: units.purchasePrice,
        salePrice: units.salePrice,
        status: units.status,
      })
      .from(units)
      .where(inArray(units.status, ["available", "reserved", "in_repair", "in_diagnosis"]));

    return allBranches.map((b: any) => {
      const branchUnits = allUnits.filter((u: any) => u.branchId === b.id);
      const totalUnits = branchUnits.length;
      const totalCost = branchUnits.reduce((acc: number, u: any) => acc + (u.purchasePrice || 0), 0);
      const totalSaleValue = branchUnits.reduce((acc: number, u: any) => acc + (u.salePrice || 0), 0);

      return {
        branchId: b.id,
        branchName: b.name,
        isMainWarehouse: b.isMainWarehouse === 1,
        totalUnits,
        totalCost,
        totalSaleValue,
        potentialMargin: totalSaleValue - totalCost,
      };
    });
  }),

  // ─── Listar Traspasos ────────────────────────────────────────────────────────
  list: protectedProcedure
    .input(
      z
        .object({
          branchId: z.number().optional(), // Origen o destino
          sourceBranchId: z.number().optional(),
          destinationBranchId: z.number().optional(),
          status: z.enum(["pending", "in_transit", "completed", "cancelled"]).optional(),
          limit: z.number().default(50),
          offset: z.number().default(0),
        })
        .optional()
    )
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) {
        let list = [...(MOCK_INVENTORY_TRANSFERS as any[])];
        if (input?.branchId) {
          list = list.filter(
            (t: any) => t.sourceBranchId === input.branchId || t.destinationBranchId === input.branchId
          );
        }
        if (input?.sourceBranchId) {
          list = list.filter((t: any) => t.sourceBranchId === input.sourceBranchId);
        }
        if (input?.destinationBranchId) {
          list = list.filter((t: any) => t.destinationBranchId === input.destinationBranchId);
        }
        if (input?.status) {
          list = list.filter((t: any) => t.status === input.status);
        }
        list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

        const items = list.slice(input?.offset || 0, (input?.offset || 0) + (input?.limit || 50)).map((t: any) => {
          const sourceBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === t.sourceBranchId);
          const destinationBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === t.destinationBranchId);
          const user = (MOCK_USERS as any[]).find((u: any) => u.id === t.userId);
          const transferItems = (MOCK_INVENTORY_TRANSFER_ITEMS as any[]).filter((i: any) => i.transferId === t.id);
          const totalCost = transferItems.reduce((sum: number, item: any) => {
            const u = (MOCK_UNITS as any[]).find((unit: any) => unit.id === item.unitId);
            return sum + (u?.purchasePrice || 0);
          }, 0);
          const totalSale = transferItems.reduce((sum: number, item: any) => {
            const u = (MOCK_UNITS as any[]).find((unit: any) => unit.id === item.unitId);
            return sum + (u?.salePrice || 0);
          }, 0);

          return {
            ...t,
            sourceBranchName: sourceBranch?.name || `Sucursal #${t.sourceBranchId}`,
            destinationBranchName: destinationBranch?.name || `Sucursal #${t.destinationBranchId}`,
            userName: user?.name || `Usuario #${t.userId}`,
            itemsCount: transferItems.length,
            totalCost,
            totalSaleValue: totalSale,
          };
        });

        return { items, total: list.length };
      }

      const allTransfers = await db
        .select({
          id: inventoryTransfers.id,
          transferNumber: inventoryTransfers.transferNumber,
          direction: inventoryTransfers.direction,
          sourceBranchId: inventoryTransfers.sourceBranchId,
          destinationBranchId: inventoryTransfers.destinationBranchId,
          status: inventoryTransfers.status,
          userId: inventoryTransfers.userId,
          notes: inventoryTransfers.notes,
          createdAt: inventoryTransfers.createdAt,
        })
        .from(inventoryTransfers)
        .orderBy(desc(inventoryTransfers.createdAt))
        .limit(input?.limit || 50)
        .offset(input?.offset || 0);

      const allBranches = await db.select().from(branches);
      const allUsers = await db.select().from(users);

      // Traer conteo y valorización de items por traspaso
      const transferIds = allTransfers.map((t: any) => t.id);
      let itemsCountMap: Record<number, number> = {};
      let itemsCostMap: Record<number, number> = {};
      let itemsSaleMap: Record<number, number> = {};

      if (transferIds.length > 0) {
        const transferItems = await db
          .select({
            transferId: inventoryTransferItems.transferId,
            unitId: inventoryTransferItems.unitId,
            purchasePrice: units.purchasePrice,
            salePrice: units.salePrice,
          })
          .from(inventoryTransferItems)
          .leftJoin(units, eq(inventoryTransferItems.unitId, units.id))
          .where(inArray(inventoryTransferItems.transferId, transferIds));

        for (const item of transferItems) {
          itemsCountMap[item.transferId] = (itemsCountMap[item.transferId] || 0) + 1;
          itemsCostMap[item.transferId] = (itemsCostMap[item.transferId] || 0) + (item.purchasePrice || 0);
          itemsSaleMap[item.transferId] = (itemsSaleMap[item.transferId] || 0) + (item.salePrice || 0);
        }
      }

      const items = allTransfers.map((t: any) => {
        const sourceBranch = allBranches.find((b: any) => b.id === t.sourceBranchId);
        const destinationBranch = allBranches.find((b: any) => b.id === t.destinationBranchId);
        const user = allUsers.find((u: any) => u.id === t.userId);

        return {
          ...t,
          sourceBranchName: sourceBranch?.name || `Sucursal #${t.sourceBranchId}`,
          destinationBranchName: destinationBranch?.name || `Sucursal #${t.destinationBranchId}`,
          userName: user?.name || `Usuario #${t.userId}`,
          itemsCount: itemsCountMap[t.id] || 0,
          totalCost: itemsCostMap[t.id] || 0,
          totalSaleValue: itemsSaleMap[t.id] || 0,
        };
      });

      // Filtrar por branchId si se requiere (origen o destino)
      let filtered = items;
      if (input?.branchId) {
        filtered = filtered.filter(
          (t: any) => t.sourceBranchId === input.branchId || t.destinationBranchId === input.branchId
        );
      }
      if (input?.sourceBranchId) {
        filtered = filtered.filter((t: any) => t.sourceBranchId === input.sourceBranchId);
      }
      if (input?.destinationBranchId) {
        filtered = filtered.filter((t: any) => t.destinationBranchId === input.destinationBranchId);
      }
      if (input?.status) {
        filtered = filtered.filter((t: any) => t.status === input.status);
      }

      return {
        items: filtered,
        total: filtered.length,
      };
    }),

  // ─── Obtener Detalle de Traspaso (para Nota de Traspaso) ─────────────────────
  getById: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) {
        const transfer = (MOCK_INVENTORY_TRANSFERS as any[]).find((t: any) => t.id === input.id);
        if (!transfer) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Traspaso no encontrado" });
        }
        const sourceBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === transfer.sourceBranchId);
        const destinationBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === transfer.destinationBranchId);
        const user = (MOCK_USERS as any[]).find((u: any) => u.id === transfer.userId);
        const transferItems = (MOCK_INVENTORY_TRANSFER_ITEMS as any[]).filter((i: any) => i.transferId === transfer.id);

        const itemsWithDetails = transferItems.map((item: any) => {
          const unit = (MOCK_UNITS as any[]).find((u: any) => u.id === item.unitId);
          return {
            ...item,
            brand: unit?.brand || "",
            model: unit?.model || "",
            serialNumber: unit?.serialNumber || "",
            specs: unit?.specs || {},
            purchasePrice: unit?.purchasePrice || 0,
            salePrice: unit?.salePrice || 0,
            status: unit?.status || "",
          };
        });

        const totalCost = itemsWithDetails.reduce((acc: number, item: any) => acc + (item.purchasePrice || 0), 0);
        const totalSaleValue = itemsWithDetails.reduce((acc: number, item: any) => acc + (item.salePrice || 0), 0);

        return {
          transfer: {
            ...transfer,
            sourceBranch,
            destinationBranch,
            user,
            totalCost,
            totalSaleValue,
          },
          items: itemsWithDetails,
        };
      }

      const [transfer] = await db
        .select()
        .from(inventoryTransfers)
        .where(eq(inventoryTransfers.id, input.id))
        .limit(1);

      if (!transfer) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Traspaso no encontrado" });
      }

      const [sourceBranch] = await db
        .select()
        .from(branches)
        .where(eq(branches.id, transfer.sourceBranchId))
        .limit(1);

      const [destinationBranch] = await db
        .select()
        .from(branches)
        .where(eq(branches.id, transfer.destinationBranchId))
        .limit(1);

      const [user] = await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, transfer.userId))
        .limit(1);

      // Obtener los items del traspaso con datos completos de la unidad
      const transferItems = await db
        .select({
          id: inventoryTransferItems.id,
          unitId: inventoryTransferItems.unitId,
          unitCode: inventoryTransferItems.unitCode,
          quantity: inventoryTransferItems.quantity,
          createdAt: inventoryTransferItems.createdAt,
          // Datos de la unidad
          brand: units.brand,
          model: units.model,
          serialNumber: units.serialNumber,
          specs: units.specs,
          purchasePrice: units.purchasePrice,
          salePrice: units.salePrice,
          status: units.status,
        })
        .from(inventoryTransferItems)
        .leftJoin(units, eq(inventoryTransferItems.unitId, units.id))
        .where(eq(inventoryTransferItems.transferId, transfer.id));

      const totalCost = transferItems.reduce((acc: number, item: any) => acc + (item.purchasePrice || 0), 0);
      const totalSaleValue = transferItems.reduce((acc: number, item: any) => acc + (item.salePrice || 0), 0);

      return {
        transfer: {
          ...transfer,
          sourceBranch,
          destinationBranch,
          user,
          totalCost,
          totalSaleValue,
        },
        items: transferItems.map((item: any) => ({
          ...item,
          specs: typeof item.specs === "string" ? JSON.parse(item.specs || "{}") : (item.specs || {}),
        })),
      };
    }),

  // ─── Crear Nuevo Traspaso entre Sucursales ───────────────────────────────────
  create: protectedProcedure
    .input(
      z.object({
        sourceBranchId: z.number(),
        destinationBranchId: z.number(),
        unitIds: z.array(z.number()).min(1, "Debe seleccionar al menos un equipo para traspasar"),
        notes: z.string().optional(),
        status: z.enum(["completed", "in_transit"]).default("completed"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (input.sourceBranchId === input.destinationBranchId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "La sucursal de origen y destino no pueden ser la misma.",
        });
      }

      if (!db) {
        // ─── MOCK MODE ────────────────────────────────────────────────────────
        const sourceBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === input.sourceBranchId);
        const destBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === input.destinationBranchId);

        if (!sourceBranch || !destBranch) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Una de las sucursales no existe." });
        }

        const selectedUnits = (MOCK_UNITS as any[]).filter((u: any) => input.unitIds.includes(u.id));
        if (selectedUnits.length !== input.unitIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Algunos de los equipos seleccionados no existen." });
        }

        const nextNum = (MOCK_INVENTORY_TRANSFERS as any[]).length + 1;
        const transferNumber = `TRP-${String(nextNum).padStart(4, "0")}`;
        const transferStatus = input.status || "completed";

        const newTransfer = {
          id: nextNum,
          transferNumber,
          direction: "branch_transfer",
          sourceBranchId: input.sourceBranchId,
          destinationBranchId: input.destinationBranchId,
          status: transferStatus,
          userId: ctx.user.id,
          notes: input.notes || null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        (MOCK_INVENTORY_TRANSFERS as any[]).push(newTransfer);

        const totalCost = selectedUnits.reduce((acc: number, u: any) => acc + (u.purchasePrice || 0), 0);
        const totalSale = selectedUnits.reduce((acc: number, u: any) => acc + (u.salePrice || 0), 0);

        for (const unit of selectedUnits) {
          (MOCK_INVENTORY_TRANSFER_ITEMS as any[]).push({
            id: (MOCK_INVENTORY_TRANSFER_ITEMS as any[]).length + 1,
            transferId: nextNum,
            unitId: unit.id,
            productId: null,
            productName: `${unit.brand || ""} ${unit.model || ""}`.trim() || unit.type || "Unidad",
            productUnit: "unidad",
            unitCode: unit.code || null,
            quantity: 1,
            notes: input.notes || null,
            createdAt: new Date(),
          });

          const unitIdx = (MOCK_UNITS as any[]).findIndex((u: any) => u.id === unit.id);
          if (unitIdx !== -1) {
            if (transferStatus === "completed") {
              MOCK_UNITS[unitIdx].branchId = input.destinationBranchId;
              MOCK_UNITS[unitIdx].status = "available";
              MOCK_UNITS[unitIdx].updatedAt = new Date();
            } else {
              MOCK_UNITS[unitIdx].status = "reserved";
              MOCK_UNITS[unitIdx].updatedAt = new Date();
            }
          }
        }

        syncMocksToDisk();

        return {
          success: true,
          transferId: nextNum,
          transferNumber,
          status: transferStatus,
          sourceBranchName: sourceBranch.name,
          destBranchName: destBranch.name,
          transferredCount: selectedUnits.length,
          totalCost,
          totalSale,
        };
      }

      // ─── DB MODE ────────────────────────────────────────────────────────────
      // Validar que las sucursales existan
      const [sourceBranch] = await db.select().from(branches).where(eq(branches.id, input.sourceBranchId)).limit(1);
      const [destBranch] = await db.select().from(branches).where(eq(branches.id, input.destinationBranchId)).limit(1);

      if (!sourceBranch || !destBranch) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Una de las sucursales no existe." });
      }

      // Validar que las unidades existan y estén en la sucursal de origen
      const selectedUnits = await db
        .select()
        .from(units)
        .where(inArray(units.id, input.unitIds));

      if (selectedUnits.length !== input.unitIds.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Algunos de los equipos seleccionados no existen." });
      }

      for (const unit of selectedUnits) {
        if (unit.status === "sold") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `El equipo ${unit.code || unit.brand + " " + unit.model} ya fue vendido y no puede ser traspasado.`,
          });
        }
        if (unit.branchId !== input.sourceBranchId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `El equipo ${unit.code || unit.brand} no pertenece a la sucursal de origen ${sourceBranch.name}.`,
          });
        }
      }

      // Generar correlativo de traspaso: TRP-XXXX
      const [latest] = await db
        .select({ id: inventoryTransfers.id })
        .from(inventoryTransfers)
        .orderBy(desc(inventoryTransfers.id))
        .limit(1);

      const nextNum = (latest?.id || 0) + 1;
      const transferNumber = `TRP-${String(nextNum).padStart(4, "0")}`;
      const transferStatus = input.status || "completed";

      // Insertar el traspaso
      const insertResult = await db.insert(inventoryTransfers).values({
        transferNumber,
        direction: "branch_transfer",
        sourceBranchId: input.sourceBranchId,
        destinationBranchId: input.destinationBranchId,
        status: transferStatus,
        userId: ctx.user.id,
        notes: input.notes || null,
      });

      const transferId = insertResult[0]?.insertId || insertResult.insertId || nextNum;

      const totalCost = selectedUnits.reduce((acc: number, u: any) => acc + (u.purchasePrice || 0), 0);
      const totalSale = selectedUnits.reduce((acc: number, u: any) => acc + (u.salePrice || 0), 0);

      // Insertar items del traspaso y actualizar unidades
      for (const unit of selectedUnits) {
        try {
          await db.insert(inventoryTransferItems).values({
            transferId,
            unitId: unit.id,
            productId: null,
            productName: `${unit.brand || ""} ${unit.model || ""}`.trim() || unit.type || "Unidad",
            productUnit: "unidad",
            unitCode: unit.code || null,
            quantity: 1,
            notes: input.notes || null,
          });
        } catch (insertErr: any) {
          const pool = (db as any).session?.client || (global as any)._pool;
          if (pool && typeof pool.execute === "function") {
            try {
              await pool.execute(
                `INSERT INTO inventory_transfer_items (transferId, unitId, productId, quantity, unitCode, notes) VALUES (?, ?, NULL, ?, ?, ?)`,
                [transferId, unit.id, 1, unit.code || null, input.notes || null]
              );
            } catch (fallbackErr: any) {
              try {
                await pool.execute(
                  `INSERT INTO inventory_transfer_items (transferId, unitId, quantity, unitCode, notes) VALUES (?, ?, ?, ?, ?)`,
                  [transferId, unit.id, 1, unit.code || null, input.notes || null]
                );
              } catch (fallback2Err: any) {
                await pool.execute(
                  `INSERT INTO inventory_transfer_items (transferId, quantity, productName, productUnit) VALUES (?, ?, ?, ?)`,
                  [transferId, 1, `${unit.brand || ""} ${unit.model || ""}`.trim(), "unidad"]
                );
              }
            }
          } else {
            throw insertErr;
          }
        }

        if (transferStatus === "completed") {
          await db
            .update(units)
            .set({
              branchId: input.destinationBranchId,
              status: "available",
              updatedAt: new Date(),
            })
            .where(eq(units.id, unit.id));

          await db.insert(unitEvents).values({
            unitId: unit.id,
            eventType: "status_change",
            userId: ctx.user.id,
            notes: `Traspaso #${transferNumber}: Movido de ${sourceBranch.name} a ${destBranch.name} (Directo). Valor costo: Bs. ${(unit.purchasePrice / 100).toFixed(2)}${input.notes ? ` (Obs: ${input.notes})` : ""}`,
          });
        } else {
          await db
            .update(units)
            .set({
              status: "reserved",
              updatedAt: new Date(),
            })
            .where(eq(units.id, unit.id));

          await db.insert(unitEvents).values({
            unitId: unit.id,
            eventType: "status_change",
            userId: ctx.user.id,
            notes: `Traspaso #${transferNumber}: Despachado en tránsito de ${sourceBranch.name} hacia ${destBranch.name}. Valor costo: Bs. ${(unit.purchasePrice / 100).toFixed(2)}${input.notes ? ` (Obs: ${input.notes})` : ""}`,
          });
        }
      }

      return {
        success: true,
        transferId,
        transferNumber,
        status: transferStatus,
        sourceBranchName: sourceBranch.name,
        destBranchName: destBranch.name,
        transferredCount: selectedUnits.length,
        totalCost,
        totalSale,
      };
    }),

  // ─── Confirmar Recepción de Traspaso en Destino ──────────────────────────────
  receive: protectedProcedure
    .input(z.object({ transferId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        // ─── MOCK MODE ────────────────────────────────────────────────────────
        const transferIdx = (MOCK_INVENTORY_TRANSFERS as any[]).findIndex((t: any) => t.id === input.transferId);
        if (transferIdx === -1) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Traspaso no encontrado" });
        }
        const transfer = MOCK_INVENTORY_TRANSFERS[transferIdx];
        if (transfer.status === "completed") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Este traspaso ya fue completado previamente." });
        }

        const destBranch = (MOCK_BRANCHES as any[]).find((b: any) => b.id === transfer.destinationBranchId);
        const items = (MOCK_INVENTORY_TRANSFER_ITEMS as any[]).filter((i: any) => i.transferId === transfer.id);

        for (const item of items) {
          if (item.unitId) {
            const unitIdx = (MOCK_UNITS as any[]).findIndex((u: any) => u.id === item.unitId);
            if (unitIdx !== -1) {
              MOCK_UNITS[unitIdx].branchId = transfer.destinationBranchId;
              MOCK_UNITS[unitIdx].status = "available";
              MOCK_UNITS[unitIdx].updatedAt = new Date();
            }
          }
        }

        MOCK_INVENTORY_TRANSFERS[transferIdx].status = "completed";
        MOCK_INVENTORY_TRANSFERS[transferIdx].updatedAt = new Date();
        syncMocksToDisk();

        return {
          success: true,
          transferNumber: transfer.transferNumber,
          destinationBranchName: destBranch?.name,
          itemCount: items.length,
        };
      }

      // ─── DB MODE ────────────────────────────────────────────────────────────
      const [transfer] = await db
        .select()
        .from(inventoryTransfers)
        .where(eq(inventoryTransfers.id, input.transferId))
        .limit(1);

      if (!transfer) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Traspaso no encontrado" });
      }

      if (transfer.status === "completed") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Este traspaso ya fue completado previamente." });
      }

      const [destBranch] = await db.select().from(branches).where(eq(branches.id, transfer.destinationBranchId)).limit(1);

      // Obtener items del traspaso
      const items = await db
        .select()
        .from(inventoryTransferItems)
        .where(eq(inventoryTransferItems.transferId, transfer.id));

      for (const item of items) {
        if (item.unitId) {
          await db
            .update(units)
            .set({
              branchId: transfer.destinationBranchId,
              status: "available",
              updatedAt: new Date(),
            })
            .where(eq(units.id, item.unitId));

          await db.insert(unitEvents).values({
            unitId: item.unitId,
            eventType: "status_change",
            userId: ctx.user.id,
            notes: `Traspaso #${transfer.transferNumber}: Recibido conforme en ${destBranch?.name || "sucursal destino"}. Disponible para venta.`,
          });
        }
      }

      await db
        .update(inventoryTransfers)
        .set({ status: "completed" })
        .where(eq(inventoryTransfers.id, transfer.id));

      return {
        success: true,
        transferNumber: transfer.transferNumber,
        destinationBranchName: destBranch?.name,
        itemCount: items.length,
      };
    }),
});
