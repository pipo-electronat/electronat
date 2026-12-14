import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Cpu, Plus, Trash2 } from "lucide-react";

export interface HarvestedPartDraft {
  name: string;
  type: "accessory" | "charger" | "other";
  estimatedValue: string; // Bs string
  salePrice: string; // Bs string
  notes?: string;
}

const QUICK_PARTS_PRESETS: Array<{ label: string; type: "accessory" | "charger" | "other" }> = [
  { label: "Memoria RAM", type: "accessory" },
  { label: "SSD / Disco", type: "accessory" },
  { label: "Pantalla / Display", type: "other" },
  { label: "Batería", type: "accessory" },
  { label: "Cargador Original", type: "charger" },
  { label: "Teclado", type: "accessory" },
  { label: "Carcasa / Bisagras", type: "other" },
];

export function HarvestedPartsEditor({
  parts,
  onChange,
  canEditValues = true,
}: {
  parts: HarvestedPartDraft[];
  onChange: (parts: HarvestedPartDraft[]) => void;
  canEditValues?: boolean;
}) {
  const addPart = (name = "", type: "accessory" | "charger" | "other" = "accessory") => {
    onChange([
      ...parts,
      { name, type, estimatedValue: "", salePrice: "", notes: "" },
    ]);
  };

  const updatePart = (idx: number, patch: Partial<HarvestedPartDraft>) => {
    const next = parts.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    onChange(next);
  };

  const removePart = (idx: number) => {
    onChange(parts.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
          <Cpu className="h-4 w-4 text-rose-600" />
          Piezas Recuperables / Despiece para Inventario
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-rose-300 text-rose-700 bg-white hover:bg-rose-50"
          onClick={() => addPart()}
        >
          <Plus className="h-3.5 w-3.5" /> Agregar Pieza
        </Button>
      </div>

      <p className="text-[11px] text-rose-800/80">
        Las piezas registradas aquí se crearán automáticamente en inventario como <strong>Disponibles</strong> vinculadas a este equipo donante.
      </p>

      {/* Atajos rápidos */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PARTS_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => addPart(preset.label, preset.type)}
            className="text-[11px] px-2 py-1 rounded-full bg-white border border-rose-200 text-rose-800 hover:bg-rose-100 transition-colors font-medium"
          >
            + {preset.label}
          </button>
        ))}
      </div>

      {parts.length > 0 && (
        <div className="space-y-2 pt-1">
          {parts.map((part, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white p-2.5 rounded-lg border border-rose-200/80">
              <div className={canEditValues ? "sm:col-span-4" : "sm:col-span-7"}>
                <Label className="text-[10px] text-slate-500">Nombre de pieza *</Label>
                <Input
                  value={part.name}
                  onChange={(e) => updatePart(idx, { name: e.target.value })}
                  placeholder="Ej. RAM 8GB DDR4"
                  className="h-8 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <Label className="text-[10px] text-slate-500">Categoría</Label>
                <Select
                  value={part.type}
                  onValueChange={(v) => updatePart(idx, { type: v as any })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="accessory">Accesorio / Repuesto</SelectItem>
                    <SelectItem value="charger">Cargador</SelectItem>
                    <SelectItem value="other">Otro Componente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {canEditValues && (
                <>
                  <div className="sm:col-span-2">
                    <Label className="text-[10px] text-slate-500">Valor est. (Bs)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={part.estimatedValue}
                      onChange={(e) => updatePart(idx, { estimatedValue: e.target.value })}
                      placeholder="0.00"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label className="text-[10px] text-slate-500">P. Venta (Bs)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={part.salePrice}
                      onChange={(e) => updatePart(idx, { salePrice: e.target.value })}
                      placeholder="0.00"
                      className="h-8 text-xs"
                    />
                  </div>
                </>
              )}
              <div className="sm:col-span-1 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-rose-600 hover:bg-rose-50"
                  onClick={() => removePart(idx)}
                  title="Quitar pieza"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function serializeHarvestedParts(parts: HarvestedPartDraft[]) {
  return parts
    .filter((p) => p.name.trim().length > 0)
    .map((p) => ({
      name: p.name.trim(),
      type: p.type,
      estimatedValue: p.estimatedValue ? Math.max(0, Math.round(parseFloat(p.estimatedValue) * 100)) : 0,
      salePrice: p.salePrice ? Math.max(0, Math.round(parseFloat(p.salePrice) * 100)) : 0,
      notes: p.notes?.trim() || undefined,
    }));
}
