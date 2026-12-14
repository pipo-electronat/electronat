import React, { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Battery,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Cpu,
  Expand,
  Flame,
  Gamepad2,
  GraduationCap,
  HardDrive,
  Laptop,
  Lock,
  MapPin,
  MessageCircle,
  Monitor,
  Package,
  Palette,
  Play,
  PlugZap,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Truck,
  X,
} from "lucide-react";
import {
  STORE_BATTERY_LABELS,
  STORE_TYPE_LABELS,
  buildWhatsappInquiryUrl,
  formatBsPrice,
  getHighlightSpecs,
} from "@/lib/storefront";
import { FullscreenImageLightbox } from "@/components/FullscreenImageLightbox";
import { STORE_USAGE_TAGS, StoreTaskPreset, StoreUsageTag } from "@shared/storeTags";

const TYPE_ICONS: Record<string, React.ElementType> = {
  all: Sparkles,
  laptop: Laptop,
  phone: Smartphone,
  tablet: Tablet,
  monitor: Monitor,
  charger: PlugZap,
  accessory: Package,
  other: Package,
};

const TASK_ICON_MAP: Record<StoreUsageTag, React.ElementType> = {
  office: Briefcase,
  study: GraduationCap,
  design: Palette,
  gaming: Gamepad2,
};

const TASK_SHORTCUTS = STORE_USAGE_TAGS.map((t) => ({
  ...t,
  Icon: TASK_ICON_MAP[t.id],
}));

const GRADE_STYLE: Record<string, { label: string; cls: string }> = {
  A: { label: "Grado A", cls: "bg-[#E6F5EC] text-[#002D35] border-[#B6E2C6]" },
  B: { label: "Grado B", cls: "bg-[#E2F0F2] text-[#002D35] border-[#BAD8DC]" },
  C: { label: "Grado C", cls: "bg-amber-50 text-amber-900 border-amber-200" },
};

