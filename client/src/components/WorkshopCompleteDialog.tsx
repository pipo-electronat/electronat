import React, { useState, useEffect, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { evaluateRepairCostCap } from "../../../shared/businessRules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import {
  CheckCircle,
  BadgeCent,
  PackageOpen,
  Shield,
  History,
  CalendarClock,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  Trash2,
  Calculator,
  Battery,
  Package,
  Plus,
  Search,
  X,
} from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import {
  HarvestedPartsEditor,
  HarvestedPartDraft,
  serializeHarvestedParts,
} from "./HarvestedPartsEditor";

export type WorkshopResolutionType = "return_to_customer" | "return_to_inventory" | "scrap_unit";
export type QualityGrade = "A" | "B" | "C";

const CHECKLIST_BY_TYPE: Record<string, Record<string, string>> = {
  laptop: {
    keyboard: "Teclado dañado",
    screen: "Pantalla rayada/mancha",
    hinges: "Bisagras flojas",
    trackpad: "Trackpad defectuoso",
    cosmetic: "Rayones carcasa",
    other: "Otros detalles",
  },
  tablet: {
    screen: "Pantalla rota/raya",
    touch: "Touch no responde",
    speakers: "Audio defectuoso",
    chargingPort: "Puerto de carga dañado",
    buttons: "Botones físicos",
    cosmetic: "Rayones carcasa",
    other: "Otros detalles",
  },
  phone: {
    screen: "Pantalla rota/raya",
    camera: "Cámara defectuosa",
    speakers: "Audio/mic defectuoso",
    chargingPort: "Puerto de carga dañado",
    battery: "Batería inflada",
    cosmetic: "Rayones carcasa",
    other: "Otros detalles",
  },
  monitor: {
    screen: "Pantalla rota/mancha/pixel muerto",
    stand: "Base/pie dañado",
    ports: "Puertos HDMI/VGA/DP",
    power: "Fuente de poder",
    cables: "Cables incluidos",
    other: "Otros detalles",
  },
  other: {
    cosmetic: "Detalles estéticos",
    functional: "No funciona correctamente",
    other: "Otros detalles",
  },
};

const GRADE_CONFIG: Record<QualityGrade, { label: string; desc: string; defaultCondition: number; badgeClass: string }> = {
  A: {
    label: "Grado A — Excelente",
    desc: "Como nuevo (9–10/10)",
    defaultCondition: 9,
    badgeClass: "border-emerald-500 bg-emerald-50 text-emerald-800",
  },
  B: {
    label: "Grado B — Buen Estado",
    desc: "Uso normal leve (7–8/10)",
    defaultCondition: 8,
    badgeClass: "border-blue-500 bg-blue-50 text-blue-800",
  },
  C: {
    label: "Grado C — Con Detalles",
    desc: "Estética visible / económico (5–6/10)",
    defaultCondition: 6,
    badgeClass: "border-amber-500 bg-amber-50 text-amber-800",
  },
};

function inferGradeFromCondition(cond: number): QualityGrade {
  if (cond >= 9) return "A";
  if (cond >= 7) return "B";
  return "C";
}

export interface WorkshopCompletePayload {
  laborCost: number;
  partsCost: number;
  partsUsed?: Array<{
    unitId: number;
    code: string;
    name: string;
    costCents: number;
    isInventoryPart: true;
  }>;
  notes: string;
  resolutionType: WorkshopResolutionType;
  extendWarrantyDays?: number;
  warrantyId?: number;
  // Control de calidad
  updatedCondition?: number;
  qualityGrade?: QualityGrade;
  updatedBatteryHealth?: string;
  updatedDamageChecklist?: Record<string, boolean>;
  updatedDamageNotes?: string;
  updatedSalePrice?: number;
  updatedDiscountPrice?: number;
  updatedWholesalePrice?: number;
  // Baja / despiece
  scrapReason?: string;
  harvestedParts?: Array<{
    name: string;
    type: "accessory" | "charger" | "other";
    estimatedValue: number;
    salePrice: number;
    notes?: string;
  }>;
}

