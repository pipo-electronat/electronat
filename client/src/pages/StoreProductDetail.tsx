import React, { useEffect, useState } from "react";
import { Link, useRoute } from "wouter";
import { motion } from "framer-motion";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  ArrowLeft,
  Battery,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Copy,
  Cpu,
  Expand,
  ExternalLink,
  HardDrive,
  Laptop,
  MapPin,
  MessageCircle,
  Package,
  Play,
  ShieldCheck,
  Sparkles,
  Tag,
  Truck,
  Video,
  ZoomIn,
} from "lucide-react";
import {
  STORE_BATTERY_LABELS,
  STORE_SPEC_LABELS,
  STORE_TYPE_LABELS,
  buildWhatsappInquiryUrl,
  formatBsPrice,
} from "@/lib/storefront";
import { FullscreenImageLightbox } from "@/components/FullscreenImageLightbox";

export default function StoreProductDetail() {
  const [, params] = useRoute("/tienda/equipo/:code");
  const code = params?.code ? decodeURIComponent(params.code) : "";
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  const { data, isLoading, error } = trpc.store.getUnitDetail.useQuery(
    { code },
    { enabled: Boolean(code) }
  );

  const product = data?.product;
  const videoMeta = data?.videoMeta;
  const company = data?.company;
  const similarUnits = data?.similarUnits || [];

  useEffect(() => {
    setActivePhotoIdx(0);
    setIsLightboxOpen(false);
  }, [code]);

  useEffect(() => {
    if (product) {
      document.title = `${product.brand} ${product.model} (${product.code}) · ${company?.name || "Tienda Online"}`;
    }
  }, [product, company?.name]);

  const copyLink = () => {
    if (typeof window !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      toast.success("Enlace del equipo copiado");
    }
  };

  if (isLoading) {
    return (
      <div
        className="min-h-screen bg-[#DCEBEC] flex items-center justify-center p-6 text-[#002D35]"
        style={{ fontFamily: "'Special Gothic', 'Plus Jakarta Sans', 'Poppins', sans-serif" }}
      >
        <div className="text-center space-y-3">
          <div className="h-10 w-10 rounded-full border-4 border-[#002D35]/15 border-t-[#002D35] animate-spin mx-auto" />
          <p className="text-xs font-bold text-[#002D35]/70">Cargando ficha técnica...</p>
        </div>
      </div>
    );
  }

  if (error || !product) {
    const waUrl = buildWhatsappInquiryUrl({
      whatsapp: company?.whatsapp || company?.phone,
      customPrompt: `Hola! Buscaba el equipo con código ${code}, pero ya no aparece publicado. ¿Tienen alguno similar?`,
    });
    return (
      <div
        className="min-h-screen bg-[#DCEBEC] text-[#002D35] flex flex-col items-center justify-center p-6 text-center space-y-4"
        style={{ fontFamily: "'Special Gothic', 'Plus Jakarta Sans', 'Poppins', sans-serif" }}
      >
        <div className="h-16 w-16 rounded-full bg-white border border-[#002D35]/10 flex items-center justify-center text-[#002D35] shadow-sm">
          <Package className="h-8 w-8" />
        </div>
        <h1 className="text-xl font-bold">Equipo no disponible o retirado</h1>
        <p className="text-sm text-[#002D35]/75 max-w-md">
          Es posible que este equipo ya haya sido vendido o retirado del catálogo web. Mira nuestro inventario actual o escríbenos por WhatsApp.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/tienda">
            <Button variant="outline" className="rounded-full gap-1.5 font-bold border-[#002D35]/20 bg-white text-[#002D35]">
              <ArrowLeft className="h-4 w-4" />
              Volver a la tienda
            </Button>
          </Link>
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-[#CEFE00] hover:bg-[#dcff47] text-[#002D35] font-bold text-xs shadow-sm"
          >
            <MessageCircle className="h-4 w-4" />
            Consultar por WhatsApp
          </a>
        </div>
      </div>
    );
  }

  const photos: string[] = product.photos?.length ? product.photos : product.mainPhoto ? [product.mainPhoto] : [];
  const isSold = product.status === "sold";
  const isReserved = product.status === "reserved";
  const batteryText = STORE_BATTERY_LABELS[product.batteryHealth];
  const mainWaUrl = buildWhatsappInquiryUrl({
    whatsapp: company?.whatsapp || company?.phone,
    product,
  });

  const specEntries = Object.entries(product.specs || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ""
  );

  const quickQuestions = [
    {
      label: "¿Aceptan QR / Transferencia?",
      prompt: `Hola! Sobre el *${product.brand} ${product.model}* (Cód. *${product.code}*): ¿puedo pagar por QR o transferencia y coordinar entrega hoy?`,
    },
    {
      label: "¿Hacen envío a mi ciudad?",
      prompt: `Hola! Me interesa el *${product.brand} ${product.model}* (Cód. *${product.code}*). ¿Hacen envío asegurado y cuánto tarda?`,
    },
    {
      label: "¿Puedo apartarlo con seña?",
      prompt: `Hola! Quiero apartar el equipo *${product.brand} ${product.model}* (Cód. *${product.code}*) publicado en ${formatBsPrice(product.effectivePrice)}. ¿Cómo coordinamos?`,
    },
  ];

  const tiktokDirectUrl =
    videoMeta?.url ||
    (product.tiktokUrl
      ? product.tiktokUrl.startsWith("http")
        ? product.tiktokUrl
        : `https://${product.tiktokUrl}`
      : null);

  return (
    <div
      className="relative min-h-dvh text-[#002D35] pb-28 overflow-x-hidden"
      style={{ fontFamily: "'Special Gothic', 'Plus Jakarta Sans', 'Poppins', sans-serif" }}
    >
      {/* Fondo Degradado Fijo al Viewport — Siempre visible en móviles */}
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

      {/* Top Bar matching Reference Image 2 (Circular White Icon Buttons) */}
      <header className="sticky top-0 z-40 bg-[#A7DCE3]/70 backdrop-blur-xl border-b border-[#002D35]/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link
            href="/tienda"
            className="inline-flex items-center gap-2 h-9 pl-2 pr-3.5 rounded-full bg-white hover:bg-white/90 text-[#002D35] text-xs font-bold shadow-xs border border-[#002D35]/10 transition-transform active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" />
            Catálogo
          </Link>

          <span className="font-mono text-xs font-bold text-[#002D35] bg-white/75 px-3 py-1 rounded-full border border-[#002D35]/10 hidden sm:inline-block">
            {product.code}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyLink}
              className="h-9 w-9 sm:w-auto sm:px-3.5 rounded-full bg-white hover:bg-white/90 text-[#002D35] text-xs font-bold shadow-xs border border-[#002D35]/10 inline-flex items-center justify-center gap-1.5 transition-transform active:scale-95"
              title="Copiar enlace"
            >
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Compartir</span>
            </button>
            {photos.length > 0 && (
              <button
                type="button"
                onClick={() => setIsLightboxOpen(true)}
                className="h-9 w-9 rounded-full bg-white hover:bg-[#CEFE00] text-[#002D35] shadow-xs border border-[#002D35]/10 inline-flex items-center justify-center transition-colors"
                title="Ampliar foto"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-6xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6 space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7">
          {/* Left Column: Studio Photo Stage + Pagination Dots + TikTok Video Showcase */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="lg:col-span-6 space-y-4"
          >
            {/* Studio Photo Stage matching Image 3 gradient fade */}
            <div
              className="relative rounded-3xl border border-white/80 overflow-hidden aspect-[4/3] flex items-center justify-center shadow-sm group"
              style={{ background: "linear-gradient(180deg, #B5DBE0 0%, #DCF0F2 62%, #FFFFFF 100%)" }}
            >
              {photos[activePhotoIdx] ? (
                <button
                  type="button"
                  onClick={() => setIsLightboxOpen(true)}
                  className="w-full h-full flex items-center justify-center cursor-zoom-in p-2 sm:p-4 focus:outline-none"
                  aria-label="Ampliar fotografía en pantalla completa"
                >
                  <img
                    src={photos[activePhotoIdx]}
                    alt={`${product.brand} ${product.model}`}
                    className={`w-full h-full object-contain rounded-2xl transition-transform duration-300 group-hover:scale-[1.03] ${
                      isSold ? "grayscale-[40%] brightness-90" : ""
                    }`}
                  />
                </button>
              ) : (
                <div className="flex flex-col items-center justify-center text-[#002D35]/30 gap-2">
                  {product.type === "laptop" ? <Laptop className="h-20 w-20" /> : <Package className="h-20 w-20" />}
                  <span className="text-xs font-semibold">Sin fotos cargadas</span>
                </div>
              )}

              {photos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActivePhotoIdx((i) => (i - 1 + photos.length) % photos.length);
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-white hover:bg-[#CEFE00] text-[#002D35] border border-[#002D35]/10 shadow-md flex items-center justify-center transition-all"
                    aria-label="Foto anterior"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActivePhotoIdx((i) => (i + 1) % photos.length);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-white hover:bg-[#CEFE00] text-[#002D35] border border-[#002D35]/10 shadow-md flex items-center justify-center transition-all"
                    aria-label="Foto siguiente"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </>
              )}

              {/* Click-to-Zoom Pill */}
              {photos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsLightboxOpen(true)}
                  className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-[#CEFE00] text-[#002D35] text-[11px] font-bold border border-[#002D35]/10 shadow-sm transition-colors"
                >
                  <Expand className="h-3.5 w-3.5" />
                  <span>Pantalla completa</span>
                </button>
              )}

              {isSold && (
                <div className="absolute inset-0 bg-[#002D35]/25 flex items-center justify-center pointer-events-none">
                  <span className="px-6 py-2 rounded-full bg-[#002D35] text-[#CEFE00] font-bold text-lg tracking-[0.22em] border border-white/25 -rotate-6 shadow-xl">
                    VENDIDO
                  </span>
                </div>
              )}
              {isReserved && (
                <div className="absolute top-3 left-3 pointer-events-none">
                  <Badge className="bg-amber-300 text-[#002D35] font-bold text-xs px-3 py-1 rounded-full">
                    RESERVADO CON SEÑA
                  </Badge>
                </div>
              )}
            </div>

            {/* Centered Pagination Dots matching Reference Image 2 */}
            {photos.length > 1 && (
              <div className="flex items-center justify-center gap-1.5">
                {photos.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActivePhotoIdx(idx)}
                    aria-label={`Ver foto ${idx + 1}`}
                    className={`h-2 rounded-full transition-all ${
                      idx === activePhotoIdx ? "w-6 bg-[#002D35]" : "w-2 bg-[#002D35]/25 hover:bg-[#002D35]/50"
                    }`}
                  />
                ))}
              </div>
            )}

            {/* Thumbnail Strip */}
            {photos.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1 snap-x">
                {photos.map((photo, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      if (idx === activePhotoIdx) setIsLightboxOpen(true);
                      else setActivePhotoIdx(idx);
                    }}
                    className={`snap-start relative shrink-0 h-16 w-20 rounded-2xl overflow-hidden border-2 transition-all bg-white ${
                      idx === activePhotoIdx
                        ? "border-[#002D35] shadow-md scale-[1.03]"
                        : "border-white/70 opacity-75 hover:opacity-100"
                    }`}
                  >
                    <img src={photo} alt="" className="w-full h-full object-cover" />
                    {idx === activePhotoIdx && (
                      <span className="absolute bottom-1 right-1 h-4 w-4 rounded-full bg-[#CEFE00] text-[#002D35] flex items-center justify-center shadow">
                        <Expand className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Embedded Video Player + Direct Link to TikTok */}
            {tiktokDirectUrl && (
              <div className="rounded-3xl bg-white border border-[#002D35]/10 overflow-hidden shadow-xs">
                <div className="flex items-center justify-between px-4 py-3 border-b border-[#002D35]/10 bg-[#EAF3F4]/60 gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="h-8 w-8 rounded-full bg-[#002D35] text-[#CEFE00] flex items-center justify-center shrink-0">
                      <Video className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#002D35] truncate">Video Real del Equipo</div>
                      <div className="text-[10px] text-[#002D35]/65 truncate">
                        {videoMeta?.authorName ? `@${videoMeta.authorName} · ` : ""}TikTok
                      </div>
                    </div>
                  </div>
                  <a
                    href={tiktokDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#002D35] hover:bg-[#001d22] text-[#CEFE00] font-bold text-[11px] shrink-0 transition-transform active:scale-95"
                  >
                    <span>Ver en TikTok</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                {videoMeta?.embedUrl ? (
                  <div className="relative bg-black flex flex-col items-center">
                    <div className="w-full max-w-[340px] aspect-[9/16] max-h-[520px] mx-auto overflow-hidden">
                      <iframe
                        src={videoMeta.embedUrl}
                        title={`Video TikTok ${product.brand} ${product.model}`}
                        className="w-full h-full border-0"
                        allow="encrypted-media; fullscreen"
                        loading="lazy"
                      />
                    </div>
                    <a
                      href={tiktokDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 text-center text-[11px] font-bold text-[#002D35] bg-[#EAF3F4] hover:bg-[#CEFE00] transition-colors flex items-center justify-center gap-1.5"
                    >
                      <span>Abrir video completo en la app de TikTok</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ) : (
                  <a
                    href={tiktokDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="relative block aspect-video bg-[#EAF3F4] overflow-hidden group"
                  >
                    {videoMeta?.thumbnailUrl || photos[0] ? (
                      <img
                        src={videoMeta?.thumbnailUrl || photos[0]}
                        alt="Portada video TikTok"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : null}
                    <div className="absolute inset-0 bg-[#002D35]/45 flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                      <span className="h-16 w-16 rounded-full bg-[#CEFE00] text-[#002D35] flex items-center justify-center shadow-xl group-hover:scale-110 transition-transform">
                        <Play className="h-7 w-7 fill-current ml-1" />
                      </span>
                      <div className="text-sm font-bold text-white drop-shadow">Reproducir video en TikTok</div>
                      <span className="text-[11px] text-white/90">
                        Toca aquí para ver el video real del equipo en TikTok
                      </span>
                    </div>
                  </a>
                )}
              </div>
            )}
          </motion.div>

          {/* Right Column: Pure White Sheet + Scalloped Benefit Ribbon + Receipt "Detalles" Card */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.06 }}
            className="lg:col-span-6 space-y-4"
          >
            <div className="bg-white rounded-3xl border border-[#002D35]/10 p-5 sm:p-7 space-y-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-[#EAF3F4] text-[#002D35] border border-[#002D35]/10 rounded-full text-[11px] font-bold">
                    {STORE_TYPE_LABELS[product.type] || product.type}
                  </Badge>
                  <span className="font-mono text-xs font-bold text-[#002D35] bg-[#CEFE00] px-2.5 py-0.5 rounded-full">
                    {product.code}
                  </span>
                </div>
                {!product.isFungible && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#002D35]">
                    <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                    Grado {product.grade} · {product.gradeLabel}
                  </span>
                )}
              </div>

              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-[#002D35] leading-tight">
                  {product.brand} {product.model}
                </h1>
                <div className="flex flex-wrap items-center gap-3 mt-2 text-xs font-medium text-[#002D35]/70">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    Verificado en laboratorio
                  </span>
                  {product.branchName && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {product.branchName}
                    </span>
                  )}
                  {product.isFungible && !isSold && (
                    <span className="font-bold text-[#002D35]">Stock disponible: {product.stockCount} uds.</span>
                  )}
                </div>
              </div>

              {/* Green Benefit Ribbon matching "Get 5% OFF / Offers & Rewards" strip in Image 1 & 2 */}
              <div className="rounded-2xl bg-[#E6F5EC] border border-[#BBE5C8] px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs font-bold text-[#002D35]">
                  <span className="h-6 w-6 rounded-full bg-[#002D35] text-[#CEFE00] flex items-center justify-center shrink-0">
                    <Tag className="h-3 w-3" />
                  </span>
                  <span>
                    {product.hasDeal && !isSold
                      ? `¡Oferta activa! Ahorras ${formatBsPrice(product.salePrice - product.effectivePrice)} (${product.discountPct}% OFF)`
                      : company?.warrantyBadge || "Garantía escrita y soporte técnico directo"}
                  </span>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                  Verificado
                </span>
              </div>

              {/* Ticket/Receipt Style Summary Card matching "Bill Details" in Reference Image 1 & 2 */}
              <div className="rounded-2xl bg-[#F3F8F9] p-3 border border-[#002D35]/10">
                <div className="flex items-center justify-between px-1 pb-2 text-xs font-bold text-[#002D35]">
                  <span>Resumen del Equipo</span>
                  <span className="text-[11px] text-[#002D35]/60">Entrega inmediata</span>
                </div>
                <div className="bg-white rounded-xl border border-[#002D35]/10 p-4 space-y-2.5 text-xs shadow-2xs">
                  <div className="flex justify-between">
                    <span className="text-[#002D35]/65">Precio lista</span>
                    <span className="font-semibold text-[#002D35]">
                      {formatBsPrice(product.hasDeal ? product.salePrice : product.effectivePrice)}
                    </span>
                  </div>
                  {product.hasDeal && !isSold && (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>Descuento directo</span>
                      <span>-{formatBsPrice(product.salePrice - product.effectivePrice)}</span>
                    </div>
                  )}
                  {product.condition && (
                    <div className="flex justify-between">
                      <span className="text-[#002D35]/65">Estado estético</span>
                      <span className="font-bold text-[#002D35]">{product.condition} / 10</span>
                    </div>
                  )}
                  {batteryText && (
                    <div className="flex justify-between">
                      <span className="text-[#002D35]/65">Salud de batería</span>
                      <span className="font-bold text-emerald-700 inline-flex items-center gap-1">
                        <Battery className="h-3.5 w-3.5" />
                        {batteryText}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-dashed border-[#002D35]/20 text-sm font-bold text-[#002D35]">
                    <span>{isSold ? "Último precio" : "Total a pagar"}</span>
                    <span>{product.effectivePrice > 0 ? formatBsPrice(product.effectivePrice) : "A consultar"}</span>
                  </div>
                </div>
              </div>

              {product.damageNotes && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950">
                  <span className="font-bold">Nota de estado: </span>
                  {product.damageNotes}
                </div>
              )}

              {/* Quick WhatsApp Chips */}
              {!isSold && (
                <div className="flex flex-wrap gap-1.5">
                  {quickQuestions.map((q) => (
                    <a
                      key={q.label}
                      href={buildWhatsappInquiryUrl({
                        whatsapp: company?.whatsapp || company?.phone,
                        customPrompt: q.prompt,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold px-3 py-1.5 rounded-full bg-[#EAF3F4] hover:bg-[#CEFE00] text-[#002D35] border border-[#002D35]/10 transition-colors"
                    >
                      {q.label}
                    </a>
                  ))}
                </div>
              )}

              {/* Desktop Signature Capsule Bar (#002D35 + >>>> + #CEFE00!) */}
              <div className="hidden lg:flex rounded-full bg-[#002D35] p-1.5 items-center justify-between gap-3 shadow-lg">
                <div className="pl-4">
                  <div className="text-[10px] text-white/65 font-medium">
                    {isSold ? "Estado: Vendido" : "Precio Contado / QR"}
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-xl font-bold text-white">
                      {product.effectivePrice > 0 ? formatBsPrice(product.effectivePrice) : "Consultar"}
                    </span>
                    {product.hasDeal && !isSold && (
                      <span className="text-xs text-white/50 line-through">{formatBsPrice(product.salePrice)}</span>
                    )}
                  </div>
                </div>

                <motion.span
                  animate={{ x: [0, 5, 0] }}
                  transition={{ repeat: Infinity, duration: 1.4, ease: "easeInOut" }}
                  className="text-[#CEFE00]/75 flex items-center"
                >
                  <ChevronsRight className="h-5 w-5" />
                </motion.span>

                <a
                  href={mainWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full font-bold text-sm transition-transform active:scale-95 ${
                    isSold
                      ? "bg-white/15 hover:bg-white/25 text-white"
                      : "bg-[#CEFE00] hover:bg-[#dcff47] text-[#002D35]"
                  }`}
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>{isSold ? "Pedir equipo similar" : "Pedir por WhatsApp"}</span>
                </a>
              </div>

              {/* Trust Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#002D35]/10 text-xs text-[#002D35]/75">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>{company?.warrantyBadge || "Garantía real escrita en tienda"}</span>
                </div>
                <div className="flex items-center gap-2 font-semibold">
                  <Truck className="h-4 w-4 text-[#002D35] shrink-0" />
                  <span>{company?.shippingBadge || "Entrega en local y envíos"}</span>
                </div>
              </div>
            </div>

            {/* Technical Specs White Card */}
            {specEntries.length > 0 && (
              <div className="bg-white rounded-3xl border border-[#002D35]/10 p-5 sm:p-6 space-y-3 shadow-xs">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#002D35] flex items-center gap-2">
                  <Cpu className="h-4 w-4" />
                  Especificaciones Técnicas
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {specEntries.map(([key, value]) => (
                    <div key={key} className="rounded-2xl bg-[#EAF3F4]/70 border border-[#002D35]/10 px-3.5 py-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#002D35]/55">
                        {STORE_SPEC_LABELS[key] || key}
                      </div>
                      <div className="text-xs font-bold text-[#002D35] mt-0.5 flex items-center gap-1.5">
                        {(key === "ram" || key === "storage") && <HardDrive className="h-3 w-3 shrink-0" />}
                        <span>{String(value)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        </div>

        {/* Similar Units */}
        {similarUnits.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg sm:text-xl font-bold text-[#002D35] flex items-center gap-2">
                <Sparkles className="h-5 w-5" />
                {isSold ? "Alternativas disponibles en este momento" : "También te podría interesar"}
              </h2>
              <Link href="/tienda" className="text-xs font-bold text-[#002D35] hover:underline">
                Ver todo →
              </Link>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {similarUnits.map((sim: any) => (
                <Link
                  key={sim.code}
                  href={`/tienda/equipo/${encodeURIComponent(sim.code)}`}
                  className="bg-white rounded-2xl sm:rounded-3xl border border-[#002D35]/10 hover:border-[#002D35]/35 overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="h-36 sm:h-40 bg-[#EAF3F4] overflow-hidden relative">
                      {sim.mainPhoto ? (
                        <img src={sim.mainPhoto} alt={`${sim.brand} ${sim.model}`} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#002D35]/30">
                          <Laptop className="h-10 w-10" />
                        </div>
                      )}
                      <Badge className="absolute top-2 right-2 bg-[#CEFE00] text-[#002D35] font-bold border-none text-[10px] rounded-full">
                        Disponible
                      </Badge>
                    </div>
                    <div className="p-3 sm:p-3.5 space-y-1">
                      <span className="font-mono text-[10px] font-bold text-[#002D35]/70">{sim.code}</span>
                      <div className="font-bold text-xs sm:text-sm text-[#002D35] line-clamp-1">
                        {sim.brand} {sim.model}
                      </div>
                    </div>
                  </div>
                  <div className="px-3 sm:px-3.5 pb-3.5 font-bold text-sm sm:text-base text-[#002D35]">
                    {sim.effectivePrice > 0 ? formatBsPrice(sim.effectivePrice) : "Consultar"}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Mobile Floating Signature #002D35 + >>>> + #CEFE00 Pill Bar matching Reference Image 2 */}
      <div className="fixed bottom-3 inset-x-3 z-40 lg:hidden">
        <div className="rounded-full bg-[#002D35] p-1.5 flex items-center justify-between gap-2 shadow-2xl border border-white/15">
          <div className="pl-3.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-bold text-white leading-none">
                {product.effectivePrice > 0 ? formatBsPrice(product.effectivePrice) : "Consultar"}
              </span>
              {product.hasDeal && !isSold && (
                <span className="text-[11px] text-white/50 line-through">{formatBsPrice(product.salePrice)}</span>
              )}
            </div>
          </div>

          <motion.span
            animate={{ x: [0, 4, 0] }}
            transition={{ repeat: Infinity, duration: 1.4, ease: "easeInOut" }}
            className="text-[#CEFE00]/75 flex items-center"
          >
            <ChevronsRight className="h-4 w-4" />
          </motion.span>

          <a
            href={mainWaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full font-bold text-xs shrink-0 ${
              isSold ? "bg-white/15 text-white" : "bg-[#CEFE00] text-[#002D35]"
            }`}
          >
            <MessageCircle className="h-4 w-4" />
            <span>{isSold ? "Pedir similar" : "Pedir por WhatsApp"}</span>
          </a>
        </div>
      </div>

      {/* Fullscreen Lightbox */}
      <FullscreenImageLightbox
        open={isLightboxOpen}
        onOpenChange={setIsLightboxOpen}
        photos={photos}
        initialIndex={activePhotoIdx}
        title={`${product.brand} ${product.model} (${product.code})`}
      />
    </div>
  );
}