export default function Storefront() {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedType, setSelectedType] = useState<string>("all");
  const [selectedBrand, setSelectedBrand] = useState<string>("all");
  const [selectedGrade, setSelectedGrade] = useState<"all" | "A" | "B" | "C">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "available" | "sold">("all");
  const [onlyDeals, setOnlyDeals] = useState(false);
  const [activeTask, setActiveTask] = useState<StoreTaskPreset>("none");
  const [sortBy, setSortBy] = useState<"featured" | "price_asc" | "price_desc" | "newest">("featured");
  const [page, setPage] = useState(1);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  const [quickZoom, setQuickZoom] = useState<{ photos: string[]; title: string } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data: featuredFeed } = trpc.store.getCatalog.useQuery({
    statusFilter: "available",
    sort: "featured",
    page: 1,
    pageSize: 12,
  });

  const { data, isLoading, isFetching } = trpc.store.getCatalog.useQuery({
    search: debouncedSearch || undefined,
    type: selectedType as any,
    brand: selectedBrand !== "all" ? selectedBrand : undefined,
    grade: selectedGrade,
    statusFilter,
    onlyDeals: onlyDeals || undefined,
    usageTask: activeTask !== "none" ? activeTask : undefined,
    sort: sortBy,
    page,
    pageSize: 12,
  });

  const company: any = data?.company || featuredFeed?.company;
  const items = (data?.items || []) as any[];
  const stats = data?.stats || { totalVisible: 0, availableTotal: 0, dealsTotal: 0, soldTotal: 0 };
  const facets = data?.facets || { byType: {}, brands: [], branches: [] };

  const heroSlides = useMemo(() => {
    const slides: Array<{
      key: string;
      kind: "banner" | "unit";
      pureBanner?: boolean;
      image: string | null;
      badge?: string;
      code?: string;
      title: string;
      priceText?: string;
      originalPriceText?: string;
      subtitle?: string;
      href: string;
      ctaLabel: string;
    }> = [];

    const customBanners = Array.isArray(company?.storeBanners) ? company.storeBanners : [];
    for (const b of customBanners) {
      if (!b?.image) continue;
      const cleanCode = String(b.linkCode || "").trim();
      const hasCopy = Boolean(b.title?.trim() || b.subtitle?.trim());
      slides.push({
        key: `banner-${b.id}`,
        kind: "banner",
        pureBanner: !hasCopy,
        image: b.image,
        badge: b.badge?.trim() || undefined,
        code: cleanCode || undefined,
        title: b.title?.trim() || "",
        subtitle: b.subtitle?.trim() || undefined,
        href: cleanCode ? `/tienda/equipo/${encodeURIComponent(cleanCode)}` : "/tienda",
        ctaLabel: b.ctaLabel?.trim() || (cleanCode ? "Ver equipo" : "Explorar catálogo"),
      });
    }

    const includeUnits = company?.storeCarouselIncludeUnits ?? true;
    if (includeUnits || slides.length === 0) {
      const source = (featuredFeed?.items?.length ? featuredFeed.items : items) as any[];
      const withPhotos = source.filter((item) => Boolean(item.mainPhoto));
      const unitList = (withPhotos.length > 0 ? withPhotos : source).slice(0, 6);

      for (const u of unitList) {
        slides.push({
          key: `unit-${u.code}`,
          kind: "unit",
          image: u.mainPhoto || null,
          badge: u.hasDeal ? `-${u.discountPct}% OFERTA` : "DESTACADO",
          code: u.code,
          title: `${u.brand} ${u.model}`,
          priceText: u.effectivePrice > 0 ? formatBsPrice(u.effectivePrice) : "Consultar",
          originalPriceText: u.hasDeal ? formatBsPrice(u.salePrice) : undefined,
          href: `/tienda/equipo/${encodeURIComponent(u.code)}`,
          ctaLabel: "Ver equipo",
        });
      }

      // Si solo hay 1-2 slides pero ese equipo tiene múltiples fotos, rotar entre ellas
      if (slides.length < 3 && withPhotos.length > 0) {
        const primary = withPhotos[0];
        const extras: string[] = Array.isArray(primary.extraPhotos) ? primary.extraPhotos : [];
        extras.forEach((photoUrl, idx) => {
          slides.push({
            key: `unit-${primary.code}-extra-${idx}`,
            kind: "unit",
            image: photoUrl,
            badge: primary.hasDeal ? `-${primary.discountPct}% OFERTA` : `VISTA ${idx + 2}`,
            code: primary.code,
            title: `${primary.brand} ${primary.model}`,
            priceText: primary.effectivePrice > 0 ? formatBsPrice(primary.effectivePrice) : "Consultar",
            originalPriceText: primary.hasDeal ? formatBsPrice(primary.salePrice) : undefined,
            href: `/tienda/equipo/${encodeURIComponent(primary.code)}`,
            ctaLabel: "Ver equipo",
          });
        });
      }
    }

    return slides.slice(0, 10);
  }, [company?.storeBanners, company?.storeCarouselIncludeUnits, featuredFeed?.items, items]);

  useEffect(() => {
    if (heroSlides.length <= 1 || heroPaused) return;
    const timer = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % heroSlides.length);
    }, 3800);
    return () => clearInterval(timer);
  }, [heroSlides.length, heroPaused]);

  const safeHeroIdx = heroSlides.length > 0 ? heroIdx % heroSlides.length : 0;
  const activeHero = heroSlides[safeHeroIdx] || null;

  const totalPages = data?.totalPages || 1;

  useEffect(() => {
    if (company?.name) {
      document.title = `${company.name} · Catálogo Online`;
    }
  }, [company?.name]);

  const categoryTabs = useMemo(() => {
    const orderedKeys = ["all", "laptop", "phone", "tablet", "monitor", "charger", "accessory", "other"];
    return orderedKeys
      .filter((key) => key === "all" || (facets.byType?.[key] || 0) > 0)
      .map((key) => ({
        key,
        label: STORE_TYPE_LABELS[key] || key,
        count: key === "all" ? stats.totalVisible : facets.byType?.[key] || 0,
        Icon: TYPE_ICONS[key] || Package,
      }));
  }, [facets.byType, stats.totalVisible]);

  const clearFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setSelectedType("all");
    setSelectedBrand("all");
    setSelectedGrade("all");
    setStatusFilter("all");
    setOnlyDeals(false);
    setActiveTask("none");
    setSortBy("featured");
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(debouncedSearch) ||
    selectedType !== "all" ||
    selectedBrand !== "all" ||
    selectedGrade !== "all" ||
    statusFilter !== "all" ||
    onlyDeals ||
    activeTask !== "none";

  const activeFeedHeading = useMemo(() => {
    if (activeTask !== "none") {
      const t = TASK_SHORTCUTS.find((x) => x.id === activeTask);
      return `Recomendados para ${t?.label} — ${t?.desc}`;
    }
    if (onlyDeals) return "Equipos con descuento activo hoy";
    if (statusFilter === "sold") return "Últimos equipos vendidos (prueba de rotación)";
    if (statusFilter === "available") return "Equipos verificados disponibles para entrega inmediata";
    if (selectedType !== "all") return `Catálogo de ${STORE_TYPE_LABELS[selectedType] || selectedType}`;
    return "Selección verificada en tienda · Haz clic en un equipo para ver specs, fotos HD y video";
  }, [activeTask, onlyDeals, statusFilter, selectedType]);

  const generalWhatsappUrl = buildWhatsappInquiryUrl({
    whatsapp: company?.whatsapp || company?.phone,
    customPrompt: `Hola! Estuve viendo la tienda online de ${company?.name || "la tienda"} y quisiera asesoría para elegir un equipo.`,
  });

  return (
    <div
      className="relative min-h-dvh text-[#002D35] flex flex-col selection:bg-[#CEFE00] selection:text-[#002D35] overflow-x-hidden"
      style={{ fontFamily: "'Special Gothic', 'Plus Jakarta Sans', 'Poppins', sans-serif" }}
    >
      {/* Fondo Degradado Fijo al Viewport — Siempre visible en dispositivos móviles al hacer scroll */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none"
        style={{
          backgroundImage: [
            "radial-gradient(circle at 90% 8%, rgba(206, 254, 0, 0.28) 0%, rgba(206, 254, 0, 0) 44%)",
            "radial-gradient(circle at 8% 36%, rgba(84, 181, 196, 0.34) 0%, rgba(84, 181, 196, 0) 52%)",
            "radial-gradient(circle at 86% 84%, rgba(114, 198, 210, 0.32) 0%, rgba(114, 198, 210, 0) 48%)",
            "linear-gradient(160deg, #7DC6D0 0%, #B4E1E7 28%, #EBF7F9 58%, #FFFFFF 82%, #BCE3E8 100%)",
          ].join(", "),
        }}
      />

      {/* ═══════════ STICKY CLEAN HEADER ═══════════ */}
      <header className="sticky top-0 z-40 bg-[#A7DCE3]/70 backdrop-blur-xl border-b border-[#002D35]/10">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2.5 sm:gap-4">
          <Link href="/tienda" className="flex items-center gap-2.5 shrink-0 group">
            {company?.logo ? (
              <img
                src={company.logo}
                alt={company.name}
                className="h-9 w-9 rounded-full object-contain bg-white p-0.5 border border-[#002D35]/15 shadow-xs"
              />
            ) : (
              <div className="h-9 w-9 rounded-full bg-[#002D35] text-[#CEFE00] flex items-center justify-center font-bold text-xs shadow-sm">
                MP
              </div>
            )}
            <div className="leading-tight">
              <div className="font-bold text-sm sm:text-base tracking-tight text-[#002D35] truncate max-w-[140px] sm:max-w-[240px]">
                {company?.name || "ELECTRONAT"}
              </div>
              <div className="text-[10px] font-medium text-[#002D35]/65 hidden sm:flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {company?.city || "Bolivia"} · Tienda Online
              </div>
            </div>
          </Link>

          {/* Search Pill Bar */}
          <div className="flex-1 max-w-xl relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#002D35]/50" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Buscar equipo, marca, RAM o código..."
              className="pl-9 sm:pl-10 pr-8 h-9 sm:h-10 rounded-full bg-white border-[#002D35]/12 text-[#002D35] placeholder:text-[#002D35]/45 focus:border-[#002D35] text-xs sm:text-sm shadow-2xs"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#002D35]/50 hover:text-[#002D35]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <a
              href={generalWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-4 rounded-full bg-[#CEFE00] hover:bg-[#d8ff2e] text-[#002D35] font-bold text-xs shadow-sm transition-transform active:scale-95 border border-[#002D35]/10"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">WhatsApp</span>
            </a>
            <Link
              href="/login"
              className="inline-flex items-center justify-center h-9 w-9 sm:w-auto sm:px-3 rounded-full bg-white hover:bg-white/80 text-[#002D35]/70 hover:text-[#002D35] border border-[#002D35]/10 text-[11px] font-semibold transition-colors"
              title="Acceso interno del sistema"
            >
              <Lock className="h-3.5 w-3.5" />
              <span className="hidden lg:inline ml-1">Sistema</span>
            </Link>
          </div>
        </div>
      </header>

      {/* ═══════════ CARRUSEL AUTOMÁTICO DE IMÁGENES + FILTROS LIMPIOS ═══════════ */}
      <section className="relative z-10 max-w-7xl w-full mx-auto px-3 sm:px-6 pt-3 sm:pt-5 space-y-3">
        {/* Auto-Sliding Showcase Banner */}
        <div
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onTouchStart={(e) => setTouchStartX(e.touches[0]?.clientX ?? null)}
          onTouchEnd={(e) => {
            if (touchStartX === null || heroSlides.length <= 1) return;
            const endX = e.changedTouches[0]?.clientX ?? touchStartX;
            const diff = touchStartX - endX;
            if (Math.abs(diff) > 35) {
              setHeroIdx((i) =>
                diff > 0
                  ? (i + 1) % heroSlides.length
                  : (i - 1 + heroSlides.length) % heroSlides.length
              );
            }
            setTouchStartX(null);
          }}
          className="relative rounded-3xl overflow-hidden border border-white/80 shadow-sm"
          style={{
            background: "linear-gradient(135deg, #98D3DC 0%, #D6EFF2 50%, #FFFFFF 100%)",
          }}
        >
          {activeHero ? (
            <AnimatePresence mode="wait">
              <motion.div
                key={activeHero.key}
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.35, ease: "easeOut" }}
              >
                {activeHero.pureBanner ? (
                  activeHero.code ? (
                    <Link
                      href={activeHero.href}
                      className="block relative h-[185px] sm:h-[260px] w-full overflow-hidden"
                    >
                      {activeHero.image && (
                        <img
                          src={activeHero.image}
                          alt={activeHero.badge || "Banner promocional"}
                          className="w-full h-full object-cover"
                        />
                      )}
                      {activeHero.badge && (
                        <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#CEFE00] text-[#002D35] text-[10px] sm:text-xs font-bold shadow">
                          {activeHero.badge}
                        </span>
                      )}
                      <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#002D35] text-[#CEFE00] text-[11px] font-bold shadow">
                        {activeHero.ctaLabel}
                        <ChevronsRight className="h-3.5 w-3.5" />
                      </span>
                    </Link>
                  ) : (
                    <div className="block relative h-[185px] sm:h-[260px] w-full overflow-hidden">
                      {activeHero.image && (
                        <img
                          src={activeHero.image}
                          alt={activeHero.badge || "Banner promocional"}
                          className="w-full h-full object-cover"
                        />
                      )}
                      {activeHero.badge && (
                        <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#CEFE00] text-[#002D35] text-[10px] sm:text-xs font-bold shadow">
                          {activeHero.badge}
                        </span>
                      )}
                    </div>
                  )
                ) : (
                  <div className="grid grid-cols-12 items-center min-h-[175px] sm:min-h-[245px] p-4 sm:p-7 gap-3 sm:gap-6">
                    {/* Texto + CTA rápido */}
                    <div className="col-span-7 sm:col-span-6 space-y-2 sm:space-y-3 z-10">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeHero.badge && (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#CEFE00] text-[#002D35] text-[10px] sm:text-xs font-bold shadow-2xs">
                            {activeHero.badge}
                          </span>
                        )}
                        {activeHero.code && (
                          <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/85 text-[#002D35]">
                            {activeHero.code}
                          </span>
                        )}
                      </div>

                      <Link href={activeHero.href} className="block group">
                        <h1 className="text-base sm:text-2xl lg:text-3xl font-bold text-[#002D35] leading-tight line-clamp-2 group-hover:underline">
                          {activeHero.title}
                        </h1>
                      </Link>

                      {activeHero.subtitle && (
                        <p className="text-xs sm:text-sm text-[#002D35]/75 line-clamp-2">
                          {activeHero.subtitle}
                        </p>
                      )}

                      {activeHero.priceText && (
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-lg sm:text-2xl font-bold text-[#002D35]">
                            {activeHero.priceText}
                          </span>
                          {activeHero.originalPriceText && (
                            <span className="text-xs text-[#002D35]/50 line-through font-semibold">
                              {activeHero.originalPriceText}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-0.5">
                        <Link
                          href={activeHero.href}
                          className="inline-flex items-center gap-1.5 h-8 sm:h-10 px-3.5 sm:px-5 rounded-full bg-[#002D35] hover:bg-[#001d22] text-[#CEFE00] font-bold text-[11px] sm:text-xs shadow-md transition-transform active:scale-95"
                        >
                          <span>{activeHero.ctaLabel}</span>
                          <ChevronsRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>

                    {/* Imagen flotante del producto / banner */}
                    <Link
                      href={activeHero.href}
                      className="col-span-5 sm:col-span-6 h-[145px] sm:h-[220px] flex items-center justify-center relative"
                    >
                      {activeHero.image ? (
                        <img
                          src={activeHero.image}
                          alt={activeHero.title || "Equipo destacado"}
                          className="max-h-full max-w-full object-contain rounded-2xl drop-shadow-md hover:scale-105 transition-transform duration-500"
                        />
                      ) : (
                        <Laptop className="h-16 w-16 sm:h-24 sm:w-24 text-[#002D35]/25" />
                      )}
                    </Link>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          ) : (
            <div className="h-[160px] sm:h-[210px] flex items-center justify-center text-xs font-bold text-[#002D35]/60">
              Cargando equipos destacados...
            </div>
          )}

          {/* Controles prev / next y puntos visibles también en móvil */}
          {heroSlides.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setHeroIdx((i) => (i - 1 + heroSlides.length) % heroSlides.length)}
                className="flex absolute left-2 top-1/2 -translate-y-1/2 h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-white/85 hover:bg-[#CEFE00] text-[#002D35] border border-[#002D35]/10 shadow-sm items-center justify-center z-20 transition-colors"
                aria-label="Anterior destacado"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setHeroIdx((i) => (i + 1) % heroSlides.length)}
                className="flex absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-white/85 hover:bg-[#CEFE00] text-[#002D35] border border-[#002D35]/10 shadow-sm items-center justify-center z-20 transition-colors"
                aria-label="Siguiente destacado"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 z-20 bg-white/70 backdrop-blur-sm px-2 py-1 rounded-full">
                {heroSlides.map((s, idx) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setHeroIdx(idx)}
                    aria-label={`Ver slide ${idx + 1}`}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === safeHeroIdx ? "w-5 bg-[#002D35]" : "w-1.5 bg-[#002D35]/35 hover:bg-[#002D35]/60"
                    }`}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        {/* Quick Task Shortcuts Row ("Colecciones por necesidad", separated from categories!) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 snap-x">
          <span className="text-[11px] font-bold text-[#002D35]/70 shrink-0 mr-1 hidden sm:inline">
            ¿Para qué lo necesitas?
          </span>
          {TASK_SHORTCUTS.map(({ id, label, Icon }) => {
            const active = activeTask === id;
            return (
              <motion.button
                key={id}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => {
                  setActiveTask((prev) => (prev === id ? "none" : id));
                  setPage(1);
                }}
                className={`snap-start shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                  active
                    ? "bg-[#002D35] text-[#CEFE00] border-[#002D35] shadow-sm"
                    : "bg-white/90 text-[#002D35] border-[#002D35]/12 hover:border-[#002D35]/40"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? "text-[#CEFE00]" : "text-[#002D35]"}`} />
                <span>{label}</span>
              </motion.button>
            );
          })}
        </div>

        {/* Clean Product Categories Row */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 snap-x">
          {categoryTabs.map(({ key, label, count, Icon }) => {
            const active = selectedType === key;
            return (
              <motion.button
                key={key}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => {
                  setSelectedType(key);
                  setPage(1);
                }}
                className={`snap-start shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border transition-all ${
                  active
                    ? "bg-[#CEFE00] text-[#002D35] border-[#002D35]/20 shadow-sm"
                    : "bg-white/90 text-[#002D35]/80 border-[#002D35]/10 hover:bg-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5 text-[#002D35]" />
                <span>{label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    active ? "bg-[#002D35] text-[#CEFE00]" : "bg-[#DCEBEC] text-[#002D35]"
                  }`}
                >
                  {count}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Filter & Sort Single Scrollable Strip (clean on mobile without 3-row box!) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 snap-x">
          {/* Animated Pill Switch (#002D35 active pill!) */}
          <div className="shrink-0 inline-flex rounded-full bg-white/95 p-1 border border-[#002D35]/10 shadow-2xs">
            {(
              [
                { id: "all", label: "Todos" },
                { id: "available", label: "Disponibles" },
                { id: "sold", label: "Vendidos" },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.id);
                    if (tab.id === "sold") setOnlyDeals(false);
                    setPage(1);
                  }}
                  className={`relative px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                    active ? "text-[#CEFE00]" : "text-[#002D35]/70 hover:text-[#002D35]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="storeStatusPill"
                      className="absolute inset-0 rounded-full bg-[#002D35]"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => {
              setOnlyDeals((v) => !v);
              if (!onlyDeals && statusFilter === "sold") setStatusFilter("available");
              setPage(1);
            }}
            className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-xs font-bold transition-all ${
              onlyDeals
                ? "bg-[#CEFE00] text-[#002D35] border-[#002D35]/30 shadow-xs"
                : "bg-white/95 text-[#002D35] border-[#002D35]/10 hover:bg-white"
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            Ofertas
          </motion.button>

          {facets.brands.length > 0 && (
            <Select
              value={selectedBrand}
              onValueChange={(val) => {
                setSelectedBrand(val);
                setPage(1);
              }}
            >
              <SelectTrigger className="shrink-0 h-8 w-[115px] text-xs font-semibold rounded-full bg-white/95 border-[#002D35]/10 text-[#002D35]">
                <SelectValue placeholder="Marca" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Marcas</SelectItem>
                {facets.brands.map((b) => (
                  <SelectItem key={b} value={b}>
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select
            value={selectedGrade}
            onValueChange={(val: any) => {
              setSelectedGrade(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="shrink-0 h-8 w-[108px] text-xs font-semibold rounded-full bg-white/95 border-[#002D35]/10 text-[#002D35]">
              <SelectValue placeholder="Grado" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Grados</SelectItem>
              <SelectItem value="A">Grado A</SelectItem>
              <SelectItem value="B">Grado B</SelectItem>
              <SelectItem value="C">Grado C</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={sortBy}
            onValueChange={(val: any) => {
              setSortBy(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="shrink-0 h-8 w-[130px] text-xs font-semibold rounded-full bg-white/95 border-[#002D35]/10 text-[#002D35]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="featured">Destacados</SelectItem>
              <SelectItem value="price_asc">Menor precio</SelectItem>
              <SelectItem value="price_desc">Mayor precio</SelectItem>
              <SelectItem value="newest">Recién llegados</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearFilters}
              className="shrink-0 h-8 text-xs font-bold text-[#002D35] hover:bg-white rounded-full"
            >
              Limpiar
            </Button>
          )}
        </div>
      </section>

      {/* ═══════════ PRODUCT FEED WITH CLEAR SECTION EXPLANATION ═══════════ */}
      <main className="relative z-10 max-w-7xl w-full mx-auto px-3 sm:px-6 pb-20 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5 px-1">
          <div className="text-xs font-semibold text-[#002D35]/80">{activeFeedHeading}</div>
          <div className="text-xs text-[#002D35]/70">
            <strong className="text-[#002D35]">{data?.total ?? items.length}</strong> resultados
            {isFetching && !isLoading ? " · Actualizando..." : ""}
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="bg-white rounded-3xl border border-[#002D35]/10 overflow-hidden animate-pulse">
                <div className="h-40 sm:h-52 bg-[#EAF3F4]" />
                <div className="p-3 sm:p-4 space-y-2.5">
                  <div className="h-3 w-16 bg-[#DCEBEC] rounded-full" />
                  <div className="h-4 w-3/4 bg-[#DCEBEC] rounded-full" />
                  <div className="h-9 w-full bg-[#DCEBEC] rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white rounded-3xl border border-[#002D35]/10 p-8 sm:p-10 text-center max-w-lg mx-auto my-8 space-y-3 shadow-sm"
          >
            <div className="mx-auto h-14 w-14 rounded-full bg-[#DCEBEC] flex items-center justify-center text-[#002D35]">
              <Search className="h-6 w-6" />
            </div>
            <h2 className="font-bold text-lg text-[#002D35]">No encontramos equipos con esos filtros</h2>
            <p className="text-xs text-[#002D35]/70 leading-relaxed">
              Tenemos rotación constante todos los días. Limpia los filtros o escríbenos por WhatsApp qué equipo o presupuesto buscas y te avisamos al instante.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {hasActiveFilters && (
                <Button
                  variant="outline"
                  onClick={clearFilters}
                  className="rounded-full text-xs font-bold border-[#002D35]/20 text-[#002D35]"
                >
                  Ver todo el catálogo
                </Button>
              )}
              <a
                href={generalWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#CEFE00] hover:bg-[#d8ff2e] text-[#002D35] font-bold text-xs shadow-sm"
              >
                <MessageCircle className="h-4 w-4" />
                Consultar por WhatsApp
              </a>
            </div>
          </motion.div>
        ) : (
          <AnimatePresence mode="popLayout">
            {/* 2 columnas compactas en móviles (según referencia #3) hasta 4 cols en desktop */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-5">
              {items.map((item: any, idx: number) => {
                const isSold = item.status === "sold";
                const isReserved = item.status === "reserved";
                const gradeCfg = GRADE_STYLE[item.grade] || GRADE_STYLE.B;
                const specsChips = getHighlightSpecs(item.specs, 2);
                const batteryText = STORE_BATTERY_LABELS[item.batteryHealth];
                const waUrl = buildWhatsappInquiryUrl({
                  whatsapp: company?.whatsapp || company?.phone,
                  product: item,
                });
                const detailHref = `/tienda/equipo/${encodeURIComponent(item.code)}`;

                return (
                  <motion.article
                    key={`${item.code}-${item.id}`}
                    layout
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.25, delay: Math.min(idx * 0.025, 0.2) }}
                    whileHover={isSold ? undefined : { y: -4 }}
                    className={`group rounded-2xl sm:rounded-3xl bg-white border overflow-hidden flex flex-col justify-between transition-all duration-300 ${
                      isSold
                        ? "border-[#002D35]/10 opacity-85 hover:opacity-100"
                        : "border-[#002D35]/10 hover:border-[#002D35]/35 shadow-xs hover:shadow-[0_14px_30px_-10px_rgba(0,45,53,0.18)]"
                    }`}
                  >
                    <div>
                      {/* Studio Photo Container (#DCEBEC / #EAF3F4 surface matching Image 1 & 2) */}
                      <div className="relative h-40 sm:h-52 bg-[#EAF3F4] overflow-hidden">
                        <Link href={detailHref} className="block w-full h-full">
                          {item.mainPhoto ? (
                            <img
                              src={item.mainPhoto}
                              alt={`${item.brand} ${item.model}`}
                              loading="lazy"
                              className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 ${
                                isSold ? "grayscale-[45%] brightness-90" : ""
                              }`}
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-[#002D35]/30 gap-1.5">
                              {item.type === "laptop" ? (
                                <Laptop className="h-10 w-10 sm:h-12 sm:w-12" />
                              ) : (
                                <Package className="h-10 w-10 sm:h-12 sm:w-12" />
                              )}
                              <span className="text-[10px] font-semibold">Sin foto</span>
                            </div>
                          )}
                        </Link>

                        {/* Top Left Status Pill + Top Right Circular White Icon Button */}
                        <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1 pointer-events-none">
                          {isSold ? (
                            <span className="px-2 py-0.5 rounded-full bg-[#002D35] text-white font-bold text-[9px] sm:text-[10px] tracking-wide uppercase">
                              Vendido
                            </span>
                          ) : isReserved ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-300 text-[#002D35] font-bold text-[9px] sm:text-[10px] tracking-wide uppercase">
                              Reservado
                            </span>
                          ) : item.hasDeal ? (
                            <span className="px-2 py-0.5 rounded-full bg-[#CEFE00] text-[#002D35] font-bold text-[9px] sm:text-[10px] shadow-xs border border-[#002D35]/15">
                              -{item.discountPct}%
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-white/95 text-[#002D35] font-bold text-[9px] sm:text-[10px] shadow-xs border border-[#002D35]/10">
                              {item.isFungible ? `Stock: ${item.stockCount}` : "Pieza única"}
                            </span>
                          )}

                          {/* Circular White Zoom Button matching Reference Image 2 top-right circular icons */}
                          {item.mainPhoto && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setQuickZoom({
                                  photos: [item.mainPhoto],
                                  title: `${item.brand} ${item.model} (${item.code})`,
                                });
                              }}
                              className="pointer-events-auto h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-white/95 hover:bg-[#CEFE00] text-[#002D35] shadow-sm border border-[#002D35]/10 flex items-center justify-center transition-colors"
                              title="Ampliar foto en pantalla completa"
                            >
                              <Expand className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {isSold && (
                          <div className="absolute inset-0 bg-[#002D35]/20 flex items-center justify-center pointer-events-none">
                            <span className="px-3 py-1 rounded-full bg-[#002D35]/95 text-[#CEFE00] font-bold text-xs tracking-[0.18em] border border-white/20 -rotate-6 shadow-md">
                              VENDIDO
                            </span>
                          </div>
                        )}

                        {/* Bottom Media Pills */}
                        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
                          {item.photoCount > 1 ? (
                            <span className="px-2 py-0.5 rounded-full bg-white/90 text-[#002D35] text-[9px] sm:text-[10px] font-bold shadow-2xs">
                              1/{item.photoCount}
                            </span>
                          ) : (
                            <span />
                          )}

                          {item.tiktokUrl && (
                            <Link
                              href={detailHref}
                              className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#002D35] text-[#CEFE00] text-[9px] sm:text-[10px] font-bold shadow-sm hover:scale-105 transition-transform"
                            >
                              <Play className="h-2.5 w-2.5 fill-current" />
                              Video
                            </Link>
                          )}
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-3 sm:p-4 space-y-2">
                        <div className="flex items-center justify-between gap-1 flex-wrap">
                          <span className="font-mono text-[9px] sm:text-[10px] font-bold text-[#002D35] bg-[#EAF3F4] px-1.5 sm:px-2 py-0.5 rounded-full border border-[#002D35]/10">
                            {item.code}
                          </span>
                          {!item.isFungible && (
                            <Badge variant="outline" className={`text-[9px] sm:text-[10px] font-bold ${gradeCfg.cls}`}>
                              {gradeCfg.label}
                            </Badge>
                          )}
                        </div>

                        <Link href={detailHref} className="block">
                          <h3 className="font-bold text-[#002D35] text-xs sm:text-[15px] leading-snug group-hover:underline line-clamp-2">
                            {item.brand} {item.model}
                          </h3>
                        </Link>

                        {specsChips.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {specsChips.map((chip) => (
                              <span
                                key={chip.key}
                                className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-semibold bg-[#F3F8F9] text-[#002D35]/85 border border-[#002D35]/10 px-1.5 sm:px-2 py-0.5 rounded-full max-w-full truncate"
                              >
                                {chip.key === "cpu" && <Cpu className="h-2.5 w-2.5 shrink-0" />}
                                {(chip.key === "ram" || chip.key === "storage") && (
                                  <HardDrive className="h-2.5 w-2.5 shrink-0" />
                                )}
                                <span className="truncate">{chip.value}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {(item.condition || batteryText) && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#002D35]/70 font-medium">
                            {item.condition && <span>Est. {item.condition}/10</span>}
                            {batteryText && (
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 font-bold">
                                <Battery className="h-3 w-3" />
                                {batteryText.replace("Batería ", "")}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Signature #002D35 + #CEFE00 Capsule Footer matching Reference Design */}
                    <div className="p-2.5 sm:p-3.5 pt-0 space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <div>
                          {item.hasDeal && !isSold && (
                            <span className="text-[10px] sm:text-xs text-[#002D35]/45 line-through font-semibold mr-1.5">
                              {formatBsPrice(item.salePrice)}
                            </span>
                          )}
                          <span className={`text-sm sm:text-lg font-bold ${isSold ? "text-[#002D35]/45" : "text-[#002D35]"}`}>
                            {item.effectivePrice > 0 ? formatBsPrice(item.effectivePrice) : "Consultar"}
                          </span>
                        </div>
                        {item.branchName && (
                          <span className="hidden sm:inline-flex items-center gap-0.5 text-[10px] text-[#002D35]/55 truncate max-w-[95px]">
                            <MapPin className="h-2.5 w-2.5 shrink-0" />
                            {item.branchName}
                          </span>
                        )}
                      </div>

                      {/* Signature Pill Bar (#002D35 dark pill wrapping >>>> + #CEFE00 button!) */}
                      <div className="rounded-full bg-[#002D35] p-1 flex items-center justify-between gap-1 shadow-sm">
                        <Link
                          href={detailHref}
                          className="pl-2.5 sm:pl-3 pr-1 text-[10px] sm:text-[11px] font-semibold text-white/90 hover:text-[#CEFE00] transition-colors flex items-center gap-0.5 truncate"
                        >
                          <span>Ficha</span>
                          <ChevronsRight className="h-3.5 w-3.5 text-[#CEFE00]/75 hidden sm:inline" />
                        </Link>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center justify-center gap-1 h-7 sm:h-8 px-2.5 sm:px-3.5 rounded-full text-[10px] sm:text-[11px] font-bold transition-transform active:scale-95 shrink-0 ${
                            isSold
                              ? "bg-white/15 hover:bg-white/25 text-white"
                              : "bg-[#CEFE00] hover:bg-[#dcff47] text-[#002D35]"
                          }`}
                        >
                          <MessageCircle className="h-3 w-3" />
                          <span>{isSold ? "Similar" : "Pedir"}</span>
                        </a>
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          </AnimatePresence>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 mt-8">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-full gap-1 text-xs font-bold border-[#002D35]/15 bg-white text-[#002D35]"
            >
              <ChevronLeft className="h-4 w-4" />
              Anterior
            </Button>
            <span className="text-xs font-bold text-[#002D35] px-3">
              Página {page} de {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-full gap-1 text-xs font-bold border-[#002D35]/15 bg-white text-[#002D35]"
            >
              Siguiente
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="relative z-10 bg-white/80 backdrop-blur-md border-t border-[#002D35]/10 py-6 text-xs text-[#002D35]/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>
            <strong className="text-[#002D35]">{company?.name || "ELECTRONAT"}</strong> ·{" "}
            {company?.address || company?.city || "Bolivia"}
          </div>
          <div className="flex items-center gap-4">
            <a
              href={generalWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#002D35] font-bold hover:underline"
            >
              WhatsApp: {company?.whatsapp || company?.phone}
            </a>
            <Link href="/login" className="text-[#002D35]/50 hover:text-[#002D35]">
              Acceso Interno
            </Link>
          </div>
        </div>
      </footer>

      {/* Signature Floating Capsule WhatsApp Pill */}
      <motion.a
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.95 }}
        href={generalWhatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Consultar por WhatsApp"
        className="fixed bottom-4 right-4 z-40 rounded-full bg-[#002D35] p-1.5 pr-2 text-white flex items-center gap-2 shadow-xl border border-white/15"
      >
        <span className="pl-2.5 text-xs font-bold hidden sm:inline">Asesoría en línea</span>
        <ChevronsRight className="h-4 w-4 text-[#CEFE00] hidden sm:inline" />
        <span className="h-9 px-3.5 rounded-full bg-[#CEFE00] text-[#002D35] font-bold text-xs inline-flex items-center gap-1.5">
          <MessageCircle className="h-4 w-4" />
          WhatsApp
        </span>
      </motion.a>

      {/* Fullscreen Lightbox */}
      <FullscreenImageLightbox
        open={Boolean(quickZoom)}
        onOpenChange={(open) => {
          if (!open) setQuickZoom(null);
        }}
        photos={quickZoom?.photos || []}
        title={quickZoom?.title}
      />
    </div>
  );
}
