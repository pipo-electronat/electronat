import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronLeft, ChevronRight, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

interface FullscreenImageLightboxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  photos: string[];
  initialIndex?: number;
  title?: string;
}

export function FullscreenImageLightbox({
  open,
  onOpenChange,
  photos,
  initialIndex = 0,
  title,
}: FullscreenImageLightboxProps) {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  useEffect(() => {
    if (open) {
      setIndex(Math.max(0, Math.min(initialIndex, Math.max(0, photos.length - 1))));
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [open, initialIndex, photos.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
      else if (e.key === "ArrowRight" && photos.length > 1) {
        setIndex((prev) => (prev + 1) % photos.length);
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === "ArrowLeft" && photos.length > 1) {
        setIndex((prev) => (prev - 1 + photos.length) % photos.length);
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(3.5, Number((z + 0.75).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => {
          const next = Math.max(1, Number((z - 0.75).toFixed(2)));
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, photos.length, onOpenChange]);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const changeSlide = (nextIdx: number) => {
    setIndex(nextIdx);
    resetView();
  };

  const handleZoomIn = () => setZoom((z) => Math.min(3.5, Number((z + 0.75).toFixed(2))));
  const handleZoomOut = () =>
    setZoom((z) => {
      const next = Math.max(1, Number((z - 0.75).toFixed(2)));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });

  const handleToggleZoomClick = () => {
    if (dragRef.current.moved) return;
    if (zoom > 1) {
      resetView();
    } else {
      setZoom(2.25);
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active || zoom <= 1) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    setPan({
      x: dragRef.current.origX + dx,
      y: dragRef.current.origY + dy,
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
    setTimeout(() => {
      dragRef.current.moved = false;
    }, 30);
  };

  if (!open || photos.length === 0) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/95 backdrop-blur-xl flex flex-col select-none touch-none"
      >
        {/* Top Toolbar */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/60 z-20 gap-2">
          <div className="min-w-0">
            {title && <div className="text-xs sm:text-sm font-black text-white truncate">{title}</div>}
            <div className="text-[11px] text-slate-400 font-medium">
              Foto {index + 1} de {photos.length} ·{" "}
              <span className="text-[#CEFE00]">
                {zoom > 1 ? `Zoom ${zoom.toFixed(1)}x (arrastra para recorrer)` : "Toca la foto para ampliar"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= 1}
              className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors"
              title="Alejar (-)"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= 3.5}
              className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors"
              title="Ampliar (+)"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={resetView}
                className="h-9 px-2.5 rounded-full bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 text-xs font-bold flex items-center gap-1 transition-colors"
                title="Restablecer zoom"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">1x</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-9 w-9 rounded-full bg-rose-500/20 hover:bg-rose-500 text-white flex items-center justify-center transition-colors ml-1"
              title="Cerrar (ESC)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Image Viewport */}
        <div
          className="relative flex-1 flex items-center justify-center overflow-hidden p-2 sm:p-6"
          onWheel={(e) => {
            if (e.deltaY < 0) handleZoomIn();
            else handleZoomOut();
          }}
        >
          {photos.length > 1 && (
            <button
              type="button"
              onClick={() => changeSlide((index - 1 + photos.length) % photos.length)}
              className="absolute left-3 sm:left-5 z-20 h-11 w-11 rounded-full bg-black/70 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center transition-all"
              aria-label="Foto anterior"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onClick={handleToggleZoomClick}
            className={`w-full h-full flex items-center justify-center ${
              zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
            }`}
          >
            <img
              src={photos[index]}
              alt={title || "Vista ampliada"}
              draggable={false}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transition: dragRef.current.active ? "none" : "transform 0.22s ease-out",
              }}
              className="max-h-full max-w-full object-contain rounded-lg select-none"
            />
          </div>

          {photos.length > 1 && (
            <button
              type="button"
              onClick={() => changeSlide((index + 1) % photos.length)}
              className="absolute right-3 sm:right-5 z-20 h-11 w-11 rounded-full bg-black/70 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center transition-all"
              aria-label="Foto siguiente"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Bottom Thumbnails Strip */}
        {photos.length > 1 && (
          <div className="px-4 py-3 border-t border-white/10 bg-black/70 flex items-center justify-center gap-2 overflow-x-auto z-20">
            {photos.map((photo, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => changeSlide(idx)}
                className={`shrink-0 h-14 w-14 sm:h-16 sm:w-16 rounded-xl overflow-hidden border-2 transition-all ${
                  idx === index ? "border-cyan-400 scale-105 opacity-100" : "border-white/15 opacity-55 hover:opacity-90"
                }`}
              >
                <img src={photo} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
