import React, { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useBranch } from "@/contexts/BranchContext";
import { formatCurrency } from "@/lib/currency";
import { convertUnitCostToBob, PurchaseCurrency } from "../../../shared/currencyRates";
import { StoreUsageTag } from "../../../shared/storeTags";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Briefcase,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  FileSpreadsheet,
  Gamepad2,
  Globe,
  GraduationCap,
  Layers,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  XCircle,
} from "lucide-react";

type UnitType = "laptop" | "tablet" | "phone" | "monitor" | "charger" | "accessory" | "other";

function getLocalDateInputValue() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().split("T")[0];
}
type BatteryVal =
  | "100"
  | "90"
  | "80"
  | "70"
  | "60"
  | "50"
  | "40"
  | "plugged_only"
  | "n_a";

export interface BulkBatchRow {
  uid: string;
  code: string;
  type: UnitType;
  quantity: number;
  brand: string;
  model: string;
  cpu: string;
  ram: string;
  storage: string;
  screenSize: string;
  gpu: string;
  serialNumber: string;
  condition: number;
  batteryHealth: BatteryVal;
  unitCostOriginal: string;
  salePriceBob: string;
  discountPriceBob: string;
  usageTags: StoreUsageTag[];
  showInStore: boolean;
  damageNotes: string;
}

const SIMPLE_TYPES = new Set<UnitType>(["charger", "accessory", "other"]);

