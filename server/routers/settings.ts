import { TRPCError } from "@trpc/server";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { systemSettings } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

export type StoreBannerSlide = {
  id: string;
  image: string;
  badge?: string;
  title?: string;
  subtitle?: string;
  linkCode?: string;
  ctaLabel?: string;
};

export const storeBannerSchema = z.object({
  id: z.string().min(1),
  image: z.string().min(1),
  badge: z.string().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  linkCode: z.string().optional(),
  ctaLabel: z.string().optional(),
});

// ─── Default company config (fallback cuando no hay BD o no hay config guardada) ───
export const DEFAULT_COMPANY_CONFIG = {
  name: "ELECTRONAT",
  subName: "TECNOLOGÍA SIN LÍMITES",
  slogan: "Tecnología que conecta contigo · Equipos Garantizados",
  phone: "+591 70000000",
  whatsapp: "+591 70000000",
  email: "",
  address: "Centro Comercial Tecnológico, La Paz - Bolivia",
  city: "La Paz, Bolivia",
  taxId: "1234567890",
  logo: "/logo.png" as string | null,
  tiktokUrl: "",
  warrantyBadge: "Garantía Real & Soporte Especializado",
  shippingBadge: "Envíos asegurados a todo el país",
  qualityBadge: "Equipos 100% probados y verificados",
  receiptFooterNotes: "Gracias por su preferencia. Este comprobante es válido como garantía de compra.",
  exchangeRateUsdToBob: 11.5,
  exchangeRate1000ClpToBob: 12.0,
  exchangeRatesUpdatedAt: null as string | null,
  storeBanners: [] as StoreBannerSlide[],
  storeCarouselIncludeUnits: true,
};

export type CompanyConfig = typeof DEFAULT_COMPANY_CONFIG;

const SETTINGS_KEY = "company_config";
const LOCAL_CONFIG_FILE = path.join(process.cwd(), "server", "company_config.json");

function normalizeCompanyBrand(parsed: Partial<CompanyConfig>): CompanyConfig {
  const config = { ...DEFAULT_COMPANY_CONFIG, ...parsed };
  const legacyBrand = /mp\s*shop/i.test(`${config.name} ${config.subName}`);
  if (!legacyBrand) return config;

  return {
    ...config,
    name: 'ELECTRONAT',
    subName: 'TECNOLOGÍA SIN LÍMITES',
    email: config.email === 'ventas@mpshop.com' ? '' : config.email,
    logo: '/logo.png',
  };
}

// Memoria local
let inMemoryConfig: CompanyConfig | null = null;

// ─── Helper: leer configuración (compatible con BD MySQL y Modo Local / Demo) ───
export async function readCompanyConfig(): Promise<CompanyConfig> {
  try {
    const db = await getDb();
    if (db) {
      const [row] = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, SETTINGS_KEY))
        .limit(1);

      if (row?.value) {
        const parsed = JSON.parse(row.value);
        return normalizeCompanyBrand(parsed);
      }
    }
  } catch (err) {
    console.error("[Settings] Error leyendo de BD, usando fallback local:", err);
  }

  // Fallback 1: memoria
  if (inMemoryConfig) {
    return inMemoryConfig;
  }

  // Fallback 2: archivo local en disco
  try {
    if (fs.existsSync(LOCAL_CONFIG_FILE)) {
      const content = fs.readFileSync(LOCAL_CONFIG_FILE, "utf-8");
      const parsed = JSON.parse(content);
      inMemoryConfig = normalizeCompanyBrand(parsed);
      return inMemoryConfig!;
    }
  } catch (err) {
    console.error("[Settings] Error leyendo archivo de configuración local:", err);
  }

  return DEFAULT_COMPANY_CONFIG;
}

// ─── Helper: escribir configuración (compatible con BD MySQL y Modo Local / Demo) ───
export async function writeCompanyConfig(config: CompanyConfig): Promise<void> {
  // 1. Guardar en memoria
  const normalizedConfig = normalizeCompanyBrand(config);
  inMemoryConfig = normalizedConfig;

  // 2. Guardar en archivo local de disco (Modo Local / Demo)
  try {
    fs.writeFileSync(LOCAL_CONFIG_FILE, JSON.stringify(normalizedConfig, null, 2), "utf-8");
  } catch (err) {
    console.error("[Settings] Error guardando archivo local de configuración:", err);
  }

  // 3. Si hay BD MySQL conectada, guardar también en la tabla systemSettings
  try {
    const db = await getDb();
    if (db) {
      const value = JSON.stringify(normalizedConfig);
      const existing = await db
        .select({ id: systemSettings.id })
        .from(systemSettings)
        .where(eq(systemSettings.key, SETTINGS_KEY))
        .limit(1);

      if (existing.length > 0) {
        await db
          .update(systemSettings)
          .set({ value })
          .where(eq(systemSettings.key, SETTINGS_KEY));
      } else {
        await db
          .insert(systemSettings)
          .values({ key: SETTINGS_KEY, value });
      }
    }
  } catch (err) {
    console.error("[Settings] Nota: BD no conectada, guardado persistido en disco local:", err);
  }
}

