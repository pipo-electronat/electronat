import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { resolveUnitGrade } from "../../../shared/businessRules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Laptop, HardDrive, QrCode, Search, Wrench, Shield, ArrowRightLeft, Plus, Cpu, Battery,
  Activity, ShoppingBag, ShoppingCart, CheckCircle, Package, Printer, Pencil, Trash2, X, BookOpen, Video,
  ExternalLink, Play, FileText, FileSpreadsheet, Sparkles, Camera, ImagePlus,
  ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Boxes, Layers, Table, Grid, List,
  Wallet, Landmark, Smartphone, Tablet, Monitor, Plug, MoreHorizontal, AlertTriangle, TrendingUp, DollarSign, Minus, Check, Clock
} from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { useAuth } from "@/_core/hooks/useAuth";
import { Link } from "wouter";
import { useBranch } from "@/contexts/BranchContext";
import { UnitKardex } from "@/components/UnitKardex";
import { CommercialCatalogModal } from "@/components/CommercialCatalogModal";
import { CommercialSheetModal } from "@/components/CommercialSheetModal";
import { WorkOrderModal } from "@/components/WorkOrderModal";
import { DisplayCardsModal } from "@/components/DisplayCardsModal";
import { WorkshopCompleteDialog, WorkshopCompletePayload } from "@/components/WorkshopCompleteDialog";
import { HarvestedPartsEditor, HarvestedPartDraft, serializeHarvestedParts } from "@/components/HarvestedPartsEditor";
import { computeReplacementCostCents, formatOriginalCurrencyLabel } from "../../../shared/currencyRates";
import {
  extractUnitUsageTags,
  INTERNAL_UNIT_SPEC_KEYS,
  StoreUsageTag,
} from "../../../shared/storeTags";
import { StoreUsageTagsSelector } from "@/components/StoreUsageTagsSelector";

const TYPE_LABEL: Record<string, string> = {
  laptop: "Laptop",
  tablet: "Tablet",
  phone: "Celular",
  monitor: "Monitor",
  charger: "Cargador",
  accessory: "Accesorio / Repuesto",
  other: "Otro",
};

const TYPE_ICON: Record<string, React.ReactNode> = {
  laptop: <Laptop className="h-4 w-4" />,
  tablet: <Tablet className="h-4 w-4" />,
  phone: <Smartphone className="h-4 w-4" />,
  monitor: <Monitor className="h-4 w-4" />,
  charger: <Plug className="h-4 w-4" />,
  accessory: <Package className="h-4 w-4" />,
  other: <MoreHorizontal className="h-4 w-4" />,
};

const TYPES_WITH_BATTERY = new Set(["laptop", "tablet", "phone"]);

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  in_diagnosis: { label: "En Diagnóstico", color: "text-amber-700", bg: "bg-amber-100 border-amber-300", icon: Activity },
  in_repair:    { label: "En Taller",       color: "text-red-700",   bg: "bg-red-100 border-red-300",    icon: Wrench },
  available:    { label: "Disponible / Venta", color: "text-green-700", bg: "bg-green-100 border-green-300", icon: ShoppingBag },
  reserved:     { label: "Reservada / Seña", color: "text-blue-700", bg: "bg-blue-100 border-blue-300", icon: Clock },
  sold:         { label: "Vendida",         color: "text-slate-500", bg: "bg-slate-100 border-slate-300", icon: CheckCircle },
  returned:     { label: "Devuelta (RMA)",  color: "text-purple-700",bg: "bg-purple-100 border-purple-300",icon: Package },
  scrapped:     { label: "Baja / Despiece", color: "text-rose-700",  bg: "bg-rose-100 border-rose-300",   icon: Trash2 },
};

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
  charger: {
    cable: "Cable cortado/dañado",
    connector: "Conector dañado",
    wattage: "No carga (wataje)",
    other: "Otros detalles",
  },
  accessory: {
    cosmetic: "Detalles estéticos",
    functional: "No funciona correctamente",
    packaging: "Sin empaque original",
    other: "Otros detalles",
  },
  other: {
    cosmetic: "Detalles estéticos",
    functional: "No funciona correctamente",
    other: "Otros detalles",
  },
};

const BATTERY_HEALTH_LABELS: Record<string, string> = {
  "100": "100%",
  "90": "90%",
  "80": "80%",
  "70": "70%",
  "60": "60%",
  "50": "50%",
  "40": "40%",
  plugged_only: "Solo conectada",
  bad_plugged_only: "Solo conectada",
  good: "100%",
  fair: "70%",
  n_a: "N/A",
};

function formatBatteryHealth(val?: string | null): string {
  if (!val || val === "n_a") return "N/D";
  if (BATTERY_HEALTH_LABELS[val]) return BATTERY_HEALTH_LABELS[val];
  if (/^\d+$/.test(val)) return `${val}%`;
  return val;
}

