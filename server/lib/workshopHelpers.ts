import {
  MOCK_UNITS,
  MOCK_UNIT_EVENTS,
  updateUnit,
} from "../db";
import { units, unitEvents } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

export type QualityGrade = "A" | "B" | "C";

export interface HarvestedPartInput {
  name: string;
  type: "accessory" | "charger" | "other";
  estimatedValue: number; // centavos
  salePrice: number; // centavos
  notes?: string;
}

export interface QualityControlInput {
  updatedCondition?: number;
  qualityGrade?: QualityGrade;
  updatedBatteryHealth?: string;
  updatedDamageChecklist?: Record<string, any>;
  updatedDamageNotes?: string;
  updatedSalePrice?: number;
  updatedDiscountPrice?: number;
  updatedWholesalePrice?: number;
  refurbishmentCostToAdd?: number;
}

export function safeParseJson<T = Record<string, any>>(value: unknown, fallback: T): T {
  if (!value) return fallback;
  if (typeof value === "object") return value as T;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function inferGradeFromCondition(condition?: number | null): QualityGrade {
  const c = Number(condition || 0);
  if (c >= 9) return "A";
  if (c >= 7) return "B";
  return "C";
}

/**
 * Aplica la actualización de control de calidad (condición, grado A/B/C, batería,
 * checklist de daños, costo acumulado de reacondicionamiento y precios) sobre una unidad.
 */
export async function applyUnitQualityControl(params: {
  db: any;
  unitId: number;
  existingUnit: any;
  qc: QualityControlInput;
  canEditPrices: boolean;
  newStatus?: string;
}): Promise<{ summaryText: string; grade: QualityGrade }> {
  const { db, unitId, existingUnit, qc, canEditPrices, newStatus } = params;

  const existingSpecs = safeParseJson<Record<string, any>>(existingUnit?.specs, {});
  const nextCondition = qc.updatedCondition ?? existingUnit?.condition ?? 8;
  const resolvedGrade: QualityGrade = qc.qualityGrade || inferGradeFromCondition(nextCondition);
  const prevRefurb = Number(existingSpecs.refurbishmentCost || 0);
  const addedRefurb = Number(qc.refurbishmentCostToAdd || 0);

  const nextSpecs: Record<string, any> = {
    ...existingSpecs,
    qualityGrade: resolvedGrade,
    lastQualityCheckAt: new Date().toISOString(),
  };
  if (addedRefurb > 0) {
    nextSpecs.refurbishmentCost = prevRefurb + addedRefurb;
  }

  const updateFields: Record<string, any> = {
    specs: JSON.stringify(nextSpecs),
  };

  if (newStatus) {
    updateFields.status = newStatus;
  }
  if (qc.updatedCondition !== undefined) {
    updateFields.condition = qc.updatedCondition;
  }
  if (qc.updatedBatteryHealth !== undefined) {
    updateFields.batteryHealth = qc.updatedBatteryHealth;
  }
  if (qc.updatedDamageChecklist !== undefined) {
    updateFields.damageChecklist = JSON.stringify(qc.updatedDamageChecklist);
  }
  if (qc.updatedDamageNotes !== undefined) {
    updateFields.damageNotes = qc.updatedDamageNotes;
  }
  if (canEditPrices) {
    if (qc.updatedSalePrice !== undefined) updateFields.salePrice = qc.updatedSalePrice;
    if (qc.updatedDiscountPrice !== undefined) updateFields.discountPrice = qc.updatedDiscountPrice;
    if (qc.updatedWholesalePrice !== undefined) updateFields.wholesalePrice = qc.updatedWholesalePrice;
  }

  if (!db) {
    await updateUnit(unitId, updateFields as any);
  } else {
    await db
      .update(units)
      .set(updateFields)
      .where(eq(units.id, unitId));
  }

  const partsSummary: string[] = [
    `Grado ${resolvedGrade}`,
    `Condición ${nextCondition}/10`,
  ];
  if (qc.updatedBatteryHealth) {
    partsSummary.push(`Bat: ${qc.updatedBatteryHealth}`);
  }
  if (canEditPrices && qc.updatedSalePrice !== undefined) {
    partsSummary.push(`Precio venta: Bs. ${(qc.updatedSalePrice / 100).toFixed(2)}`);
  }

  return {
    summaryText: partsSummary.join(" · "),
    grade: resolvedGrade,
  };
}

/**
 * Registra piezas reutilizables extraídas de un equipo dado de baja (scrapped / despiece)
 * como unidades disponibles en inventario para su uso o venta.
 */
export async function registerHarvestedParts(params: {
  db: any;
  donorUnit: any;
  parts: HarvestedPartInput[];
  userId: number;
  sourceLabel: string;
}): Promise<Array<{ id: number; code: string; name: string; type: string }>> {
  const { db, donorUnit, parts, userId, sourceLabel } = params;
  if (!parts || parts.length === 0) return [];

  const created: Array<{ id: number; code: string; name: string; type: string }> = [];
  const timeSuffix = String(Date.now()).slice(-4);
  const cleanDonorCode = String(donorUnit.code || `U${donorUnit.id}`).replace(/\s+/g, "");

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const partCode = `PRT-${cleanDonorCode}-${timeSuffix}${i + 1}`;
    const specsPayload = {
      isHarvestedPart: true,
      donorUnitId: donorUnit.id,
      donorUnitCode: donorUnit.code,
      donorRmaNumber: donorUnit.rmaNumber || null,
      partName: part.name,
      notes: part.notes || "",
    };

    const unitPayload = {
      code: partCode,
      type: part.type || "accessory",
      brand: donorUnit.brand || "Repuesto",
      model: `${part.name} (de ${donorUnit.model || donorUnit.code})`,
      specs: JSON.stringify(specsPayload),
      condition: 8,
      batteryHealth: "n_a" as const,
      damageChecklist: JSON.stringify({}),
      damageNotes: part.notes || `Extraído por despiece de ${donorUnit.code}`,
      functionalTestPassed: 1,
      status: "available" as const,
      purchasePrice: Math.max(0, Math.round(part.estimatedValue || 0)),
      salePrice: Math.max(0, Math.round(part.salePrice || 0)),
      branchId: donorUnit.branchId || 1,
    };

    if (!db) {
      const newUnitId = MOCK_UNITS.length + 1;
      MOCK_UNITS.push({
        ...unitPayload,
        id: newUnitId,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any);

      MOCK_UNIT_EVENTS.push({
        id: Date.now() + i + 10,
        unitId: newUnitId,
        eventType: "created",
        fromStatus: null,
        toStatus: "available",
        userId,
        notes: `Pieza recuperada por despiece de ${donorUnit.code} (${donorUnit.brand} ${donorUnit.model}) · ${sourceLabel}`,
        createdAt: new Date().toISOString(),
      });

      created.push({ id: newUnitId, code: partCode, name: part.name, type: unitPayload.type });
    } else {
      const res: any = await db.insert(units).values(unitPayload);
      const newUnitId = res?.insertId || res?.[0]?.insertId || 0;
      if (newUnitId) {
        await db.insert(unitEvents).values({
          unitId: newUnitId,
          eventType: "created",
          fromStatus: null,
          toStatus: "available",
          userId,
          notes: `Pieza recuperada por despiece de ${donorUnit.code} (${donorUnit.brand} ${donorUnit.model}) · ${sourceLabel}`,
        });
      }
      created.push({ id: newUnitId, code: partCode, name: part.name, type: unitPayload.type });
    }
  }

  return created;
}

/**
 * Descuenta del inventario disponible los repuestos/piezas reales vinculados a `partsUsed`
 * al completar una orden de reparación, dejando trazabilidad en `unitEvents`.
 */
export async function consumeInventoryPartsForRepair(params: {
  db: any;
  repairId: number;
  otNumber: string;
  targetUnit: any;
  partsUsed: any[];
  userId: number;
}): Promise<{
  consumedCount: number;
  inventoryPartsCostCents: number;
  consumedLabels: string[];
}> {
  const { db, repairId, otNumber, targetUnit, partsUsed, userId } = params;
  if (!Array.isArray(partsUsed) || partsUsed.length === 0) {
    return { consumedCount: 0, inventoryPartsCostCents: 0, consumedLabels: [] };
  }

  const inventoryItems = partsUsed.filter((p: any) => Number(p?.unitId) > 0);
  if (inventoryItems.length === 0) {
    return { consumedCount: 0, inventoryPartsCostCents: 0, consumedLabels: [] };
  }

  let consumedCount = 0;
  let inventoryPartsCostCents = 0;
  const consumedLabels: string[] = [];

  for (const item of inventoryItems) {
    const partUnitId = Number(item.unitId);
    if (!db) {
      const idx = MOCK_UNITS.findIndex((u: any) => u.id === partUnitId);
      if (idx === -1) continue;
      const partUnit = MOCK_UNITS[idx];
      if (partUnit.status !== "available") continue;

      const partCost = Number(item.costCents ?? partUnit.purchasePrice ?? 0);
      const existingSpecs = safeParseJson<Record<string, any>>(partUnit.specs, {});
      MOCK_UNITS[idx] = {
        ...partUnit,
        status: "scrapped",
        specs: JSON.stringify({
          ...existingSpecs,
          consumedInRepairId: repairId,
          consumedInOtNumber: otNumber,
          consumedForUnitId: targetUnit?.id || null,
          consumedForUnitCode: targetUnit?.code || null,
        }),
        updatedAt: new Date().toISOString(),
      };

      MOCK_UNIT_EVENTS.push({
        id: Date.now() + consumedCount + 50,
        unitId: partUnitId,
        eventType: "consumed_in_repair",
        fromStatus: "available",
        toStatus: "scrapped",
        userId,
        notes: `Instalado como repuesto en ${otNumber} para ${targetUnit?.code || "equipo"} (${targetUnit?.brand || ""} ${targetUnit?.model || ""})`,
        createdAt: new Date().toISOString(),
      });

      consumedCount++;
      inventoryPartsCostCents += partCost;
      consumedLabels.push(`${partUnit.model || item.name || "Repuesto"} [${partUnit.code}]`);
    } else {
      const [partUnit] = await db.select().from(units).where(eq(units.id, partUnitId)).limit(1);
      if (!partUnit || partUnit.status !== "available") continue;

      const partCost = Number(item.costCents ?? partUnit.purchasePrice ?? 0);
      const existingSpecs = safeParseJson<Record<string, any>>(partUnit.specs, {});
      await db
        .update(units)
        .set({
          status: "scrapped",
          specs: JSON.stringify({
            ...existingSpecs,
            consumedInRepairId: repairId,
            consumedInOtNumber: otNumber,
            consumedForUnitId: targetUnit?.id || null,
            consumedForUnitCode: targetUnit?.code || null,
          }),
        })
        .where(eq(units.id, partUnitId));

      await db.insert(unitEvents).values({
        unitId: partUnitId,
        eventType: "consumed_in_repair",
        fromStatus: "available",
        toStatus: "scrapped",
        userId,
        notes: `Instalado como repuesto en ${otNumber} para ${targetUnit?.code || "equipo"} (${targetUnit?.brand || ""} ${targetUnit?.model || ""})`,
      });

      consumedCount++;
      inventoryPartsCostCents += partCost;
      consumedLabels.push(`${partUnit.model || item.name || "Repuesto"} [${partUnit.code}]`);
    }
  }

  return { consumedCount, inventoryPartsCostCents, consumedLabels };
}