// ─── Router ───
export const settingsRouter = router({
  // Lectura pública (para fichas comerciales, catálogos, recibos)
  getCompanyConfig: publicProcedure.query(async () => {
    return readCompanyConfig();
  }),

  // Escritura solo para admin (funciona tanto con MySQL como en modo local)
  updateCompanyConfig: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).optional(),
        subName: z.string().optional(),
        slogan: z.string().optional(),
        phone: z.string().optional(),
        whatsapp: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        taxId: z.string().optional(),
        logo: z.string().nullable().optional(),   // base64 o URL
        tiktokUrl: z.string().optional(),
        warrantyBadge: z.string().optional(),
        shippingBadge: z.string().optional(),
        qualityBadge: z.string().optional(),
        receiptFooterNotes: z.string().optional(),
        exchangeRateUsdToBob: z.number().positive().optional(),
        exchangeRate1000ClpToBob: z.number().positive().optional(),
        exchangeRatesUpdatedAt: z.string().nullable().optional(),
        storeBanners: z.array(storeBannerSchema).max(10).optional(),
        storeCarouselIncludeUnits: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo los administradores pueden modificar la configuración de empresa." });
      }

      const current = await readCompanyConfig();
      const updated: CompanyConfig = {
        ...current,
        ...Object.fromEntries(
          Object.entries(input).filter(([, v]) => v !== undefined)
        ) as Partial<CompanyConfig>,
      };

      if (
        (input.exchangeRateUsdToBob !== undefined || input.exchangeRate1000ClpToBob !== undefined) &&
        input.exchangeRatesUpdatedAt === undefined
      ) {
        updated.exchangeRatesUpdatedAt = new Date().toISOString();
      }

      await writeCompanyConfig(updated);
      return { success: true, config: updated };
    }),

  // Reiniciar / Borrar todos los datos de prueba para empezar de cero
  resetAllTestData: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo los administradores pueden reiniciar los datos del sistema." });
    }

    const databaseUrl = process.env.DATABASE_URL;
    if (databaseUrl) {
      const mysql = await import("mysql2/promise");
      const conn = await mysql.createConnection(databaseUrl);
      try {
        await conn.query("SET FOREIGN_KEY_CHECKS = 0");
        const tables = [
          "creditPayments", "accountsReceivable", "saleItems", "sales",
          "deliveryExpenses", "operationalExpenses", "financialTransactions",
          "cash_closures", "cash_openings", "payments",
          "accountsPayable", "purchaseItems", "purchases", "suppliers",
          "warranties", "returns", "repairs", "unitEvents", "generatedCodes",
          "generatedCodeBatches", "units",
          "gpsTracking", "deliveryLoadItems", "deliveryLoads", "delivery_extra_load",
          "orderItems", "orders", "quotationItems", "quotations",
          "inventory_transfer_items", "inventory_transfers", "production_inputs",
          "production_outputs", "production_inventory", "production_batches",
          "inventoryMovements", "inventory", "products", "customers", "auditLog",
        ];
        for (const t of tables) {
          try {
            await conn.query(`DELETE FROM \`${t}\``);
            try {
              await conn.query(`ALTER TABLE \`${t}\` AUTO_INCREMENT = 1`);
            } catch {}
          } catch {}
        }
        await conn.query("SET FOREIGN_KEY_CHECKS = 1");
      } finally {
        await conn.end();
      }
    } else {
      const db = await import("../db");
      if (Array.isArray(db.MOCK_UNITS)) (db.MOCK_UNITS as any[]).length = 0;
      if (Array.isArray(db.MOCK_SALES)) (db.MOCK_SALES as any[]).length = 0;
      if (Array.isArray(db.MOCK_SALE_ITEMS)) (db.MOCK_SALE_ITEMS as any[]).length = 0;
      if (Array.isArray(db.MOCK_REPAIRS)) (db.MOCK_REPAIRS as any[]).length = 0;
      if (Array.isArray(db.MOCK_ORDERS)) (db.MOCK_ORDERS as any[]).length = 0;
      if (Array.isArray(db.MOCK_RETURNS)) (db.MOCK_RETURNS as any[]).length = 0;
      if (Array.isArray(db.MOCK_FINANCIAL_TRANSACTIONS)) (db.MOCK_FINANCIAL_TRANSACTIONS as any[]).length = 0;
      if (Array.isArray(db.MOCK_PURCHASES)) (db.MOCK_PURCHASES as any[]).length = 0;
      if (Array.isArray(db.MOCK_OPERATIONAL_EXPENSES)) (db.MOCK_OPERATIONAL_EXPENSES as any[]).length = 0;
      if (Array.isArray(db.MOCK_CASH_OPENINGS)) (db.MOCK_CASH_OPENINGS as any[]).length = 0;
      if (Array.isArray(db.MOCK_CASH_CLOSURES)) (db.MOCK_CASH_CLOSURES as any[]).length = 0;
    }

    return { success: true, message: "Todos los datos de prueba han sido eliminados correctamente." };
  }),
});