/* ─── Interactive Status Selector ────────────────────────────────── */
function UnitStatusSelect({
  currentStatus,
  onStatusChange,
  disabled = false
}: {
  currentStatus: string;
  onStatusChange: (newStatus: string) => void;
  disabled?: boolean;
}) {
  const cfg = STATUS_CONFIG[currentStatus] || STATUS_CONFIG.in_diagnosis;
  const Icon = cfg.icon;

  const handleSelect = (val: string) => {
    if (val === "sold") {
      toast.info("ℹ️ El estado 'Vendida' se asigna automáticamente al realizar una venta en el Módulo de Ventas.");
      return;
    }
    if (val === "returned") {
      toast.info("ℹ️ El estado 'Devuelta (RMA)' se asigna al procesar una devolución en el Módulo de Devoluciones.");
      return;
    }
    if (val !== currentStatus) {
      onStatusChange(val);
    }
  };

  return (
    <div className="relative inline-block text-left" onClick={(e) => e.stopPropagation()}>
      <Select value={currentStatus} onValueChange={handleSelect} disabled={disabled}>
        <SelectTrigger className={`h-8 text-xs font-bold border ${cfg.bg} ${cfg.color} rounded-full px-3 py-1 shadow-sm gap-1.5 focus:ring-1`}>
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <SelectValue placeholder={cfg.label}>{cfg.label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end" className="w-60 font-sans z-50">
          <SelectItem value="in_diagnosis" className="cursor-pointer">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-amber-600" />
              <span>En Diagnóstico</span>
            </div>
          </SelectItem>

          <SelectItem value="in_repair" className="cursor-pointer">
            <div className="flex items-center gap-2 font-bold text-red-600">
              <Wrench className="h-3.5 w-3.5" />
              <span>En Taller (Traspaso)</span>
            </div>
          </SelectItem>

          <SelectItem value="available" className="cursor-pointer">
            <div className="flex items-center gap-2 text-green-700 font-bold">
              <CheckCircle className="h-3.5 w-3.5 text-green-600" />
              <span>{currentStatus === "in_repair" ? "✅ Ya Reparada (Para Venta)" : "Disponible / Para Venta"}</span>
            </div>
          </SelectItem>

          <SelectItem value="reserved" className="cursor-pointer">
            <div className="flex items-center gap-2 text-blue-700 font-semibold">
              <Clock className="h-3.5 w-3.5 text-blue-600" />
              <span>Reservada / Seña</span>
            </div>
          </SelectItem>

          <SelectItem value="scrapped" className="cursor-pointer">
            <div className="flex items-center gap-2 text-rose-700 font-semibold">
              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              <span>Baja / Despiece</span>
            </div>
          </SelectItem>

          <SelectItem value="sold" className="opacity-60 cursor-not-allowed bg-slate-50">
            <div className="flex flex-col text-slate-500 text-[11px]">
              <span className="font-semibold flex items-center gap-1.5"><CheckCircle className="h-3 w-3" /> Vendida</span>
              <span className="text-[9px] text-slate-400">Auto en Módulo Ventas</span>
            </div>
          </SelectItem>

          <SelectItem value="returned" className="opacity-60 cursor-not-allowed bg-slate-50">
            <div className="flex flex-col text-purple-700 text-[11px]">
              <span className="font-semibold flex items-center gap-1.5"><Package className="h-3 w-3" /> Devuelta (RMA)</span>
              <span className="text-[9px] text-slate-400">Auto en Devoluciones</span>
            </div>
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

export default function Units() {
  const { user } = useAuth();
  const utils = trpc.useContext();
  const { activeBranchId } = useBranch();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [scanInput, setScanInput] = useState("");
  const scanInputRef = useRef<HTMLInputElement>(null);

  // ── Edit Unit Modal State ──
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editUnit, setEditUnit] = useState<any>(null);

  // ── Kardex Modal State ──
  const [kardexUnitId, setKardexUnitId] = useState<number | null>(null);
  const [isKardexOpen, setIsKardexOpen] = useState(false);

  // ── Paginación, vista y modo ──────────────────────────────────────────────
  const [page, setPage]           = useState(1);
  const [pageSize, setPageSize]   = useState<number>(24);
  const [viewMode, setViewMode]   = useState<"grid" | "table" | "grouped">(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "grid" : "table"
  );
  // Resetear página cuando cambian filtros
  const handleSearchChange = (v: string) => { setSearch(v); setPage(1); };
  const handleTypeChange   = (v: string) => { setTypeFilter(v); setPage(1); };
  const handleStatusChange = (v: string) => { setStatusFilter(v); setPage(1); };
  const [editType, setEditType] = useState<string>("laptop");
  const [editBrand, setEditBrand] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editCondition, setEditCondition] = useState("8");
  const [editBatteryHealth, setEditBatteryHealth] = useState<string>("n_a");
  const [editDamageNotes, setEditDamageNotes] = useState("");
  const [editDamageChecklist, setEditDamageChecklist] = useState<Record<string, boolean>>({
    keyboard: false, screen: false, hinges: false, trackpad: false, cosmetic: false, other: false,
  });
  const [editSpecs, setEditSpecs] = useState<Array<{ key: string; value: string }>>([]);
  const [editSalePrice, setEditSalePrice] = useState("");
  const [editDiscountPrice, setEditDiscountPrice] = useState("");
  const [editWholesalePrice, setEditWholesalePrice] = useState("");
  const [editPurchasePrice, setEditPurchasePrice] = useState("");
  const [editCurrentStock, setEditCurrentStock] = useState<number>(1);
  const [addStockQty, setAddStockQty] = useState<number>(0);
  const [addStockPaymentMethod, setAddStockPaymentMethod] = useState<"cash" | "qr" | "transfer" | "credit">("cash");
  const [updateAllMatchingUnits, setUpdateAllMatchingUnits] = useState<boolean>(true);
  const [editSupplierId, setEditSupplierId] = useState<number | undefined>();
  const [editPurchaseDate, setEditPurchaseDate] = useState("");
  const [editTiktokUrl, setEditTiktokUrl] = useState("");
  const [editUsageTags, setEditUsageTags] = useState<StoreUsageTag[]>([]);
  const [editHasExplicitUsageTags, setEditHasExplicitUsageTags] = useState(false);
  const [editPreservedInternalSpecs, setEditPreservedInternalSpecs] = useState<Record<string, any>>({});
  const { data: globalBalances } = (trpc.finance as any).getGlobalBalances.useQuery();

  // Fotos del equipo en edición (base64)
  const [editPhotos, setEditPhotos] = useState<string[]>([]);
  const editPhotoFileInputRef = useRef<HTMLInputElement>(null);
  const editPhotoCameraInputRef = useRef<HTMLInputElement>(null);

function compressImage(base64: string, maxWidth = 1200, quality = 0.8): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width;
      let h = img.height;
      if (w > maxWidth || h > maxWidth) {
        if (w > h) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        } else {
          w = Math.round((w * maxWidth) / h);
          h = maxWidth;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(base64);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(base64);
    img.src = base64;
  });
}

  const handleEditPhotoFiles = useCallback((files: FileList | null) => {
    if (!files) return;
    const remaining = 8 - editPhotos.length;
    const toProcess = Math.min(files.length, remaining);
    if (toProcess === 0) {
      toast.warning("Máximo 8 fotos por equipo");
      return;
    }
    let processed = 0;
    for (let i = 0; i < toProcess; i++) {
      const file = files[i];
      if (!file.type.startsWith("image/")) continue;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const rawResult = ev.target?.result as string;
        if (rawResult) {
          const compressed = await compressImage(rawResult);
          setEditPhotos((prev) => {
            if (prev.length >= 8) return prev;
            return [...prev, compressed];
          });
        }
      };
      reader.readAsDataURL(file);
      processed++;
    }
    if (processed > 0) toast.success(`${processed} foto${processed > 1 ? "s" : ""} agregada${processed > 1 ? "s" : ""}`);
  }, [editPhotos.length]);

  const removeEditPhoto = (idx: number) => {
    setEditPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  // Estados para Catálogo Comercial (3 productos x pág) y Ficha Comercial
  const [isCommercialCatalogOpen, setIsCommercialCatalogOpen] = useState(false);
  const [commercialSheetUnitId, setCommercialSheetUnitId] = useState<number | null>(null);
  const [isCommercialSheetOpen, setIsCommercialSheetOpen] = useState(false);

  // Estados para Fichas de Exhibición (80x70mm y Carta 8 por hoja)
  const [isDisplayCardsOpen, setIsDisplayCardsOpen] = useState(false);
  const [displayCardsUnitId, setDisplayCardsUnitId] = useState<number | null>(null);
  const [displayCardsUnit, setDisplayCardsUnit] = useState<any | null>(null);


  // Estados para Modal e Ingreso a Taller
  const [workshopUnit, setWorkshopUnit] = useState<any>(null);
  const [isWorkshopModalOpen, setIsWorkshopModalOpen] = useState(false);
  const [workshopReason, setWorkshopReason] = useState("");
  const [workshopTechnician, setWorkshopTechnician] = useState("");
  const [workshopAccessories, setWorkshopAccessories] = useState<Record<string, boolean>>({
    charger: true,
    bag: false,
    mouse: false,
    box: false,
  });
  const [workshopNotes, setWorkshopNotes] = useState("");

  // Estados para Orden de Trabajo (OT) generada al ingresar a taller
  const [workOrderModalOpen, setWorkOrderModalOpen] = useState(false);
  const [workOrderRepairId, setWorkOrderRepairId] = useState<number | null>(null);
  const [workOrderUnitId, setWorkOrderUnitId] = useState<number | null>(null);

  // Estados para Modal "Marcar como Ya Reparada" (Control de Calidad)
  const [isCompleteRepairOpen, setIsCompleteRepairOpen] = useState(false);
  const [completingUnit, setCompletingUnit] = useState<any>(null);

  // Estados para Modal "Baja / Despiece"
  const [isScrapModalOpen, setIsScrapModalOpen] = useState(false);
  const [scrapUnit, setScrapUnit] = useState<any>(null);
  const [scrapReason, setScrapReason] = useState("");
  const [scrapParts, setScrapParts] = useState<HarvestedPartDraft[]>([]);

  const { data: unitsData, isLoading, refetch } = trpc.units.list.useQuery({
    search: search || undefined,
    type: typeFilter !== "all" ? (typeFilter as any) : undefined,
    status: statusFilter !== "all" ? (statusFilter as any) : undefined,
    branchId: activeBranchId || undefined,
    limit: 500,
    offset: 0,
  });

  const [expandedArticleKey, setExpandedArticleKey] = useState<string | null>(null);

  // ── Agrupación de artículos por Producto / Barcode + Sucursal (formato exacto de inventario) ──
  const tableArticles = useMemo(() => {
    if (!unitsData?.items) return [];

    const map = new Map<string, {
      key: string;
      description: string;
      displayCode: string;
      barcode: string;
      model: string;
      supplierCode: string;
      brand: string;
      unitMeasure: string;
      quantity: number;
      wholesalePrice: number;
      salePrice: number;
      purchasePrice: number;
      locationName: string;
      supplierName: string;
      units: any[];
      firstUnit: any;
    }>();

    for (const u of (unitsData.items as any[])) {
      const specs = u.specs || {};
      const rawBarcode = specs.barcode || u.code || "";
      const barcodeClean = rawBarcode.includes("-") && rawBarcode.length > 8 && !rawBarcode.startsWith("LT-")
        ? rawBarcode.split("-")[0]
        : rawBarcode;

      const brandClean = (u.brand || "").trim() || "SIN MARCA";
      const modelClean = (u.model || "").trim() || "-";
      const branchId = u.branchId || 1;
      const key = `${barcodeClean}___${brandClean.toLowerCase()}___${modelClean.toLowerCase()}___${branchId}`;

      if (!map.has(key)) {
        const desc = specs.description || `${brandClean} ${modelClean}`.trim();
        const cod = String(u.id).padStart(5, "0");
        const codProv = specs.supplierCode || specs.codProv || (u.serialNumber ? u.serialNumber.split("-")[0] : "-");
        const unitMeasure = specs.unit || (u.type === "laptop" || u.type === "phone" ? "UNIDAD" : "PZA");
        const loc = u.branchName || "Sucursal Principal";
        const sup = u.supplierName || "SIN NOMBRE";

        map.set(key, {
          key,
          description: desc,
          displayCode: cod,
          barcode: barcodeClean || "-",
          model: modelClean,
          supplierCode: codProv,
          brand: brandClean,
          unitMeasure,
          quantity: 0,
          wholesalePrice: u.wholesalePrice || 0,
          salePrice: u.salePrice || 0,
          purchasePrice: u.purchasePrice || 0,
          locationName: loc,
          supplierName: sup,
          units: [],
          firstUnit: u,
        });
      }

      const row = map.get(key)!;
      row.units.push(u);
      if (u.status !== "sold" && u.status !== "scrapped") {
        row.quantity += 1;
      }
    }

    return Array.from(map.values());
  }, [unitsData?.items]);

  const { data: suppliersData } = trpc.suppliers.list.useQuery();
  const { data: companyConfig } = trpc.settings.getCompanyConfig.useQuery();
  const currentRates = useMemo(() => ({
    usdToBob: Number((companyConfig as any)?.exchangeRateUsdToBob ?? 11.5),
    clp1000ToBob: Number((companyConfig as any)?.exchangeRate1000ClpToBob ?? 12.0),
  }), [companyConfig]);

  const changeStatusMutation = trpc.units.changeStatus.useMutation({
    onSuccess: (res: any) => {
      toast.success("✅ Estado de unidad actualizado");
      if (res?.harvestedParts?.length > 0) {
        toast.success(`Piezas recuperadas en inventario (${res.harvestedParts.length})`, {
          description: res.harvestedParts.map((p: any) => `${p.name} [${p.code}]`).join(", "),
        });
      }
      refetch();
      utils.repairs?.invalidate?.();
      utils.warranties?.invalidate?.();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const { data: activeRepairForUnitData } = trpc.repairs.list.useQuery(
    { unitId: completingUnit?.id, status: "in_progress", limit: 1 },
    { enabled: isCompleteRepairOpen && !!completingUnit?.id }
  );
  const activeRepairForUnit = activeRepairForUnitData?.items?.[0] ?? null;

  const completeRepairViaOtMutation = trpc.repairs.update.useMutation({
    onSuccess: (res: any) => {
      toast.success("✅ Reparación finalizada y control de calidad registrado");
      if (res?.harvestedParts?.length > 0) {
        toast.success(`Piezas recuperadas en inventario (${res.harvestedParts.length})`, {
          description: res.harvestedParts.map((p: any) => `${p.name} [${p.code}]`).join(", "),
        });
      }
      setIsCompleteRepairOpen(false);
      setCompletingUnit(null);
      refetch();
      utils.repairs?.invalidate?.();
      utils.warranties?.invalidate?.();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const updateUnitMutation = trpc.units.update.useMutation({
    onSuccess: () => {
      toast.success("✅ Unidad actualizada correctamente");
      setIsEditOpen(false);
      refetch();
      utils.finance?.invalidate?.();
      (utils as any).purchases?.invalidate?.();
    },
    onError: (err: any) => toast.error(err.message),
  });

  // Estado para modal de eliminación en lote / selección de unidades
  const [isBatchDeleteOpen, setIsBatchDeleteOpen] = useState(false);
  const [targetArticleForDelete, setTargetArticleForDelete] = useState<any>(null);
  const [selectedUnitIdsToDelete, setSelectedUnitIdsToDelete] = useState<number[]>([]);
  const [deleteMode, setDeleteMode] = useState<"all" | "quantity" | "custom">("all");
  const [customQtyToDelete, setCustomQtyToDelete] = useState<number>(1);
  const [expandedSelectedIds, setExpandedSelectedIds] = useState<Record<string, number[]>>({});

  const deleteUnitMutation = (trpc.units as any).delete?.useMutation({
    onSuccess: () => {
      toast.success("✅ Unidad eliminada correctamente");
      refetch();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const deleteBatchMutation = (trpc.units as any).deleteBatch?.useMutation({
    onSuccess: (res: any) => {
      toast.success(`✅ ${res?.count || "Las"} unidades fueron eliminadas correctamente`);
      setIsBatchDeleteOpen(false);
      setTargetArticleForDelete(null);
      setSelectedUnitIdsToDelete([]);
      refetch();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const handleOpenDeleteArticle = (item: any) => {
    setTargetArticleForDelete(item);
    setSelectedUnitIdsToDelete(item.units.map((u: any) => u.id));
    setDeleteMode("all");
    setCustomQtyToDelete(item.units.length > 1 ? Math.min(10, item.units.length) : 1);
    setIsBatchDeleteOpen(true);
  };

  const handleToggleUnitSelection = (unitId: number) => {
    setSelectedUnitIdsToDelete((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    );
  };

  const handleSelectAllInModal = () => {
    if (!targetArticleForDelete) return;
    setSelectedUnitIdsToDelete(targetArticleForDelete.units.map((u: any) => u.id));
  };

  const handleDeselectAllInModal = () => {
    setSelectedUnitIdsToDelete([]);
  };

  const handleConfirmBatchDelete = () => {
    if (!targetArticleForDelete) return;

    let idsToDelete: number[] = [];
    if (deleteMode === "all") {
      idsToDelete = targetArticleForDelete.units.map((u: any) => u.id);
    } else if (deleteMode === "quantity") {
      const qty = Math.max(1, Math.min(customQtyToDelete, targetArticleForDelete.units.length));
      idsToDelete = targetArticleForDelete.units.slice(0, qty).map((u: any) => u.id);
    } else if (deleteMode === "custom") {
      idsToDelete = selectedUnitIdsToDelete;
    }

    if (idsToDelete.length === 0) {
      toast.error("Selecciona al menos una unidad para eliminar");
      return;
    }

    deleteBatchMutation.mutate({ ids: idsToDelete });
  };

  const toggleExpandedUnit = (articleKey: string, unitId: number) => {
    setExpandedSelectedIds((prev) => {
      const current = prev[articleKey] || [];
      const updated = current.includes(unitId)
        ? current.filter((id) => id !== unitId)
        : [...current, unitId];
      return { ...prev, [articleKey]: updated };
    });
  };

  const selectAllExpanded = (articleKey: string, allUnits: any[]) => {
    setExpandedSelectedIds((prev) => ({
      ...prev,
      [articleKey]: allUnits.map((u) => u.id),
    }));
  };

  const deselectAllExpanded = (articleKey: string) => {
    setExpandedSelectedIds((prev) => ({
      ...prev,
      [articleKey]: [],
    }));
  };

  const handleDeleteSelectedFromExpanded = (articleKey: string) => {
    const selected = expandedSelectedIds[articleKey] || [];
    if (selected.length === 0) {
      toast.error("No has seleccionado ninguna serie para eliminar.");
      return;
    }
    if (window.confirm(`¿Eliminar las ${selected.length} series seleccionadas? Esta acción no se puede deshacer.`)) {
      deleteBatchMutation.mutate({ ids: selected });
      deselectAllExpanded(articleKey);
    }
  };

  const createRepairMutation = trpc.repairs.create.useMutation({
    onSuccess: (res: any) => {
      refetch();
      if (res?.repairId) {
        setWorkOrderRepairId(res.repairId);
      }
      setWorkOrderModalOpen(true);
    },
    onError: (err: any) => toast.error(err.message),
  });

  const updateRepairMutation = trpc.repairs.update.useMutation({
    onSuccess: () => {
      refetch();
    },
    onError: (err: any) => toast.error(err.message),
  });

  useEffect(() => {
    scanInputRef.current?.focus();
  }, []);

  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanInput.trim()) return;
    // Al escanear un código → buscar la unidad y abrir su Kardex directamente
    const code = scanInput.trim();
    setScanInput("");

    // Buscar en la lista ya cargada
    const items = (unitsData?.items as any[]) || [];
    const found = items.find((u: any) =>
      u.code?.toLowerCase() === code.toLowerCase() ||
      String(u.rmaNumber || "").toLowerCase() === code.toLowerCase()
    );
    if (found) {
      setKardexUnitId(found.id);
      setIsKardexOpen(true);
    } else {
      // Si no está en la lista, hacer búsqueda por texto como fallback
      handleSearchChange(code);
      toast.info(`Buscando: ${code}`);
    }
  };

  const handleOpenEdit = (unit: any, customStock?: number) => {
    setEditUnit(unit);
    setEditType(unit.type || "laptop");
    setEditBrand(unit.brand || "");
    setEditModel(unit.model || "");
    setEditCondition(String(unit.condition || 8));
    setEditBatteryHealth(unit.batteryHealth || "n_a");
    setEditDamageNotes(unit.damageNotes || "");
    const checklist = typeof unit.damageChecklist === "string"
      ? JSON.parse(unit.damageChecklist)
      : (unit.damageChecklist || {});
    
    const type = unit.type || "laptop";
    const typeChecklistDefs = CHECKLIST_BY_TYPE[type] || CHECKLIST_BY_TYPE.laptop;
    const initialChecklist: Record<string, boolean> = {};
    Object.keys(typeChecklistDefs).forEach((k) => {
      initialChecklist[k] = !!checklist[k];
    });
    Object.keys(checklist).forEach((k) => {
      if (checklist[k]) initialChecklist[k] = true;
    });
    setEditDamageChecklist(initialChecklist);

    const specs = typeof unit.specs === "string" ? JSON.parse(unit.specs) : (unit.specs || {});
    const usageInfo = extractUnitUsageTags(specs);
    const preservedInternal: Record<string, any> = {};
    const visibleSpecRows: Array<{ key: string; value: string }> = [];
    Object.entries(specs).forEach(([key, value]) => {
      if (key === "storeUsageTags") return;
      if (INTERNAL_UNIT_SPEC_KEYS.has(key)) {
        preservedInternal[key] = value;
      } else {
        visibleSpecRows.push({ key, value: String(value) });
      }
    });
    setEditUsageTags(usageInfo.tags);
    setEditHasExplicitUsageTags(usageInfo.hasExplicitTags);
    setEditPreservedInternalSpecs(preservedInternal);
    setEditSpecs(visibleSpecRows);
    setEditSalePrice(unit.salePrice ? String(unit.salePrice / 100) : "");
    setEditDiscountPrice(unit.discountPrice ? String(unit.discountPrice / 100) : "");
    setEditWholesalePrice(unit.wholesalePrice ? String(unit.wholesalePrice / 100) : "");
    setEditPurchasePrice(unit.purchasePrice ? String(unit.purchasePrice / 100) : "");

    // Calcular stock actual de unidades activas / no vendidas del mismo modelo/código
    if (customStock !== undefined) {
      setEditCurrentStock(customStock);
    } else {
      const items = (unitsData?.items as any[]) || [];
      const matchingCount = items.filter(
        (u: any) => u.status !== "sold" &&
          u.brand?.toLowerCase() === (unit.brand || "").toLowerCase() &&
          u.model?.toLowerCase() === (unit.model || "").toLowerCase()
      ).length;
      setEditCurrentStock(matchingCount > 0 ? matchingCount : 1);
    }

    setAddStockQty(0);
    setAddStockPaymentMethod((unit.purchasePaymentMethod as any) || "cash");
    setUpdateAllMatchingUnits(true);
    setEditSupplierId(unit.supplierId || undefined);
    setEditPurchaseDate(unit.purchaseDate || "");
    setEditTiktokUrl(unit.tiktokUrl || "");

    // Cargar fotos existentes del equipo
    let existingPhotos: string[] = [];
    if (unit.photos) {
      try {
        existingPhotos = typeof unit.photos === "string" ? JSON.parse(unit.photos) : unit.photos;
        if (!Array.isArray(existingPhotos)) existingPhotos = [unit.photos];
      } catch {
        existingPhotos = [unit.photos];
      }
    }
    setEditPhotos(existingPhotos.filter(Boolean));
    setIsEditOpen(true);
  };

  const handleSaveEdit = () => {
    if (!editUnit) return;
    const specsObj: Record<string, any> = { ...editPreservedInternalSpecs };
    editSpecs.forEach(({ key, value }) => {
      if (key.trim() && !INTERNAL_UNIT_SPEC_KEYS.has(key.trim())) {
        specsObj[key.trim()] = value.trim();
      }
    });
    if (editHasExplicitUsageTags || editUsageTags.length > 0) {
      specsObj.storeUsageTags = editUsageTags;
    }
    updateUnitMutation.mutate({
      id: editUnit.id,
      brand: editBrand,
      model: editModel,
      condition: parseInt(editCondition) || 8,
      batteryHealth: editBatteryHealth as any,
      damageNotes: editDamageNotes,
      damageChecklist: editDamageChecklist,
      specs: specsObj,
      salePrice: editSalePrice ? Math.round(parseFloat(editSalePrice) * 100) : undefined,
      discountPrice: editDiscountPrice ? Math.round(parseFloat(editDiscountPrice) * 100) : undefined,
      wholesalePrice: editWholesalePrice ? Math.round(parseFloat(editWholesalePrice) * 100) : undefined,
      purchasePrice: editPurchasePrice ? Math.round(parseFloat(editPurchasePrice) * 100) : undefined,
      addQuantity: addStockQty > 0 ? addStockQty : undefined,
      addPaymentMethod: addStockPaymentMethod,
      updateAllMatching: updateAllMatchingUnits,
      supplierId: editSupplierId || undefined,
      purchaseDate: editPurchaseDate || undefined,
      tiktokUrl: editTiktokUrl.trim() || undefined,
      photos: JSON.stringify(editPhotos),
    });
  };

  const handleOpenCompleteRepair = (unit: any) => {
    setCompletingUnit(unit);
    setIsCompleteRepairOpen(true);
  };

  const handleConfirmCompleteRepair = (payload: WorkshopCompletePayload) => {
    if (!completingUnit) return;

    if (activeRepairForUnit) {
      const targetUnitStatus =
        payload.resolutionType === "return_to_inventory"
          ? "available"
          : payload.resolutionType === "scrap_unit"
          ? "scrapped"
          : "sold";

      completeRepairViaOtMutation.mutate({
        id: activeRepairForUnit.id,
        status: "completed",
        targetUnitStatus,
        laborCost: payload.laborCost,
        partsCost: payload.partsCost,
        partsUsed: payload.partsUsed,
        notes: payload.notes || undefined,
        resolutionType: payload.resolutionType,
        extendWarrantyDays: payload.extendWarrantyDays,
        warrantyId: payload.warrantyId,
        updatedCondition: payload.updatedCondition,
        qualityGrade: payload.qualityGrade,
        updatedBatteryHealth: payload.updatedBatteryHealth as any,
        updatedDamageChecklist: payload.updatedDamageChecklist,
        updatedDamageNotes: payload.updatedDamageNotes,
        updatedSalePrice: payload.updatedSalePrice,
        updatedDiscountPrice: payload.updatedDiscountPrice,
        updatedWholesalePrice: payload.updatedWholesalePrice,
        scrapReason: payload.scrapReason,
        harvestedParts: payload.harvestedParts,
      });
      return;
    }

    // Sin OT activa: actualizar directamente la unidad
    if (payload.resolutionType === "scrap_unit") {
      changeStatusMutation.mutate({
        unitId: completingUnit.id,
        toStatus: "scrapped",
        scrapReason: payload.scrapReason,
        harvestedParts: payload.harvestedParts,
      });
      setIsCompleteRepairOpen(false);
      setCompletingUnit(null);
      return;
    }

    const existingSpecs =
      typeof completingUnit.specs === "string"
        ? (() => { try { return JSON.parse(completingUnit.specs); } catch { return {}; } })()
        : (completingUnit.specs || {});
    const nextSpecs = {
      ...existingSpecs,
      ...(payload.qualityGrade ? { qualityGrade: payload.qualityGrade } : {}),
      lastQualityCheckAt: new Date().toISOString(),
    };

    updateUnitMutation.mutate({
      id: completingUnit.id,
      condition: payload.updatedCondition,
      batteryHealth: payload.updatedBatteryHealth as any,
      damageChecklist: payload.updatedDamageChecklist,
      damageNotes: payload.updatedDamageNotes,
      specs: nextSpecs,
      salePrice: payload.updatedSalePrice,
      discountPrice: payload.updatedDiscountPrice,
      wholesalePrice: payload.updatedWholesalePrice,
      status: "available",
    });

    setIsCompleteRepairOpen(false);
    setCompletingUnit(null);
  };

  const handleStatusChangeRequest = (unit: any, newStatus: string) => {
    if (newStatus === "in_repair") {
      setWorkshopUnit(unit);
      setWorkshopReason("");
      setWorkshopNotes("");
      setWorkshopTechnician(user?.name || "");
      setIsWorkshopModalOpen(true);
    } else if ((unit.status === "in_repair" || unit.status === "in_diagnosis") && newStatus === "available") {
      handleOpenCompleteRepair(unit);
    } else if (newStatus === "scrapped") {
      setScrapUnit(unit);
      setScrapReason("");
      setScrapParts([]);
      setIsScrapModalOpen(true);
    } else {
      changeStatusMutation.mutate({ unitId: unit.id, toStatus: newStatus as any });
    }
  };

  const handleConfirmScrap = () => {
    if (!scrapUnit) return;
    if (!scrapReason.trim()) {
      toast.error("Indica el motivo de la baja o falla irreparable");
      return;
    }
    changeStatusMutation.mutate(
      {
        unitId: scrapUnit.id,
        toStatus: "scrapped",
        scrapReason: scrapReason.trim(),
        harvestedParts: serializeHarvestedParts(scrapParts),
      },
      {
        onSuccess: () => {
          setIsScrapModalOpen(false);
          setScrapUnit(null);
        },
      }
    );
  };

  const handleApproveWorkshopTransfer = () => {
    if (!workshopReason.trim()) {
      toast.error("Por favor ingresa el motivo o falla reportada para el ingreso a taller");
      return;
    }

    const accessoriesList = Object.entries(workshopAccessories)
      .filter(([_, v]) => v)
      .map(([k]) => k === "charger" ? "Cargador original" : k === "bag" ? "Funda/Bolso" : k === "mouse" ? "Mouse" : "Caja original")
      .join(", ") || "Ninguno";

    const repairNotesData = `Ingreso a Taller - Motivo: ${workshopReason.trim()} | Accesorios: ${accessoriesList} | Notas: ${workshopNotes.trim()}`;

    // 1. Cambiar estado de unidad a in_repair
    changeStatusMutation.mutate({
      unitId: workshopUnit.id,
      toStatus: "in_repair",
      notes: repairNotesData,
    });

    // 2. Crear OT en taller -> abrir WorkOrderModal
    setWorkOrderUnitId(workshopUnit.id);
    setWorkOrderRepairId(null);
    createRepairMutation.mutate({
      unitId: workshopUnit.id,
      notes: `Motivo: ${workshopReason.trim()} | Accesorios: ${accessoriesList}${workshopNotes ? ` | Obs: ${workshopNotes.trim()}` : ""}`,
    });

    setIsWorkshopModalOpen(false);
    toast.success("✅ Traspaso a Taller Aprobado. Generando Orden de Trabajo...");
  };

  return (
    <>
      {/* ═══════════ SCREEN UI ═══════════ */}
      <div className="container mx-auto p-4 md:p-6 space-y-6">
        {/* Encabezado y Barra de Escaneo */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <Laptop className="h-7 w-7 text-primary" />
              Gestión de Unidades y Registro
            </h1>
            <p className="text-sm text-muted-foreground">
              Consulta correlativa y control de estados de Laptops y Accesorios.
            </p>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 max-w-full touch-scroll sm:flex-wrap">
            <Link href="/register-unit">
              <Button className="gap-2 bg-blue-600 hover:bg-blue-700 font-bold shadow-sm whitespace-nowrap">
                <Plus className="h-4 w-4" /> Registrar Unidad
              </Button>
            </Link>
            <Link href="/register-unit?mode=bulk">
              <Button className="gap-2 bg-teal-600 hover:bg-teal-700 text-white font-bold shadow-sm whitespace-nowrap">
                <FileSpreadsheet className="h-4 w-4" /> Carga Masiva (Tabla/Excel)
              </Button>
            </Link>
            <Button
              onClick={() => { setDisplayCardsUnitId(null); setIsDisplayCardsOpen(true); }}
              className="gap-2 bg-purple-600 hover:bg-purple-700 text-white font-bold shadow-sm whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4" /> Fichas Vitrina
            </Button>
            <Link href="/purchases">
              <Button className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm whitespace-nowrap">
                <ShoppingCart className="h-4 w-4" /> Compras
              </Button>
            </Link>
            <Link href="/generate-codes">
              <Button variant="outline" className="gap-2 whitespace-nowrap">
                <QrCode className="h-4 w-4" /> Códigos QR
              </Button>
            </Link>
          </div>

        </div>

        {/* Input de Escáner USB omnipresente */}
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="p-3 sm:p-4">
            <form onSubmit={handleScanSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  ref={scanInputRef}
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder="Escanear QR / Código físico o escribir código + Enter..."
                  className="pl-9 bg-background"
                  autoFocus
                />
              </div>
              <Button type="submit" className="shrink-0 font-bold px-3 sm:px-4">
                <span className="hidden sm:inline">Buscar Escáner</span>
                <span className="sm:hidden">Buscar</span>
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Filtros + Controles de Vista */}
        <div className="space-y-3">
          {/* Fila 1: Filtros */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              placeholder="🔍 Buscar por código, serie, RMA, marca, modelo..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
            <Select value={typeFilter} onValueChange={handleTypeChange}>
              <SelectTrigger>
                <SelectValue placeholder="Tipo de Producto" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los Tipos</SelectItem>
                <SelectItem value="laptop">Laptop</SelectItem>
                <SelectItem value="tablet">Tablet</SelectItem>
                <SelectItem value="phone">Celular</SelectItem>
                <SelectItem value="monitor">Monitor</SelectItem>
                <SelectItem value="charger">Cargador</SelectItem>
                <SelectItem value="accessory">Accesorio</SelectItem>
                <SelectItem value="other">Otro</SelectItem>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={handleStatusChange}>
              <SelectTrigger>
                <SelectValue placeholder="Estado de Unidad" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los Estados</SelectItem>
                <SelectItem value="in_diagnosis">En Diagnóstico</SelectItem>
                <SelectItem value="in_repair">En Taller</SelectItem>
                <SelectItem value="available">Disponible</SelectItem>
                <SelectItem value="reserved">Reservada / Seña</SelectItem>
                <SelectItem value="sold">Vendida</SelectItem>
                <SelectItem value="returned">Devuelta (RMA)</SelectItem>
                <SelectItem value="scrapped">Baja / Despiece</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Fila 2: Modo vista + por página + total */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Selector de modo vista */}
            <div className="flex items-center gap-1 bg-muted/50 rounded-xl p-1">
              <button
                onClick={() => { setViewMode("grid"); setPage(1); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === "grid" ? "bg-white shadow text-primary" : "text-muted-foreground hover:text-foreground"}`}
                title="Tarjetas visuales"
              >
                <Grid className="h-3.5 w-3.5" /> Tarjetas
              </button>
              <button
                onClick={() => { setViewMode("table"); setPage(1); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === "table" ? "bg-white shadow text-primary" : "text-muted-foreground hover:text-foreground"}`}
                title="Tabla compacta"
              >
                <List className="h-3.5 w-3.5" /> Tabla
              </button>
              <button
                onClick={() => { setViewMode("grouped"); setPage(1); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === "grouped" ? "bg-white shadow text-primary" : "text-muted-foreground hover:text-foreground"}`}
                title="Agrupado por modelo"
              >
                <Boxes className="h-3.5 w-3.5" /> Agrupado
              </button>
            </div>

            <div className="flex items-center gap-3">
              {/* Por página (solo en grid y tabla) */}
              {viewMode !== "grouped" && (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground font-medium">Por página:</span>
                  <div className="flex gap-1">
                    {[24, 48, 96].map(n => (
                      <button
                        key={n}
                        onClick={() => { setPageSize(n); setPage(1); }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border ${pageSize === n ? "bg-primary text-white border-primary" : "border-muted text-muted-foreground hover:border-primary/50"}`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {/* Total */}
              {!isLoading && (
                <span className="text-xs font-semibold text-muted-foreground bg-muted/50 px-3 py-1.5 rounded-lg">
                  {viewMode === "table" ? `${tableArticles.length} artículos (${unitsData?.total ?? 0} uds.)` : `${unitsData?.total ?? 0} unidades`}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Contenido según modo de vista */}
        {isLoading ? (
          <div className="text-center py-10">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Cargando inventario...</p>
          </div>
        ) : !unitsData?.items || unitsData.items.length === 0 ? (
          <Card className="text-center p-12">
            <CardContent className="space-y-4">
              <HardDrive className="h-12 w-12 text-muted-foreground mx-auto" />
              <h3 className="text-lg font-semibold">No se encontraron unidades</h3>
              <p className="text-sm text-muted-foreground">
                Intenta cambiar los filtros o registra una nueva unidad.
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* ── MODO TABLA (Formato Oficial de Inventario y Stock) ── */}
            {viewMode === "table" && (
              <div className="overflow-x-auto rounded-xl border border-slate-300 shadow-sm bg-white touch-scroll">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-100 border-b border-slate-300">
                    <tr className="text-[11px] font-bold text-slate-800 uppercase tracking-wider select-none">
                      <th className="text-left px-3 py-3 border-r border-slate-200">DESCRIPCION</th>
                      <th className="text-center px-2 py-3 border-r border-slate-200">COD.</th>
                      <th className="text-left px-2 py-3 border-r border-slate-200">BARCODE</th>
                      <th className="text-left px-2 py-3 border-r border-slate-200">MODELO</th>
                      <th className="text-left px-2 py-3 border-r border-slate-200">COD. PROV.</th>
                      <th className="text-left px-2 py-3 border-r border-slate-200">MARCA</th>
                      <th className="text-center px-2 py-3 border-r border-slate-200">UNIDAD</th>
                      <th className="text-center px-3 py-3 bg-red-100/90 text-red-900 border-r border-slate-300">CANT.</th>
                      <th className="text-right px-2 py-3 border-r border-slate-200">POR MAYOR</th>
                      <th className="text-right px-2 py-3 border-r border-slate-200">PUBLICO</th>
                      <th className="text-right px-2 py-3 border-r border-slate-200 bg-amber-50 text-amber-900">P. COMPRA</th>
                      <th className="text-left px-2 py-3 border-r border-slate-200">Ubi.</th>
                      <th className="text-left px-3 py-3 border-r border-slate-200">PROVEEDOR HABITUAL</th>
                      <th className="text-right px-2 py-3">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-amber-50/10">
                    {tableArticles.slice((page - 1) * pageSize, page * pageSize).map((item: any) => {
                      const isExpanded = expandedArticleKey === item.key;
                      return (
                        <React.Fragment key={item.key}>
                          <tr
                            className="hover:bg-amber-50/70 transition-colors cursor-pointer group"
                            onClick={() => setExpandedArticleKey(isExpanded ? null : item.key)}
                          >
                            <td className="px-3 py-2.5 font-bold text-slate-900 border-r border-slate-200">
                              <div className="flex items-center gap-1.5">
                                <span className="uppercase">{item.description}</span>
                                {item.units.length > 1 && (
                                  <Badge variant="outline" className="text-[9px] px-1 py-0 bg-blue-50 text-blue-700 border-blue-200 shrink-0">
                                    {item.units.length} series
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2.5 text-center font-mono font-bold text-slate-700 border-r border-slate-200">
                              {item.displayCode}
                            </td>
                            <td className="px-2 py-2.5 font-mono text-slate-800 font-bold border-r border-slate-200">
                              {item.barcode !== "-" ? item.barcode : ""}
                            </td>
                            <td className="px-2 py-2.5 text-slate-700 uppercase border-r border-slate-200">
                              {item.model !== "-" ? item.model : ""}
                            </td>
                            <td className="px-2 py-2.5 text-slate-600 font-mono border-r border-slate-200">
                              {item.supplierCode !== "-" ? item.supplierCode : ""}
                            </td>
                            <td className="px-2 py-2.5 text-slate-700 uppercase font-medium border-r border-slate-200">
                              {item.brand !== "SIN MARCA" ? item.brand : ""}
                            </td>
                            <td className="px-2 py-2.5 text-center text-slate-600 uppercase font-bold border-r border-slate-200">
                              {item.unitMeasure}
                            </td>
                            <td className="px-3 py-2.5 text-center font-black bg-red-100/80 text-red-900 border-r border-slate-300 text-sm">
                              {item.quantity}
                            </td>
                            <td className="px-2 py-2.5 text-right font-medium text-slate-700 border-r border-slate-200">
                              {item.wholesalePrice ? (item.wholesalePrice / 100).toFixed(0) : "0"}
                            </td>
                            <td className="px-2 py-2.5 text-right font-bold text-slate-900 border-r border-slate-200">
                              {item.salePrice ? (item.salePrice / 100).toFixed(item.salePrice % 100 === 0 ? 0 : 2) : "0"}
                            </td>
                            <td className="px-2 py-2.5 text-right font-medium text-amber-800 bg-amber-50/50 border-r border-slate-200">
                              <div>
                                {item.purchasePrice ? (item.purchasePrice / 100).toFixed(item.purchasePrice % 100 === 0 ? 0 : 2) : "0"}
                              </div>
                              {user?.role !== "technician" && user?.role !== "seller" && (() => {
                                const origLabel = formatOriginalCurrencyLabel(item.firstUnit?.specs?.currencyInfo);
                                const repInfo = computeReplacementCostCents(item.firstUnit?.specs, currentRates);
                                const hist = Number(item.purchasePrice || 0);
                                const rose = repInfo && hist > 0 && repInfo.replacementCents > hist * 1.05;
                                const dropped = repInfo && hist > 0 && repInfo.replacementCents < hist * 0.92;
                                return (
                                  <>
                                    {origLabel && (
                                      <div className="text-[10px] text-slate-500 font-normal whitespace-nowrap">
                                        ({origLabel})
                                      </div>
                                    )}
                                    {rose && (
                                      <div className="text-[10px] font-bold text-rose-700 whitespace-nowrap" title="El tipo de cambio actual encareció la reposición de este equipo">
                                        ↑ Rep: Bs. {(repInfo.replacementCents / 100).toFixed(0)}
                                      </div>
                                    )}
                                    {dropped && (
                                      <div className="text-[10px] font-bold text-blue-700 whitespace-nowrap" title="Comprado en pico cambiario; reposición actual más barata">
                                        ↓ Hoy: Bs. {(repInfo.replacementCents / 100).toFixed(0)}
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </td>
                            <td className="px-2 py-2.5 text-slate-700 font-medium border-r border-slate-200">
                              {item.locationName}
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 uppercase font-medium border-r border-slate-200">
                              {item.supplierName !== "SIN NOMBRE" ? item.supplierName : "SIN NOMBRE"}
                            </td>
                            <td className="px-2 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="flex justify-end gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 w-7 p-0 text-purple-700 hover:bg-purple-50"
                                  title="Imprimir Ficha de Exhibición (Vitrina)"
                                  onClick={() => {
                                    setDisplayCardsUnitId(item.firstUnit.id);
                                    setDisplayCardsUnit(item.firstUnit);
                                    setIsDisplayCardsOpen(true);
                                  }}
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                </Button>

                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-slate-600 hover:bg-slate-100" title="Ver Kardex / Historial" onClick={() => { setKardexUnitId(item.firstUnit.id); setIsKardexOpen(true); }}>
                                  <BookOpen className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-blue-700 hover:bg-blue-50" title="Editar" onClick={() => handleOpenEdit(item.firstUnit, item.quantity)}>
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>

                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 w-7 p-0 text-red-600 hover:bg-red-50"
                                  title="Eliminar unidades"
                                  onClick={() => handleOpenDeleteArticle(item)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>

                          {/* Fila expandible con las unidades / series individuales si tiene varias */}
                          {isExpanded && item.units.length > 0 && (
                            <tr className="bg-slate-50 border-b border-slate-200" onClick={(e) => e.stopPropagation()}>
                              <td colSpan={14} className="p-3">
                                <div className="bg-white rounded-lg border p-3 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                                    <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                                      <Layers className="h-4 w-4 text-blue-600" />
                                      Detalle de Unidades / Series Registradas ({item.units.length}):
                                    </div>
                                    <div className="flex items-center gap-2 text-xs">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-xs px-2"
                                        onClick={() => selectAllExpanded(item.key, item.units)}
                                      >
                                        Marcar todos ({item.units.length})
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-xs px-2"
                                        onClick={() => deselectAllExpanded(item.key)}
                                      >
                                        Desmarcar
                                      </Button>
                                      {(expandedSelectedIds[item.key] || []).length > 0 && (
                                        <Button
                                          size="sm"
                                          variant="destructive"
                                          className="h-7 text-xs px-2.5 gap-1 font-bold"
                                          onClick={() => handleDeleteSelectedFromExpanded(item.key)}
                                          disabled={deleteBatchMutation.isPending}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                          Eliminar seleccionadas ({(expandedSelectedIds[item.key] || []).length})
                                        </Button>
                                      )}
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                    {item.units.map((u: any) => {
                                      const isChecked = (expandedSelectedIds[item.key] || []).includes(u.id);
                                      return (
                                        <div
                                          key={u.id}
                                          className={`flex items-center justify-between p-2 rounded border transition-colors text-xs ${
                                            isChecked ? "bg-red-50/60 border-red-300" : "bg-slate-50/50 border-slate-200"
                                          }`}
                                        >
                                          <div className="flex items-center gap-2">
                                            <Checkbox
                                              checked={isChecked}
                                              onCheckedChange={() => toggleExpandedUnit(item.key, u.id)}
                                            />
                                            <div>
                                              <span className="font-mono font-bold text-blue-700 mr-1.5">{u.code}</span>
                                              {u.serialNumber && <span className="text-slate-500 font-mono text-[10px]">S/N: {u.serialNumber}</span>}
                                              {u.rmaNumber && <span className="text-emerald-600 font-mono text-[10px] ml-1 font-bold">RMA: {u.rmaNumber}</span>}
                                            </div>
                                          </div>
                                          <div className="flex items-center gap-1">
                                            <UnitStatusSelect currentStatus={u.status} onStatusChange={(s) => handleStatusChangeRequest(u, s)} />
                                            <button className="text-slate-400 hover:text-slate-700 p-1" onClick={() => { setKardexUnitId(u.id); setIsKardexOpen(true); }} title="Kardex">
                                              <BookOpen className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* ── MODO AGRUPADO ──────────────────────────────────────────── */}
            {viewMode === "grouped" && (() => {
              // Agrupar por tipo + marca + modelo
              const groups = new Map<string, { brand: string; model: string; type: string; units: any[]; available: number; reserved: number; inRepair: number; inDiagnosis: number; sold: number; scrapped: number }>();
              for (const unit of (unitsData.items as any[])) {
                const key = `${unit.type}___${(unit.brand||"").toLowerCase()}___${(unit.model||"").toLowerCase()}`;
                if (!groups.has(key)) groups.set(key, { brand: unit.brand, model: unit.model, type: unit.type, units: [], available: 0, reserved: 0, inRepair: 0, inDiagnosis: 0, sold: 0, scrapped: 0 });
                const g = groups.get(key)!;
                g.units.push(unit);
                if (unit.status === "available") g.available++;
                else if (unit.status === "reserved") g.reserved++;
                else if (unit.status === "in_repair") g.inRepair++;
                else if (unit.status === "in_diagnosis") g.inDiagnosis++;
                else if (unit.status === "sold") g.sold++;
                else if (unit.status === "scrapped") g.scrapped++;
              }
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {Array.from(groups.values()).map((g, i) => {
                    const photo = g.units.find((u: any) => u.photos)?.photos;
                    const photoUrl = photo ? (() => { try { const p = typeof photo === "string" ? JSON.parse(photo) : photo; return Array.isArray(p) ? p[0] : null; } catch { return null; } })() : null;
                    const firstUnit = g.units[0];
                    return (
                      <Card key={i} className="hover:shadow-md transition-shadow overflow-hidden">
                        <div className="flex">
                          {photoUrl && <img src={photoUrl} alt={`${g.brand} ${g.model}`} className="w-20 h-20 object-cover shrink-0 rounded-l-lg" />}
                          <div className="p-3 flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-1">
                              <div className="min-w-0">
                                <p className="font-black text-sm text-slate-800 truncate">{g.brand} {g.model}</p>
                                <p className="text-[10px] text-slate-400 capitalize">{TYPE_LABEL[g.type] || g.type} · {g.units.length} unidades</p>
                              </div>
                              {g.available > 0 && <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 font-black text-xs shrink-0">{g.available} disp.</Badge>}
                            </div>
                            <div className="flex gap-1.5 mt-2 flex-wrap">
                              {g.available > 0 && <span className="text-[10px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-bold">{g.available} disponibles</span>}
                              {g.reserved > 0 && <span className="text-[10px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-bold">{g.reserved} reservadas</span>}
                              {g.inRepair > 0 && <span className="text-[10px] bg-red-50 text-red-700 px-1.5 py-0.5 rounded font-bold">{g.inRepair} en taller</span>}
                              {g.inDiagnosis > 0 && <span className="text-[10px] bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded font-bold">{g.inDiagnosis} diagnóstico</span>}
                              {g.sold > 0 && <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-bold">{g.sold} vendidas</span>}
                              {g.scrapped > 0 && <span className="text-[10px] bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded font-bold">{g.scrapped} baja/despiece</span>}
                            </div>
                            {firstUnit?.salePrice > 0 && (
                              <p className="text-sm font-black text-primary mt-1">Bs. {(firstUnit.salePrice/100).toFixed(2)}</p>
                            )}
                          </div>
                        </div>
                        {/* Lista de unidades individuales del grupo */}
                        <div className="border-t border-slate-50 px-3 pb-2">
                          <div className="max-h-28 overflow-y-auto space-y-1 mt-2">
                            {g.units.map((unit: any) => {
                              const cfg = STATUS_CONFIG[unit.status] || STATUS_CONFIG.in_diagnosis;
                              return (
                                <div key={unit.id} className="flex items-center justify-between text-xs py-0.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-mono text-slate-600 shrink-0">{unit.code}</span>
                                    {unit.rmaNumber && <span className="font-mono text-[9px] text-emerald-600 font-black shrink-0">{unit.rmaNumber}</span>}
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <Badge variant="outline" className={`text-[9px] ${cfg.bg} ${cfg.color} px-1 py-0`}>{cfg.label}</Badge>
                                    <button className="text-slate-400 hover:text-slate-700 p-0.5" onClick={() => { setKardexUnitId(unit.id); setIsKardexOpen(true); }}>
                                      <BookOpen className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              );
            })()}

            {/* ── MODO TARJETAS (GRID) ───────────────────────────────────── */}
            {viewMode === "grid" && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {(unitsData.items as any[]).slice((page - 1) * pageSize, page * pageSize).map((unit: any) => {
                  const specs = unit.specs || {};

              return (
                <Card key={unit.id} className="hover:shadow-md transition-shadow flex flex-col justify-between">
                  <div>
                    <CardHeader className="flex flex-row items-start justify-between pb-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap mb-1">
                          <Badge variant="outline" className="font-mono text-xs">
                            {unit.code}
                          </Badge>
                          {(() => {
                            const gradeInfo = resolveUnitGrade({ specs, condition: unit.condition });
                            const gradeStyle =
                              gradeInfo.grade === "A"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : gradeInfo.grade === "B"
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : "bg-amber-50 text-amber-800 border-amber-200";
                            return (
                              <Badge variant="outline" className={`text-[10px] font-bold ${gradeStyle}`}>
                                Grado {gradeInfo.grade}
                              </Badge>
                            );
                          })()}
                          {specs.isHarvestedPart && (
                            <Badge variant="outline" className="text-[10px] font-bold bg-amber-50 text-amber-800 border-amber-200">
                              Despiece de {specs.donorUnitCode || "equipo"}
                            </Badge>
                          )}
                        </div>
                        {/* RMA permanente del equipo */}
                        {unit.rmaNumber && (
                          <div className="flex items-center gap-1 mb-1">
                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">RMA:</span>
                            <span className="text-[10px] font-mono font-black text-emerald-600">{unit.rmaNumber}</span>
                          </div>
                        )}
                        <CardTitle className="text-base font-bold truncate">
                          {unit.brand} {unit.model}
                        </CardTitle>
                      </div>
                      {/* Interactive Status Selector */}
                      <UnitStatusSelect
                        currentStatus={unit.status}
                        onStatusChange={(newStatus) => handleStatusChangeRequest(unit, newStatus)}
                      />
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      {unit.type === "laptop" ? (
                        <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground bg-muted/40 p-2 rounded">
                          {specs.cpu && (
                            <div className="flex items-center gap-1">
                              <Cpu className="h-3 w-3" /> {specs.cpu}
                            </div>
                          )}
                          {(specs.ram || specs.storage) && (
                            <div className="flex items-center gap-1">
                              <HardDrive className="h-3 w-3" />
                              {specs.ram ? `RAM ${specs.ram}` : ""}
                              {specs.ram && specs.storage ? " | " : ""}
                              {specs.storage ? `${specs.storage}` : ""}
                            </div>
                          )}
                          <div className="flex items-center gap-1">
                            <Activity className="h-3 w-3" /> Estado: {unit.condition ? `${unit.condition}/10` : "N/D"}
                          </div>
                          <div className="flex items-center gap-1">
                            <Battery className="h-3 w-3" /> Bat: {formatBatteryHealth(unit.batteryHealth)}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground bg-muted/40 p-2 rounded">
                          Prueba funcional: {unit.functionalTestPassed ? "PASADA" : "PENDIENTE"}
                        </div>
                      )}

                      <div className="flex justify-between items-center pt-1 border-t">
                        <span className="text-xs text-muted-foreground">Precio Venta:</span>
                        <span className="text-lg font-bold text-primary">
                          {unit.salePrice ? `Bs. ${(unit.salePrice / 100).toFixed(2)}` : "Sin precio"}
                        </span>
                      </div>

                      {user?.role !== "technician" && user?.role !== "seller" && (() => {
                        const origLabel = formatOriginalCurrencyLabel(specs?.currencyInfo);
                        const repInfo = computeReplacementCostCents(specs, currentRates);
                        const hist = Number(unit.purchasePrice || 0);
                        const rose = repInfo && hist > 0 && repInfo.replacementCents > hist * 1.05;
                        const dropped = repInfo && hist > 0 && repInfo.replacementCents < hist * 0.92;
                        if (!origLabel && !rose && !dropped) return null;
                        return (
                          <div className="text-[11px] bg-slate-50 rounded px-2 py-1 border border-slate-200 space-y-0.5">
                            {origLabel && (
                              <div className="text-slate-600">Origen: <strong>{origLabel}</strong></div>
                            )}
                            {rose && (
                              <div className="text-rose-700 font-bold">
                                ⚠️ Reposición hoy: Bs. {(repInfo.replacementCents / 100).toFixed(2)}
                              </div>
                            )}
                            {dropped && (
                              <div className="text-blue-700 font-bold">
                                📉 Pico cambiario (hoy Bs. {(repInfo.replacementCents / 100).toFixed(2)})
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {unit.tiktokUrl && (
                        <div className="pt-1">
                          <a
                            href={unit.tiktokUrl.startsWith("http") ? unit.tiktokUrl : `https://${unit.tiktokUrl}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-center gap-1.5 w-full py-1 px-2.5 rounded-lg bg-slate-900 hover:bg-black text-white text-[11px] font-bold transition-all shadow-sm group"
                            title="Abrir video demostrativo en TikTok"
                          >
                            <span className="text-pink-400">🎵</span> Ver en TikTok
                            <ExternalLink className="h-3 w-3 text-pink-400 group-hover:translate-x-0.5 transition-transform" />
                          </a>
                        </div>
                      )}
                    </CardContent>
                  </div>

                  <div className="p-4 pt-0 space-y-2">
                    <div className="flex gap-2 pt-2 flex-wrap">
                      {/* Kardex — historia completa del equipo */}
                      <Button
                        size="sm"
                        className="flex-1 bg-slate-900 hover:bg-slate-800 text-white gap-1.5"
                        onClick={() => { setKardexUnitId(unit.id); setIsKardexOpen(true); }}
                      >
                        <BookOpen className="h-3.5 w-3.5" /> Kardex
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 border-blue-300 text-blue-700 hover:bg-blue-50 gap-1"
                        onClick={() => handleOpenEdit(unit)}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Editar
                      </Button>
                    </div>

                    {unit.status === "in_repair" && (
                      <Button
                        size="sm"
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 h-8 shadow-sm"
                        onClick={() => handleOpenCompleteRepair(unit)}
                      >
                        <CheckCircle className="h-4 w-4" /> ✅ Marcar como Ya Reparada (Para Venta)
                      </Button>
                    )}

                    {/* Ficha Comercial de Venta */}
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full text-xs font-bold text-slate-700 hover:text-blue-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/60 gap-1.5 h-8"
                      onClick={() => {
                        setCommercialSheetUnitId(unit.id);
                        setIsCommercialSheetOpen(true);
                      }}
                    >
                      <FileText className="h-3.5 w-3.5 text-blue-600" />
                      Ficha Comercial
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
            )}

            {/* ── BARRA DE PAGINACIÓN (grid y tabla) ───────────────────────── */}
            {viewMode !== "grouped" && (() => {
              const currentListLength = viewMode === "table" ? tableArticles.length : (unitsData?.items?.length ?? 0);
              const total = viewMode === "table" ? tableArticles.length : (unitsData?.total ?? 0);
              const totalPages = Math.max(1, Math.ceil(total / pageSize));
              if (totalPages <= 1 && total <= pageSize) return null;
              return (
                <div className="flex items-center justify-center gap-2 py-2">
                  <button
                    onClick={() => setPage(1)}
                    disabled={page <= 1}
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                    title="Primera página"
                  >
                    <ChevronsLeft className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                    title="Página anterior"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>

                  {/* Páginas numéricas */}
                  <div className="flex gap-1">
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                      let p: number;
                      if (totalPages <= 5) {
                        p = i + 1;
                      } else if (page <= 3) {
                        p = i + 1;
                      } else if (page >= totalPages - 2) {
                        p = totalPages - 4 + i;
                      } else {
                        p = page - 2 + i;
                      }
                      return (
                        <button
                          key={p}
                          onClick={() => setPage(p)}
                          className={`min-w-[36px] h-9 rounded-lg text-sm font-bold transition-all border ${
                            p === page
                              ? "bg-primary text-white border-primary shadow-sm"
                              : "border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-slate-300"
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages}
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                    title="Página siguiente"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setPage(totalPages)}
                    disabled={page >= totalPages}
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                    title="Última página"
                  >
                    <ChevronsRight className="h-4 w-4" />
                  </button>

                  <span className="text-xs font-semibold text-muted-foreground ml-2">
                    Página <strong>{page}</strong> de <strong>{totalPages}</strong>
                    <span className="text-slate-400 ml-1">({total} {viewMode === "table" ? "artículos" : "unidades"})</span>
                  </span>
                </div>
              );
            })()}
          </>
        )}

        {/* Modal: Kardex completo de la unidad */}
        <UnitKardex
          unitId={kardexUnitId}
          open={isKardexOpen}
          onOpenChange={(open) => { setIsKardexOpen(open); if (!open) setKardexUnitId(null); }}
        />

        {/* Modal: Fichas de Exhibición / Vitrina (80x70mm y Carta 8 por hoja) */}
        <DisplayCardsModal
          open={isDisplayCardsOpen}
          onOpenChange={(open) => {
            setIsDisplayCardsOpen(open);
            if (!open) {
              setDisplayCardsUnitId(null);
              setDisplayCardsUnit(null);
            }
          }}
          units={displayCardsUnit ? [displayCardsUnit] : undefined}
          preselectedUnitId={displayCardsUnitId}
        />



        {/* Modal: Catálogo Comercial General (3 productos por hoja A4) */}
        <CommercialCatalogModal
          open={isCommercialCatalogOpen}
          onOpenChange={setIsCommercialCatalogOpen}
          initialTypeFilter={typeFilter}
        />

        {/* Modal: Ficha Comercial Individual de Producto */}
        <CommercialSheetModal
          unitId={commercialSheetUnitId}
          open={isCommercialSheetOpen}
          onOpenChange={setIsCommercialSheetOpen}
        />

        {/* Modal: Orden de Trabajo PDF / WhatsApp — generado al ingresar a taller */}
        <WorkOrderModal
          open={workOrderModalOpen}
          onOpenChange={setWorkOrderModalOpen}
          repairId={workOrderRepairId || undefined}
          unitId={workOrderUnitId || undefined}
        />

        {/* Modal: Control de Calidad y Finalizar Reparación */}
        <WorkshopCompleteDialog
          open={isCompleteRepairOpen}
          onOpenChange={setIsCompleteRepairOpen}
          repair={activeRepairForUnit}
          unitFallback={completingUnit}
          onConfirm={handleConfirmCompleteRepair}
          isPending={completeRepairViaOtMutation.isPending || updateUnitMutation.isPending || changeStatusMutation.isPending}
        />

        {/* Modal: Baja / Despiece de Equipo */}
        <Dialog open={isScrapModalOpen} onOpenChange={setIsScrapModalOpen}>
          <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-rose-700 font-bold">
                <Trash2 className="h-5 w-5 text-rose-600" />
                Dar de Baja / Despiece para Repuestos
              </DialogTitle>
            </DialogHeader>

            {scrapUnit && (
              <div className="space-y-4 py-2 text-sm">
                <div className="bg-rose-50 rounded-xl p-3 border border-rose-200">
                  <div className="font-mono text-xs font-bold text-rose-800">{scrapUnit.code}</div>
                  <div className="font-bold text-slate-900 text-base mt-0.5">
                    {scrapUnit.brand} {scrapUnit.model}
                  </div>
                  <p className="text-xs text-rose-700 mt-1">
                    El equipo cambiará a <strong>Baja / Despiece</strong> y saldrá del inventario vendible. Si tiene una orden abierta en taller, se cerrará automáticamente.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Motivo de la Baja / Daño Irreparable *:
                  </label>
                  <Textarea
                    value={scrapReason}
                    onChange={(e) => setScrapReason(e.target.value)}
                    placeholder="Ej. Placa madre dañada sin repuesto, carcasa quebrada, destinado a repuestos..."
                    rows={2}
                  />
                </div>

                <HarvestedPartsEditor
                  parts={scrapParts}
                  onChange={setScrapParts}
                  canEditValues={user?.role !== "technician"}
                />
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setIsScrapModalOpen(false)}>
                Cancelar
              </Button>
              <Button
                onClick={handleConfirmScrap}
                disabled={changeStatusMutation.isPending}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold gap-2"
              >
                <Trash2 className="h-4 w-4" />
                {changeStatusMutation.isPending ? "Procesando..." : "Confirmar Baja / Despiece"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal: Formulario de Traspaso a Taller */}
        <Dialog open={isWorkshopModalOpen} onOpenChange={setIsWorkshopModalOpen}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-red-600 text-lg font-bold">
                <Wrench className="h-5 w-5 text-red-600" />
                Formulario de Ingreso y Traspaso a Taller Técnico
              </DialogTitle>
            </DialogHeader>

            {workshopUnit && (
              <div className="space-y-4 py-2 text-sm">
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 flex items-center justify-between">
                  <div>
                    <span className="font-mono text-xs font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                      {workshopUnit.code}
                    </span>
                    <div className="font-bold text-slate-900 text-base mt-1">
                      {workshopUnit.brand} {workshopUnit.model}
                    </div>
                  </div>
                  <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
                    Ingreso a Reparación
                  </Badge>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Motivo de Ingreso / Falla Reportada *:
                  </label>
                  <Textarea
                    value={workshopReason}
                    onChange={(e) => setWorkshopReason(e.target.value)}
                    placeholder="Ej. La pantalla parpadea, teclado no responde tecla ENTER, requiere cambio de pasta térmica..."
                    rows={3}
                    className="bg-white"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Técnico Receptor / Asignado:
                  </label>
                  <Input
                    value={workshopTechnician}
                    onChange={(e) => setWorkshopTechnician(e.target.value)}
                    placeholder="Nombre del técnico responsable..."
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Accesorios Recibidos junto al equipo:
                  </label>
                  <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="u-acc-charger"
                        checked={workshopAccessories.charger}
                        onCheckedChange={(c) => setWorkshopAccessories({ ...workshopAccessories, charger: !!c })}
                      />
                      <label htmlFor="u-acc-charger" className="text-xs cursor-pointer">Cargador original</label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="u-acc-bag"
                        checked={workshopAccessories.bag}
                        onCheckedChange={(c) => setWorkshopAccessories({ ...workshopAccessories, bag: !!c })}
                      />
                      <label htmlFor="u-acc-bag" className="text-xs cursor-pointer">Funda / Bolso</label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="u-acc-mouse"
                        checked={workshopAccessories.mouse}
                        onCheckedChange={(c) => setWorkshopAccessories({ ...workshopAccessories, mouse: !!c })}
                      />
                      <label htmlFor="u-acc-mouse" className="text-xs cursor-pointer">Mouse / Periférico</label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="u-acc-box"
                        checked={workshopAccessories.box}
                        onCheckedChange={(c) => setWorkshopAccessories({ ...workshopAccessories, box: !!c })}
                      />
                      <label htmlFor="u-acc-box" className="text-xs cursor-pointer">Caja original</label>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Observaciones Adicionales / Detalles estéticos:
                  </label>
                  <Input
                    value={workshopNotes}
                    onChange={(e) => setWorkshopNotes(e.target.value)}
                    placeholder="Ej. Tapa con rayones leves, faltan 2 tornillos carcasa..."
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setIsWorkshopModalOpen(false)}>
                Cancelar
              </Button>
              <Button onClick={handleApproveWorkshopTransfer} className="bg-red-600 hover:bg-red-700 text-white gap-2 font-bold">
                <Printer className="h-4 w-4" />
                Aprobar Traspaso e Imprimir Hoja de Ingreso
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ══════════ MODAL: EDITAR UNIDAD ══════════ */}
        <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
          <DialogContent
            className="w-[98vw] md:w-full max-h-[88vh] overflow-y-auto p-0 rounded-3xl border border-slate-200/80 shadow-2xl bg-white"
            style={{ "--dialog-max-width": "min(1440px, 96vw)" } as React.CSSProperties}
          >
            {/* Header */}
            <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100 shadow-sm">
                  <Pencil className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-black text-slate-900">Editar Unidad e Inventario</h2>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-blue-100/70 text-blue-800 border border-blue-200">
                      {editUnit?.code}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Modifica detalles técnicos, precios, fotografías y gestiona stock con impacto en caja
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {editUnit && (
                  <Badge variant="outline" className="hidden sm:inline-flex capitalize font-bold text-[11px] px-2.5 py-1 bg-slate-50">
                    {TYPE_ICON[editUnit.type] || <Package className="h-3.5 w-3.5" />}
                    <span className="ml-1.5">{TYPE_LABEL[editUnit.type] || editUnit.type}</span>
                  </Badge>
                )}
              </div>
            </div>

            {editUnit && (
              <div className="p-5 md:p-6 text-sm">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {/* ══ COLUMNA IZQUIERDA ══ */}
                  <div className="space-y-4">

                <div className="bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80 space-y-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
                    <Laptop className="h-4 w-4 text-blue-600" />
                    Información Básica del Producto
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">Marca *</label>
                      <Input
                        value={editBrand}
                        onChange={(e) => setEditBrand(e.target.value)}
                        placeholder="Lenovo, Dell, HP, Apple..."
                        className="bg-white rounded-xl border-slate-200 font-medium"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">Modelo *</label>
                      <Input
                        value={editModel}
                        onChange={(e) => setEditModel(e.target.value)}
                        placeholder="ThinkPad T490, Latitude 5420..."
                        className="bg-white rounded-xl border-slate-200 font-medium"
                      />
                    </div>
                  </div>
                </div>

                {/* ─── 2. Especificaciones Técnicas (Specs) ─── */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                      <Cpu className="h-4 w-4 text-indigo-600" />
                      Especificaciones Técnicas
                      <span className="text-slate-400 font-normal">({editSpecs.length})</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1 text-xs font-bold text-indigo-700 border-indigo-200 hover:bg-indigo-50 rounded-xl"
                      onClick={() => setEditSpecs([...editSpecs, { key: "", value: "" }])}
                    >
                      <Plus className="h-3.5 w-3.5" /> Agregar Atributo
                    </Button>
                  </div>

                  {editSpecs.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-400 border border-dashed rounded-xl bg-slate-50/50">
                      Sin especificaciones adicionales. Haz clic en "Agregar Atributo" (ej. CPU, RAM, Almacenamiento).
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                      {editSpecs.map((spec, idx) => (
                        <div key={idx} className="flex gap-2 items-center bg-slate-50 p-1.5 rounded-xl border border-slate-200">
                          <Input
                            placeholder="Atributo (ej. cpu, ram)"
                            value={spec.key}
                            onChange={(e) => {
                              const updated = [...editSpecs];
                              updated[idx].key = e.target.value;
                              setEditSpecs(updated);
                            }}
                            className="w-28 sm:w-32 shrink-0 h-8 text-xs font-bold uppercase tracking-wider bg-white rounded-lg border-slate-200"
                          />
                          <Input
                            placeholder="Valor (ej. Core i7 16GB)"
                            value={spec.value}
                            onChange={(e) => {
                              const updated = [...editSpecs];
                              updated[idx].value = e.target.value;
                              setEditSpecs(updated);
                            }}
                            className="flex-1 h-8 text-xs bg-white rounded-lg border-slate-200 font-medium"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg shrink-0"
                            onClick={() => setEditSpecs(editSpecs.filter((_, i) => i !== idx))}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* ─── 3. Condición Estética y Batería ─── */}
                {TYPES_WITH_BATTERY.has(editUnit.type as any) && (
                  <div className="bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
                      <Battery className="h-4 w-4 text-emerald-600" />
                      Estado Estético y Batería
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs font-bold text-slate-700 block mb-1">Estado Estético (1 al 10):</label>
                        <Select value={editCondition} onValueChange={setEditCondition}>
                          <SelectTrigger className="bg-white rounded-xl border-slate-200 h-9 font-bold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                              <SelectItem key={n} value={String(n)}>
                                <span className="font-black">{n}/10</span>{" "}
                                <span className="text-slate-500 font-normal">
                                  {n >= 8 ? "(Excelente / Como nuevo)" : n >= 6 ? "(Buen estado / Aceptable)" : "(Con detalles estéticos)"}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label className="text-xs font-bold text-slate-700 block mb-1">Salud de Batería:</label>
                        <Select value={editBatteryHealth} onValueChange={(v) => setEditBatteryHealth(v)}>
                          <SelectTrigger className="bg-white rounded-xl border-slate-200 h-9 font-bold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="100">🔋 100% (Nueva / Óptima)</SelectItem>
                            <SelectItem value="90">🔋 90% - 99% (Muy Buena)</SelectItem>
                            <SelectItem value="80">🔋 80% - 89% (Buena)</SelectItem>
                            <SelectItem value="70">🪫 70% - 79% (Regular)</SelectItem>
                            <SelectItem value="60">🪫 60% - 69% (Desgaste)</SelectItem>
                            <SelectItem value="50">🪫 50% o menos</SelectItem>
                            <SelectItem value="plugged_only">🔌 Solo funciona conectada</SelectItem>
                            <SelectItem value="n_a">N/A (Sin Batería / Fija)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>
                )}

                {/* ─── 4. Checklist de Daños / Observaciones ─── */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                    <Shield className="h-4 w-4 text-amber-600" />
                    Checklist de Daños / Observaciones Estéticas
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {Object.entries(CHECKLIST_BY_TYPE[editUnit.type] || CHECKLIST_BY_TYPE.laptop).map(([key, label]) => {
                      const isChecked = !!editDamageChecklist[key];
                      return (
                        <label
                          key={key}
                          htmlFor={`edit-check-${key}`}
                          className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                            isChecked
                              ? "bg-amber-50/80 border-amber-300 text-amber-950 font-bold"
                              : "bg-slate-50/50 border-slate-200 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <Checkbox
                            id={`edit-check-${key}`}
                            checked={isChecked}
                            onCheckedChange={(c) => setEditDamageChecklist({ ...editDamageChecklist, [key]: !!c })}
                            className="rounded"
                          />
                          <span className="text-xs truncate">{label}</span>
                        </label>
                      );
                    })}
                  </div>
                  <Textarea
                    placeholder="Notas o detalles adicionales sobre el estado físico y estético del equipo..."
                    value={editDamageNotes}
                    onChange={(e) => setEditDamageNotes(e.target.value)}
                    rows={2}
                    className="rounded-xl border-slate-200 text-xs bg-slate-50/40 focus:bg-white"
                  />
                  </div>
                </div>

                  {/* ══ COLUMNA DERECHA ══ */}
                  <div className="space-y-4">

                {/* ─── 5. Precios y Margen de Ganancia ─── */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                      <DollarSign className="h-4 w-4 text-emerald-600" />
                      Precios de Compra y Venta (Bs)
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 transition-colors">
                      <Checkbox
                        checked={updateAllMatchingUnits}
                        onCheckedChange={(c) => setUpdateAllMatchingUnits(!!c)}
                        className="rounded"
                      />
                      <span className="font-semibold text-slate-700">
                        Actualizar precios en las {editCurrentStock} unidades de este modelo
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {/* Precio Compra */}
                    <div className="p-3.5 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 space-y-2 flex flex-col justify-between shadow-xs">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-black text-emerald-950 flex items-center gap-1">
                          <span>🛒</span> Compra
                        </span>
                        <Badge variant="outline" className="text-[10px] font-black bg-white text-emerald-800 border-emerald-300 px-2 py-0.5 shrink-0 shadow-xs">
                          Costo
                        </Badge>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-700 pointer-events-none select-none">
                          Bs.
                        </span>
                        <Input
                          type="number"
                          step="0.01"
                          value={editPurchasePrice}
                          onChange={(e) => setEditPurchasePrice(e.target.value)}
                          placeholder="0.00"
                          className="h-10 pl-9 font-black text-emerald-950 bg-white border-emerald-300 rounded-xl text-base text-right pr-3 focus-visible:ring-emerald-400"
                        />
                      </div>
                    </div>

                    {/* Precio Venta */}
                    <div className="p-3.5 rounded-2xl border-2 border-blue-200 bg-blue-50/40 space-y-2 flex flex-col justify-between shadow-xs">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-black text-blue-950 flex items-center gap-1">
                          <span>💰</span> Unitario
                        </span>
                        <Badge variant="outline" className="text-[10px] font-black bg-white text-blue-800 border-blue-300 px-2 py-0.5 shrink-0 shadow-xs">
                          Público
                        </Badge>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-blue-700 pointer-events-none select-none">
                          Bs.
                        </span>
                        <Input
                          type="number"
                          step="0.01"
                          value={editSalePrice}
                          onChange={(e) => setEditSalePrice(e.target.value)}
                          placeholder="0.00"
                          className="h-10 pl-9 font-black text-blue-950 bg-white border-blue-300 rounded-xl text-base text-right pr-3 focus-visible:ring-blue-400"
                        />
                      </div>
                    </div>

                    {/* Precio Descuento */}
                    <div className="p-3.5 rounded-2xl border-2 border-amber-200 bg-amber-50/40 space-y-2 flex flex-col justify-between shadow-xs">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-black text-amber-950 flex items-center gap-1">
                          <span>🏷️</span> Descuento
                        </span>
                        <Badge variant="outline" className="text-[10px] font-black bg-white text-amber-800 border-amber-300 px-2 py-0.5 shrink-0 shadow-xs">
                          Oferta
                        </Badge>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-amber-700 pointer-events-none select-none">
                          Bs.
                        </span>
                        <Input
                          type="number"
                          step="0.01"
                          value={editDiscountPrice}
                          onChange={(e) => setEditDiscountPrice(e.target.value)}
                          placeholder="0.00"
                          className="h-10 pl-9 font-black text-amber-950 bg-white border-amber-300 rounded-xl text-base text-right pr-3 focus-visible:ring-amber-400"
                        />
                      </div>
                    </div>

                    {/* Precio por Mayor */}
                    <div className="p-3.5 rounded-2xl border-2 border-purple-200 bg-purple-50/40 space-y-2 flex flex-col justify-between shadow-xs">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                          <span>📦</span> Por Mayor
                        </span>
                        <Badge variant="outline" className="text-[10px] font-black bg-white text-purple-800 border-purple-300 px-2 py-0.5 shrink-0 shadow-xs">
                          Mayorista
                        </Badge>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-purple-700 pointer-events-none select-none">
                          Bs.
                        </span>
                        <Input
                          type="number"
                          step="0.01"
                          value={editWholesalePrice}
                          onChange={(e) => setEditWholesalePrice(e.target.value)}
                          placeholder="0.00"
                          className="h-10 pl-9 font-black text-purple-950 bg-white border-purple-300 rounded-xl text-base text-right pr-3 focus-visible:ring-purple-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Margen de ganancia calculado */}
                  {editPurchasePrice && editSalePrice && (
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center gap-2 font-bold text-slate-700">
                        <TrendingUp className="h-4 w-4 text-emerald-600" />
                        Margen Bruto Estimado por Unidad:
                      </div>
                      {(() => {
                        const cost = parseFloat(editPurchasePrice) || 0;
                        const price = parseFloat(editSalePrice) || 0;
                        const diff = price - cost;
                        const pct = cost > 0 ? Math.round((diff / cost) * 100) : 0;
                        return (
                          <Badge className={`font-black text-xs px-3 py-1 rounded-xl shadow-xs ${diff >= 0 ? "bg-emerald-600 text-white" : "bg-red-600 text-white"}`}>
                            {diff >= 0 ? "+" : ""}Bs. {diff.toFixed(2)} ({pct}%)
                          </Badge>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* ─── 6. Control de Stock y Compras Adicionales (Caja / Finanzas) ─── */}
                <div className="bg-gradient-to-br from-blue-50/80 via-slate-50 to-indigo-50/60 p-4 sm:p-5 rounded-3xl border-2 border-blue-200/90 shadow-sm space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-black text-blue-950 uppercase tracking-wider">
                        <Boxes className="h-4 w-4 text-blue-600" />
                        Stock & Compras a Caja
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Unidades físicas en inventario y registro de nuevas compras con impacto directo en caja
                      </p>
                    </div>
                    <Badge className="bg-blue-600 text-white font-black text-xs px-3 py-1.5 rounded-xl shadow-sm">
                      📦 Stock Actual: {editCurrentStock} {editCurrentStock === 1 ? "unidad" : "unidades"}
                    </Badge>
                  </div>

                  {/* Panel de ingreso / compra de stock */}
                  <div className="bg-white p-4 sm:p-5 rounded-2xl border border-blue-200/80 shadow-sm space-y-5">
                    {/* Header del bloque */}
                    <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2 text-xs font-black text-blue-900 uppercase tracking-wide">
                        <Plus className="h-4 w-4 text-blue-600" />
                        Ingresar / Comprar Más Unidades (+Stock):
                      </div>
                      {addStockQty > 0 && (
                        <Badge className="bg-emerald-600 text-white font-black text-xs px-3 py-1 rounded-xl shadow-xs animate-pulse">
                          +{addStockQty} a comprar (Total: {editCurrentStock + addStockQty} unidades)
                        </Badge>
                      )}
                    </div>

                    {/* Fila 1: Stepper de cantidad */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-700 block">
                        Cantidad de unidades adicionales a ingresar:
                      </label>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {/* Stepper unificado */}
                        <div className="inline-flex items-center rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-1 shadow-xs">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-10 w-10 p-0 text-slate-700 hover:bg-white hover:text-blue-700 rounded-xl shrink-0"
                            onClick={() => setAddStockQty((prev) => Math.max(0, prev - 1))}
                            disabled={addStockQty <= 0}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <Input
                            type="number"
                            min="0"
                            max="500"
                            value={addStockQty === 0 ? "" : addStockQty}
                            onChange={(e) => setAddStockQty(Math.max(0, parseInt(e.target.value) || 0))}
                            placeholder="0"
                            className="h-10 w-20 border-0 bg-transparent font-black text-center text-xl text-blue-950 focus-visible:ring-0 shadow-none"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-10 w-10 p-0 text-blue-700 hover:bg-white rounded-xl shrink-0"
                            onClick={() => setAddStockQty((prev) => prev + 1)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>

                        {/* Botones de incremento rápido */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[1, 5, 10, 20].map((n) => (
                            <Button
                              key={n}
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-10 px-3 text-xs font-black text-blue-700 border-blue-200 hover:bg-blue-50 hover:border-blue-300 rounded-xl"
                              onClick={() => setAddStockQty((prev) => prev + n)}
                            >
                              +{n}
                            </Button>
                          ))}
                          {addStockQty > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-10 px-3 text-xs font-bold text-red-600 hover:bg-red-50 rounded-xl"
                              onClick={() => setAddStockQty(0)}
                              title="Restablecer a 0"
                            >
                              ✕ Restablecer
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Fila 2: Selector de Forma de Pago con Saldos */}
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between flex-wrap gap-1">
                        <label className="text-xs font-bold text-slate-700">
                          Forma de Pago de la Compra (Caja):
                        </label>
                        <span className="text-[11px] text-slate-400">
                          (El egreso se registrará en esta cuenta de caja)
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {/* Efectivo */}
                        <button
                          type="button"
                          onClick={() => setAddStockPaymentMethod("cash")}
                          className={`flex items-center justify-between p-3 rounded-2xl border-2 transition-all cursor-pointer text-left ${
                            addStockPaymentMethod === "cash"
                              ? "border-emerald-500 bg-emerald-50/70 shadow-sm ring-2 ring-emerald-200/50"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${
                              addStockPaymentMethod === "cash" ? "bg-emerald-600 text-white" : "bg-emerald-100/80 text-emerald-700"
                            }`}>
                              <Wallet className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className={`text-xs font-black uppercase tracking-wider truncate ${
                                addStockPaymentMethod === "cash" ? "text-emerald-950" : "text-slate-800"
                              }`}>
                                Efectivo
                              </p>
                              <p className="text-[10px] font-bold text-slate-500 truncate">
                                Saldo: <span className="text-emerald-700 font-black">{formatCurrency(globalBalances?.cash ?? 0)}</span>
                              </p>
                            </div>
                          </div>
                          <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            addStockPaymentMethod === "cash"
                              ? "border-emerald-600 bg-emerald-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}>
                            {addStockPaymentMethod === "cash" && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </div>
                        </button>

                        {/* QR */}
                        <button
                          type="button"
                          onClick={() => setAddStockPaymentMethod("qr")}
                          className={`flex items-center justify-between p-3 rounded-2xl border-2 transition-all cursor-pointer text-left ${
                            addStockPaymentMethod === "qr"
                              ? "border-blue-500 bg-blue-50/70 shadow-sm ring-2 ring-blue-200/50"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${
                              addStockPaymentMethod === "qr" ? "bg-blue-600 text-white" : "bg-blue-100/80 text-blue-700"
                            }`}>
                              <QrCode className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className={`text-xs font-black uppercase tracking-wider truncate ${
                                addStockPaymentMethod === "qr" ? "text-blue-950" : "text-slate-800"
                              }`}>
                                QR
                              </p>
                              <p className="text-[10px] font-bold text-slate-500 truncate">
                                Saldo: <span className="text-blue-700 font-black">{formatCurrency(globalBalances?.qr ?? 0)}</span>
                              </p>
                            </div>
                          </div>
                          <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            addStockPaymentMethod === "qr"
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}>
                            {addStockPaymentMethod === "qr" && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </div>
                        </button>

                        {/* Banco */}
                        <button
                          type="button"
                          onClick={() => setAddStockPaymentMethod("transfer")}
                          className={`flex items-center justify-between p-3 rounded-2xl border-2 transition-all cursor-pointer text-left ${
                            addStockPaymentMethod === "transfer"
                              ? "border-purple-500 bg-purple-50/70 shadow-sm ring-2 ring-purple-200/50"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${
                              addStockPaymentMethod === "transfer" ? "bg-purple-600 text-white" : "bg-purple-100/80 text-purple-700"
                            }`}>
                              <Landmark className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className={`text-xs font-black uppercase tracking-wider truncate ${
                                addStockPaymentMethod === "transfer" ? "text-purple-950" : "text-slate-800"
                              }`}>
                                Banco
                              </p>
                              <p className="text-[10px] font-bold text-slate-500 truncate">
                                Saldo: <span className="text-purple-700 font-black">{formatCurrency(globalBalances?.transfer ?? 0)}</span>
                              </p>
                            </div>
                          </div>
                          <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            addStockPaymentMethod === "transfer"
                              ? "border-purple-600 bg-purple-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}>
                            {addStockPaymentMethod === "transfer" && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </div>
                        </button>

                        {/* A Crédito (CXP) */}
                        <button
                          type="button"
                          onClick={() => setAddStockPaymentMethod("credit")}
                          className={`flex items-center justify-between p-3 rounded-2xl border-2 transition-all cursor-pointer text-left ${
                            addStockPaymentMethod === "credit"
                              ? "border-amber-500 bg-amber-50/70 shadow-sm ring-2 ring-amber-200/50"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${
                              addStockPaymentMethod === "credit" ? "bg-amber-600 text-white" : "bg-amber-100/80 text-amber-700"
                            }`}>
                              <Clock className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className={`text-xs font-black uppercase tracking-wider truncate ${
                                addStockPaymentMethod === "credit" ? "text-amber-950" : "text-slate-800"
                              }`}>
                                A Crédito
                              </p>
                              <p className="text-[10px] font-bold text-amber-700 truncate">
                                Deuda Proveedor (CXP)
                              </p>
                            </div>
                          </div>
                          <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            addStockPaymentMethod === "credit"
                              ? "border-amber-600 bg-amber-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}>
                            {addStockPaymentMethod === "credit" && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </div>
                        </button>
                      </div>

                      {/* Alerta de saldo insuficiente en la caja seleccionada */}
                      {addStockPaymentMethod !== "credit" && (() => {
                        const costCents = Math.round((parseFloat(editPurchasePrice) || 0) * 100) * (addStockQty > 0 ? addStockQty : 1);
                        const selectedBal = addStockPaymentMethod === "cash"
                          ? (globalBalances?.cash ?? 0)
                          : addStockPaymentMethod === "qr"
                          ? (globalBalances?.qr ?? 0)
                          : (globalBalances?.transfer ?? 0);
                        const label = addStockPaymentMethod === "cash" ? "Efectivo" : addStockPaymentMethod === "qr" ? "QR" : "Banco";
                        if (costCents > 0 && selectedBal < costCents) {
                          return (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs text-red-900 mt-2">
                              <div className="flex items-center gap-2">
                                <AlertTriangle className="h-4 w-4 shrink-0 text-red-500" />
                                <span>
                                  <strong>Saldo insuficiente en {label}:</strong> Disponible {formatCurrency(selectedBal)}, requerido {formatCurrency(costCents)}.
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setAddStockPaymentMethod("credit")}
                                className="text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 px-3 py-1 rounded-lg border border-amber-300 self-start sm:self-auto cursor-pointer"
                              >
                                Usar "A Crédito (CXP)"
                              </button>
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    {/* Fila 3: Alerta y Desglose de Impacto Financiero en Caja */}
                    {addStockQty > 0 && (
                      <div className="p-4 rounded-2xl bg-amber-50/90 border-2 border-amber-300 text-amber-950 space-y-3 shadow-xs">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="text-xs font-black flex items-center gap-1.5 uppercase tracking-wide text-amber-900">
                            <DollarSign className="h-4 w-4 text-amber-600" />
                            {addStockPaymentMethod === "credit" ? "Registro en Cuentas por Pagar:" : "Egreso Automático en Caja / Finanzas:"}
                          </span>
                          <span className={`text-base font-black tabular-nums bg-white px-3 py-0.5 rounded-xl border shadow-xs ${
                            addStockPaymentMethod === "credit" ? "text-amber-700 border-amber-200" : "text-red-700 border-red-200"
                          }`}>
                            {addStockPaymentMethod === "credit" ? "+Bs. " : "−Bs. "}
                            {(addStockQty * (parseFloat(editPurchasePrice) || 0)).toFixed(2)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-amber-200/80 text-xs">
                          <div className="bg-white/80 p-2.5 rounded-xl border border-amber-200/60">
                            <span className="text-slate-500 block text-[11px]">Unidades Nuevas:</span>
                            <span className="font-black text-slate-800 text-sm">+{addStockQty} {addStockQty === 1 ? "unidad" : "unidades"}</span>
                          </div>
                          <div className="bg-white/80 p-2.5 rounded-xl border border-amber-200/60">
                            <span className="text-slate-500 block text-[11px]">Costo Unitario:</span>
                            <span className="font-black text-slate-800 text-sm">Bs. {(parseFloat(editPurchasePrice) || 0).toFixed(2)}</span>
                          </div>
                          <div className="bg-white/80 p-2.5 rounded-xl border border-amber-200/60">
                            <span className="text-slate-500 block text-[11px]">Método / Destino:</span>
                            <span className="font-black text-blue-700 text-sm capitalize">
                              {addStockPaymentMethod === "cash"
                                ? "Caja Efectivo"
                                : addStockPaymentMethod === "qr"
                                ? "Caja QR"
                                : addStockPaymentMethod === "transfer"
                                ? "Banco / Transferencia"
                                : "Deuda Proveedor (CXP)"}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-amber-900/90 leading-relaxed">
                          {addStockPaymentMethod === "credit"
                            ? "ℹ️ Al guardar se generarán los códigos secuenciales y se creará una Cuenta por Pagar (CXP) pendiente con el proveedor."
                            : "ℹ️ Al guardar se generarán los códigos secuenciales en inventario y se descontará el dinero de la caja seleccionada."}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* ─── 7. Proveedor y Fecha de Compra ─── */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                    <Package className="h-4 w-4 text-slate-600" />
                    Información de Proveedor y Compra
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">Proveedor:</label>
                      <Select
                        value={editSupplierId ? String(editSupplierId) : ""}
                        onValueChange={(v) => setEditSupplierId(v ? parseInt(v) : undefined)}
                      >
                        <SelectTrigger className="bg-white rounded-xl border-slate-200 h-9 font-medium">
                          <SelectValue placeholder="Seleccionar proveedor..." />
                        </SelectTrigger>
                        <SelectContent>
                          {(suppliersData as any[])?.map((s: any) => (
                            <SelectItem key={s.id} value={String(s.id)}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">Fecha de Compra:</label>
                      <Input
                        type="date"
                        value={editPurchaseDate}
                        onChange={(e) => setEditPurchaseDate(e.target.value)}
                        max={new Date().toISOString().split("T")[0]}
                        className="bg-white rounded-xl border-slate-200 h-9 font-medium"
                      />
                    </div>
                  </div>
                </div>

                {/* ─── 8. Fotografías del Equipo ─── */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold flex items-center gap-2 text-slate-800 uppercase tracking-wider">
                      <Camera className="h-4 w-4 text-blue-600" />
                      Fotografías del Equipo
                      <span className="text-slate-400 font-normal">({editPhotos.length}/8)</span>
                    </label>
                  </div>

                  {/* Botones para fotos */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => editPhotoCameraInputRef.current?.click()}
                      className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors shadow-sm"
                    >
                      <Camera className="h-3.5 w-3.5" /> Tomar Foto
                    </button>
                    <button
                      type="button"
                      onClick={() => editPhotoFileInputRef.current?.click()}
                      className="flex items-center gap-2 px-3.5 py-2 rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-bold transition-colors"
                    >
                      <ImagePlus className="h-3.5 w-3.5 text-blue-600" /> Subir desde Galería / PC
                    </button>
                    <input
                      ref={editPhotoCameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      className="hidden"
                      onChange={(e) => handleEditPhotoFiles(e.target.files)}
                    />
                    <input
                      ref={editPhotoFileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => handleEditPhotoFiles(e.target.files)}
                    />
                  </div>

                  {/* Photo previews */}
                  {editPhotos.length > 0 && (
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5 pt-2">
                      {editPhotos.map((photo, idx) => (
                        <div key={idx} className="relative group aspect-square rounded-xl overflow-hidden border border-slate-200 shadow-sm">
                          <img src={photo} alt={`Foto ${idx + 1}`} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => removeEditPhoto(idx)}
                            className="absolute top-1 right-1 w-6 h-6 bg-red-600 rounded-full text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                            title="Eliminar foto"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                          {idx === 0 && (
                            <div className="absolute bottom-0 left-0 right-0 bg-blue-600 text-white text-[9px] text-center py-0.5 font-black">
                              PRINCIPAL
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* ─── 9. Video de TikTok ─── */}
                <div className="space-y-3 bg-gradient-to-br from-[#0b0f19] via-[#111827] to-[#0b0f19] text-white p-4 rounded-2xl shadow-md border border-pink-500/30">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="p-2.5 bg-gradient-to-br from-pink-500/25 to-rose-600/20 text-pink-400 rounded-xl border border-pink-500/40 flex items-center justify-center shadow-inner">
                        <Video className="h-5 w-5 text-pink-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-black text-white tracking-wide">Video de TikTok del Equipo</h3>
                          <Badge className="bg-gradient-to-r from-pink-500 to-rose-600 text-white font-bold text-[10px] px-2 py-0.5 border-none">
                            🎵 TikTok
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          Link al video mostrando el funcionamiento, unboxing o estado estético real.
                        </p>
                      </div>
                    </div>

                    {editTiktokUrl.trim() && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const url = editTiktokUrl.trim();
                          if (url.startsWith("http://") || url.startsWith("https://")) {
                            window.open(url, "_blank", "noopener,noreferrer");
                          } else {
                            window.open(`https://${url}`, "_blank", "noopener,noreferrer");
                          }
                        }}
                        className="bg-pink-500/20 hover:bg-pink-500/30 text-pink-300 border-pink-500/40 font-bold text-xs h-8 gap-1.5 self-start sm:self-auto shrink-0 shadow-sm"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" /> Probar Enlace
                        <ExternalLink className="h-3 w-3 ml-0.5" />
                      </Button>
                    )}
                  </div>

                  <div className="relative flex items-center">
                    <Input
                      value={editTiktokUrl}
                      onChange={(e) => setEditTiktokUrl(e.target.value)}
                      placeholder="https://www.tiktok.com/@electronat/video/... o https://vm.tiktok.com/..."
                      className="dark-input !bg-[#050811] !text-white placeholder:!text-slate-500 !border-slate-700 focus:!border-pink-500 focus:!ring-2 focus:!ring-pink-500/30 text-xs font-mono h-10 pr-9 rounded-xl transition-all"
                    />
                    {editTiktokUrl && (
                      <button
                        type="button"
                        onClick={() => setEditTiktokUrl("")}
                        className="absolute right-3 text-slate-400 hover:text-white transition-colors"
                        title="Limpiar"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>{/* end TikTok */}

                {/* ─── 10. Etiquetas de Uso para Tienda Online ─── */}
                <StoreUsageTagsSelector
                  value={editUsageTags}
                  onChange={(next) => {
                    setEditUsageTags(next);
                    setEditHasExplicitUsageTags(true);
                  }}
                />

                  </div>{/* end right column */}
                </div>{/* end 2-col grid */}
              </div>
            )}

            {/* Footer */}
            <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur-md px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <Button
                variant="outline"
                onClick={() => setIsEditOpen(false)}
                className="h-10 px-5 rounded-xl text-slate-700 font-bold"
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSaveEdit}
                disabled={updateUnitMutation.isPending}
                className="h-10 px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold gap-2 shadow-md shadow-blue-200"
              >
                <CheckCircle className="h-4 w-4" />
                {updateUnitMutation.isPending ? "Guardando..." : "Guardar Cambios"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* ── MODAL ELIMINAR UNIDADES / LOTES CON CHECKS Y CANTIDADES ───────── */}
        <Dialog open={isBatchDeleteOpen} onOpenChange={setIsBatchDeleteOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-red-600">
                <Trash2 className="h-5 w-5" />
                Eliminar Unidades de Inventario
              </DialogTitle>
            </DialogHeader>

            {targetArticleForDelete && (
              <div className="space-y-4 py-2">
                {/* Resumen del Artículo */}
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div>
                    <h4 className="font-bold text-slate-900 uppercase text-sm">
                      {targetArticleForDelete.description}
                    </h4>
                    <p className="text-xs text-slate-500">
                      Marca: <span className="font-medium text-slate-700">{targetArticleForDelete.brand}</span> | Modelo: <span className="font-medium text-slate-700">{targetArticleForDelete.model}</span> | Código: <span className="font-mono font-medium text-slate-700">{targetArticleForDelete.displayCode}</span>
                    </p>
                  </div>
                  <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 font-bold">
                    {targetArticleForDelete.units.length} {targetArticleForDelete.units.length === 1 ? "unidad" : "unidades"}
                  </Badge>
                </div>

                {targetArticleForDelete.units.length > 1 ? (
                  <>
                    {/* Selector de Modo de Eliminación */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-700">¿Cómo deseas eliminar?</label>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setDeleteMode("all")}
                          className={`p-2.5 rounded-lg border text-left text-xs transition-all ${
                            deleteMode === "all"
                              ? "border-red-500 bg-red-50/80 text-red-900 font-bold shadow-sm"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="h-2 w-2 rounded-full bg-red-500"></span>
                            Todo el lote
                          </div>
                          <span className="text-[11px] font-normal text-slate-500">
                            Eliminar las {targetArticleForDelete.units.length}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteMode("quantity")}
                          className={`p-2.5 rounded-lg border text-left text-xs transition-all ${
                            deleteMode === "quantity"
                              ? "border-red-500 bg-red-50/80 text-red-900 font-bold shadow-sm"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="h-2 w-2 rounded-full bg-amber-500"></span>
                            Por cantidad
                          </div>
                          <span className="text-[11px] font-normal text-slate-500">
                            Indicar número (ej. 10)
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteMode("custom")}
                          className={`p-2.5 rounded-lg border text-left text-xs transition-all ${
                            deleteMode === "custom"
                              ? "border-red-500 bg-red-50/80 text-red-900 font-bold shadow-sm"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="h-2 w-2 rounded-full bg-blue-500"></span>
                            Con casillas (Checks)
                          </div>
                          <span className="text-[11px] font-normal text-slate-500">
                            Elegir series específicas
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Modo 1: Todo el lote */}
                    {deleteMode === "all" && (
                      <div className="p-3 bg-red-50/60 rounded-lg border border-red-200 text-xs text-red-800 space-y-1">
                        <p className="font-bold">⚠️ Se eliminarán todas las {targetArticleForDelete.units.length} unidades registradas.</p>
                        <p className="text-red-700 text-[11px]">Esta acción borrará el artículo completo y todas sus series de la sucursal activa.</p>
                      </div>
                    )}

                    {/* Modo 2: Por cantidad */}
                    {deleteMode === "quantity" && (
                      <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                        <label className="text-xs font-semibold text-slate-700">
                          Cantidad de unidades a eliminar (máx: {targetArticleForDelete.units.length}):
                        </label>
                        <div className="flex items-center gap-3">
                          <Input
                            type="number"
                            min={1}
                            max={targetArticleForDelete.units.length}
                            value={customQtyToDelete}
                            onChange={(e) => setCustomQtyToDelete(Math.max(1, Math.min(Number(e.target.value) || 1, targetArticleForDelete.units.length)))}
                            className="h-10 w-28 font-bold text-center text-sm"
                          />
                          <span className="text-xs text-slate-600">
                            de <strong>{targetArticleForDelete.units.length}</strong> unidades disponibles.
                          </span>
                        </div>
                        <div className="flex gap-1.5 pt-1">
                          {[5, 10, 20, 50].filter(n => n <= targetArticleForDelete.units.length).map(n => (
                            <Button
                              key={n}
                              size="sm"
                              variant="outline"
                              className="h-6 text-xs px-2"
                              onClick={() => setCustomQtyToDelete(n)}
                            >
                              {n} unidades
                            </Button>
                          ))}
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-xs px-2 font-bold"
                            onClick={() => setCustomQtyToDelete(targetArticleForDelete.units.length)}
                          >
                            Todas ({targetArticleForDelete.units.length})
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Modo 3: Con casillas (Checks) */}
                    {deleteMode === "custom" && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-700">
                            Seleccionadas: <strong className="text-red-600">{selectedUnitIdsToDelete.length}</strong> de {targetArticleForDelete.units.length}
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={handleSelectAllInModal}
                              className="text-blue-600 hover:underline font-medium text-xs"
                            >
                              Marcar todos
                            </button>
                            <span>|</span>
                            <button
                              type="button"
                              onClick={handleDeselectAllInModal}
                              className="text-slate-500 hover:underline text-xs"
                            >
                              Desmarcar todos
                            </button>
                          </div>
                        </div>

                        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 bg-white">
                          {targetArticleForDelete.units.map((u: any) => {
                            const isChecked = selectedUnitIdsToDelete.includes(u.id);
                            return (
                              <label
                                key={u.id}
                                className={`flex items-center gap-2.5 p-2 text-xs cursor-pointer hover:bg-slate-50 transition-colors ${
                                  isChecked ? "bg-red-50/50" : ""
                                }`}
                              >
                                <Checkbox
                                  checked={isChecked}
                                  onCheckedChange={() => handleToggleUnitSelection(u.id)}
                                />
                                <span className="font-mono font-bold text-blue-700">{u.code}</span>
                                {u.serialNumber && (
                                  <span className="text-slate-500 font-mono text-[10px]">S/N: {u.serialNumber}</span>
                                )}
                                <span className="ml-auto text-[10px] uppercase font-bold text-slate-500">
                                  {STATUS_CONFIG[u.status]?.label || u.status}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-3 bg-red-50 rounded-lg border border-red-200 text-xs text-red-800">
                    <p className="font-bold">¿Estás seguro de eliminar esta unidad ({targetArticleForDelete.displayCode})?</p>
                    <p className="text-[11px] text-red-700 mt-1">Esta acción no se puede deshacer.</p>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setIsBatchDeleteOpen(false)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                onClick={handleConfirmBatchDelete}
                disabled={
                  deleteBatchMutation.isPending ||
                  (deleteMode === "custom" && selectedUnitIdsToDelete.length === 0) ||
                  (deleteMode === "quantity" && customQtyToDelete < 1)
                }
                className="gap-1.5 font-bold"
              >
                <Trash2 className="h-4 w-4" />
                {deleteBatchMutation.isPending
                  ? "Eliminando..."
                  : deleteMode === "all"
                  ? `Eliminar todo (${targetArticleForDelete?.units.length})`
                  : deleteMode === "quantity"
                  ? `Eliminar ${customQtyToDelete} unidades`
                  : `Eliminar seleccionadas (${selectedUnitIdsToDelete.length})`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      </div>
    </>
  );
}