export function WorkshopCompleteDialog({
  open,
  onOpenChange,
  repair,
  unitFallback,
  onConfirm,
  isPending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repair?: any;
  unitFallback?: any;
  onConfirm: (data: WorkshopCompletePayload) => void;
  isPending: boolean;
}) {
  const { user } = useAuth();
  const isTechnician = user?.role === "technician";
  const canViewCosts = user?.role !== "technician" && user?.role !== "seller";
  const canEditPrices = user?.role !== "technician";

  const unitId = repair?.unitId || unitFallback?.id;

  // Datos completos de la unidad
  const { data: unitDetails } = trpc.units.getById.useQuery(
    { id: unitId },
    { enabled: open && !!unitId }
  );

  // Historial de reparaciones previas para detectar reingreso
  const { data: completedHistory } = trpc.repairs.list.useQuery(
    { unitId, status: "completed" as any, limit: 100 },
    { enabled: open && !!unitId }
  );
  const otherCompleted = (completedHistory?.items || []).filter((r: any) => r.id !== repair?.id);
  const isSecondEntry = otherCompleted.length >= 1;

  // Garantía activa
  const { data: warrantiesData } = trpc.warranties.list.useQuery(
    { unitId, status: "active" as any, limit: 5 },
    { enabled: open && !!unitId }
  );
  const activeWarranty = warrantiesData?.items?.[0] ?? null;

  const activeUnit = unitDetails || unitFallback;

  // Estados de formulario técnico
  const [laborCost, setLaborCost] = useState("");
  const [partsCost, setPartsCost] = useState("");
  const [selectedInventoryParts, setSelectedInventoryParts] = useState<Array<{
    unitId: number;
    code: string;
    name: string;
    costCents: number;
  }>>([]);
  const [partSearch, setPartSearch] = useState("");
  const [notes, setNotes] = useState("");

  // Repuestos / piezas disponibles en inventario
  const { data: availableUnitsData } = trpc.units.list.useQuery(
    { status: "available", limit: 500 },
    { enabled: open }
  );

  const inventorySpareParts = useMemo(() => {
    const items = (availableUnitsData?.items || []) as any[];
    const selectedIds = new Set(selectedInventoryParts.map((p) => p.unitId));
    const q = partSearch.trim().toLowerCase();
    return items.filter((u) => {
      if (u.id === unitId || selectedIds.has(u.id)) return false;
      const isPartType = ["accessory", "charger", "other"].includes(u.type) || !!u.specs?.isHarvestedPart;
      if (!isPartType) return false;
      if (!q) return true;
      return (
        u.code?.toLowerCase().includes(q) ||
        u.brand?.toLowerCase().includes(q) ||
        u.model?.toLowerCase().includes(q)
      );
    });
  }, [availableUnitsData?.items, selectedInventoryParts, partSearch, unitId]);
  const [resolutionType, setResolutionType] = useState<WorkshopResolutionType>("return_to_inventory");
  const [extendDays, setExtendDays] = useState(30);

  // Estados de Control de Calidad de Salida
  const [qualityGrade, setQualityGrade] = useState<QualityGrade>("B");
  const [condition, setCondition] = useState<number>(8);
  const [batteryHealth, setBatteryHealth] = useState<string>("n_a");
  const [damageChecklist, setDamageChecklist] = useState<Record<string, boolean>>({});
  const [damageNotes, setDamageNotes] = useState("");

  // Precios (centavos convertidos a Bs string en UI)
  const [salePrice, setSalePrice] = useState("");
  const [discountPrice, setDiscountPrice] = useState("");
  const [wholesalePrice, setWholesalePrice] = useState("");
  const [targetMargin, setTargetMargin] = useState<number>(25);

  // Baja / despiece
  const [scrapReason, setScrapReason] = useState("");
  const [harvestedParts, setHarvestedParts] = useState<HarvestedPartDraft[]>([]);

  const formatLongDate = (d: Date) =>
    d.toLocaleDateString("es-BO", { day: "2-digit", month: "long", year: "numeric" });

  // Inicializar al abrir
  useEffect(() => {
    if (!open) return;
    setLaborCost(repair?.laborCost ? (repair.laborCost / 100).toFixed(2) : "");
    setPartsCost(repair?.partsCost ? (repair.partsCost / 100).toFixed(2) : "");
    setSelectedInventoryParts([]);
    setPartSearch("");
    setNotes("");
    setExtendDays(30);
    setScrapReason("");
    setHarvestedParts([]);
  }, [open, repair?.id]);

  // Sincronizar destino inteligente y ficha de calidad cuando cargue la unidad/garantía
  useEffect(() => {
    if (!open) return;
    if (activeWarranty) {
      setResolutionType("return_to_customer");
    } else {
      setResolutionType("return_to_inventory");
    }
  }, [open, !!activeWarranty, unitId]);

  useEffect(() => {
    if (!open || !activeUnit) return;
    const cond = Number(activeUnit.condition || 8);
    const specsObj = typeof activeUnit.specs === "string"
      ? (() => { try { return JSON.parse(activeUnit.specs); } catch { return {}; } })()
      : (activeUnit.specs || {});
    const savedGrade = specsObj.qualityGrade as QualityGrade | undefined;

    setCondition(cond);
    setQualityGrade(savedGrade || inferGradeFromCondition(cond));
    setBatteryHealth(activeUnit.batteryHealth || "n_a");

    const parsedChecklist = typeof activeUnit.damageChecklist === "string"
      ? (() => { try { return JSON.parse(activeUnit.damageChecklist); } catch { return {}; } })()
      : (activeUnit.damageChecklist || {});
    setDamageChecklist(parsedChecklist);
    setDamageNotes(activeUnit.damageNotes || "");

    if (canEditPrices) {
      setSalePrice(activeUnit.salePrice ? (activeUnit.salePrice / 100).toFixed(2) : "");
      setDiscountPrice(activeUnit.discountPrice ? (activeUnit.discountPrice / 100).toFixed(2) : "");
      setWholesalePrice(activeUnit.wholesalePrice ? (activeUnit.wholesalePrice / 100).toFixed(2) : "");
    }
  }, [open, activeUnit?.id, canEditPrices]);

  const unitType = activeUnit?.type || repair?.unitType || "laptop";
  const checklistLabels = CHECKLIST_BY_TYPE[unitType] || CHECKLIST_BY_TYPE.other;
  const showsBattery = ["laptop", "tablet", "phone"].includes(unitType);

  const toCentsSafe = (val: string): number => {
    const n = parseFloat(val);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
  };

  // Costos integrados en centavos
  const purchaseCents = Number(activeUnit?.purchasePrice || 0);
  const prevRefurbCents = Number(
    (typeof activeUnit?.specs === "object" ? activeUnit?.specs?.refurbishmentCost : 0) || 0
  );
  const currentLaborCents = laborCost ? toCentsSafe(laborCost) : 0;
  const currentPartsCents = partsCost ? toCentsSafe(partsCost) : 0;
  const totalIntegratedCents = purchaseCents + prevRefurbCents + currentLaborCents + currentPartsCents;

  const suggestedPriceCents = useMemo(() => {
    if (totalIntegratedCents <= 0) return 0;
    const marginDecimal = Math.min(0.8, Math.max(0.05, targetMargin / 100));
    return Math.round(totalIntegratedCents / (1 - marginDecimal));
  }, [totalIntegratedCents, targetMargin]);

  const parsedSalePriceCents = salePrice ? toCentsSafe(salePrice) : 0;
  const isSellingBelowCost =
    canViewCosts &&
    resolutionType === "return_to_inventory" &&
    totalIntegratedCents > 0 &&
    parsedSalePriceCents > 0 &&
    parsedSalePriceCents < totalIntegratedCents;

  const repairCapEval = useMemo(() => {
    if (!canViewCosts) return null;
    return evaluateRepairCostCap({
      purchasePriceCents: purchaseCents,
      prevRepairCostCents: prevRefurbCents,
      currentRepairCostCents: currentLaborCents + currentPartsCents,
      salePriceCents: parsedSalePriceCents || Number(activeUnit?.salePrice || 0),
    });
  }, [
    canViewCosts,
    purchaseCents,
    prevRefurbCents,
    currentLaborCents,
    currentPartsCents,
    parsedSalePriceCents,
    activeUnit,
  ]);

  const newWarrantyEndDate =
    activeWarranty && extendDays > 0
      ? new Date(new Date(activeWarranty.endDate).getTime() + extendDays * 24 * 60 * 60 * 1000)
      : null;

  const handleSelectGrade = (grade: QualityGrade) => {
    setQualityGrade(grade);
    setCondition(GRADE_CONFIG[grade].defaultCondition);
  };

  const handleConditionChange = (val: number) => {
    setCondition(val);
    setQualityGrade(inferGradeFromCondition(val));
  };

  const handleApplySuggestedPrice = () => {
    if (suggestedPriceCents <= 0) return;
    setSalePrice((suggestedPriceCents / 100).toFixed(2));
    toast.success(`Precio sugerido aplicado (Bs. ${(suggestedPriceCents / 100).toFixed(2)})`);
  };

  const handleAddInventoryPart = (partUnit: any) => {
    const costCents = Number(partUnit.purchasePrice || 0);
    const label = `${partUnit.brand || ""} ${partUnit.model || ""}`.trim();
    setSelectedInventoryParts((prev) => [
      ...prev,
      { unitId: partUnit.id, code: partUnit.code, name: label, costCents },
    ]);
    if (costCents > 0) {
      const nextPartsCents = currentPartsCents + costCents;
      setPartsCost((nextPartsCents / 100).toFixed(2));
    }
    setPartSearch("");
  };

  const handleRemoveInventoryPart = (partUnitId: number) => {
    const target = selectedInventoryParts.find((p) => p.unitId === partUnitId);
    setSelectedInventoryParts((prev) => prev.filter((p) => p.unitId !== partUnitId));
    if (target && target.costCents > 0) {
      const nextPartsCents = Math.max(0, currentPartsCents - target.costCents);
      setPartsCost(nextPartsCents > 0 ? (nextPartsCents / 100).toFixed(2) : "");
    }
  };

  const handleConfirm = () => {
    if (resolutionType === "scrap_unit" && !scrapReason.trim()) {
      toast.error("Indica el motivo de baja / daño irreparable del equipo");
      return;
    }

    if (resolutionType === "return_to_inventory" && canEditPrices && parsedSalePriceCents <= 0) {
      toast.error("Define el precio de venta antes de pasar el equipo a disponible");
      return;
    }

    const serializedParts = serializeHarvestedParts(harvestedParts);

    onConfirm({
      laborCost: currentLaborCents,
      partsCost: currentPartsCents,
      partsUsed: selectedInventoryParts.map((p) => ({
        ...p,
        isInventoryPart: true as const,
      })),
      notes,
      resolutionType,
      extendWarrantyDays: resolutionType === "return_to_customer" ? extendDays : undefined,
      warrantyId: resolutionType === "return_to_customer" && activeWarranty ? activeWarranty.id : undefined,
      updatedCondition: resolutionType === "return_to_inventory" ? condition : undefined,
      qualityGrade: resolutionType === "return_to_inventory" ? qualityGrade : undefined,
      updatedBatteryHealth: resolutionType === "return_to_inventory" ? batteryHealth : undefined,
      updatedDamageChecklist: resolutionType === "return_to_inventory" ? damageChecklist : undefined,
      updatedDamageNotes: resolutionType === "return_to_inventory" ? damageNotes : undefined,
      updatedSalePrice:
        resolutionType === "return_to_inventory" && canEditPrices && salePrice !== ""
          ? toCentsSafe(salePrice)
          : undefined,
      updatedDiscountPrice:
        resolutionType === "return_to_inventory" && canEditPrices && discountPrice !== ""
          ? toCentsSafe(discountPrice)
          : undefined,
      updatedWholesalePrice:
        resolutionType === "return_to_inventory" && canEditPrices && wholesalePrice !== ""
          ? toCentsSafe(wholesalePrice)
          : undefined,
      scrapReason: resolutionType === "scrap_unit" ? scrapReason.trim() : undefined,
      harvestedParts: resolutionType === "scrap_unit" ? serializedParts : undefined,
    });
  };

  const rmaLabel = repair?.otNumber || repair?.rmaNumber || (repair?.id ? `#${repair.id}` : "Taller");
  const brandLabel = activeUnit?.brand || repair?.unitBrand || "";
  const modelLabel = activeUnit?.model || repair?.unitModel || "";
  const codeLabel = activeUnit?.code || repair?.unitCode || "";

  const confirmLabel =
    resolutionType === "return_to_customer"
      ? "✅ Confirmar: Ya Reparada → Devolver al Cliente"
      : resolutionType === "scrap_unit"
      ? "🗑️ Confirmar Baja / Despiece"
      : "✅ Aprobar Control de Calidad → Pasar a Venta";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto p-6">
        <DialogHeader className="pb-3 border-b">
          <DialogTitle className="flex items-center gap-2 text-emerald-800 text-lg font-bold">
            <CheckCircle className="h-5 w-5 text-emerald-600" />
            Finalizar Orden de Taller y Control de Calidad — {rmaLabel}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-800">
              {brandLabel} {modelLabel}
            </span>
            <span>•</span>
            <span>Código: <strong className="text-slate-700 font-mono">#{codeLabel}</strong></span>
            {activeUnit?.condition && (
              <>
                <span>•</span>
                <span>Condición de ingreso: <strong>{activeUnit.condition}/10</strong></span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-3">
          {/* 1. Costos técnicos y notas */}
          <div className="bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/80 space-y-3">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <BadgeCent className="h-3.5 w-3.5 text-slate-500" />
              1. Costos Técnicos y Diagnóstico Final
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-medium text-slate-600 mb-1 block">Costo Mano de Obra (Bs):</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={laborCost}
                  onChange={(e) => setLaborCost(e.target.value)}
                  placeholder="0.00"
                  className="h-9 bg-white"
                />
              </div>
              <div>
                <Label className="text-xs font-medium text-slate-600 mb-1 block">Costo Repuestos (Bs):</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={partsCost}
                  onChange={(e) => setPartsCost(e.target.value)}
                  placeholder="0.00"
                  className="h-9 bg-white"
                />
              </div>
            </div>

            {/* Selector de repuestos reales de inventario */}
            <div className="bg-white rounded-lg border border-slate-200 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                  <Package className="h-3.5 w-3.5 text-blue-600" />
                  Repuestos tomados de Inventario (descuenta stock al confirmar):
                </Label>
                {selectedInventoryParts.length > 0 && (
                  <Badge variant="outline" className="text-[10px] bg-blue-50 text-blue-700 border-blue-200">
                    {selectedInventoryParts.length} seleccionado(s)
                  </Badge>
                )}
              </div>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={partSearch}
                  onChange={(e) => setPartSearch(e.target.value)}
                  placeholder="Buscar repuesto o pieza de despiece disponible (ej. RAM, pantalla, PRT-...)..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              {(partSearch.trim().length > 0 || inventorySpareParts.length > 0) && (
                <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 border rounded-md">
                  {inventorySpareParts.length === 0 ? (
                    <div className="p-2 text-[11px] text-slate-400 text-center">
                      No hay repuestos disponibles que coincidan con la búsqueda.
                    </div>
                  ) : (
                    inventorySpareParts.slice(0, 8).map((p: any) => (
                      <div key={p.id} className="flex items-center justify-between px-2.5 py-1.5 text-xs hover:bg-slate-50">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-blue-700 mr-1.5">{p.code}</span>
                          <span className="font-medium text-slate-800">{p.brand} {p.model}</span>
                          {p.specs?.isHarvestedPart && (
                            <span className="ml-1.5 text-[10px] bg-amber-50 text-amber-700 px-1 rounded border border-amber-200">
                              Despiece
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {canViewCosts && p.purchasePrice > 0 && (
                            <span className="text-[11px] text-slate-500">
                              {formatCurrency(p.purchasePrice)}
                            </span>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[10px] gap-1 border-blue-200 text-blue-700 hover:bg-blue-50"
                            onClick={() => handleAddInventoryPart(p)}
                          >
                            <Plus className="h-3 w-3" /> Usar
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {selectedInventoryParts.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {selectedInventoryParts.map((sp) => (
                    <div
                      key={sp.unitId}
                      className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 text-blue-900 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                    >
                      <span className="font-mono font-bold">{sp.code}</span>
                      <span>{sp.name}</span>
                      {canViewCosts && sp.costCents > 0 && (
                        <span className="text-blue-700 font-bold">({formatCurrency(sp.costCents)})</span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveInventoryPart(sp.unitId)}
                        className="text-blue-600 hover:text-rose-600 ml-0.5"
                        title="Quitar repuesto"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Label className="text-xs font-medium text-slate-600 mb-1 block">Notas del técnico / Trabajo realizado:</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalle de trabajos realizados, componentes reparados o cambiados..."
                className="min-h-[60px] text-xs bg-white"
              />
            </div>

            {repairCapEval?.exceedsCap70 && (
              <div
                className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs ${
                  repairCapEval.exceeds100
                    ? "bg-red-50 border-red-300 text-red-900"
                    : "bg-amber-50 border-amber-300 text-amber-900"
                }`}
              >
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 mt-0.5 ${
                    repairCapEval.exceeds100 ? "text-red-600" : "text-amber-600"
                  }`}
                />
                <div className="space-y-0.5">
                  <p className="font-bold">
                    Alerta Tope 70%: Costo integrado al {repairCapEval.ratioPct}% del PVP
                  </p>
                  <p className="text-[11px] opacity-90">
                    Compra + taller ({formatCurrency(repairCapEval.integratedCostCents)}) supera el 70% del precio de venta ({formatCurrency(parsedSalePriceCents || Number(activeUnit?.salePrice || 0))}). Tope recomendado de taller: <strong>{formatCurrency(repairCapEval.recommendedMaxRepairCents ?? 0)}</strong>. Evalúa pasar el equipo a <strong>Baja / Despiece</strong>.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 2. Destino del equipo */}
          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <PackageOpen className="h-3.5 w-3.5 text-slate-500" />
              2. Destino del Equipo
            </div>

            {isSecondEntry && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                <History className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <strong className="font-semibold">Reingreso previo detectado:</strong> Este equipo ya tuvo {otherCompleted.length} reparación(es) previa(s).
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5">
              {/* Opción B primero cuando es pre-venta / inventario, o ambas claras */}
              <div
                onClick={() => setResolutionType("return_to_inventory")}
                className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer ${
                  resolutionType === "return_to_inventory"
                    ? "border-blue-600 bg-blue-50/40 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="workshop_resolution"
                    checked={resolutionType === "return_to_inventory"}
                    onChange={() => setResolutionType("return_to_inventory")}
                    className="mt-1 h-4 w-4 text-blue-600 cursor-pointer"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Sparkles className="h-4 w-4 text-blue-700" />
                      Reacondicionado → Pasar a Inventario de Venta (Disponible)
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Actualiza su grado estético (A/B/C), condición, checklist de daños y precio antes de publicarlo para la venta.
                    </p>
                  </div>
                </div>
              </div>

              <div
                onClick={() => setResolutionType("return_to_customer")}
                className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer ${
                  resolutionType === "return_to_customer"
                    ? "border-emerald-600 bg-emerald-50/40 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="workshop_resolution"
                    checked={resolutionType === "return_to_customer"}
                    onChange={() => setResolutionType("return_to_customer")}
                    className="mt-1 h-4 w-4 text-emerald-600 cursor-pointer"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Shield className="h-4 w-4 text-emerald-700" />
                      Garantía / Cliente → Devolver al Cliente
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      El equipo vuelve al cliente propietario. Se reanuda su garantía y se permite extender días por el tiempo en taller.
                    </p>
                  </div>
                </div>
              </div>

              <div
                onClick={() => setResolutionType("scrap_unit")}
                className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer ${
                  resolutionType === "scrap_unit"
                    ? "border-rose-600 bg-rose-50/40 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="workshop_resolution"
                    checked={resolutionType === "scrap_unit"}
                    onChange={() => setResolutionType("scrap_unit")}
                    className="mt-1 h-4 w-4 text-rose-600 cursor-pointer"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Trash2 className="h-4 w-4 text-rose-700" />
                      Irreparable → Baja / Despiece para Repuestos
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Marca el equipo como dado de baja y permite extraer piezas reutilizables (RAM, SSD, pantalla, cargador) al stock.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3A. Panel Control de Calidad de Salida */}
          {resolutionType === "return_to_inventory" && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/30 p-4 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-xs font-bold text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                  3. Control de Calidad y Estado de Salida
                </div>
                <Badge variant="outline" className={`${GRADE_CONFIG[qualityGrade].badgeClass} font-bold`}>
                  Grado {qualityGrade} · {condition}/10
                </Badge>
              </div>

              {/* Grado Comercial A / B / C */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">Grado Comercial de Salida:</Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(["A", "B", "C"] as QualityGrade[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => handleSelectGrade(g)}
                      className={`p-2.5 rounded-lg border-2 text-left transition-all ${
                        qualityGrade === g
                          ? GRADE_CONFIG[g].badgeClass + " shadow-sm"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="font-bold text-xs">{GRADE_CONFIG[g].label}</div>
                      <div className="text-[11px] opacity-80 mt-0.5">{GRADE_CONFIG[g].desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Condición exacta + Batería */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-semibold text-slate-700 mb-1 block">
                    Condición Final (1–10):
                  </Label>
                  <Select value={String(condition)} onValueChange={(v) => handleConditionChange(Number(v))}>
                    <SelectTrigger className="h-9 bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {n}/10 {n >= 9 ? "(Grado A)" : n >= 7 ? "(Grado B)" : "(Grado C)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {showsBattery && (
                  <div>
                    <Label className="text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                      <Battery className="h-3.5 w-3.5 text-slate-500" /> Salud de Batería Actualizada:
                    </Label>
                    <Select value={batteryHealth} onValueChange={setBatteryHealth}>
                      <SelectTrigger className="h-9 bg-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="100">100% (Nueva / Excelente)</SelectItem>
                        <SelectItem value="90">90% (Muy buena)</SelectItem>
                        <SelectItem value="80">80% (Buena)</SelectItem>
                        <SelectItem value="70">70% (Aceptable)</SelectItem>
                        <SelectItem value="60">60% (Desgaste moderado)</SelectItem>
                        <SelectItem value="50">50% (Desgaste alto)</SelectItem>
                        <SelectItem value="40">40% (Baja duración)</SelectItem>
                        <SelectItem value="plugged_only">Solo conectada a corriente</SelectItem>
                        <SelectItem value="n_a">N/A</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {/* Checklist de Daños Remanentes */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">
                  Checklist de Daños Remanentes (desmarca lo que ya fue reparado):
                </Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-white p-3 rounded-lg border border-slate-200">
                  {Object.entries(checklistLabels).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 text-xs cursor-pointer select-none">
                      <Checkbox
                        checked={!!damageChecklist[key]}
                        onCheckedChange={(checked) =>
                          setDamageChecklist((prev) => ({ ...prev, [key]: !!checked }))
                        }
                      />
                      <span className={damageChecklist[key] ? "text-amber-800 font-medium" : "text-slate-600"}>
                        {label}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <Label className="text-xs font-semibold text-slate-700 mb-1 block">
                  Observaciones de estado para ficha de venta:
                </Label>
                <Input
                  value={damageNotes}
                  onChange={(e) => setDamageNotes(e.target.value)}
                  placeholder="Ej. Pantalla reemplazada 100% funcional, ligero roce en tapa superior..."
                  className="h-9 bg-white text-xs"
                />
              </div>

              {/* Costo Total Integrado y Precio Sugerido (oculto para técnicos) */}
              {canEditPrices && (
                <div className="bg-white rounded-xl border border-blue-200 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Calculator className="h-4 w-4 text-blue-600" />
                      Revisión de Precio de Venta
                    </div>
                    {canViewCosts && totalIntegratedCents > 0 && (
                      <div className="text-xs text-slate-600 flex flex-wrap gap-2">
                        <span>Compra: <strong>{formatCurrency(purchaseCents)}</strong></span>
                        <span>+ Taller: <strong>{formatCurrency(prevRefurbCents + currentLaborCents + currentPartsCents)}</strong></span>
                        <span className="text-blue-800 font-bold">
                          = Costo Integrado: {formatCurrency(totalIntegratedCents)}
                        </span>
                      </div>
                    )}
                  </div>

                  {canViewCosts && totalIntegratedCents > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-semibold text-slate-600">Margen objetivo:</span>
                        {[15, 20, 25, 30, 35].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setTargetMargin(m)}
                            className={`px-2 py-0.5 rounded text-[11px] font-bold border transition-colors ${
                              targetMargin === m
                                ? "bg-blue-600 text-white border-blue-600"
                                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            {m}%
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-700">
                          Sugerido: <strong className="text-emerald-700">{formatCurrency(suggestedPriceCents)}</strong>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleApplySuggestedPrice}
                          className="h-7 text-[11px] font-bold border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                        >
                          Aplicar
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <Label className="text-xs font-semibold text-slate-700 mb-1 block">Precio Venta (Bs) *:</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={salePrice}
                        onChange={(e) => setSalePrice(e.target.value)}
                        placeholder="0.00"
                        className="h-9 font-bold"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold text-slate-600 mb-1 block">Precio Descuento (Bs):</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={discountPrice}
                        onChange={(e) => setDiscountPrice(e.target.value)}
                        placeholder="Opcional"
                        className="h-9"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold text-slate-600 mb-1 block">Precio Mayor (Bs):</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={wholesalePrice}
                        onChange={(e) => setWholesalePrice(e.target.value)}
                        placeholder="Opcional"
                        className="h-9"
                      />
                    </div>
                  </div>

                  {isSellingBelowCost && (
                    <div className="flex items-center gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                      <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                      <span>
                        <strong>Alerta de margen negativo:</strong> El precio de venta ({formatCurrency(parsedSalePriceCents)}) es menor al costo total integrado ({formatCurrency(totalIntegratedCents)}).
                      </span>
                    </div>
                  )}
                </div>
              )}

              {isTechnician && (
                <div className="text-[11px] text-slate-500 bg-white px-3 py-2 rounded border border-slate-200">
                  Los precios de venta quedan protegidos según tu perfil de Técnico; administración podrá ajustarlos si es necesario.
                </div>
              )}
            </div>
          )}

          {/* 3B. Panel Devolución al Cliente (Garantía) */}
          {resolutionType === "return_to_customer" && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-emerald-700" />
                <Label className="text-xs font-semibold text-slate-700">Extender garantía en días:</Label>
                <Input
                  type="number"
                  min={0}
                  max={365}
                  value={extendDays}
                  onChange={(e) => setExtendDays(parseInt(e.target.value) || 0)}
                  className="h-8 w-24 bg-white"
                />
                <span className="text-xs text-slate-500">(compensación por tiempo en taller)</span>
              </div>
              {activeWarranty && newWarrantyEndDate ? (
                <div className="text-xs text-slate-600 bg-white p-2.5 rounded-md border border-emerald-200 space-y-1">
                  <div><strong>Vencimiento actual:</strong> {formatLongDate(new Date(activeWarranty.endDate))} ({activeWarranty.days} días)</div>
                  <div>
                    <strong>Con extensión (+{extendDays} días):</strong>{" "}
                    <span className="text-emerald-700 font-bold">{formatLongDate(newWarrantyEndDate)}</span> ({activeWarranty.days + extendDays} días totales)
                  </div>
                </div>
              ) : (
                <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded border border-amber-200 flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5" /> No se encontró garantía activa registrada para este equipo.
                </div>
              )}
            </div>
          )}

          {/* 3C. Panel Baja / Despiece */}
          {resolutionType === "scrap_unit" && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs font-bold text-rose-900 mb-1 block">
                  Motivo de Baja / Falla Irreparable *:
                </Label>
                <Textarea
                  value={scrapReason}
                  onChange={(e) => setScrapReason(e.target.value)}
                  placeholder="Ej. Placa madre quemada por humedad, costo de reparación supera el valor comercial..."
                  className="min-h-[65px] text-xs bg-white border-rose-200"
                />
              </div>
              <HarvestedPartsEditor
                parts={harvestedParts}
                onChange={setHarvestedParts}
                canEditValues={canEditPrices}
              />
            </div>
          )}
        </div>

        <DialogFooter className="pt-3 border-t flex items-center justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isPending}
            className={
              resolutionType === "return_to_customer"
                ? "bg-emerald-700 hover:bg-emerald-800 text-white"
                : resolutionType === "scrap_unit"
                ? "bg-rose-600 hover:bg-rose-700 text-white"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            }
          >
            {isPending ? "Procesando..." : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
