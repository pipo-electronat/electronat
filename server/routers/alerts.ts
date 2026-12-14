/**
 * Router tRPC para Alertas de Reconciliación
 */

import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import {
  getPendingReconciliationAlerts,
  getReconciliationAlerts,
  markReconciliationAlertAsViewed,
  markAllReconciliationAlertsAsViewed,
  markReconciliationAlertAsResolved,
} from "../db";
import { runNightlyReconciliation } from "../scripts/nightly-reconciliation";

export const alertsRouter = router({
  /**
   * Obtiene todas las alertas en estado 'pending' (solo para administradores)
   */
  getPendingAlerts: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      return [];
    }
    const alerts = await getPendingReconciliationAlerts();
    return alerts;
  }),

  /**
   * Marca una alerta específica como 'viewed'
   */
  markAsViewed: protectedProcedure
    .input(z.object({ alertId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden gestionar alertas" });
      }
      const success = await markReconciliationAlertAsViewed(input.alertId, ctx.user?.id);
      return { success: !!success };
    }),

  /**
   * Marca todas las alertas pendientes como 'viewed'
   */
  markAllAsViewed: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden gestionar alertas" });
    }
    const count = await markAllReconciliationAlertsAsViewed(ctx.user?.id);
    return { success: true, count };
  }),

  /**
   * Marca una alerta como 'resolved'
   */
  markAsResolved: protectedProcedure
    .input(z.object({ alertId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden gestionar alertas" });
      }
      const success = await markReconciliationAlertAsResolved(input.alertId, ctx.user?.id);
      return { success: !!success };
    }),

  /**
   * Obtiene el histórico de alertas con filtros y paginación
   */
  getAlertHistory: protectedProcedure
    .input(
      z.object({
        status: z.enum(["pending", "viewed", "resolved", "all"]).default("all"),
        severity: z.enum(["low", "medium", "high", "critical", "all"]).default("all"),
        type: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        page: z.number().default(1),
        pageSize: z.number().default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Acceso denegado" });
      }

      const offset = (input.page - 1) * input.pageSize;
      const result = await getReconciliationAlerts({
        status: input.status,
        severity: input.severity,
        type: input.type,
        startDate: input.startDate,
        endDate: input.endDate,
        limit: input.pageSize,
        offset,
      });

      return {
        alerts: result.alerts,
        total: result.total,
        page: input.page,
        pageSize: input.pageSize,
        totalPages: Math.ceil(result.total / input.pageSize) || 1,
      };
    }),

  /**
   * Ejecución manual de la reconciliación (útil para auditoría inmediata o pruebas)
   */
  runReconciliation: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo administradores pueden ejecutar reconciliación manual" });
    }
    const result = await runNightlyReconciliation();
    return result;
  }),
});
