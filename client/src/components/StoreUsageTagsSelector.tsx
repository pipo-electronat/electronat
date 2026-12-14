import React from "react";
import { Briefcase, Gamepad2, GraduationCap, Palette } from "lucide-react";
import { STORE_USAGE_TAGS, StoreUsageTag } from "@shared/storeTags";

const TAG_ICON_MAP: Record<StoreUsageTag, React.ElementType> = {
  office: Briefcase,
  study: GraduationCap,
  design: Palette,
  gaming: Gamepad2,
};

interface StoreUsageTagsSelectorProps {
  value: StoreUsageTag[];
  onChange: (next: StoreUsageTag[]) => void;
  compact?: boolean;
  stopPropagation?: boolean;
  title?: string;
  helperText?: string;
}

export function StoreUsageTagsSelector({
  value,
  onChange,
  compact = false,
  stopPropagation = false,
  title = "Uso recomendado en Tienda Online",
  helperText = "Define en qué filtros (/tienda) aparecerá este equipo: Trabajo, Estudio, Diseño o Gaming.",
}: StoreUsageTagsSelectorProps) {
  const toggleTag = (e: React.MouseEvent, id: StoreUsageTag) => {
    if (stopPropagation) e.stopPropagation();
    const exists = value.includes(id);
    const next = exists ? value.filter((item) => item !== id) : [...value, id];
    onChange(next);
  };

  if (compact) {
    return (
      <div
        className="flex flex-wrap gap-1"
        onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      >
        {STORE_USAGE_TAGS.map((tag) => {
          const Icon = TAG_ICON_MAP[tag.id];
          const active = value.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              onClick={(e) => toggleTag(e, tag.id)}
              title={tag.desc}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border transition-all ${
                active
                  ? "bg-[#002D35] text-[#CEFE00] border-[#002D35] shadow-2xs"
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-400 hover:bg-white"
              }`}
            >
              <Icon className="h-2.5 w-2.5" />
              <span>{tag.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="rounded-xl p-3.5 border border-slate-200/90 bg-slate-50/70 space-y-2.5"
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <div>
        <div className="text-xs font-black text-slate-900">{title}</div>
        {helperText && <p className="text-[11px] text-slate-600 mt-0.5">{helperText}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {STORE_USAGE_TAGS.map((tag) => {
          const Icon = TAG_ICON_MAP[tag.id];
          const active = value.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              onClick={(e) => toggleTag(e, tag.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all active:scale-95 ${
                active
                  ? "bg-[#002D35] text-[#CEFE00] border-[#002D35] shadow-sm"
                  : "bg-white text-slate-700 border-slate-200 hover:border-slate-400"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? "text-[#CEFE00]" : "text-slate-600"}`} />
              <span>{tag.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
