import {
  AlertTriangle,
  Award,
  Clock,
  PackageCheck,
  Truck,
  Users,
  Wrench,
} from "lucide-react";

export interface StageLeadTime {
  count: number;
  avgDays: number;
  maxDays: number;
  over7DaysCount: number;
  capitalCents: number;
  oldestUnits: Array<{
    id: number;
    code: string;
    brand: string;
    model: string;
    days: number;
    purchasePrice: number;
  }>;
}

export interface ManagementInsightsData {
  leadTime: {
    inDiagnosis: StageLeadTime;
    inRepair: StageLeadTime;
    availableOver30Count: number;
    availableOver60Count: number;
    capitalOver30DaysCents: number;
  };
  repairCostCapAlerts: Array<{
    unitId: number;
    code: string;
    name: string;
    status: string;
    purchasePrice: number;
    repairCost: number;
    integratedCost: number;
    salePrice: number;
    ratioPct: number;
    exceeds100: boolean;
  }>;
  gradeDistribution: Array<{
    grade: "A" | "B" | "C";
    count: number;
    avgSalePrice: number;
  }>;
  supplierQuality: Array<{
    supplierId: number | null;
    supplierName: string;
    totalUnits: number;
    repairedUnits: number;
    returnedUnits: number;
    issueUnits: number;
    totalInvestedCents: number;
    defectRatePct: number;
  }>;
  technicianQuality: Array<{
    technicianId: number;
    technicianName: string;
    completedRepairs: number;
    activeRepairs: number;
    reentryCount: number;
    reentryRatePct: number;
    avgDays: number;
    totalRepairCostCents: number;
  }>;
}