function createEmptyRow(partial?: Partial<BulkBatchRow>): BulkBatchRow {
  return {
    uid: `row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    code: "",
    type: "laptop",
    quantity: 1,
    brand: "",
    model: "",
    cpu: "",
    ram: "",
    storage: "",
    screenSize: "",
    gpu: "",
    serialNumber: "",
    condition: 8,
    batteryHealth: "100",
    unitCostOriginal: "",
    salePriceBob: "",
    discountPriceBob: "",
    usageTags: [],
    showInStore: true,
    damageNotes: "",
    ...partial,
  };
}

function normalizeHeader(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseExcelType(raw: unknown): UnitType {
  const s = normalizeHeader(String(raw || ""));
  if (!s || s.includes("lap") || s.includes("portatil") || s.includes("note")) return "laptop";
  if (s.includes("cel") || s.includes("phone") || s.includes("movil") || s.includes("iphone")) return "phone";
  if (s.includes("tab") || s.includes("ipad")) return "tablet";
  if (s.includes("mon") || s.includes("pant")) return "monitor";
  if (s.includes("carg") || s.includes("charg") || s.includes("fuente")) return "charger";
  if (s.includes("acc") || s.includes("rep")) return "accessory";
  return "other";
}

function parseExcelBattery(raw: unknown): BatteryVal {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "100";
  if (s.includes("conect") || s.includes("plug")) return "plugged_only";
  if (s === "n/a" || s === "na" || s === "no") return "n_a";
  const num = parseInt(s.replace(/\D/g, ""), 10);
  if ([100, 90, 80, 70, 60, 50, 40].includes(num)) return String(num) as BatteryVal;
  if (num >= 95) return "100";
  if (num >= 85) return "90";
  if (num >= 75) return "80";
  if (num >= 65) return "70";
  if (num >= 55) return "60";
  if (num >= 45) return "50";
  if (num > 0) return "40";
  return "100";
}

function parseExcelUsageTags(raw: unknown): StoreUsageTag[] {
  const s = normalizeHeader(String(raw || ""));
  if (!s) return [];
  const tags: StoreUsageTag[] = [];
  if (s.includes("trab") || s.includes("ofic") || s.includes("office")) tags.push("office");
  if (s.includes("estu") || s.includes("clas") || s.includes("study")) tags.push("study");
  if (s.includes("dise") || s.includes("pro") || s.includes("design")) tags.push("design");
  if (s.includes("gam")) tags.push("gaming");
  return tags;
}

function parseExcelShowInStore(raw: unknown): boolean {
  const s = normalizeHeader(String(raw || ""));
  if (!s) return true;
  if (["no", "0", "false", "oculto", "ocultar", "n"].includes(s)) return false;
  return true;
}

function parseNumericInput(raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "";
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : "";
  const cleaned = String(raw).replace(/[^\d.,-]/g, "").replace(",", ".");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) && n >= 0 ? String(n) : "";
}

interface BulkUnitImportPanelProps {
  onSuccessBatch: (result: {
    count: number;
    items: Array<{
      id: number;
      code: string;
      brand: string;
      model: string;
      type: string;
      salePrice: number;
      specs: any;
    }>;
  }) => void;
  brandsList: string[];
  processorsList: string[];
  ramList: string[];
  storageList: string[];
}

export function BulkUnitImportPanel({
  onSuccessBatch,
  brandsList,
  processorsList,
  ramList,
  storageList,
}: BulkUnitImportPanelProps) {
  const { activeBranchId } = useBranch();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const { data: suppliersData } = trpc.suppliers.list.useQuery();
  const { data: companyConfig } = trpc.settings.getCompanyConfig.useQuery();

  const headerUsdRate = Number((companyConfig as any)?.exchangeRateUsdToBob ?? 11.5);
  const headerClpRate = Number((companyConfig as any)?.exchangeRate1000ClpToBob ?? 12.0);

  // Cabecera compartida del lote
  const [supplierId, setSupplierId] = useState<number | undefined>();
  const [purchaseDate, setPurchaseDate] = useState(() => getLocalDateInputValue());
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "qr" | "transfer" | "credit">("cash");
  const [purchaseCurrency, setPurchaseCurrency] = useState<PurchaseCurrency>("BOB");
  const [appliedExchangeRate, setAppliedExchangeRate] = useState<string>("1");
  const [freightTotalBob, setFreightTotalBob] = useState<string>("");
  const [defaultStatus, setDefaultStatus] = useState<"auto" | "available" | "in_diagnosis">("auto");
  const [isDragging, setIsDragging] = useState(false);

  // Filas de la tabla rápida (3 filas listas para empezar)
  const [rows, setRows] = useState<BulkBatchRow[]>(() => [
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
  ]);

  const { data: openingStatus } = trpc.finance.hasActiveOpening.useQuery(
    { paymentMethod: paymentMethod === "credit" ? "cash" : paymentMethod },
    { enabled: paymentMethod !== "credit" }
  );

  const createBatchMutation = trpc.units.createBatch.useMutation({
    onSuccess: (res: any) => {
      toast.success(`✅ ${res.count} unidades registradas en un solo lote`);
      utils.units.list.invalidate();
      utils.purchases.list.invalidate?.();
      utils.purchases.listAll.invalidate?.();
      utils.purchases.getMonthlyCurrencySummary.invalidate?.();
      utils.finance.getTransactions.invalidate?.();
      utils.finance.getGlobalBalances.invalidate?.();
      utils.finance.getBoxHistory.invalidate?.();
      utils.finance.getCashOpenings.invalidate?.();
      (utils as any).credit?.invalidate?.();
      setRows([createEmptyRow(), createEmptyRow(), createEmptyRow()]);
      setFreightTotalBob("");
      onSuccessBatch({
        count: res.count,
        items: res.items || [],
      });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Error al guardar el lote");
    },
  });

  const handleCurrencyChange = (nextCurrency: PurchaseCurrency) => {
    setPurchaseCurrency(nextCurrency);
    if (nextCurrency === "USD") {
      setAppliedExchangeRate(headerUsdRate.toFixed(2));
    } else if (nextCurrency === "CLP") {
      setAppliedExchangeRate(headerClpRate.toFixed(2));
    } else {
      setAppliedExchangeRate("1");
    }
  };

  const updateRow = <K extends keyof BulkBatchRow>(uid: string, key: K, value: BulkBatchRow[K]) => {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, [key]: value } : r)));
  };

  const toggleRowUsageTag = (uid: string, tag: StoreUsageTag) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const exists = r.usageTags.includes(tag);
        return {
          ...r,
          usageTags: exists ? r.usageTags.filter((t) => t !== tag) : [...r.usageTags, tag],
        };
      })
    );
  };

  const duplicateRow = (uid: string) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.uid === uid);
      if (idx === -1) return prev;
      const src = prev[idx];
      const copy = createEmptyRow({
        ...src,
        code: "",
        serialNumber: "",
      });
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const removeRow = (uid: string) => {
    setRows((prev) => (prev.length <= 1 ? [createEmptyRow()] : prev.filter((r) => r.uid !== uid)));
  };

  const addRows = (count: number) => {
    setRows((prev) => [...prev, ...Array.from({ length: count }, () => createEmptyRow())]);
  };

  const clearEmptyRows = () => {
    setRows((prev) => {
      const filled = prev.filter((r) => r.brand.trim() || r.model.trim() || r.unitCostOriginal.trim());
      return filled.length > 0 ? filled : [createEmptyRow()];
    });
  };

  // ── Descargar Plantilla Excel (.xlsx) ──
  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        Codigo: "",
        Tipo: "laptop",
        Cantidad: 1,
        Marca: "Lenovo",
        Modelo: "ThinkPad T490",
        CPU: "Core i5-8365U",
        RAM: "16GB",
        Disco: "256GB NVMe",
        Pantalla: '14" FHD',
        GPU: "Intel UHD",
        Serial: "PF1ABC23",
        Estado: 9,
        Bateria: "90",
        Costo: 210,
        PrecioVenta: 3200,
        PrecioOferta: 2990,
        Uso: "trabajo,estudio",
        Tienda: "SI",
        Notas: "Teclado retroiluminado impecable",
      },
      {
        Codigo: "",
        Tipo: "laptop",
        Cantidad: 1,
        Marca: "Dell",
        Modelo: "Latitude 5420",
        CPU: "Core i7-1185G7",
        RAM: "16GB",
        Disco: "512GB NVMe",
        Pantalla: '14" FHD',
        GPU: "Intel Iris Xe",
        Serial: "DL5420XYZ",
        Estado: 9,
        Bateria: "100",
        Costo: 280,
        PrecioVenta: 4100,
        PrecioOferta: "",
        Uso: "trabajo,diseno",
        Tienda: "SI",
        Notas: "",
      },
      {
        Codigo: "",
        Tipo: "laptop",
        Cantidad: 1,
        Marca: "Asus",
        Modelo: "ROG Strix G15",
        CPU: "Ryzen 7 6800H",
        RAM: "16GB",
        Disco: "1TB NVMe",
        Pantalla: '15.6" 144Hz',
        GPU: "RTX 3060 6GB",
        Serial: "",
        Estado: 8,
        Bateria: "80",
        Costo: 560,
        PrecioVenta: 7600,
        PrecioOferta: "",
        Uso: "gaming,diseno",
        Tienda: "SI",
        Notas: "Cargador original 240W",
      },
    ];

    const instructionsRows = [
      { Campo: "Codigo", Descripcion: "Opcional. Déjalo vacío para que el sistema genere códigos automáticos (LT-0001, LT-0002...)." },
      { Campo: "Tipo", Descripcion: "laptop | phone | tablet | monitor | charger | accessory | other (por defecto: laptop)." },
      { Campo: "Cantidad", Descripcion: "Número de unidades idénticas de esa fila (por defecto: 1)." },
      { Campo: "Estado", Descripcion: "Calificación estética del 1 al 10 (ej: 8, 9, 10)." },
      { Campo: "Bateria", Descripcion: "100, 90, 80, 70, 60, 50, 40, solo_conectada, n_a." },
      { Campo: "Costo", Descripcion: "Costo unitario en la moneda elegida arriba (BOB, USD o CLP)." },
      { Campo: "PrecioVenta", Descripcion: "Precio de venta unitario en Bolivianos (Bs.)." },
      { Campo: "Uso", Descripcion: "Opciones separadas por coma: trabajo, estudio, diseno, gaming." },
      { Campo: "Tienda", Descripcion: "SI para publicar en /tienda, NO para ocultar." },
    ];

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(sampleRows);
    wsData["!cols"] = [
      { wch: 12 }, { wch: 10 }, { wch: 9 }, { wch: 14 }, { wch: 20 },
      { wch: 18 }, { wch: 10 }, { wch: 14 }, { wch: 13 }, { wch: 16 },
      { wch: 16 }, { wch: 8 }, { wch: 10 }, { wch: 10 }, { wch: 12 },
      { wch: 12 }, { wch: 18 }, { wch: 8 }, { wch: 28 },
    ];
    const wsInfo = XLSX.utils.json_to_sheet(instructionsRows);
    wsInfo["!cols"] = [{ wch: 16 }, { wch: 85 }];

    XLSX.utils.book_append_sheet(wb, wsData, "Equipos");
    XLSX.utils.book_append_sheet(wb, wsInfo, "Instrucciones");
    XLSX.writeFile(wb, "Plantilla_Carga_Masiva_MPShop.xlsx");
    toast.success("Plantilla Excel descargada. Llénala y súbela aquí mismo.");
  };

  // ── Importar Excel / CSV ──
  const processExcelFile = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        toast.error("El archivo no contiene hojas válidas.");
        return;
      }

      const rawRecords = XLSX.utils.sheet_to_json<Record<string, any>>(workbook.Sheets[firstSheetName], {
        defval: "",
      });

      if (rawRecords.length === 0) {
        toast.error("La hoja está vacía.");
        return;
      }

      const parsedRows: BulkBatchRow[] = [];

      for (const rec of rawRecords) {
        const normMap = new Map<string, any>();
        Object.entries(rec).forEach(([k, v]) => {
          normMap.set(normalizeHeader(k), v);
        });

        const pick = (...aliases: string[]) => {
          for (const a of aliases) {
            if (normMap.has(a)) {
              const val = normMap.get(a);
              if (val !== undefined && val !== null && String(val).trim() !== "") {
                return String(val).trim();
              }
            }
          }
          return "";
        };

        const brand = pick("marca", "brand", "fabricante");
        const model = pick("modelo", "model", "equipo", "descripcion", "nombre");
        if (!brand && !model) continue;

        const qtyNum = parseInt(pick("cantidad", "cant", "qty", "unidades"), 10);
        const condNum = parseInt(pick("estado", "condicion", "condition", "estetica"), 10);

        parsedRows.push(
          createEmptyRow({
            code: pick("codigo", "code", "cod", "qr"),
            type: parseExcelType(pick("tipo", "type", "categoria")),
            quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? Math.min(100, qtyNum) : 1,
            brand: brand || "Genérico",
            model: model || "Sin modelo",
            cpu: pick("cpu", "procesador", "processor"),
            ram: pick("ram", "memoriaram", "memoria"),
            storage: pick("disco", "almacenamiento", "storage", "ssd", "hdd"),
            screenSize: pick("pantalla", "screensize", "screen", "display"),
            gpu: pick("gpu", "grafica", "video", "tarjetavideo", "tarjetadevideo"),
            serialNumber: pick("serial", "serialnumber", "serie", "sn", "imei"),
            condition: Number.isFinite(condNum) && condNum >= 1 && condNum <= 10 ? condNum : 8,
            batteryHealth: parseExcelBattery(pick("bateria", "battery", "batteryhealth")),
            unitCostOriginal: parseNumericInput(pick("costo", "preciocompra", "costounitario", "purchaseprice", "precio")),
            salePriceBob: parseNumericInput(pick("precioventa", "venta", "saleprice", "pvp")),
            discountPriceBob: parseNumericInput(pick("preciooferta", "oferta", "descuento", "discountprice")),
            usageTags: parseExcelUsageTags(pick("uso", "etiquetas", "usotienda", "tags", "categoriauso")),
            showInStore: parseExcelShowInStore(pick("tienda", "mostrartienda", "showinstore", "publicar")),
            damageNotes: pick("notas", "observaciones", "detalles", "notes", "damagenotes"),
          })
        );
      }

      if (parsedRows.length === 0) {
        toast.error("No se detectaron columnas Marca/Modelo válidas. Descarga la plantilla de ejemplo.");
        return;
      }

      setRows(parsedRows);
      toast.success(`✅ ${parsedRows.length} fila(s) cargada(s) desde "${file.name}". Revisa precios y guarda todo.`);
    } catch (err: any) {
      toast.error(`No se pudo leer el Excel: ${err?.message || "Formato inválido"}`);
    }
  };

  // Cálculos consolidados del lote en tiempo real
  const validRows = useMemo(
    () => rows.filter((r) => r.brand.trim().length > 0 && r.model.trim().length > 0),
    [rows]
  );

  const summary = useMemo(() => {
    const totalUnits = validRows.reduce((s, r) => s + Math.max(1, r.quantity || 1), 0);
    const freightNum = parseFloat(freightTotalBob);
    const safeFreight = Number.isFinite(freightNum) && freightNum > 0 ? freightNum : 0;
    const rateNum = purchaseCurrency === "BOB" ? 1 : parseFloat(appliedExchangeRate);
    const safeRate = Number.isFinite(rateNum) && rateNum > 0 ? rateNum : 1;

    let totalCostCents = 0;
    let totalSaleCents = 0;
    let totalOriginal = 0;

    for (const r of validRows) {
      const qty = Math.max(1, r.quantity || 1);
      const costOrig = parseFloat(r.unitCostOriginal) || 0;
      const fx = convertUnitCostToBob({
        amountOriginal: costOrig,
        currency: purchaseCurrency,
        exchangeRate: safeRate,
        freightTotalBob: safeFreight,
        quantity: Math.max(1, totalUnits),
      });
      totalCostCents += fx.totalBobPerUnitCents * qty;
      totalOriginal += costOrig * qty;
      totalSaleCents += Math.round((parseFloat(r.salePriceBob) || 0) * 100) * qty;
    }

    return {
      totalRows: validRows.length,
      totalUnits,
      safeFreight,
      safeRate,
      freightPerUnitBob: totalUnits > 0 ? safeFreight / totalUnits : 0,
      totalCostCents,
      totalOriginal,
      totalSaleCents,
      projectedProfitCents: totalSaleCents - totalCostCents,
    };
  }, [validRows, freightTotalBob, purchaseCurrency, appliedExchangeRate]);

  const cashBoxBlocked =
    paymentMethod !== "credit" && summary.totalCostCents > 0 && !openingStatus?.hasActive;

  const handleSaveBatch = () => {
    if (validRows.length === 0) {
      toast.error("Completa al menos una fila con Marca y Modelo.");
      return;
    }

    if (cashBoxBlocked) {
      const pLabel = paymentMethod === "cash" ? "Efectivo" : paymentMethod === "qr" ? "QR" : "Banco / Transferencia";
      toast.error(`La caja de ${pLabel} está cerrada. Abre caja o cambia a Crédito (CXP).`);
      return;
    }

    // Validar que equipos únicos tengan costo > 0
    for (let i = 0; i < validRows.length; i++) {
      const r = validRows[i];
      const isFungible = SIMPLE_TYPES.has(r.type);
      const cost = parseFloat(r.unitCostOriginal) || 0;
      if (!isFungible && cost <= 0 && summary.safeFreight <= 0) {
        toast.error(`Fila "${r.brand} ${r.model}": ingresa el costo unitario de compra.`);
        return;
      }
    }

    createBatchMutation.mutate({
      branchId: activeBranchId || 1,
      supplierId,
      purchaseDate: purchaseDate || undefined,
      paymentMethod,
      purchaseCurrency,
      exchangeRate: summary.safeRate,
      freightTotalBob: summary.safeFreight,
      defaultStatus,
      items: validRows.map((r) => ({
        code: r.code.trim() || undefined,
        type: r.type,
        brand: r.brand.trim(),
        model: r.model.trim(),
        serialNumber: r.serialNumber.trim() || undefined,
        cpu: r.cpu.trim() || undefined,
        ram: r.ram.trim() || undefined,
        storage: r.storage.trim() || undefined,
        screenSize: r.screenSize.trim() || undefined,
        gpu: r.gpu.trim() || undefined,
        condition: r.condition,
        batteryHealth: r.batteryHealth,
        damageNotes: r.damageNotes.trim() || undefined,
        unitCostOriginal: parseFloat(r.unitCostOriginal) || 0,
        salePriceBob: r.salePriceBob ? parseFloat(r.salePriceBob) : 0,
        discountPriceBob: r.discountPriceBob ? parseFloat(r.discountPriceBob) : undefined,
        quantity: Math.max(1, r.quantity || 1),
        usageTags: r.usageTags.length > 0 ? r.usageTags : undefined,
        showInStore: r.showInStore,
      })),
    });
  };

  return (
    <div className="space-y-5">
      {/* Datalists nativos para escritura ultrarrápida */}
      <datalist id="bulk-brands-list">
        {brandsList.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>
      <datalist id="bulk-cpu-list">
        {processorsList.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="bulk-ram-list">
        {ramList.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <datalist id="bulk-storage-list">
        {storageList.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {/* 1. Cabecera Compartida del Lote + Importador Excel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Datos compartidos de la compra */}
        <Card className="lg:col-span-7 border-slate-200 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Wallet className="h-4 w-4 text-blue-600" />
              Datos Compartidos de la Compra / Embarque
            </CardTitle>
            <CardDescription className="text-xs">
              Configura una sola vez proveedor, moneda, tipo de cambio, flete y caja para todo el lote.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700 block mb-1">Proveedor</label>
              <Select
                value={supplierId ? String(supplierId) : "none"}
                onValueChange={(v) => setSupplierId(v === "none" ? undefined : Number(v))}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Genérico / Directo" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Proveedor Genérico</SelectItem>
                  {((suppliersData as any[]) || []).map((sup: any) => (
                    <SelectItem key={sup.id} value={String(sup.id)}>
                      {sup.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Fecha de Compra</label>
              <Input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Método de Pago</label>
              <Select value={paymentMethod} onValueChange={(v: any) => setPaymentMethod(v)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Efectivo (Caja)</SelectItem>
                  <SelectItem value="qr">QR</SelectItem>
                  <SelectItem value="transfer">Banco / Transferencia</SelectItem>
                  <SelectItem value="credit">Crédito (Cuenta por Pagar)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Moneda de Compra</label>
              <Select value={purchaseCurrency} onValueChange={(v: any) => handleCurrencyChange(v)}>
                <SelectTrigger className="h-9 text-xs font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="BOB">BOB (Bolivianos)</SelectItem>
                  <SelectItem value="USD">USD (Dólares)</SelectItem>
                  <SelectItem value="CLP">CLP (Pesos Chilenos)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">
                {purchaseCurrency === "CLP"
                  ? "TC (Bs por 1.000 CLP)"
                  : purchaseCurrency === "USD"
                  ? "TC (Bs por 1 USD)"
                  : "Tipo de Cambio"}
              </label>
              <Input
                type="number"
                step="0.01"
                disabled={purchaseCurrency === "BOB"}
                value={appliedExchangeRate}
                onChange={(e) => setAppliedExchangeRate(e.target.value)}
                className="h-9 text-xs font-mono"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Flete Total Lote (Bs.)</label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Ej: 250"
                value={freightTotalBob}
                onChange={(e) => setFreightTotalBob(e.target.value)}
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="sm:col-span-2 md:col-span-3">
              <label className="font-semibold text-slate-700 block mb-1">Estado inicial al ingresar</label>
              <Select value={defaultStatus} onValueChange={(v: any) => setDefaultStatus(v)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Automático (Laptops/Celulares a Diagnóstico · Accesorios Disponibles)</SelectItem>
                  <SelectItem value="available">Todos directo a Disponible / Venta (listos para Tienda Online)</SelectItem>
                  <SelectItem value="in_diagnosis">Todos a Diagnóstico / Taller</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Tarjeta de Plantilla & Importación Excel */}
        <Card className="lg:col-span-5 border-emerald-200 bg-emerald-50/40 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-emerald-900">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
              Importar desde Planilla Excel (.xlsx / .csv)
            </CardTitle>
            <CardDescription className="text-xs text-emerald-800/80">
              Descarga la plantilla, llénala con 10, 30 o 100 laptops de golpe y súbela aquí para cargarla en la tabla.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadTemplate}
                className="gap-1.5 bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-100 font-bold text-xs h-9"
              >
                <Download className="h-3.5 w-3.5" />
                Descargar Plantilla Excel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-9"
              >
                <Upload className="h-3.5 w-3.5" />
                Subir Excel / CSV
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void processExcelFile(file);
                  e.target.value = "";
                }}
              />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void processExcelFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                isDragging
                  ? "border-emerald-600 bg-emerald-100/70"
                  : "border-emerald-300/90 bg-white/75 hover:bg-white"
              }`}
            >
              <p className="text-xs font-bold text-emerald-900">
                Arrastra y suelta aquí tu archivo `.xlsx`, `.xls` o `.csv`
              </p>
              <p className="text-[11px] text-emerald-700/80 mt-0.5">
                Si dejas la columna <strong>Codigo</strong> vacía, se generarán automáticamente (LT-0001, LT-0002...)
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 2. Barra de herramientas de Tabla Rápida */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
        <div className="flex items-center gap-2 flex-wrap">
          <Button type="button" size="sm" onClick={() => addRows(1)} className="gap-1.5 h-8 text-xs font-bold">
            <Plus className="h-3.5 w-3.5" />
            Agregar Fila
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => addRows(5)}
            className="gap-1.5 h-8 text-xs font-bold"
          >
            <Layers className="h-3.5 w-3.5" />
            +5 Filas
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const last = rows[rows.length - 1];
              if (last) duplicateRow(last.uid);
            }}
            className="gap-1.5 h-8 text-xs font-bold"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicar Última
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={clearEmptyRows}
            className="h-8 text-xs text-slate-600"
          >
            Limpiar vacías
          </Button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Badge variant="outline" className="font-bold">
            {summary.totalRows} fila{summary.totalRows === 1 ? "" : "s"} lista{summary.totalRows === 1 ? "" : "s"}
          </Badge>
          <Badge className="bg-blue-600 text-white font-bold">
            {summary.totalUnits} unidad{summary.totalUnits === 1 ? "" : "es"} física{summary.totalUnits === 1 ? "" : "s"}
          </Badge>
        </div>
      </div>

      {/* 3. Tabla Rápida Editable (Spreadsheet UX) */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[1280px]">
            <thead>
              <tr className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                <th className="p-2 text-center w-16">#</th>
                <th className="p-2 text-left w-24">Código</th>
                <th className="p-2 text-left w-24">Tipo</th>
                <th className="p-2 text-center w-14">Cant</th>
                <th className="p-2 text-left w-28">Marca *</th>
                <th className="p-2 text-left w-36">Modelo *</th>
                <th className="p-2 text-left w-32">CPU</th>
                <th className="p-2 text-left w-20">RAM</th>
                <th className="p-2 text-left w-24">Disco</th>
                <th className="p-2 text-left w-28">GPU / Pant.</th>
                <th className="p-2 text-left w-28">Serial/IMEI</th>
                <th className="p-2 text-center w-16">Est.</th>
                <th className="p-2 text-center w-20">Bat.</th>
                <th className="p-2 text-right w-28">Costo ({purchaseCurrency})</th>
                <th className="p-2 text-right w-24">Venta (Bs)</th>
                <th className="p-2 text-center w-28">Uso Tienda</th>
                <th className="p-2 text-center w-14">Web</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, idx) => {
                const costOrig = parseFloat(row.unitCostOriginal) || 0;
                const fxPreview = convertUnitCostToBob({
                  amountOriginal: costOrig,
                  currency: purchaseCurrency,
                  exchangeRate: summary.safeRate,
                  freightTotalBob: summary.safeFreight,
                  quantity: Math.max(1, summary.totalUnits),
                });
                const saleBob = parseFloat(row.salePriceBob) || 0;
                const marginBob = saleBob > 0 ? saleBob - fxPreview.totalBobPerUnit : 0;

                return (
                  <tr key={row.uid} className="hover:bg-blue-50/40 transition-colors">
                    <td className="p-1.5 text-center">
                      <div className="flex items-center justify-center gap-0.5">
                        <span className="font-mono text-[10px] text-slate-400 mr-0.5">{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => duplicateRow(row.uid)}
                          title="Duplicar fila"
                          className="p-1 rounded hover:bg-blue-100 text-slate-500 hover:text-blue-700"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRow(row.uid)}
                          title="Eliminar fila"
                          className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    <td className="p-1.5">
                      <Input
                        value={row.code}
                        onChange={(e) => updateRow(row.uid, "code", e.target.value)}
                        placeholder="AUTO"
                        className="h-8 px-2 text-[11px] font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={row.type}
                        onChange={(e) => updateRow(row.uid, "type", e.target.value as UnitType)}
                        className="w-full h-8 px-1.5 rounded-md border border-input bg-background text-[11px] font-semibold"
                      >
                        <option value="laptop">Laptop</option>
                        <option value="phone">Celular</option>
                        <option value="tablet">Tablet</option>
                        <option value="monitor">Monitor</option>
                        <option value="charger">Cargador</option>
                        <option value="accessory">Accesorio</option>
                        <option value="other">Otro</option>
                      </select>
                    </td>
                    <td className="p-1.5">
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={row.quantity}
                        onChange={(e) => updateRow(row.uid, "quantity", Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="h-8 px-1.5 text-[11px] text-center font-bold"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        list="bulk-brands-list"
                        value={row.brand}
                        onChange={(e) => updateRow(row.uid, "brand", e.target.value)}
                        placeholder="Lenovo"
                        className="h-8 px-2 text-[11px] font-semibold"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        value={row.model}
                        onChange={(e) => updateRow(row.uid, "model", e.target.value)}
                        placeholder="ThinkPad T490"
                        className="h-8 px-2 text-[11px] font-semibold"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        list="bulk-cpu-list"
                        value={row.cpu}
                        onChange={(e) => updateRow(row.uid, "cpu", e.target.value)}
                        placeholder="Core i5-11va"
                        className="h-8 px-2 text-[11px]"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        list="bulk-ram-list"
                        value={row.ram}
                        onChange={(e) => updateRow(row.uid, "ram", e.target.value)}
                        placeholder="16GB"
                        className="h-8 px-2 text-[11px]"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        list="bulk-storage-list"
                        value={row.storage}
                        onChange={(e) => updateRow(row.uid, "storage", e.target.value)}
                        placeholder="512GB"
                        className="h-8 px-2 text-[11px]"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        value={row.gpu || row.screenSize}
                        onChange={(e) => updateRow(row.uid, "gpu", e.target.value)}
                        placeholder='RTX / 14"'
                        className="h-8 px-2 text-[11px]"
                      />
                    </td>
                    <td className="p-1.5">
                      <Input
                        value={row.serialNumber}
                        onChange={(e) => updateRow(row.uid, "serialNumber", e.target.value)}
                        placeholder="S/N o IMEI"
                        className="h-8 px-2 text-[11px] font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={row.condition}
                        onChange={(e) => updateRow(row.uid, "condition", Number(e.target.value))}
                        className="w-full h-8 px-1 rounded-md border border-input bg-background text-[11px] font-bold text-center"
                      >
                        {[10, 9, 8, 7, 6, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}/10
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <select
                        value={row.batteryHealth}
                        onChange={(e) => updateRow(row.uid, "batteryHealth", e.target.value as BatteryVal)}
                        className="w-full h-8 px-1 rounded-md border border-input bg-background text-[11px]"
                      >
                        <option value="100">100%</option>
                        <option value="90">90%</option>
                        <option value="80">80%</option>
                        <option value="70">70%</option>
                        <option value="60">60%</option>
                        <option value="50">50%</option>
                        <option value="plugged_only">Corriente</option>
                        <option value="n_a">N/A</option>
                      </select>
                    </td>
                    <td className="p-1.5">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.unitCostOriginal}
                        onChange={(e) => updateRow(row.uid, "unitCostOriginal", e.target.value)}
                        placeholder="0.00"
                        className="h-8 px-2 text-[11px] text-right font-mono font-bold"
                      />
                      {fxPreview.totalBobPerUnit > 0 && (purchaseCurrency !== "BOB" || summary.safeFreight > 0) && (
                        <div className="text-[10px] text-right text-slate-500 font-mono mt-0.5">
                          ≈ Bs. {fxPreview.totalBobPerUnit.toFixed(0)}
                        </div>
                      )}
                    </td>
                    <td className="p-1.5">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.salePriceBob}
                        onChange={(e) => updateRow(row.uid, "salePriceBob", e.target.value)}
                        placeholder="Bs."
                        className="h-8 px-2 text-[11px] text-right font-mono font-bold text-blue-700"
                      />
                      {saleBob > 0 && fxPreview.totalBobPerUnit > 0 && (
                        <div
                          className={`text-[10px] text-right font-bold mt-0.5 ${
                            marginBob >= 0 ? "text-emerald-600" : "text-red-600"
                          }`}
                        >
                          {marginBob >= 0 ? "+" : ""}
                          {marginBob.toFixed(0)} Bs
                        </div>
                      )}
                    </td>
                    <td className="p-1.5">
                      <div className="flex items-center justify-center gap-0.5">
                        {(
                          [
                            { id: "office", icon: Briefcase, label: "Trabajo" },
                            { id: "study", icon: GraduationCap, label: "Estudio" },
                            { id: "design", icon: Palette, label: "Diseño" },
                            { id: "gaming", icon: Gamepad2, label: "Gaming" },
                          ] as const
                        ).map(({ id, icon: Icon, label }) => {
                          const active = row.usageTags.includes(id);
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => toggleRowUsageTag(row.uid, id)}
                              title={label}
                              className={`p-1 rounded-md border transition-colors ${
                                active
                                  ? "bg-[#002D35] text-[#CEFE00] border-[#002D35]"
                                  : "bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700"
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="p-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => updateRow(row.uid, "showInStore", !row.showInStore)}
                        title={row.showInStore ? "Visible en Tienda Online" : "Oculto en Tienda"}
                        className={`p-1.5 rounded-lg border ${
                          row.showInStore
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-400 border-slate-200"
                        }`}
                      >
                        {row.showInStore ? <Globe className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. Resumen Financiero Consolidado + Guardar Lote Completo */}
      <Card className="border-slate-900/15 bg-slate-900 text-white shadow-md">
        <CardContent className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-slate-400">Equipos / Unidades</div>
              <div className="text-lg font-black text-white">
                {summary.totalUnits} uds.{" "}
                <span className="text-xs font-normal text-slate-400">({summary.totalRows} filas)</span>
              </div>
            </div>
            <div>
              <div className="text-slate-400">Total Compra ({purchaseCurrency})</div>
              <div className="text-lg font-black text-amber-300 font-mono">
                {formatCurrency(summary.totalCostCents)}
              </div>
              {purchaseCurrency !== "BOB" && (
                <div className="text-[11px] text-slate-400">
                  {summary.totalOriginal.toLocaleString("es-BO")} {purchaseCurrency}
                </div>
              )}
            </div>
            <div>
              <div className="text-slate-400">Flete Prorrateado</div>
              <div className="text-base font-bold text-slate-200 font-mono">
                Bs. {summary.safeFreight.toFixed(2)}
              </div>
              {summary.totalUnits > 0 && summary.safeFreight > 0 && (
                <div className="text-[11px] text-slate-400">
                  +Bs. {summary.freightPerUnitBob.toFixed(2)} / ud.
                </div>
              )}
            </div>
            <div>
              <div className="text-slate-400">Utilidad Proyectada</div>
              <div
                className={`text-lg font-black font-mono ${
                  summary.projectedProfitCents >= 0 ? "text-[#CEFE00]" : "text-red-400"
                }`}
              >
                {formatCurrency(summary.projectedProfitCents)}
              </div>
            </div>
          </div>

          <Button
            type="button"
            size="lg"
            onClick={handleSaveBatch}
            disabled={createBatchMutation.isPending || summary.totalRows === 0 || cashBoxBlocked}
            className={`shrink-0 gap-2 font-black px-6 h-12 rounded-xl ${
              cashBoxBlocked
                ? "bg-slate-700 text-slate-300"
                : "bg-[#CEFE00] hover:bg-[#d9ff3b] text-[#002D35]"
            }`}
          >
            {cashBoxBlocked ? (
              <>
                <XCircle className="h-5 w-5 text-amber-400" />
                Abre Caja o usa Crédito
              </>
            ) : createBatchMutation.isPending ? (
              <>
                <Sparkles className="h-5 w-5 animate-spin" />
                Registrando {summary.totalUnits} unidades...
              </>
            ) : (
              <>
                <CheckCircle2 className="h-5 w-5" />
                Registrar Lote Completo ({summary.totalUnits} uds.)
              </>
            )}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
