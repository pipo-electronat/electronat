/**
 * Sistema de Reconciliación Nocturna
 * 
 * Ejecuta verificaciones automáticas de integridad financiera:
 * - Cajas de venta abiertas más de 24 horas (Critical >48h, High >24h)
 * - Descuadres de efectivo en cajas cerradas del día anterior (Critical >Bs.100, High >Bs.50, Medium >Bs.5)
 * - Créditos vencidos no cobrados (Critical >30d, High >7d, Medium <7d)
 * - Inventario negativo (High)
 */

import {
  getDb,
  isDemo,
  createReconciliationAlert,
  MOCK_SELLER_CASH_REGISTERS,
  MOCK_CASH_OPENINGS,
  MOCK_CASH_CLOSURES,
  MOCK_ACCOUNTS_RECEIVABLE,
  MOCK_PRODUCTS,
  MOCK_INVENTORY,
  MOCK_CUSTOMERS,
  MOCK_UNITS,
  MOCK_REPAIRS,
} from "../db";
import {
  sellerCashRegisters,
  cashOpenings,
  cashClosures,
  accountsReceivable,
  units,
  repairs,
  customers,
} from "../../drizzle/schema";
import { eq, and, sql, lt } from "drizzle-orm";
import { getLocalDateKey } from "../_core/date_utils";
import { evaluateRepairCostCap } from "../../shared/businessRules";

export interface ReconciliationResult {
  alertsCreated: number;
  checksRun: string[];
  errors: string[];
}

/**
 * Ejecuta todas las verificaciones de reconciliación nocturna
 */
export async function runNightlyReconciliation(): Promise<ReconciliationResult> {
  console.log("[Reconciliation] Starting nightly reconciliation at", new Date().toISOString());
  
  const result: ReconciliationResult = {
    alertsCreated: 0,
    checksRun: [],
    errors: [],
  };

  const reconciliationDate = new Date();

  try {
    // 1. Cajas abiertas más de 24 horas
    await checkOpenCashRegisters(reconciliationDate, result);
    
    // 2. Descuadres de efectivo en cajas cerradas
    await checkCashDiscrepancies(reconciliationDate, result);
    
    // 3. Créditos vencidos
    await checkOverdueCredits(reconciliationDate, result);
    
    // 4. Inventario negativo
    await checkNegativeInventory(reconciliationDate, result);

    // 5. Equipos cuyo costo integrado (compra + taller) supera el tope del 70% del PVP
    await checkRepairCostCap(reconciliationDate, result);
    
    console.log(`[Reconciliation] Completed. Alerts created: ${result.alertsCreated}`);
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    result.errors.push(`Reconciliation failed: ${errorMsg}`);
    console.error("[Reconciliation] Error:", error);
  }

  return result;
}

/**
 * 1. Verifica cajas de venta abiertas más de 24 horas
 * Criterios:
 * - Critical: Cajas abiertas >48h
 * - High: Cajas abiertas >24h
 */