function formatBs(cents: number): string {
  return `Bs. ${(cents / 100).toLocaleString("es-BO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const GRADE_STYLE: Record<"A" | "B" | "C", { label: string; badge: string; bar: string }> = {
  A: {
    label: "Grado A (9-10)",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
    bar: "bg-emerald-500",
  },
  B: {
    label: "Grado B (7-8)",
    badge: "bg-blue-100 text-blue-800 border-blue-200",
    bar: "bg-blue-500",
  },
  C: {
    label: "Grado C (1-6)",
    badge: "bg-amber-100 text-amber-800 border-amber-200",
    bar: "bg-amber-500",
  },
};

export function ManagementInsightsSection({
  insights,
}: {
  insights: ManagementInsightsData;
}) {
  const {
    leadTime,
    repairCostCapAlerts,
    gradeDistribution,
    supplierQuality,
    technicianQuality,
  } = insights;

  const totalGradedUnits = gradeDistribution.reduce((acc, g) => acc + g.count, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Wrench className="h-4 w-4 text-indigo-600" />
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
          Gestión Operativa de Segunda Mano (Lead Time, Tope 70%, Grados y Calidad)
        </h3>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Card 1: Lead Time & Capital Inmovilizado */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-indigo-600" />
              <h4 className="font-bold text-sm text-slate-800">
                Lead Time de Taller y Capital Inmovilizado
              </h4>
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
              SLA taller ≤ 7d
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-amber-50/70 border border-amber-200/70 p-2.5">
              <p className="text-[11px] font-semibold text-amber-800">En Diagnóstico</p>
              <p className="text-lg font-black text-amber-950">{leadTime.inDiagnosis.count} eq.</p>
              <p className="text-[11px] text-amber-700">
                Prom: {leadTime.inDiagnosis.avgDays}d · Máx: {leadTime.inDiagnosis.maxDays}d
              </p>
              {leadTime.inDiagnosis.over7DaysCount > 0 && (
                <p className="text-[10px] font-bold text-red-600 mt-0.5">
                  {leadTime.inDiagnosis.over7DaysCount} con &gt;7 días
                </p>
              )}
            </div>

            <div className="rounded-xl bg-blue-50/70 border border-blue-200/70 p-2.5">
              <p className="text-[11px] font-semibold text-blue-800">En Reparación</p>
              <p className="text-lg font-black text-blue-950">{leadTime.inRepair.count} eq.</p>
              <p className="text-[11px] text-blue-700">
                Prom: {leadTime.inRepair.avgDays}d · Máx: {leadTime.inRepair.maxDays}d
              </p>
              {leadTime.inRepair.over7DaysCount > 0 && (
                <p className="text-[10px] font-bold text-red-600 mt-0.5">
                  {leadTime.inRepair.over7DaysCount} con &gt;7 días
                </p>
              )}
            </div>

            <div className="rounded-xl bg-rose-50/70 border border-rose-200/70 p-2.5">
              <p className="text-[11px] font-semibold text-rose-800">Stock Lento (+30d)</p>
              <p className="text-lg font-black text-rose-950">
                {leadTime.availableOver30Count} eq.
              </p>
              <p className="text-[11px] text-rose-700 font-semibold">
                {formatBs(leadTime.capitalOver30DaysCents)}
              </p>
              {leadTime.availableOver60Count > 0 && (
                <p className="text-[10px] font-bold text-red-600 mt-0.5">
                  {leadTime.availableOver60Count} con &gt;60 días
                </p>
              )}
            </div>
          </div>

          {[...leadTime.inDiagnosis.oldestUnits, ...leadTime.inRepair.oldestUnits].length > 0 && (
            <div className="pt-1 border-t border-slate-100">
              <p className="text-[11px] font-bold text-slate-500 uppercase mb-1.5">
                Equipos con mayor estadía en taller
              </p>
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {[...leadTime.inDiagnosis.oldestUnits, ...leadTime.inRepair.oldestUnits]
                  .sort((a, b) => b.days - a.days)
                  .slice(0, 5)
                  .map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-slate-50"
                    >
                      <span className="truncate font-medium text-slate-700">
                        <span className="font-mono text-[11px] text-slate-500 mr-1.5">
                          {u.code}
                        </span>
                        {u.brand} {u.model}
                      </span>
                      <span
                        className={`font-bold shrink-0 ml-2 ${
                          u.days > 7 ? "text-red-600" : "text-slate-600"
                        }`}
                      >
                        {u.days}d ({formatBs(u.purchasePrice)})
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Card 2: Distribución por Grado Comercial A/B/C & Tope 70% */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-emerald-600" />
              <h4 className="font-bold text-sm text-slate-800">
                Grados Comerciales (A/B/C) y Tope de Costo 70%
              </h4>
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
              {totalGradedUnits} disponibles
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {gradeDistribution.map((g) => {
              const cfg = GRADE_STYLE[g.grade];
              const pct = totalGradedUnits > 0 ? Math.round((g.count / totalGradedUnits) * 100) : 0;
              return (
                <div
                  key={g.grade}
                  className="rounded-xl border border-slate-200/80 p-2.5 space-y-1.5"
                >
                  <span
                    className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${cfg.badge}`}
                  >
                    {cfg.label}
                  </span>
                  <div className="flex items-baseline justify-between">
                    <span className="text-lg font-black text-slate-900">{g.count}</span>
                    <span className="text-[11px] font-semibold text-slate-500">{pct}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${cfg.bar}`} style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-[10px] text-slate-500 truncate">
                    PVP prom: {formatBs(g.avgSalePrice)}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-bold text-slate-600 uppercase flex items-center gap-1">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                Alertas Tope 70% (Compra + Taller / PVP)
              </p>
              <span className="text-[11px] font-bold text-amber-700">
                {repairCostCapAlerts.length} detectados
              </span>
            </div>

            {repairCostCapAlerts.length === 0 ? (
              <p className="text-xs text-emerald-700 bg-emerald-50/70 rounded-lg px-2.5 py-2 flex items-center gap-1.5">
                <PackageCheck className="h-3.5 w-3.5" />
                Todos los equipos activos respetan el tope de costo del 70%.
              </p>
            ) : (
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {repairCostCapAlerts.slice(0, 5).map((item) => (
                  <div
                    key={item.unitId}
                    className={`flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg border ${
                      item.exceeds100
                        ? "bg-red-50 border-red-200 text-red-900"
                        : "bg-amber-50 border-amber-200 text-amber-900"
                    }`}
                  >
                    <div className="truncate">
                      <span className="font-mono font-bold mr-1.5">{item.code}</span>
                      <span className="font-medium">{item.name}</span>
                      <span className="text-[10px] opacity-80 ml-1.5">
                        (Costo {formatBs(item.integratedCost)} / PVP {formatBs(item.salePrice)})
                      </span>
                    </div>
                    <span className="font-black shrink-0 ml-2">{item.ratioPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card 3: Calidad por Proveedor */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-sky-600" />
              <h4 className="font-bold text-sm text-slate-800">
                Calidad por Proveedor (Tasa de Fallas y Retornos)
              </h4>
            </div>
          </div>

          {supplierQuality.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-4 text-center">
              Sin equipos asociados a proveedores todavía.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] text-slate-500 text-left">
                    <th className="py-1.5 font-semibold">Proveedor</th>
                    <th className="py-1.5 font-semibold text-right">Equipos</th>
                    <th className="py-1.5 font-semibold text-right">Taller</th>
                    <th className="py-1.5 font-semibold text-right">Retornos</th>
                    <th className="py-1.5 font-semibold text-right">% Falla</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {supplierQuality.slice(0, 6).map((s) => (
                    <tr key={`${s.supplierId ?? "none"}-${s.supplierName}`}>
                      <td className="py-1.5 font-medium text-slate-800 truncate max-w-[160px]">
                        {s.supplierName}
                      </td>
                      <td className="py-1.5 text-right text-slate-600">{s.totalUnits}</td>
                      <td className="py-1.5 text-right text-slate-600">{s.repairedUnits}</td>
                      <td className="py-1.5 text-right text-slate-600">{s.returnedUnits}</td>
                      <td className="py-1.5 text-right">
                        <span
                          className={`font-bold px-1.5 py-0.5 rounded ${
                            s.defectRatePct >= 30
                              ? "bg-red-100 text-red-700"
                              : s.defectRatePct >= 15
                              ? "bg-amber-100 text-amber-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {s.defectRatePct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Card 4: Desempeño por Técnico */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-violet-600" />
              <h4 className="font-bold text-sm text-slate-800">
                Desempeño por Técnico (Reingresos y Lead Time)
              </h4>
            </div>
          </div>

          {technicianQuality.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-4 text-center">
              Sin órdenes de reparación asignadas a técnicos todavía.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] text-slate-500 text-left">
                    <th className="py-1.5 font-semibold">Técnico</th>
                    <th className="py-1.5 font-semibold text-right">Compl.</th>
                    <th className="py-1.5 font-semibold text-right">Activas</th>
                    <th className="py-1.5 font-semibold text-right">Prom.</th>
                    <th className="py-1.5 font-semibold text-right">Reingreso</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {technicianQuality.slice(0, 6).map((t) => (
                    <tr key={t.technicianId}>
                      <td className="py-1.5 font-medium text-slate-800 truncate max-w-[160px]">
                        {t.technicianName}
                      </td>
                      <td className="py-1.5 text-right text-slate-600">{t.completedRepairs}</td>
                      <td className="py-1.5 text-right text-slate-600">{t.activeRepairs}</td>
                      <td className="py-1.5 text-right text-slate-600">{t.avgDays}d</td>
                      <td className="py-1.5 text-right">
                        <span
                          className={`font-bold px-1.5 py-0.5 rounded ${
                            t.reentryRatePct >= 20
                              ? "bg-red-100 text-red-700"
                              : t.reentryRatePct > 0
                              ? "bg-amber-100 text-amber-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {t.reentryRatePct}% ({t.reentryCount})
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
