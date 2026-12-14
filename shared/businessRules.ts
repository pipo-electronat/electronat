export type CommercialGrade = "A" | "B" | "C";

export const REPAIR_COST_CAP_RATIO = 0.7;

export interface ResolvedUnitGrade {
  grade: CommercialGrade;
  label: string;
  title: string;
  conditionNum: number;
  badgeClass: string;
}

export function safeParseSpecsObject(specs: unknown): Record<string, any> {
  if (!specs) return {};
  if (typeof specs === "object") return specs as Record<string, any>;
  if (typeof specs === "string") {
    try {
      const parsed = JSON.parse(specs);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function resolveUnitGrade(params: {
  specs?: unknown;
  condition?: number | string | null;
}): ResolvedUnitGrade {
  const specsObj = safeParseSpecsObject(params.specs);
  const condNum = Number(params.condition || 8);
  const safeCond = Number.isFinite(condNum) && condNum >= 1 && condNum <= 10 ? condNum : 8;

  const rawGrade = String(specsObj.qualityGrade || "").toUpperCase();
  let grade: CommercialGrade;
  if (rawGrade === "A" || rawGrade === "B" || rawGrade === "C") {
    grade = rawGrade;
  } else if (safeCond >= 9) {
    grade = "A";
  } else if (safeCond >= 7) {
    grade = "B";
  } else {
    grade = "C";
  }

  if (grade === "A") {
    return {
      grade,
      label: "Grado A",
      title: "Excelente / Como nuevo",
      conditionNum: safeCond,
      badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-300",
    };
  }
  if (grade === "B") {
    return {
      grade,
      label: "Grado B",
      title: "Buen estado",
      conditionNum: safeCond,
      badgeClass: "bg-blue-50 text-blue-800 border-blue-300",
    };
  }
  return {
    grade,
    label: "Grado C",
    title: "Con detalles estéticos",
    conditionNum: safeCond,
    badgeClass: "bg-amber-50 text-amber-800 border-amber-300",
  };
}

export interface RepairCostCapEvaluation {
  purchasePriceCents: number;
  prevRepairCostCents: number;
  currentRepairCostCents: number;
  integratedCostCents: number;
  salePriceCents: number;
  ratioPct: number | null;
  exceedsCap70: boolean;
  exceeds100: boolean;
  recommendedMaxRepairCents: number | null;
}

export function evaluateRepairCostCap(params: {
  purchasePriceCents?: number | null;
  prevRepairCostCents?: number | null;
  currentRepairCostCents?: number | null;
  salePriceCents?: number | null;
}): RepairCostCapEvaluation {
  const purchasePriceCents = Math.max(0, Number(params.purchasePriceCents || 0));
  const prevRepairCostCents = Math.max(0, Number(params.prevRepairCostCents || 0));
  const currentRepairCostCents = Math.max(0, Number(params.currentRepairCostCents || 0));
  const salePriceCents = Math.max(0, Number(params.salePriceCents || 0));

  const integratedCostCents = purchasePriceCents + prevRepairCostCents + currentRepairCostCents;
  const ratioPct =
    salePriceCents > 0 ? Math.round((integratedCostCents / salePriceCents) * 1000) / 10 : null;
  const exceedsCap70 = ratioPct !== null && ratioPct > REPAIR_COST_CAP_RATIO * 100;
  const exceeds100 = ratioPct !== null && ratioPct > 100;
  const recommendedMaxRepairCents =
    salePriceCents > 0
      ? Math.max(0, Math.round(salePriceCents * REPAIR_COST_CAP_RATIO - purchasePriceCents - prevRepairCostCents))
      : null;

  return {
    purchasePriceCents,
    prevRepairCostCents,
    currentRepairCostCents,
    integratedCostCents,
    salePriceCents,
    ratioPct,
    exceedsCap70,
    exceeds100,
    recommendedMaxRepairCents,
  };
}
