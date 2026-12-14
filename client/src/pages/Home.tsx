import { useMemo } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useBranch } from "@/contexts/BranchContext";
import { getLoginUrl } from "@/const";
import { trpc } from "@/lib/trpc";
import { formatCurrency } from "@/lib/currency";
import { AlertsPanel } from "@/components/AlertsPanel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  DollarSign,
  LayoutGrid,
  LogOut,
  Package,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  Wallet,
  Receipt,
  Factory,
  LineChart,
  CreditCard,
  Landmark,
  Tag,
  Settings,
} from "lucide-react";

const adminModules = [
  { href: "/catalog", title: "Catálogo de Productos", description: "Fotos y fichas de laptops, equipos y artículos en stock.", icon: Package },
  { href: "/units", title: "Unidades / Inventario", description: "Cada laptop o accesorio con su código, estado y dueño.", icon: Tag },
  { href: "/repairs", title: "Taller", description: "Órdenes de servicio, diagnóstico y repuestos.", icon: Factory },
  { href: "/warranties", title: "Garantías", description: "Cobertura después de una venta.", icon: LayoutGrid },
  { href: "/returns", title: "Devoluciones", description: "RMA y reingreso al taller.", icon: AlertTriangle },
  { href: "/generate-codes", title: "Códigos QR", description: "Etiquetas en lote para imprimir.", icon: LayoutGrid },
  { href: "/orders", title: "Pedidos", description: "Entregas del día, estados y seguimiento.", icon: ShoppingCart },
  { href: "/sales", title: "Ventas", description: "Cobros rápidos, cotizaciones y tickets.", icon: ShoppingBag },
  { href: "/dashboard", title: "Dashboard", description: "Números generales del negocio.", icon: LayoutGrid },
  { href: "/dashboard-kpis", title: "KPIs", description: "Indicadores prioritarios en tiempo real.", icon: LineChart },
  { href: "/analytics", title: "Analítica", description: "Margen, rotación, taller y comercial.", icon: LineChart },
  { href: "/rentabilidad", title: "Rentabilidad", description: "Utilidad real: ventas, costos y gastos.", icon: LineChart },
  { href: "/reports", title: "Reportes", description: "PDFs de ventas, finanzas y unidades.", icon: LineChart },
  { href: "/users", title: "Usuarios", description: "Quién entra, con qué rol y a qué sucursal.", icon: Users },
  { href: "/branches", title: "Sucursales", description: "Tiendas y bodegas.", icon: Package },
  { href: "/suppliers", title: "Proveedores", description: "A quién le compras y cómo contactarlo.", icon: Users },
  { href: "/purchases", title: "Compras", description: "Lotes que entran a las unidades.", icon: ShoppingCart },
  { href: "/customers", title: "Clientes", description: "Ficha, deuda, zona y WhatsApp.", icon: Users },
  { href: "/finance", title: "Finanzas", description: "Caja, ingresos y egresos.", icon: DollarSign },
  { href: "/expenses", title: "Gastos", description: "Gastos operativos del día a día.", icon: Receipt },
  { href: "/accounts-receivable", title: "Cuentas por cobrar", description: "Créditos y cobranzas.", icon: CreditCard },
  { href: "/accounts-payable", title: "Cuentas por pagar", description: "Deudas con proveedores.", icon: Landmark },
  { href: "/delivery-persons", title: "Repartidores", description: "Equipo de entrega y asignaciones.", icon: Truck },
  { href: "/settings", title: "Configuración", description: "Nombre, logo y datos de la empresa.", icon: Settings },
];

const deliveryModules = [
  { href: "/orders", title: "Mis pedidos", description: "Entregas asignadas y estado.", icon: ShoppingCart },
  { href: "/delivery-load", title: "Mi carga", description: "Productos pendientes por entregar.", icon: Package },
  { href: "/sales", title: "Ventas", description: "Cobros y ventas unitarias.", icon: ShoppingBag },
  { href: "/repartidor/finance", title: "Cierre de caja", description: "Resumen y cierre del turno.", icon: Wallet },
];

function getLocalDateInputValue() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().split("T")[0];
}

