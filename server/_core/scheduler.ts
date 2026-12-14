/**
 * Programador de Tareas Automáticas (Cron Scheduler)
 * 
 * Configura la ejecución nocturna automática a las 2:00 AM (hora Bolivia / America/La_Paz)
 */

import cron from "node-cron";
import { runNightlyReconciliation } from "../scripts/nightly-reconciliation";

let reconciliationTask: cron.ScheduledTask | null = null;

/**
 * Inicializa los cron jobs del sistema
 */
export function initScheduler(): void {
  console.log("[Scheduler] Initializing automated background jobs...");

  // Cada noche a las 2:00 AM hora de Bolivia (America/La_Paz, UTC-4)
  // Expresión: 0 2 * * * (minuto 0, hora 2, todos los días)
  try {
    reconciliationTask = cron.schedule(
      "0 2 * * *",
      async () => {
        console.log("[Scheduler] ⏰ Starting automatic nightly reconciliation job...");
        try {
          const result = await runNightlyReconciliation();
          console.log("[Scheduler] ✅ Nightly reconciliation finished successfully:", result);
        } catch (err) {
          console.error("[Scheduler] ❌ Nightly reconciliation failed:", err);
        }
      },
      {
        timezone: "America/La_Paz",
      }
    );

    console.log("[Scheduler] ✅ Nightly reconciliation registered for 02:00 AM (America/La_Paz)");
  } catch (err) {
    console.error("[Scheduler] ❌ Failed to register cron job:", err);
  }
}

/**
 * Detiene las tareas programadas (útil para tests o shutdown)
 */
export function stopScheduler(): void {
  if (reconciliationTask) {
    reconciliationTask.stop();
    reconciliationTask = null;
    console.log("[Scheduler] Scheduled tasks stopped.");
  }
}
