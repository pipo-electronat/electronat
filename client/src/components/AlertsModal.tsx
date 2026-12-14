import React, { useState, useEffect, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertTriangle,
  AlertOctagon,
  Info,
  CheckCircle2,
  Eye,
  RefreshCw,
  Clock,
  ChevronDown,
  ChevronUp,
  Filter,
  Calendar,
  X,
  History,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";

interface AlertsModalProps {
  forcedOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export default function AlertsModal({ forcedOpen, onOpenChange }: AlertsModalProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [open, setOpen] = useState(false);
  const [expandedAlertId, setExpandedAlertId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

  // Filtros de historial
  const [historySeverity, setHistorySeverity] = useState<string>("all");
  const [historyStatus, setHistoryStatus] = useState<string>("all");
  const [historyPage, setHistoryPage] = useState(1);

  // Queries
  const pendingQuery = trpc.alerts.getPendingAlerts.useQuery(undefined, {
    enabled: isAdmin,
    refetchInterval: 60000, // 1 minuto
  });

  const historyQuery = trpc.alerts.getAlertHistory.useQuery(
    {
      severity: historySeverity as any,
      status: historyStatus as any,
      page: historyPage,
      pageSize: 15,
    },
    {
      enabled: isAdmin && activeTab === "history",
    }
  );

  const utils = trpc.useContext();

  // Mutations
  const markAsViewedMutation = trpc.alerts.markAsViewed.useMutation({
    onSuccess: () => {
      toast.success("Alerta marcada como vista");
      utils.alerts.getPendingAlerts.invalidate();
      utils.alerts.getAlertHistory.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Error al marcar alerta");
    },
  });

  const markAllAsViewedMutation = trpc.alerts.markAllAsViewed.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.count || "Todas las"} alertas marcadas como vistas`);
      utils.alerts.getPendingAlerts.invalidate();
      utils.alerts.getAlertHistory.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Error");
    },
  });

  const markAsResolvedMutation = trpc.alerts.markAsResolved.useMutation({
    onSuccess: () => {
      toast.success("Alerta marcada como resuelta");
      utils.alerts.getPendingAlerts.invalidate();
      utils.alerts.getAlertHistory.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Error al resolver alerta");
    },
  });

  const runReconciliationMutation = trpc.alerts.runReconciliation.useMutation({
    onSuccess: (data) => {
      toast.success("Reconciliación nocturna ejecutada", {
        description: `Se detectaron y crearon ${data.alertsCreated} nuevas alertas`,
      });
      utils.alerts.getPendingAlerts.invalidate();
      utils.alerts.getAlertHistory.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Error al ejecutar reconciliación");
    },
  });

  // Auto-apertura en login para admin si hay alertas pendientes
  useEffect(() => {
    if (forcedOpen !== undefined) {
      setOpen(forcedOpen);
      return;
    }

    if (!isAdmin) return;

    const pending = pendingQuery.data || [];
    const hasPending = pending.length > 0;
    const sessionDismissed = sessionStorage.getItem("reconciliation_alerts_dismissed");

    if (hasPending && !sessionDismissed) {
      setOpen(true);
    }
  }, [isAdmin, pendingQuery.data, forcedOpen]);

  // Listener para abrir el modal desde cualquier botón o componente
  useEffect(() => {
    const handleOpen = () => setOpen(true);
    window.addEventListener("open-reconciliation-alerts", handleOpen);
    return () => window.removeEventListener("open-reconciliation-alerts", handleOpen);
  }, []);

  const handleClose = () => {
    setOpen(false);
    sessionStorage.setItem("reconciliation_alerts_dismissed", "true");
    if (onOpenChange) onOpenChange(false);
  };

  const pendingAlerts = pendingQuery.data || [];

  // Agrupar por severidad
  const groupedAlerts = useMemo(() => {
    const critical = pendingAlerts.filter((a: any) => a.severity === "critical");
    const high = pendingAlerts.filter((a: any) => a.severity === "high");
    const medium = pendingAlerts.filter((a: any) => a.severity === "medium");
    const low = pendingAlerts.filter((a: any) => a.severity === "low");
    return { critical, high, medium, low };
  }, [pendingAlerts]);

  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case "critical":
        return (
          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
            <AlertOctagon className="h-3 w-3 text-red-600" /> Crítico
          </span>
        );
      case "high":
        return (
          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 border border-orange-200">
            <AlertTriangle className="h-3 w-3 text-orange-600" /> Alto
          </span>
        );
      case "medium":
        return (
          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
            <AlertTriangle className="h-3 w-3 text-amber-600" /> Medio
          </span>
        );
      default:
        return (
          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200">
            <Info className="h-3 w-3 text-blue-600" /> Bajo
          </span>
        );
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case "cash_register_open":
        return "Caja Abierta >24h";
      case "cash_discrepancy":
        return "Descuadre de Efectivo";
      case "overdue_credit":
        return "Crédito Vencido";
      case "negative_inventory":
        return "Inventario Negativo";
      default:
        return type;
    }
  };

  const renderAlertCard = (alert: any) => {
    const isExpanded = expandedAlertId === alert.id;
    let parsedDetails: any = null;
    try {
      if (typeof alert.details === "string") {
        parsedDetails = JSON.parse(alert.details);
      } else {
        parsedDetails = alert.details;
      }
    } catch {
      parsedDetails = alert.details;
    }

    const isCritical = alert.severity === "critical";
    const isHigh = alert.severity === "high";

    return (
      <div
        key={alert.id}
        className={`p-4 rounded-2xl border transition-all ${
          isCritical
            ? "bg-red-50/40 border-red-200 hover:border-red-300"
            : isHigh
            ? "bg-orange-50/40 border-orange-200 hover:border-orange-300"
            : "bg-white border-slate-200 hover:border-slate-300"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              {getSeverityBadge(alert.severity)}
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-tight">
                {getTypeLabel(alert.type)}
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-[11px] font-medium text-slate-400">
                {new Date(alert.date || alert.createdAt).toLocaleDateString("es-BO")} {new Date(alert.date || alert.createdAt).toLocaleTimeString("es-BO", { hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>

            <h4 className="font-bold text-slate-900 text-sm mb-1 leading-snug">
              {alert.entityName ? (
                <span className="font-extrabold text-slate-950 mr-1.5">{alert.entityName}:</span>
              ) : null}
              {alert.message}
            </h4>
          </div>

          {/* Botones de acción */}
          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExpandedAlertId(isExpanded ? null : alert.id)}
              className="h-8 px-2.5 text-xs font-semibold rounded-xl border-slate-200 bg-white"
            >
              {isExpanded ? (
                <>
                  Ocultar <ChevronUp className="h-3.5 w-3.5 ml-1" />
                </>
              ) : (
                <>
                  Detalles <ChevronDown className="h-3.5 w-3.5 ml-1" />
                </>
              )}
            </Button>

            {alert.status === "pending" && (
              <Button
                variant="outline"
                size="sm"
                disabled={markAsViewedMutation.isPending}
                onClick={() => markAsViewedMutation.mutate({ alertId: alert.id })}
                className="h-8 px-2.5 text-xs font-bold rounded-xl text-slate-700 bg-white border-slate-200 hover:bg-slate-50"
                title="Marcar como vista"
              >
                <Eye className="h-3.5 w-3.5 mr-1 text-slate-500" /> Vista
              </Button>
            )}

            {alert.status !== "resolved" && (
              <Button
                variant="default"
                size="sm"
                disabled={markAsResolvedMutation.isPending}
                onClick={() => markAsResolvedMutation.mutate({ alertId: alert.id })}
                className="h-8 px-2.5 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                title="Resolver alerta"
              >
                <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Resolver
              </Button>
            )}
          </div>
        </div>

        {/* Detalles expandibles */}
        {isExpanded && parsedDetails && (
          <div className="mt-3 pt-3 border-t border-slate-200/70 text-xs bg-slate-50/80 p-3 rounded-xl font-mono text-slate-700">
            <p className="font-bold text-[10px] uppercase tracking-wider text-slate-400 mb-1.5">Detalles de auditoría:</p>
            {typeof parsedDetails === "object" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                {Object.entries(parsedDetails).map(([k, v]) => (
                  <div key={k} className="flex justify-between py-0.5 border-b border-slate-200/50">
                    <span className="font-semibold text-slate-500">{k}:</span>
                    <span className="font-bold text-slate-900">{String(v)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap">{String(parsedDetails)}</pre>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!isAdmin) return null;

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) handleClose(); else setOpen(true); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col p-0 rounded-[2rem] overflow-hidden border-slate-200">
        {/* Header */}
        <div className="p-6 bg-slate-900 text-white flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <div>
                <DialogTitle className="text-xl font-black tracking-tight text-white flex items-center gap-2">
                  Reconciliación Nocturna
                  {pendingAlerts.length > 0 && (
                    <span className="text-xs bg-red-500 text-white font-black px-2 py-0.5 rounded-full">
                      {pendingAlerts.length} pendientes
                    </span>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-300">
                  Auditoría financiera automática ejecutada diariamente a las 02:00 AM
                </DialogDescription>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={runReconciliationMutation.isPending}
              onClick={() => runReconciliationMutation.mutate()}
              className="h-9 px-3 rounded-xl bg-slate-800 text-white border-slate-700 hover:bg-slate-700 font-bold text-xs gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runReconciliationMutation.isPending ? "animate-spin" : ""}`} />
              Reconciliar Ahora
            </Button>
          </div>

          {/* Navegación por Pestañas */}
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-slate-800">
            <button
              onClick={() => setActiveTab("pending")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                activeTab === "pending"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Alertas Pendientes ({pendingAlerts.length})
            </button>
            <button
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                activeTab === "history"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Historial de Auditoría
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {activeTab === "pending" ? (
            pendingAlerts.length === 0 ? (
              <div className="py-16 text-center flex flex-col items-center justify-center">
                <div className="p-4 rounded-3xl bg-emerald-50 text-emerald-600 mb-3">
                  <CheckCircle2 className="h-10 w-10" />
                </div>
                <h3 className="font-extrabold text-slate-900 text-base">Todo en orden</h3>
                <p className="text-xs text-slate-500 max-w-sm mt-1">
                  No hay discrepancias ni alertas financieras pendientes. El sistema no detectó cajas abiertas de más de 24 horas, descuadres ni créditos morosos.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* 1. Críticas */}
                {groupedAlerts.critical.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-black uppercase tracking-wider text-red-600">
                      <span>🔴 Alertas Críticas ({groupedAlerts.critical.length})</span>
                      <span className="text-[10px] font-semibold text-slate-400">Atención inmediata requerida</span>
                    </div>
                    {groupedAlerts.critical.map(renderAlertCard)}
                  </div>
                )}

                {/* 2. Altas */}
                {groupedAlerts.high.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-black uppercase tracking-wider text-orange-600">
                      <span>🟠 Alertas de Alta Severidad ({groupedAlerts.high.length})</span>
                    </div>
                    {groupedAlerts.high.map(renderAlertCard)}
                  </div>
                )}

                {/* 3. Medias */}
                {groupedAlerts.medium.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-black uppercase tracking-wider text-amber-600">
                      <span>🟡 Alertas Medias ({groupedAlerts.medium.length})</span>
                    </div>
                    {groupedAlerts.medium.map(renderAlertCard)}
                  </div>
                )}

                {/* 4. Bajas */}
                {groupedAlerts.low.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-black uppercase tracking-wider text-blue-600">
                      <span>🔵 Alertas Informativas ({groupedAlerts.low.length})</span>
                    </div>
                    {groupedAlerts.low.map(renderAlertCard)}
                  </div>
                )}
              </div>
            )
          ) : (
            /* Tab: Historial */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-xs font-bold text-slate-500 flex items-center gap-1">
                  <Filter className="h-3.5 w-3.5" /> Filtros:
                </span>

                <select
                  value={historySeverity}
                  onChange={(e) => { setHistorySeverity(e.target.value); setHistoryPage(1); }}
                  className="text-xs font-semibold bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 outline-none"
                >
                  <option value="all">Todas las severidades</option>
                  <option value="critical">Críticas</option>
                  <option value="high">Altas</option>
                  <option value="medium">Medias</option>
                  <option value="low">Bajas</option>
                </select>

                <select
                  value={historyStatus}
                  onChange={(e) => { setHistoryStatus(e.target.value); setHistoryPage(1); }}
                  className="text-xs font-semibold bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 outline-none"
                >
                  <option value="all">Todos los estados</option>
                  <option value="pending">Pendientes</option>
                  <option value="viewed">Vistas</option>
                  <option value="resolved">Resueltas</option>
                </select>
              </div>

              {historyQuery.isLoading ? (
                <div className="py-12 text-center text-xs text-slate-400 font-bold">
                  Cargando historial...
                </div>
              ) : (historyQuery.data?.alerts || []).length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 font-bold">
                  No se encontraron alertas en el historial con los filtros seleccionados
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(historyQuery.data?.alerts || []).map(renderAlertCard)}

                  {/* Paginación */}
                  {(historyQuery.data?.totalPages || 1) > 1 && (
                    <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                      <span className="text-xs text-slate-400 font-semibold">
                        Página {historyPage} de {historyQuery.data?.totalPages} ({historyQuery.data?.total} registros)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={historyPage <= 1}
                          onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                          className="h-8 text-xs font-bold rounded-lg"
                        >
                          Anterior
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={historyPage >= (historyQuery.data?.totalPages || 1)}
                          onClick={() => setHistoryPage((p) => p + 1)}
                          className="h-8 text-xs font-bold rounded-lg"
                        >
                          Siguiente
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="p-4 bg-slate-50 border-t border-slate-100 flex flex-row items-center justify-between">
          <div>
            {activeTab === "pending" && pendingAlerts.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={markAllAsViewedMutation.isPending}
                onClick={() => markAllAsViewedMutation.mutate()}
                className="h-9 text-xs font-bold rounded-xl border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-slate-500" /> Marcar Todas como Vistas
              </Button>
            )}
          </div>

          <Button
            variant="default"
            size="sm"
            onClick={handleClose}
            className="h-9 px-6 text-xs font-extrabold uppercase tracking-wider rounded-xl bg-slate-900 text-white hover:bg-slate-800"
          >
            Entendido / Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