function formatDateLabel(value?: string | Date | null) {
  if (!value) return "Sin fecha";
  return new Date(value).toLocaleString("es-BO", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function getExpiryLabel(alert: any) {
  if (alert.expiryStatus === "expired") {
    return `Vencio hace ${Math.abs(alert.daysRemaining)} dias`;
  }

  return `Vence en ${alert.daysRemaining} dias`;
}

function getOrderStatusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: "Pendiente",
    assigned: "Asignado",
    in_transit: "En reparto",
    delivered: "Entregado",
    cancelled: "Cancelado",
  };

  return labels[status] || status;
}

export default function Home() {
  const { user, loading, isAuthenticated, logout } = useAuth();
  const { activeBranchId } = useBranch();

  const isAdmin = user?.role === "admin";
  const isDelivery = user?.role === "user";
  const today = getLocalDateInputValue();

  const { data: adminStats } = trpc.stats.getDashboardStats.useQuery(
    { branchId: activeBranchId || undefined },
    { enabled: isAdmin }
  );
  const { data: deliveryStats } = trpc.stats.getDeliveryStats.useQuery(undefined, {
    enabled: isDelivery,
  });
  const { data: orders } = trpc.orders.list.useQuery(undefined, {
    enabled: isAdmin,
  });
  const { data: myOrders } = trpc.orders.listForDelivery.useQuery(undefined, {
    enabled: isDelivery,
  });
  const { data: inventory } = trpc.units.list.useQuery(
    { branchId: activeBranchId || undefined },
    { enabled: isAdmin }
  );
  const expiryAlerts: any[] = [];
  const { data: sales } = trpc.sales.list.useQuery(
    { branchId: activeBranchId || undefined },
    { enabled: isAdmin }
  );
  const { data: closureStatus } = trpc.finance.hasPendingClosure.useQuery();

  const actionableOrders = useMemo(() => {
    if (!orders) return [];

    return (orders as any[])
      .filter((order: any) => !["delivered", "cancelled"].includes(order.status))
      .sort((a: any, b: any) => {
        const dateA = `${a.deliveryDate || "9999-12-31"} ${a.deliveryTime || "99:99"}`;
        const dateB = `${b.deliveryDate || "9999-12-31"} ${b.deliveryTime || "99:99"}`;
        return dateA.localeCompare(dateB);
      })
      .slice(0, 6);
  }, [orders]);

  const todayOrders = useMemo(() => {
    if (!orders) return [];

    return (orders as any[]).filter((order: any) => !order.deliveryDate || order.deliveryDate === today);
  }, [orders, today]);

  const lowStockItems = useMemo(() => {
    if (!inventory) return [];
    const items = (inventory as unknown as { items?: any[] })?.items || [];
    return items
      .filter((item: any) => item.status !== 'sold')
      .slice(0, 6);
  }, [inventory]);

  const urgentExpiryAlerts = useMemo(() => {
    if (!expiryAlerts) return [];

    return (expiryAlerts as any[])
      .filter((alert: any) => alert.expiryStatus === "expired" || alert.expiryStatus === "critical")
      .slice(0, 6);
  }, [expiryAlerts]);

  const pendingCollections = useMemo(() => {
    const orderPending = ((orders as any[]) || []).filter(
      (order: any) => order.status !== "cancelled" && order.paymentStatus !== "completed"
    );
    const salePending = ((sales as any[]) || []).filter(
      (sale: any) => sale.status !== "cancelled" && sale.paymentStatus !== "completed"
    );

    return {
      count: orderPending.length + salePending.length,
      amount:
        orderPending.reduce((sum: number, order: any) => sum + (order.totalPrice || 0), 0) +
        salePending.reduce((sum: number, sale: any) => sum + (sale.total || 0), 0),
    };
  }, [orders, sales]);

  if (loading) {
    return (
      <div className="page-shell flex items-center justify-center">
        <div className="glass-panel flex min-h-[220px] w-full max-w-md items-center justify-center px-6 text-center">
          <p className="text-lg font-semibold">Cargando panel principal...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="page-shell flex items-center justify-center">
        <div className="page-container max-w-5xl">
          <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="hero-panel p-7 sm:p-10">
              <div className="mb-10">
                <img src="/logo.png" alt="ELECTRONAT" className="h-32 w-auto object-contain" />
              </div>
              <h1 className="max-w-2xl text-4xl font-extrabold leading-tight text-slate-900 sm:text-5xl">
                Pedidos, inventario, clientes y ventas en un mismo sistema.
              </h1>
              <p className="mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
                Inicia sesion para entrar al panel principal y ver alertas, stock, pedidos pendientes y datos del dia.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <a href={getLoginUrl()}>
                  <Button size="lg" className="w-full sm:w-auto">
                    Iniciar sesion
                  </Button>
                </a>
                <Link href="/register">
                  <Button size="lg" variant="outline" className="w-full sm:w-auto">
                    Crear cuenta
                  </Button>
                </Link>
              </div>
            </div>

            <div className="glass-panel p-6 sm:p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary/80">
                  Módulos incluidos
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Sistema completo para control de inventario, punto de venta, compras y finanzas.
                </p>
              </div>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <FeaturePill label="Unidades" />
                <FeaturePill label="Catálogo" />
                <FeaturePill label="Clientes" />
                <FeaturePill label="Ventas" />
                <FeaturePill label="Finanzas" />
                <FeaturePill label="Taller" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Bloqueo de seguridad: Solo si tiene un cierre pendiente de aprobacion
  const isLockedByPending = closureStatus && closureStatus.hasPending;

  if (isLockedByPending) {
    return (
      <div className="page-shell flex items-center justify-center pt-20">
        <Card className="max-w-md w-full border-t-4 border-t-blue-500 shadow-xl">
          <CardHeader className="text-center">
            <div className="bg-blue-100 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
              <Receipt className="w-8 h-8 text-blue-600" />
            </div>
            <CardTitle className="text-2xl font-black text-slate-800">
              Aplicación Inhabilitada
            </CardTitle>
            <CardDescription className="text-slate-500 font-medium text-base">
              Para poder utilizar la aplicación, espera la aprobación de tu cierre de caja.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 rounded-xl text-center bg-blue-50">
              <Badge className="bg-blue-600 font-bold px-3 py-1 uppercase">
                PENDIENTE DE APROBACIÓN
              </Badge>
              <p className="text-[10px] text-slate-400 mt-2 italic">
                Cierre de caja ({closureStatus?.pendingClosure?.date}) en revisión.
              </p>
            </div>
            <Link href={user?.role === "admin" ? "/finance" : "/repartidor/finance"}>
              <Button className="w-full h-11 font-bold">
                Ver estado de mi caja
              </Button>
            </Link>
            <Button variant="ghost" className="w-full" onClick={logout}>
              Cerrar sesión
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isDelivery) {
    return (
      <div className="page-shell">
        <div className="page-container space-y-6">

          <section className="section-card p-5 sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="status-chip">
                    <Truck className="mr-1.5 h-3.5 w-3.5 text-primary" />
                    Resumen de ruta
                  </span>
                  <Badge variant="secondary" className="rounded-full px-3 py-1 text-xs font-semibold">
                    {user?.name}
                  </Badge>
                </div>
                <h1 className="mt-4 text-3xl font-extrabold text-slate-900">Panel de trabajo del repartidor</h1>
                <p className="mt-2 max-w-2xl text-sm text-muted-foreground sm:text-base">
                  Revisa tus pedidos asignados, ventas del turno y cierre de caja desde una sola vista.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href="/orders">
                  <Button className="w-full sm:w-auto">Ver pedidos</Button>
                </Link>
                <Button variant="outline" className="w-full sm:w-auto" onClick={logout}>
                  <LogOut className="h-4 w-4" />
                  Cerrar sesion
                </Button>
              </div>
            </div>

            <div className="mt-6 soft-grid sm:grid-cols-2 xl:grid-cols-4">
              <OverviewMetric title="Asignados" value={`${deliveryStats?.totalAssigned || 0}`} caption="Pedidos en tu jornada." icon={ShoppingCart} />
              <OverviewMetric title="Pendientes" value={`${deliveryStats?.pending || 0}`} caption="Listos para atender." icon={AlertTriangle} />
              <OverviewMetric title="En reparto" value={`${deliveryStats?.inTransit || 0}`} caption="Pedidos en ruta." icon={Truck} />
              <OverviewMetric title="Entregados" value={`${deliveryStats?.delivered || 0}`} caption="Completados del turno." icon={Sparkles} />
            </div>
          </section>

          <section className="soft-grid lg:grid-cols-[1.1fr_0.9fr]">
            <Card>
              <CardHeader>
                <CardTitle>Pedidos activos</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {((myOrders as any[]) || []).length === 0 ? (
                  <EmptyState message="No tienes pedidos asignados en este momento." />
                ) : (
                  ((myOrders as any[]) || []).slice(0, 5).map((order: any) => (
                    <OperationalRow
                      key={order.id}
                      title={order.orderNumber}
                      subtitle={order.customerName || "Cliente sin nombre"}
                      value={formatDateLabel(order.deliveryDate ? `${order.deliveryDate}T${order.deliveryTime || "00:00"}` : order.createdAt)}
                      badge={getOrderStatusLabel(order.status)}
                    />
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Accesos rapidos</CardTitle>
              </CardHeader>
              <CardContent className="soft-grid sm:grid-cols-2">
                {deliveryModules.map((module) => (
                  <ModuleCard key={module.href} module={module} />
                ))}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <div className="page-container space-y-6">
        <section className="section-card p-4 sm:p-5 md:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <img src="/logo.png" alt="ELECTRONAT" className="h-14 sm:h-20 w-auto object-contain" />
                <Badge variant="secondary" className="rounded-full px-3 py-1 text-xs font-semibold">
                  {user?.name}
                </Badge>
              </div>
              <h1 className="mt-3 text-2xl sm:text-3xl font-extrabold text-slate-900 sm:text-4xl">
                Resumen principal del negocio
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground sm:text-base">
                Aqui tienes primero lo relevante: pedidos por atender, alertas, stock bajo, cobros pendientes y accesos rapidos a cada modulo.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <Link href="/orders">
                <Button className="flex-1 sm:flex-none h-10 px-4">Ver pedidos</Button>
              </Link>
              <Link href="/inventory">
                <Button variant="outline" className="flex-1 sm:flex-none h-10 px-4">
                  Inventario
                </Button>
              </Link>
              <Button variant="outline" className="flex-1 sm:flex-none h-10 px-3" onClick={logout}>
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline ml-1">Cerrar sesion</span>
              </Button>
            </div>
          </div>

        </section>

        <section className="soft-grid xl:grid-cols-[1.06fr_0.94fr]">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Alertas prioritarias</CardTitle>
              <Link href="/inventory">
                <Button variant="ghost" size="sm" className="gap-2">
                  Ver inventario
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="space-y-3">
              <OperationalRow
                title="Productos con stock bajo"
                subtitle="Atencion de reposicion"
                value={`${(inventory as any)?.items?.filter((u: any) => u.status === 'available').length || 0} unidades`}
                badge={lowStockItems.length > 0 ? "Revisar" : "Ok"}
                tone={lowStockItems.length > 0 ? "danger" : "normal"}
              />
              <OperationalRow
                title="Alertas de vencimiento"
                subtitle="Vencidos o proximos a vencer"
                value={`${urgentExpiryAlerts.length} alertas`}
                badge={urgentExpiryAlerts.length > 0 ? "Urgente" : "Ok"}
                tone={urgentExpiryAlerts.length > 0 ? "warning" : "normal"}
              />
              <OperationalRow
                title="Cobros pendientes"
                subtitle="Pedidos y ventas sin pago completo"
                value={formatCurrency(pendingCollections.amount)}
                badge={`${pendingCollections.count} casos`}
                tone={pendingCollections.count > 0 ? "warning" : "normal"}
              />
              <OperationalRow
                title="Pedidos del dia"
                subtitle="Programados para hoy"
                value={`${todayOrders.length} pedidos`}
                badge={today}
                tone="normal"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Pedidos por atender</CardTitle>
              <Link href="/orders">
                <Button variant="ghost" size="sm" className="gap-2">
                  Ver pedidos
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="space-y-3">
              {actionableOrders.length === 0 ? (
                <EmptyState message="No hay pedidos pendientes, asignados o en reparto." />
              ) : (
                actionableOrders.map((order: any) => (
                  <OperationalRow
                    key={order.id}
                    title={order.orderNumber}
                    subtitle={order.customerName || order.customerDisplayName || "Cliente sin nombre"}
                    value={formatCurrency(order.totalPrice || 0)}
                    badge={getOrderStatusLabel(order.status)}
                    meta={formatDateLabel(order.deliveryDate ? `${order.deliveryDate}T${order.deliveryTime || "00:00"}` : order.createdAt)}
                    tone={order.status === "pending" ? "warning" : "normal"}
                  />
                ))
              )}
            </CardContent>
          </Card>
        </section>



        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.22em] text-primary/80">
                Navegacion
              </p>
              <h2 className="mt-1 text-2xl font-bold text-slate-900">Accesos rapidos</h2>
            </div>
          </div>
          {/* ── Alertas operativas ── */}
          <AlertsPanel />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-3">
            {adminModules.map((module) => (
              <ModuleCard key={module.href} module={module} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}


function OverviewMetric({
  title,
  value,
  caption,
  icon: Icon,
}: {
  title: string;
  value: string;
  caption: string;
  icon: React.ElementType;
}) {
  return (
    <div className="rounded-[1.25rem] border border-white/70 bg-white/80 p-4 flex flex-col gap-2 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <p className="text-3xl font-extrabold text-slate-900">{value}</p>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </div>
  );
}

function OperationalRow({
  title,
  subtitle,
  value,
  badge,
  meta,
  tone = "normal",
}: {
  title: string;
  subtitle: string;
  value: string;
  badge: string;
  meta?: string;
  tone?: "normal" | "warning" | "danger";
}) {
  const toneClasses =
    tone === "danger"
      ? "border-red-200/80 bg-red-50/70"
      : tone === "warning"
        ? "border-amber-200/80 bg-amber-50/70"
        : "border-white/70 bg-white/80";

  return (
    <div className={`rounded-[1.25rem] border p-4 ${toneClasses}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          {meta ? <p className="mt-2 text-xs text-muted-foreground">{meta}</p> : null}
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <span className="text-sm font-bold text-slate-900">{value}</span>
          <Badge variant={tone === "danger" ? "destructive" : tone === "warning" ? "secondary" : "outline"} className="rounded-full">
            {badge}
          </Badge>
        </div>
      </div>
    </div>
  );
}

function ModuleCard({ module }: { module: any }) {
  const Icon = module.icon;
  
  if (module.href.startsWith("/kefir-control")) {
    return (
      <a href={module.href} className="block h-full">
        <Card className="touch-card h-full cursor-pointer overflow-hidden border-white/70">
          <CardContent className="flex h-full items-start gap-3 p-3.5 sm:p-5">
            <div className="flex h-9 w-9 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl border border-white/80 bg-white/90">
              <Icon className="h-4 w-4 sm:h-5 sm:w-5 text-slate-900" />
            </div>
            <div className="min-w-0">
              <p className="text-sm sm:text-lg font-bold text-slate-900 leading-tight">{module.title}</p>
              <p className="mt-0.5 sm:mt-1 text-xs sm:text-sm text-muted-foreground line-clamp-2">{module.description}</p>
            </div>
          </CardContent>
        </Card>
      </a>
    );
  }

  return (
    <Link href={module.href}>
      <Card className="touch-card h-full cursor-pointer overflow-hidden border-white/70">
        <CardContent className="flex h-full items-start gap-3 p-3.5 sm:p-5">
          <div className="flex h-9 w-9 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl border border-white/80 bg-white/90">
            <Icon className="h-4 w-4 sm:h-5 sm:w-5 text-slate-900" />
          </div>
          <div className="min-w-0">
            <p className="text-sm sm:text-lg font-bold text-slate-900 leading-tight">{module.title}</p>
            <p className="mt-0.5 sm:mt-1 text-xs sm:text-sm text-muted-foreground line-clamp-2">{module.description}</p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-[1.25rem] border border-dashed border-border bg-white/70 px-4 py-8 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

function CredentialRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/70 bg-white/85 px-4 py-3 shadow-sm">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <code className="mt-1 block text-base font-bold text-slate-900">{value}</code>
    </div>
  );
}

function FeaturePill({ label }: { label: string }) {
  return (
    <div className="rounded-full border border-white/70 bg-white/80 px-4 py-2 text-center text-sm font-semibold text-slate-700 shadow-sm">
      {label}
    </div>
  );
}
