import type { NextFunction, Request, Response } from "express";

/**
 * Middleware de cabeceras HTTP de seguridad (equivalente ligero a Helmet sin dependencias externas).
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-XSS-Protection", "0");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");

  const protoHeader = req.headers["x-forwarded-proto"];
  const isHttps =
    req.secure ||
    req.protocol === "https" ||
    (typeof protoHeader === "string" && protoHeader.split(",")[0].trim().toLowerCase() === "https");

  if (isHttps && process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  next();
}

type RateEntry = { count: number; resetAt: number };

/**
 * Rate limiter en memoria con ventana fija y limpieza periódica.
 */
export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  keyPrefix?: string;
  message?: string;
}) {
  const store = new Map<string, RateEntry>();
  const prefix = opts.keyPrefix || "rl";
  const maxEntries = 10000;

  return {
    consume(rawKey: string): { allowed: boolean; retryAfterSec: number } {
      const now = Date.now();
      if (store.size > maxEntries) {
        for (const [k, v] of Array.from(store.entries())) {
          if (v.resetAt <= now) store.delete(k);
        }
      }

      const key = `${prefix}:${rawKey}`;
      const existing = store.get(key);
      if (!existing || existing.resetAt <= now) {
        store.set(key, { count: 1, resetAt: now + opts.windowMs });
        return { allowed: true, retryAfterSec: 0 };
      }

      existing.count += 1;
      if (existing.count > opts.max) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        };
      }
      return { allowed: true, retryAfterSec: 0 };
    },

    middleware(req: Request, res: Response, next: NextFunction) {
      const ip = getClientIp(req);
      const { allowed, retryAfterSec } = this.consume(ip);
      if (!allowed) {
        res.setHeader("Retry-After", String(retryAfterSec));
        return res.status(429).json({
          error: opts.message || "Demasiadas solicitudes. Intenta nuevamente en unos minutos.",
        });
      }
      next();
    },
  };
}

export function getClientIp(req: Request): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

/**
 * Elimina campos sensibles (ej. passwordHash) antes de exponer un usuario al cliente.
 */
export function sanitizeUserForClient<T extends Record<string, any> | null | undefined>(
  user: T
): T extends null | undefined ? null : Omit<NonNullable<T>, "passwordHash"> {
  if (!user) return null as any;
  const { passwordHash: _removed, ...safeUser } = user;
  return safeUser as any;
}

/**
 * Verifica acceso a reportes financieros / P&L / KPIs (admin o permiso canViewFinancialReports).
 */
export function hasFinancialReportAccess(user: any): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;

  let special: any = user.specialPermissions;
  if (typeof special === "string") {
    try {
      special = JSON.parse(special);
    } catch {
      special = {};
    }
  }
  return Boolean(special && special.canViewFinancialReports === true);
}

/**
 * Mapeo seguro (allowlist) de módulos de backup -> tablas permitidas en restauración.
 */
export const RESTORE_TABLE_ALLOWLIST: Array<{ key: string; table: string }> = [
  { key: "sucursales", table: "branches" },
  { key: "usuarios", table: "users" },
  { key: "usuarios_sucursales", table: "userBranches" },
  { key: "configuracion_sistema", table: "systemSettings" },
  { key: "proveedores", table: "suppliers" },
  { key: "clientes", table: "customers" },
  { key: "empleados", table: "employees" },
  { key: "lotes_codigos", table: "generatedCodeBatches" },
  { key: "codigos_generados", table: "generatedCodes" },
  { key: "marcas_dispositivos", table: "device_brands" },
  { key: "modelos_dispositivos", table: "device_models" },
  { key: "procesadores", table: "processors" },
  { key: "opciones_ram", table: "ram_options" },
  { key: "opciones_almacenamiento", table: "storage_options" },
  { key: "tamanos_pantalla", table: "screen_sizes" },
  { key: "opciones_especificaciones", table: "device_spec_options" },
  { key: "compras", table: "purchases" },
  { key: "items_compras", table: "purchaseItems" },
  { key: "inventario", table: "units" },
  { key: "eventos_equipos", table: "unitEvents" },
  { key: "pedidos", table: "orders" },
  { key: "items_pedidos", table: "orderItems" },
  { key: "ventas", table: "sales" },
  { key: "items_ventas", table: "saleItems" },
  { key: "pagos_ventas", table: "salePayments" },
  { key: "reparaciones", table: "repairs" },
  { key: "garantias", table: "warranties" },
  { key: "devoluciones", table: "returns" },
  { key: "gastos_entregas", table: "deliveryExpenses" },
  { key: "gastos_operativos", table: "operationalExpenses" },
  { key: "transacciones_financieras", table: "financialTransactions" },
  { key: "cuentas_por_pagar", table: "accountsPayable" },
  { key: "cuentas_por_cobrar", table: "accountsReceivable" },
  { key: "pagos_credito", table: "creditPayments" },
  { key: "rastreo_gps", table: "gpsTracking" },
  { key: "caja_cierres", table: "cash_closures" },
  { key: "caja_aperturas", table: "cash_openings" },
  { key: "cajas_vendedores", table: "seller_cash_registers" },
  { key: "entregas_parciales_vendedores", table: "seller_partial_deliveries" },
  { key: "gastos_caja_vendedores", table: "seller_cash_expenses" },
  { key: "auditoria", table: "auditLog" },
  { key: "cotizaciones", table: "quotations" },
  { key: "items_cotizaciones", table: "quotationItems" },
  { key: "traspasos_inventario", table: "inventory_transfers" },
  { key: "items_traspasos_inventario", table: "inventory_transfer_items" },
  { key: "kpi_snapshots", table: "kpi_snapshots" },
  { key: "alertas_reconciliacion", table: "reconciliationAlerts" },
];
const SAFE_SQL_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

export function isSafeSqlIdentifier(name: string): boolean {
  return SAFE_SQL_IDENT_RE.test(name);
}

export const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