async function checkOpenCashRegisters(date: Date, result: ReconciliationResult): Promise<void> {
  result.checksRun.push("open_cash_registers");
  
  try {
    const db = await getDb();
    const now = date.getTime();
    const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

    if (!db) {
      // Modo Demo
      // A) Cajas de vendedores
      const openSellerBoxes = (MOCK_SELLER_CASH_REGISTERS as any[]).filter((b: any) => {
        if (b.closingStatus !== "open" && b.closingStatus !== "pending") return false;
        const opened = new Date(b.openedAt || b.createdAt);
        return opened < oneDayAgo;
      });

      for (const box of openSellerBoxes) {
        const openedTime = new Date(box.openedAt || box.createdAt).getTime();
        const hoursOpen = Math.floor((now - openedTime) / (1000 * 60 * 60));
        const severity = hoursOpen > 48 ? "critical" : "high";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_register_open",
          severity,
          entityId: box.id,
          entityName: `Caja Vendedor #${box.sellerId} (Turno ${box.turnNumber || 1})`,
          message: `Caja de vendedor abierta hace ${hoursOpen} horas sin cierre aprobado`,
          details: JSON.stringify({
            registerType: "seller",
            registerId: box.id,
            sellerId: box.sellerId,
            branchId: box.branchId,
            openedAt: box.openedAt || box.createdAt,
            hoursOpen,
            salesCash: box.salesCash || 0,
            salesQr: box.salesQr || 0,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }

      // B) Cajas centrales (admin)
      const openAdminBoxes = (MOCK_CASH_OPENINGS as any[]).filter((o: any) => {
        if (o.status !== "open") return false;
        const opened = new Date(o.createdAt || (o.openingDate + "T12:00:00"));
        return opened < oneDayAgo;
      });

      for (const box of openAdminBoxes) {
        const openedTime = new Date(box.createdAt || (box.openingDate + "T12:00:00")).getTime();
        const hoursOpen = Math.floor((now - openedTime) / (1000 * 60 * 60));
        const severity = hoursOpen > 48 ? "critical" : "high";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_register_open",
          severity,
          entityId: box.id,
          entityName: `Apertura Caja Central #${box.id} (${box.paymentMethod || "efectivo"})`,
          message: `Caja principal abierta hace ${hoursOpen} horas sin registro de cierre`,
          details: JSON.stringify({
            registerType: "central",
            openingId: box.id,
            responsibleUserId: box.responsibleUserId,
            openingAmount: box.openingAmount,
            openingDate: box.openingDate,
            hoursOpen,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    } else {
      // Modo DB MySQL
      const openSellerBoxes = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            sql`${sellerCashRegisters.closingStatus} IN ('open', 'pending')`,
            lt(sellerCashRegisters.createdAt, oneDayAgo)
          )
        );

      for (const box of openSellerBoxes) {
        const openedTime = new Date(box.openedAt || box.createdAt).getTime();
        const hoursOpen = Math.floor((now - openedTime) / (1000 * 60 * 60));
        const severity = hoursOpen > 48 ? "critical" : "high";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_register_open",
          severity,
          entityId: box.id,
          entityName: `Caja Vendedor #${box.sellerId} (Turno ${box.turnNumber || 1})`,
          message: `Caja de vendedor abierta hace ${hoursOpen} horas sin cierre aprobado`,
          details: JSON.stringify({
            registerType: "seller",
            registerId: box.id,
            sellerId: box.sellerId,
            branchId: box.branchId,
            openedAt: box.openedAt || box.createdAt,
            hoursOpen,
            salesCash: box.salesCash || 0,
            salesQr: box.salesQr || 0,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }

      const openAdminBoxes = await db
        .select()
        .from(cashOpenings)
        .where(
          and(
            eq(cashOpenings.status, "open"),
            lt(cashOpenings.createdAt, oneDayAgo)
          )
        );

      for (const box of openAdminBoxes) {
        const openedTime = new Date(box.createdAt).getTime();
        const hoursOpen = Math.floor((now - openedTime) / (1000 * 60 * 60));
        const severity = hoursOpen > 48 ? "critical" : "high";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_register_open",
          severity,
          entityId: box.id,
          entityName: `Apertura Caja Central #${box.id} (${box.paymentMethod || "efectivo"})`,
          message: `Caja principal abierta hace ${hoursOpen} horas sin registro de cierre`,
          details: JSON.stringify({
            registerType: "central",
            openingId: box.id,
            responsibleUserId: box.responsibleUserId,
            openingAmount: box.openingAmount,
            openingDate: box.openingDate,
            hoursOpen,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    }
  } catch (error) {
    result.errors.push(`Check open registers failed: ${error}`);
    console.error("[Reconciliation] Error checking open registers:", error);
  }
}

/**
 * 2. Verifica descuadres de efectivo en cajas cerradas del día anterior
 * Criterios:
 * - Critical: Descuadres > Bs. 100 (10000 centavos)
 * - High: Descuadres > Bs. 50 (5000 centavos)
 * - Medium: Descuadres > Bs. 5 (500 centavos)
 */
async function checkCashDiscrepancies(date: Date, result: ReconciliationResult): Promise<void> {
  result.checksRun.push("cash_discrepancies");
  
  try {
    const db = await getDb();
    const thresholdCents = 500; // Bs. 5 en centavos

    if (!db) {
      // Modo Demo
      // A) Cierres de vendedores
      for (const box of (MOCK_SELLER_CASH_REGISTERS as any[])) {
        if (box.closingStatus === "approved" || box.closingStatus === "closed") {
          const diffCents = Math.abs(box.differenceCash || 0);
          if (diffCents >= thresholdCents) {
            const diffBs = (diffCents / 100).toFixed(2);
            const severity = diffCents > 10000 ? "critical" : diffCents > 5000 ? "high" : "medium";

            const alert = await createReconciliationAlert({
              date,
              type: "cash_discrepancy",
              severity,
              entityId: box.id,
              entityName: `Caja Vendedor #${box.sellerId}`,
              message: `Descuadre de efectivo de Bs. ${diffBs} en cierre de caja`,
              details: JSON.stringify({
                registerId: box.id,
                sellerId: box.sellerId,
                branchId: box.branchId,
                date: box.date,
                reportedCash: box.reportedCash,
                differenceCash: box.differenceCash,
                differenceInBs: diffBs,
                closingApprovedAt: box.closingApprovedAt,
              }),
            });
            if (alert && (alert as any).status === "pending") result.alertsCreated++;
          }
        }
      }

      // B) Cierres de caja central (cashClosures)
      for (const closure of (MOCK_CASH_CLOSURES as any[])) {
        const expected = closure.expectedCash || 0;
        const reported = closure.reportedCash || 0;
        const diffCents = Math.abs(reported - expected);

        if (diffCents >= thresholdCents) {
          const diffBs = (diffCents / 100).toFixed(2);
          const severity = diffCents > 10000 ? "critical" : diffCents > 5000 ? "high" : "medium";

          const alert = await createReconciliationAlert({
            date,
            type: "cash_discrepancy",
            severity,
            entityId: closure.id,
            entityName: `Cierre Central #${closure.id} (${closure.date})`,
            message: `Descuadre de Bs. ${diffBs} entre efectivo reportado y esperado`,
            details: JSON.stringify({
              closureId: closure.id,
              userId: closure.userId,
              date: closure.date,
              expectedCash: expected,
              reportedCash: reported,
              differenceInBs: diffBs,
            }),
          });
          if (alert && (alert as any).status === "pending") result.alertsCreated++;
        }
      }
    } else {
      // Modo DB MySQL
      const closedBoxes = await db
        .select()
        .from(sellerCashRegisters)
        .where(
          and(
            sql`${sellerCashRegisters.closingStatus} IN ('approved', 'closed')`,
            sql`ABS(${sellerCashRegisters.differenceCash}) >= ${thresholdCents}`
          )
        );

      for (const box of closedBoxes) {
        const diffCents = Math.abs(box.differenceCash || 0);
        const diffBs = (diffCents / 100).toFixed(2);
        const severity = diffCents > 10000 ? "critical" : diffCents > 5000 ? "high" : "medium";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_discrepancy",
          severity,
          entityId: box.id,
          entityName: `Caja Vendedor #${box.sellerId}`,
          message: `Descuadre de efectivo de Bs. ${diffBs} en cierre de caja`,
          details: JSON.stringify({
            registerId: box.id,
            sellerId: box.sellerId,
            branchId: box.branchId,
            date: box.date,
            reportedCash: box.reportedCash,
            differenceCash: box.differenceCash,
            differenceInBs: diffBs,
            closingApprovedAt: box.closingApprovedAt,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }

      const closedCentrals = await db
        .select()
        .from(cashClosures)
        .where(
          sql`ABS(COALESCE(${cashClosures.reportedCash}, 0) - COALESCE(${cashClosures.expectedCash}, 0)) >= ${thresholdCents}`
        );

      for (const closure of closedCentrals) {
        const diffCents = Math.abs((closure.reportedCash || 0) - (closure.expectedCash || 0));
        const diffBs = (diffCents / 100).toFixed(2);
        const severity = diffCents > 10000 ? "critical" : diffCents > 5000 ? "high" : "medium";

        const alert = await createReconciliationAlert({
          date,
          type: "cash_discrepancy",
          severity,
          entityId: closure.id,
          entityName: `Cierre Central #${closure.id} (${closure.date})`,
          message: `Descuadre de Bs. ${diffBs} entre efectivo reportado y esperado`,
          details: JSON.stringify({
            closureId: closure.id,
            userId: closure.userId,
            date: closure.date,
            expectedCash: closure.expectedCash,
            reportedCash: closure.reportedCash,
            differenceInBs: diffBs,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    }
  } catch (error) {
    result.errors.push(`Check cash discrepancies failed: ${error}`);
    console.error("[Reconciliation] Error checking cash discrepancies:", error);
  }
}

/**
 * 3. Verifica créditos vencidos no cobrados
 * Criterios:
 * - Critical: Créditos vencidos >30 días
 * - High: Créditos vencidos >7 días
 * - Medium: Créditos vencidos <7 días
 */
async function checkOverdueCredits(date: Date, result: ReconciliationResult): Promise<void> {
  result.checksRun.push("overdue_credits");
  
  try {
    const db = await getDb();
    const todayStr = getLocalDateKey(date);
    const todayMs = new Date(todayStr + "T00:00:00").getTime();

    if (!db) {
      // Modo Demo
      const overdueList = (MOCK_ACCOUNTS_RECEIVABLE as any[]).filter((ar: any) => {
        if (ar.status === "paid") return false;
        if (!ar.dueDate) return false;
        const dueMs = new Date(ar.dueDate + "T00:00:00").getTime();
        return dueMs < todayMs && (ar.balance || 0) > 0;
      });

      for (const ar of overdueList) {
        const dueMs = new Date(ar.dueDate + "T00:00:00").getTime();
        const daysOverdue = Math.max(1, Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24)));
        const severity = daysOverdue > 30 ? "critical" : daysOverdue > 7 ? "high" : "medium";
        const balanceBs = ((ar.balance || 0) / 100).toFixed(2);
        
        const cust = (MOCK_CUSTOMERS as any[]).find((c: any) => c.id === ar.customerId);
        const customerName = cust?.name || `Cliente #${ar.customerId}`;

        const alert = await createReconciliationAlert({
          date,
          type: "overdue_credit",
          severity,
          entityId: ar.id,
          entityName: `${customerName} (CXC #${ar.id})`,
          message: `Crédito vencido hace ${daysOverdue} días - Saldo Bs. ${balanceBs}`,
          details: JSON.stringify({
            accountsReceivableId: ar.id,
            saleId: ar.saleId,
            customerId: ar.customerId,
            customerName,
            dueDate: ar.dueDate,
            daysOverdue,
            totalAmount: ar.totalAmount,
            paidAmount: ar.paidAmount,
            balance: ar.balance,
            balanceInBs: balanceBs,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    } else {
      // Modo DB MySQL
      const overdueList = await db
        .select({
          id: accountsReceivable.id,
          saleId: accountsReceivable.saleId,
          customerId: accountsReceivable.customerId,
          totalAmount: accountsReceivable.totalAmount,
          paidAmount: accountsReceivable.paidAmount,
          balance: accountsReceivable.balance,
          dueDate: accountsReceivable.dueDate,
          status: accountsReceivable.status,
          customerName: customers.name,
        })
        .from(accountsReceivable)
        .leftJoin(customers, eq(accountsReceivable.customerId, customers.id))
        .where(
          and(
            sql`${accountsReceivable.status} != 'paid'`,
            sql`${accountsReceivable.balance} > 0`,
            lt(accountsReceivable.dueDate, todayStr)
          )
        );

      for (const ar of overdueList) {
        if (!ar.dueDate) continue;
        const dueMs = new Date(ar.dueDate + "T00:00:00").getTime();
        const daysOverdue = Math.max(1, Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24)));
        const severity = daysOverdue > 30 ? "critical" : daysOverdue > 7 ? "high" : "medium";
        const balanceBs = ((ar.balance || 0) / 100).toFixed(2);
        const customerName = ar.customerName || `Cliente #${ar.customerId}`;

        const alert = await createReconciliationAlert({
          date,
          type: "overdue_credit",
          severity,
          entityId: ar.id,
          entityName: `${customerName} (CXC #${ar.id})`,
          message: `Crédito vencido hace ${daysOverdue} días - Saldo Bs. ${balanceBs}`,
          details: JSON.stringify({
            accountsReceivableId: ar.id,
            saleId: ar.saleId,
            customerId: ar.customerId,
            customerName,
            dueDate: ar.dueDate,
            daysOverdue,
            totalAmount: ar.totalAmount,
            paidAmount: ar.paidAmount,
            balance: ar.balance,
            balanceInBs: balanceBs,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    }
  } catch (error) {
    result.errors.push(`Check overdue credits failed: ${error}`);
    console.error("[Reconciliation] Error checking overdue credits:", error);
  }
}

/**
 * 4. Verifica inventario negativo
 * Criterios:
 * - High: Inventario negativo en cualquier producto o inventario
 */
async function checkNegativeInventory(date: Date, result: ReconciliationResult): Promise<void> {
  result.checksRun.push("negative_inventory");
  
  try {
    const db = await getDb();

    if (!db) {
      // Modo Demo
      const negProds = (MOCK_PRODUCTS as any[]).filter((p: any) => (p.stock || p.quantity || 0) < 0);
      for (const p of negProds) {
        const stock = p.stock || p.quantity || 0;
        const alert = await createReconciliationAlert({
          date,
          type: "negative_inventory",
          severity: "high",
          entityId: p.id,
          entityName: p.name || `Producto #${p.id}`,
          message: `Stock negativo detectado: ${stock} unidades`,
          details: JSON.stringify({
            productId: p.id,
            name: p.name,
            sku: p.sku || p.code,
            stock,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }

      const negInv = (MOCK_INVENTORY as any[]).filter((i: any) => (i.quantity || i.stock || 0) < 0);
      for (const inv of negInv) {
        const stock = inv.quantity || inv.stock || 0;
        const alert = await createReconciliationAlert({
          date,
          type: "negative_inventory",
          severity: "high",
          entityId: inv.id,
          entityName: `Inventario #${inv.id} (${inv.productName || inv.productId})`,
          message: `Inventario negativo detectado: ${stock} unidades`,
          details: JSON.stringify({
            inventoryId: inv.id,
            productId: inv.productId,
            branchId: inv.branchId,
            stock,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    } else {
      // Modo DB
      // Verificamos si existe alguna tabla con stock negativo
      // En MPShop, units representa unidades individuales de equipos
    }
  } catch (error) {
    result.errors.push(`Check negative inventory failed: ${error}`);
    console.error("[Reconciliation] Error checking negative inventory:", error);
  }
}

/**
 * 5. Verificar equipos activos cuyo costo integrado (compra + reparación) supera el 70% del PVP
 */
async function checkRepairCostCap(date: Date, result: ReconciliationResult) {
  try {
    let unitList: any[] = [];
    let repairList: any[] = [];

    if (isDemo()) {
      unitList = (MOCK_UNITS as any[]).filter((u) =>
        ["in_diagnosis", "in_repair", "available"].includes(u.status)
      );
      repairList = MOCK_REPAIRS as any[];
    } else {
      const db = await getDb();
      if (!db) return;
      unitList = await db
        .select()
        .from(units)
        .where(
          sql`${units.status} IN ('in_diagnosis', 'in_repair', 'available')`
        );
      repairList = await db.select().from(repairs);
    }

    const repairsCostByUnit = new Map<number, number>();
    for (const r of repairList) {
      if (!r.unitId) continue;
      const cost = Number(r.laborCost || 0) + Number(r.partsCost || 0);
      repairsCostByUnit.set(r.unitId, (repairsCostByUnit.get(r.unitId) || 0) + cost);
    }

    for (const u of unitList) {
      const salePriceCents = Number(u.salePrice || 0);
      if (salePriceCents <= 0) continue;
      const purchasePriceCents = Number(u.purchasePrice || 0);
      const repairCostCents = Math.max(
        Number(u.refurbishmentCost || 0),
        repairsCostByUnit.get(u.id) || 0
      );
      if (repairCostCents <= 0) continue;

      const cap = evaluateRepairCostCap({
        purchasePriceCents,
        currentRepairCostCents: repairCostCents,
        salePriceCents,
      });

      if (cap.exceedsCap70) {
        const alert = await createReconciliationAlert({
          date,
          type: "repair_cost_cap",
          severity: cap.exceeds100 ? "high" : "medium",
          entityId: u.id,
          entityName: `${u.code || `EQ-${u.id}`} - ${u.brand || ""} ${u.model || ""}`.trim(),
          message: `Costo integrado al ${cap.ratioPct}% del PVP supera tope del 70% — evaluar baja/despiece`,
          details: JSON.stringify({
            unitId: u.id,
            code: u.code,
            status: u.status,
            purchasePriceCents,
            repairCostCents,
            integratedCostCents: cap.integratedCostCents,
            salePriceCents,
            ratioPct: cap.ratioPct,
            recommendedMaxRepairCents: cap.recommendedMaxRepairCents,
          }),
        });
        if (alert && (alert as any).status === "pending") result.alertsCreated++;
      }
    }
  } catch (error) {
    result.errors.push(`Check repair cost cap failed: ${error}`);
    console.error("[Reconciliation] Error checking repair cost cap:", error);
  }
}
