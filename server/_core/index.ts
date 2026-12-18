import express from "express";
import bcrypt from "bcrypt";
import fs from "fs/promises";
import { createServer } from "http";
import net from "net";
import multer from "multer";
import mysql from "mysql2/promise";
import path from "path";
import cookieParser from "cookie-parser";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { registerOAuthRoutes } from "./oauth";
import { appRouter } from "../routers.ts";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import * as schema from "../../drizzle/schema";
import { ensureTables } from "../../scripts/ensure_tables";
import { csrfMiddleware, validateCSRF, getCSRFTokenEndpoint } from "./csrf";
import { initScheduler } from "./scheduler";
import { sdk } from "./sdk";
import {
  ALLOWED_IMAGE_MIME_TO_EXT,
  createRateLimiter,
  isSafeSqlIdentifier,
  RESTORE_TABLE_ALLOWLIST,
  securityHeadersMiddleware,
} from "./security";

async function requireAdminRequest(req: express.Request, res: express.Response) {
  try {
    const user = await sdk.authenticateRequest(req);
    if (user.role !== "admin") {
      res.status(403).json({ error: "Acceso denegado: solo administradores." });
      return null;
    }
    return user;
  } catch {
    res.status(401).json({ error: "Autenticación requerida." });
    return null;
  }
}

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function saveUploadedFileLocally(fileName: string, buffer: Buffer) {
  const uploadsDir = path.resolve(process.cwd(), "uploads");
  await fs.mkdir(uploadsDir, { recursive: true });
  const fullPath = path.join(uploadsDir, fileName);
  await fs.writeFile(fullPath, buffer);
  return `/uploads/${fileName}`;
}

async function snapshotLocalUploads() {
  const uploadsDir = path.resolve(process.cwd(), "uploads");
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(uploadsDir, { withFileTypes: true });
  } catch (error: any) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  const mimeByExtension: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
  };
  const files: Array<{ name: string; mimeType: string; sizeBytes: number; dataBase64: string }> = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(entry.name)) {
      throw new Error("Nombre no permitido en uploads: " + entry.name);
    }
    const extension = path.extname(entry.name).toLowerCase();
    const mimeType = mimeByExtension[extension];
    if (!mimeType) throw new Error("Tipo de archivo no respaldable en uploads: " + entry.name);

    const filePath = path.resolve(uploadsDir, entry.name);
    if (path.dirname(filePath) !== uploadsDir) {
      throw new Error("Ruta de archivo inválida en uploads: " + entry.name);
    }
    const contents = await fs.readFile(filePath);
    files.push({
      name: entry.name,
      mimeType,
      sizeBytes: contents.length,
      dataBase64: contents.toString("base64"),
    });
  }

  return files;
}
type StagedUploadRestore = {
  uploadsDir: string;
  stagingDir: string;
  previousDir: string;
  fileCount: number;
  previousMoved: boolean;
  installed: boolean;
};

async function stageLocalUploadsFromBackup(files: any[]): Promise<StagedUploadRestore> {
  if (!Array.isArray(files)) throw new Error("El backup no contiene el listado de archivos locales.");
  const uploadsDir = path.resolve(process.cwd(), "uploads");
  const parentDir = path.dirname(uploadsDir);
  const suffix = Date.now() + "-" + Math.random().toString(16).slice(2);
  const stagingDir = path.join(parentDir, ".electronat-uploads-restore-" + suffix);
  const previousDir = path.join(parentDir, ".electronat-uploads-previous-" + suffix);
  const mimeByExtension: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
  };

  await fs.mkdir(stagingDir, { recursive: false });
  try {
    for (const file of files) {
      if (!file || typeof file !== "object") throw new Error("Archivo inválido en el backup.");
      if (typeof file.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(file.name)) {
        throw new Error("Nombre de archivo inválido en el backup.");
      }
      const mimeType = mimeByExtension[path.extname(file.name).toLowerCase()];
      if (!mimeType || file.mimeType !== mimeType) throw new Error("Tipo de archivo inválido en el backup.");
      if (typeof file.dataBase64 !== "string" || file.dataBase64.length > 7 * 1024 * 1024) {
        throw new Error("Contenido de archivo inválido o demasiado grande.");
      }
      const contents = Buffer.from(file.dataBase64, "base64");
      if (contents.length > 5 * 1024 * 1024 || contents.toString("base64") !== file.dataBase64) {
        throw new Error("El contenido de un archivo del backup está dañado.");
      }
      if (file.sizeBytes !== undefined && Number(file.sizeBytes) !== contents.length) {
        throw new Error("El tamaño de un archivo del backup no coincide.");
      }
      await fs.writeFile(path.join(stagingDir, file.name), contents, { flag: "wx" });
    }
    return {
      uploadsDir,
      stagingDir,
      previousDir,
      fileCount: files.length,
      previousMoved: false,
      installed: false,
    };
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function activateStagedLocalUploads(staged: StagedUploadRestore) {
  try {
    await fs.rename(staged.uploadsDir, staged.previousDir);
    staged.previousMoved = true;
  } catch (error: any) {
    if (error?.code !== "ENOENT") throw error;
  }

  try {
    await fs.rename(staged.stagingDir, staged.uploadsDir);
    staged.installed = true;
  } catch (error) {
    if (staged.previousMoved) {
      await fs.rename(staged.previousDir, staged.uploadsDir);
      staged.previousMoved = false;
    }
    throw error;
  }

  return staged.fileCount;
}

async function finalizeStagedLocalUploads(staged: StagedUploadRestore) {
  if (staged.previousMoved) {
    await fs.rm(staged.previousDir, { recursive: true, force: true }).catch((error) => {
      console.warn("[Restore] Could not remove old uploads after restore:", error);
    });
    staged.previousMoved = false;
  }
  staged.installed = false;
  await fs.rm(staged.stagingDir, { recursive: true, force: true }).catch(() => {});
}

async function rollbackStagedLocalUploads(staged: StagedUploadRestore) {
  if (staged.installed) {
    await fs.rm(staged.uploadsDir, { recursive: true, force: true });
    staged.installed = false;
  }
  if (staged.previousMoved) {
    await fs.rename(staged.previousDir, staged.uploadsDir);
    staged.previousMoved = false;
  }
  await fs.rm(staged.stagingDir, { recursive: true, force: true }).catch(() => {});
}

async function discardStagedLocalUploads(staged: StagedUploadRestore | null) {
  if (staged) await fs.rm(staged.stagingDir, { recursive: true, force: true }).catch(() => {});
}
async function runDatabaseMigrations() {
  if (!process.env.DATABASE_URL) {
    console.log("[Database] DATABASE_URL not configured; skipping migrations");
    return;
  }

  const migrationsFolder = path.resolve(process.cwd(), "drizzle");
  const pool = mysql.createPool(process.env.DATABASE_URL);
  const db = drizzle(pool, { schema, mode: "default" });

  try {
    console.log("[Database] Running migrations...");
    await migrate(db, { migrationsFolder });
    console.log("[Database] Migrations completed");
  } catch (err: any) {
    console.warn(
      "[Database] Drizzle migrate failed (often due to existing columns). ensureTables will run next to verify schema.",
      err.message
    );
  } finally {
    await pool.end();
  }
}

async function seedDefaultAdmin() {
  if (!process.env.DATABASE_URL) {
    return;
  }

  const username = process.env.ADMIN_USERNAME || "admin";
  const password = process.env.ADMIN_PASSWORD || (process.env.NODE_ENV === "production" ? "" : "MPShop2026Admin!");
  const name = process.env.ADMIN_NAME || "Administrador";
  const email = process.env.ADMIN_EMAIL || "admin@mpshop.local";
  const connection = await mysql.createConnection(process.env.DATABASE_URL);

  try {
    const [existingAdmins]: any = await connection.query(
      "SELECT COUNT(*) as total FROM users WHERE role = 'admin'"
    );
    const adminCount = Number(existingAdmins?.[0]?.total || 0);

    if (adminCount > 0) {
      console.log("[Seed] Admin user already exists; preserving existing credentials.");
      return;
    }

    if (!password) {
      console.warn("[Seed] ADMIN_PASSWORD not set in production and no admin exists yet; skipping automatic admin seed.");
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await connection.query(
      `INSERT IGNORE INTO users
        (openId, username, passwordHash, name, email, loginMethod, role, status, createdAt, updatedAt, lastSignedIn)
       VALUES (?, ?, ?, ?, ?, 'traditional', 'admin', 'active', NOW(), NOW(), NOW())`,
      [`local_${username}`, username, passwordHash, name, email]
    );
    console.log(`[Seed] Initial admin user created: ${username}`);
  } catch (err: any) {
    console.error("[Seed] Error creating initial admin user:", err.message);
  } finally {
    await connection.end();
  }
}

async function startServer() {
  if (process.env.NODE_ENV === "production") {
    if (!process.env.DATABASE_URL) {
      throw new Error("[Security] DATABASE_URL es obligatorio en producción (NODE_ENV=production).");
    }
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error("[Security] JWT_SECRET es obligatorio y debe tener al menos 32 caracteres en producción.");
    }
  }

  await runDatabaseMigrations();
  if (process.env.DATABASE_URL) {
    await ensureTables().catch(err =>
      console.error("[StartServer] ensureTables failed:", err)
    );
    
    // Ejecutar migraciones automáticas
    const { getDb } = await import("../db");
    const { runAutoMigrations } = await import("../migrations/auto-migrate");
    const db = await getDb();
    await runAutoMigrations(db).catch(err =>
      console.error("[StartServer] Auto-migrations failed:", err)
    );
  } else {
    console.log("[StartServer] Skipping ensureTables (no DATABASE_URL, running in demo mode)");
  }
  await seedDefaultAdmin();
  if (process.env.DATABASE_URL) {
    const { seedDeviceCatalogs } = await import("../routers/deviceCatalogs");
    await seedDeviceCatalogs().catch(err =>
      console.error("[StartServer] seedDeviceCatalogs failed:", err)
    );
  }


  const app = express();
  const server = createServer(app);
  const uploadsDir = path.resolve(process.cwd(), "uploads");

  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);

  // Límites seguros de body parser (solo /api/admin/restore acepta backups grandes)
  app.use((req, res, next) => {
    if (req.path === "/api/admin/restore") return next();
    return express.json({ limit: "10mb" })(req, res, next);
  });
  app.use((req, res, next) => {
    if (req.path === "/api/admin/restore") return next();
    return express.urlencoded({ limit: "10mb", extended: true })(req, res, next);
  });
  app.use(cookieParser()); // Required for CSRF protection
  app.use(
    "/uploads",
    express.static(uploadsDir, {
      setHeaders: (res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "sandbox");
      },
    })
  );

  // CSRF Protection Middleware (generar tokens)
  app.use(csrfMiddleware);
  
  // Endpoint para obtener token CSRF
  app.get("/api/csrf-token", getCSRFTokenEndpoint);

  const kefirControlDir = path.resolve(
    process.cwd(),
    "client",
    "public",
    "kefir-control"
  );
  const kefirControlIndex = path.join(kefirControlDir, "index.html");
  const rootAppIndex =
    process.env.NODE_ENV === "development"
      ? path.resolve(process.cwd(), "client", "index.html")
      : path.resolve(process.cwd(), "dist", "public", "index.html");

  const setKefirControlCacheHeaders = (
    res: express.Response,
    filePath: string
  ) => {
    const normalizedFilePath = filePath.split(path.sep).join("/");

    if (normalizedFilePath.includes("/assets/")) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return;
    }

    if (normalizedFilePath.endsWith("/index.html")) {
      res.setHeader("Cache-Control", "no-cache");
    }
  };

  const sendRootAppIndex = (
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (process.env.NODE_ENV === "development") {
      next();
      return;
    }

    res.sendFile(rootAppIndex);
  };

  const sendKefirControlIndex = async (
    req: express.Request,
    res: express.Response
  ) => {
    try {
      await sdk.authenticateRequest(req);
    } catch {
      res.redirect(302, "/login");
      return;
    }

    res.setHeader("Cache-Control", "no-cache");
    try {
      let html = await fs.readFile(kefirControlIndex, 'utf-8');
      
      const { getDb } = await import("../db");
      const db = await getDb();
      let storageData: Record<string, string> = {};
      
      if (db) {
        const pool = (db as any).session?.client || (global as any)._pool;
        if (pool) {
          try {
            // 1. Sincronizar el Inventario de Producción REAL
            const [prodRows] = await pool.execute(`
              SELECT pi.productId as id, p.name, pi.quantity, p.unit, p.category, p.price as costPerUnit,
                     p.presentationQuantity, p.presentationUnit, p.presentationVolumeMl,
                     p.presentationWeightGr, p.productionRole
              FROM production_inventory pi
              INNER JOIN products p ON pi.productId = p.id
            `);

            let sanitizedProd = [];
            if (Array.isArray(prodRows) && prodRows.length > 0) {
              sanitizedProd = prodRows.map((row: any) => ({
                id: row.id,
                name: row.name,
                quantity: row.quantity,
                unit: row.unit || 'uds',
                minStock: 5,
                category: row.category,
                costPerUnit: row.costPerUnit,
                presentationQuantity: row.presentationQuantity || 1,
                presentationUnit: row.presentationUnit || row.unit || 'unidad',
                presentationVolumeMl: row.presentationVolumeMl || 0,
                presentationWeightGr: row.presentationWeightGr || 0,
                productionRole: row.productionRole || 'none',
              }));
            } else {
              // FALLBACK: Si no hay nada en la tabla de inventario, buscamos traspasos completados
              const [transferRows] = await pool.execute(`
                SELECT it.productId as id, p.name, it.quantity, p.unit, p.category, p.price as costPerUnit,
                       p.presentationQuantity, p.presentationUnit, p.presentationVolumeMl,
                       p.presentationWeightGr, p.productionRole
                FROM inventory_transfer_items it
                INNER JOIN inventory_transfers t ON it.transferId = t.id
                INNER JOIN products p ON it.productId = p.id
                WHERE t.direction = 'to_production' AND t.status = 'completed'
              `);

              if (Array.isArray(transferRows)) {
                const agg = new Map();
                for (const row of transferRows) {
                  const current = agg.get(row.id) || {
                    id: row.id, name: row.name, quantity: 0, unit: row.unit || 'uds',
                    minStock: 5, category: row.category, costPerUnit: row.costPerUnit,
                    presentationQuantity: row.presentationQuantity || 1,
                    presentationUnit: row.presentationUnit || row.unit || 'unidad',
                    presentationVolumeMl: row.presentationVolumeMl || 0,
                    presentationWeightGr: row.presentationWeightGr || 0,
                    productionRole: row.productionRole || 'none'
                  };
                  current.quantity += row.quantity;
                  agg.set(row.id, current);
                }
                sanitizedProd = Array.from(agg.values());
              }
            }
            storageData["kefir_inventory_v3"] = JSON.stringify(sanitizedProd);


            // 2. Recuperar el resto de configuraciones legacy de kefir_storage
            const [legacyRows] = await pool.execute('SELECT storage_key, storage_value FROM kefir_storage');
            if (Array.isArray(legacyRows)) {
              for (const row of legacyRows) {
                if (row.storage_key && row.storage_value && row.storage_key !== "kefir_inventory_v3") {
                  storageData[row.storage_key] = row.storage_value;
                }
              }
            }
          } catch (e) {
            console.error("Error reading kefir storage synthesis:", e);
          }
        }
      }
      
      const safeJson = JSON.stringify(storageData).replace(/</g, "\\u003c");
      const injection = `
      <script>
        try {
          window.__KEFIR_INITIAL_STATE__ = ${safeJson};
          for (const key in window.__KEFIR_INITIAL_STATE__) {
            if (Object.prototype.hasOwnProperty.call(window.__KEFIR_INITIAL_STATE__, key)) {
              if (key.startsWith('kefir_')) {
                localStorage.setItem(key, window.__KEFIR_INITIAL_STATE__[key]);
              }
            }
          }
        } catch(e) {
          console.error("Failed to inject kefir storage state", e);
        }
      </script>
      `;
      
      html = html.replace('<head>', '<head>\\n' + injection);
      res.send(html);
    } catch (err) {
      console.error("Error serving kefir control index:", err);
      res.sendFile(kefirControlIndex);
    }
  };
  app.use(
    "/kefir-control",
    express.static(kefirControlDir, {
      index: false,
      setHeaders: setKefirControlCacheHeaders,
    })
  );
  app.get("/kefir-control", sendKefirControlIndex);
  app.get("/kefir-control/index.html", sendKefirControlIndex);
  app.get("/preview/kefir-control", sendRootAppIndex);
  app.get("/preview/kefir-control/index.html", sendRootAppIndex);
  app.get("/preview/kefir-control/inventory", sendRootAppIndex);
  app.get("/preview/kefir-control/kardex", sendRootAppIndex);
  app.get("/preview/kefir-control/lotes", sendRootAppIndex);
  app.get(/^\/preview\/kefir-control(?:\/.*)?$/, (req, res, next) => {
    const relativePath = req.path.replace(/^\/preview\/kefir-control\/?/, "");
    if (
      !relativePath ||
      relativePath === "index.html" ||
      !path.extname(relativePath)
    ) {
      if (process.env.NODE_ENV === "development") {
        next();
        return;
      }

      res.sendFile(rootAppIndex);
      return;
    }
    next();
  });
  app.get(/^\/kefir-control(?:\/.*)?$/, (req, res, next) => {
    const relativePath = req.path.replace(/^\/kefir-control\/?/, "");
    if (
      !relativePath ||
      relativePath === "index.html" ||
      !path.extname(relativePath)
    ) {
      sendKefirControlIndex(req, res);
      return;
    }
    next();
  });

  // Configurar multer para upload de imágenes (solo formatos raster seguros, sin SVG XSS)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB máximo
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_IMAGE_MIME_TO_EXT[file.mimetype.toLowerCase()]) {
        cb(null, true);
      } else {
        cb(new Error("Solo se permiten imágenes JPG, PNG, WebP o GIF"));
      }
    },
  });

  const uploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 60,
    keyPrefix: "upload_img",
    message: "Límite de subida de imágenes alcanzado. Intenta más tarde.",
  });

  // OAuth callback under /api/oauth/callback
  registerOAuthRoutes(app);

  // Image upload endpoint (requiere sesión válida y token CSRF)
  app.post(
    "/api/upload-image",
    (req, res, next) => uploadLimiter.middleware(req, res, next),
    validateCSRF,
    async (req, res, next) => {
      try {
        await sdk.authenticateRequest(req);
        next();
      } catch {
        res.status(401).json({ error: "Autenticación requerida para subir imágenes." });
      }
    },
    upload.single("file"),
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ error: "No file provided" });
        }

        const extension = ALLOWED_IMAGE_MIME_TO_EXT[req.file.mimetype.toLowerCase()] || "jpg";
        const fileName = `product-${Date.now()}-${Math.random().toString(36).substring(7)}.${extension}`;

        let url: string;

        try {
          const { storagePut } = await import("../storage");
          const uploaded = await storagePut(
            fileName,
            req.file.buffer,
            req.file.mimetype
          );
          url = uploaded.url;
        } catch (error) {
          console.warn("Falling back to local upload storage:", error);
          url = await saveUploadedFileLocally(fileName, req.file.buffer);
        }

        res.json({ url, success: true });
      } catch (error) {
        console.error("Error uploading image:", error);
        res.status(500).json({ error: "Error al subir la imagen" });
      }
    }
  );

  // Version endpoint for deployment verification
  const APP_VERSION = "1.5.0";
  app.get("/api/version", (_req, res) => {
    res.json({
      version: APP_VERSION,
      buildTime: new Date().toISOString(),
    });
  });

  app.get("/api/debug-db-status", async (req, res) => {
    if (process.env.NODE_ENV === "production") return res.status(404).end();
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;
    const { getDb, getDbInitError } = await import("../db");
    const db = await getDb();
    res.json({
      dbConnected: !!db,
      envHasDatabaseUrl: !!process.env.DATABASE_URL,
      initError: getDbInitError(),
    });
  });

  // Debug endpoint for order items table structure (solo dev + admin)
  app.get("/api/debug-order-tables", async (req, res) => {
    if (process.env.NODE_ENV === "production") return res.status(404).end();
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;
    try {
      const mysql = await import("mysql2/promise");
      const connection = await mysql.default.createConnection(process.env.DATABASE_URL!);

      const [orderItemsColumns] = await connection.query("DESCRIBE orderItems");
      const [ordersColumns] = await connection.query("DESCRIBE orders");
      const [orders] = await connection.query("SELECT id, orderNumber FROM orders ORDER BY id DESC LIMIT 10");
      const [orderItems] = await connection.query("SELECT id, orderId, productId FROM orderItems ORDER BY id DESC LIMIT 10");

      await connection.end();

      res.json({
        orderItemsColumns,
        ordersColumns,
        recentOrders: orders,
        recentOrderItems: orderItems,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Debug endpoint to check specific order (solo dev + admin)
  app.get("/api/debug-order/:orderId", async (req, res) => {
    if (process.env.NODE_ENV === "production") return res.status(404).end();
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;
    try {
      const orderId = parseInt(req.params.orderId);
      const mysql = await import("mysql2/promise");
      const connection = await mysql.default.createConnection(process.env.DATABASE_URL!);

      const [orders] = await connection.query("SELECT * FROM orders WHERE id = ?", [orderId]);
      const [items] = await connection.query("SELECT * FROM orderItems WHERE orderId = ?", [orderId]);

      await connection.end();

      res.json({
        order: orders,
        items: items,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Debug endpoint to check specific sale (solo dev + admin)
  app.get("/api/debug-sale/:saleId", async (req, res) => {
    if (process.env.NODE_ENV === "production") return res.status(404).end();
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;
    if (!process.env.DATABASE_URL) {
      return res.status(400).json({ error: "Solo funciona con DATABASE_URL" });
    }
    try {
      const saleId = parseInt(req.params.saleId);
      const mysql = await import("mysql2/promise");
      const connection = await mysql.default.createConnection(process.env.DATABASE_URL!);

      const [sale] = await connection.query("SELECT * FROM sales WHERE id = ?", [saleId]);
      const [items] = await connection.query("SELECT si.*, u.brand, u.model, u.code, u.salePrice, u.status as unitStatus FROM saleItems si LEFT JOIN units u ON si.unitId = u.id WHERE si.saleId = ?", [saleId]);
      const [allSaleItems] = await connection.query("SELECT * FROM saleItems ORDER BY id DESC LIMIT 20");

      await connection.end();

      res.json({ sale, items, lastSaleItems: allSaleItems });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // RESET DE BASE DE DATOS (deshabilitado en producción; requiere admin + RESET_SECRET explícito)
  // ──────────────────────────────────────────────────────────────────────────
  app.post("/api/admin/reset-db", validateCSRF, async (req, res) => {
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;

    if (process.env.NODE_ENV === "production" && process.env.ALLOW_PRODUCTION_RESET !== "true") {
      return res.status(403).json({ error: "El reset completo está deshabilitado en producción por seguridad." });
    }
    if (!process.env.DATABASE_URL) {
      return res.status(400).json({ error: "Este endpoint solo funciona con DATABASE_URL configurada." });
    }

    const secret = process.env.RESET_SECRET;
    const provided = req.headers["x-reset-secret"] || req.query.secret;
    if (!secret || provided !== secret) {
      return res.status(403).json({ error: "RESET_SECRET requerido o inválido." });
    }

    let connection: any;
    try {
      const mysql = await import("mysql2/promise");
      connection = await mysql.default.createConnection(process.env.DATABASE_URL);

      // Lista exhaustiva de tablas operativas a vaciar (soporta camelCase y snake_case)
      const tablesToTruncate = [
        // Finanzas y cajas
        "financialTransactions",
        "financial_transactions",
        "operationalExpenses",
        "operational_expenses",
        "deliveryExpenses",
        "delivery_expenses",
        "accountsPayable",
        "accounts_payable",
        "accountsReceivable",
        "accounts_receivable",
        "creditPayments",
        "credit_payments",
        "cash_closures",
        "cashClosures",
        "cash_openings",
        "cashOpenings",
        "payments",

        // Ventas y cotizaciones
        "saleItems",
        "sale_items",
        "sales",
        "quotationItems",
        "quotation_items",
        "quotations",
        "orderItems",
        "order_items",
        "orders",

        // Compras y proveedores
        "purchaseItems",
        "purchase_items",
        "purchases",
        "suppliers",
        "customers",

        // Unidades, inventario y códigos
        "unitEvents",
        "unit_events",
        "repairs",
        "warranties",
        "returns",
        "units",
        "generatedCodes",
        "generated_codes",
        "generatedCodeBatches",
        "generated_code_batches",
        "inventory",
        "movements",
        "inventoryTransferItems",
        "inventory_transfer_items",
        "inventoryTransfers",
        "inventory_transfers",

        // Logs
        "auditLog",
        "audit_log",
        "gpsTracking",
        "gps_tracking",
      ];

      // Deshabilitar FK checks temporalmente para poder truncar sin orden estricto
      await connection.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const table of tablesToTruncate) {
        try {
          await connection.query(`TRUNCATE TABLE \`${table}\``);
          console.log(`[Reset] Truncated: ${table}`);
        } catch (err: any) {
          // Si la tabla no existe la ignoramos
          if (!err.message?.includes("doesn't exist")) {
            console.warn(`[Reset] Could not truncate ${table}:`, err.message);
          }
        }
      }
      await connection.query("SET FOREIGN_KEY_CHECKS = 1");

      // Repoblar catálogos de laptops y specs para pruebas limpias
      try {
        const { seedDeviceCatalogs } = await import("../routers/deviceCatalogs");
        await seedDeviceCatalogs();
      } catch (catErr: any) {
        console.warn("[Reset] Could not re-seed device catalogs:", catErr.message);
      }


      // Conservar administrador existente con su contraseña configurada
      if (process.env.ADMIN_PASSWORD) {
        const bcrypt = await import("bcrypt");
        const passwordHash = await bcrypt.default.hash(process.env.ADMIN_PASSWORD, 10);
        const adminUsername = process.env.ADMIN_USERNAME || "admin";
        const adminEmail = process.env.ADMIN_EMAIL || "admin@mpshop.local";
        await connection.query(
          `INSERT IGNORE INTO users
            (openId, username, passwordHash, name, email, loginMethod, role, status,
             allowedModules, specialPermissions, assignedBranchIds, createdAt, updatedAt, lastSignedIn)
           VALUES (?, ?, ?, 'Administrador', ?, 'traditional', 'admin', 'active',
             ?, ?, ?, NOW(), NOW(), NOW())`,
          [
            `local_${adminUsername}`,
            adminUsername,
            passwordHash,
            adminEmail,
            JSON.stringify(["sales","catalog","units","repairs","warranties","returns","orders","generate-codes","customers","suppliers","purchases","dashboard-kpis","reports","dashboard","analytics","analysis","finance","accounts-receivable","accounts-payable","expenses","branches","users","delivery-persons"]),
            JSON.stringify({ canViewPurchaseCost: true, canApplyDiscounts: true, canViewFinancialReports: true, canManageInventory: true, canDeleteRecords: true }),
            JSON.stringify(["all"]),
          ]
        );
      }

      await connection.end();

      return res.json({
        success: true,
        message: "✅ Base de datos reiniciada correctamente. Solo el usuario admin se conservó.",
      });
    } catch (error: any) {
      console.error("[Reset] Error:", error);
      try { await connection?.end(); } catch {}
      return res.status(500).json({ error: error.message });
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // BACKUP MANUAL DE BASE DE DATOS (Solo sesión de Administrador autenticada)
  // ──────────────────────────────────────────────────────────────────────────
  app.get("/api/admin/backup", async (req, res) => {
    const admin = await requireAdminRequest(req, res);
    if (!admin) return;

    let connection: any;
    try {
      // ── MODO DEMO (sin DATABASE_URL) ──
      if (!process.env.DATABASE_URL) {
        const demoBackup = await (async () => {
          const db = await import("../db");
          const collections = Object.entries(db)
            .filter(([name, value]) => name.startsWith("MOCK_") && Array.isArray(value))
            .sort(([left], [right]) => left.localeCompare(right));
          const modulos: Record<string, any> = {};

          for (const [name, rows] of collections) {
            const key = "demo_" + name;
            modulos[key] = {
              descripcion: name.replace(/^MOCK_/, "").replace(/_/g, " "),
              total: (rows as any[]).length,
              datos: rows,
            };
          }

          const files = await snapshotLocalUploads();
          return {
            meta: {
              version: APP_VERSION,
              formatVersion: 2,
              generatedAt: new Date().toISOString(),
              mode: "demo",
              description: "Backup completo ELECTRONAT — datos demo y archivos locales",
              includedCollections: collections.map(([name]) => name),
              localFileCount: files.length,
              excluded: ["sesiones temporales", "secretos y variables de entorno"],
            },
            modulos,
            files,
          };
        })();

        const demoFilename = `electronat-backup-demo-${new Date().toISOString().slice(0, 10)}.json`;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Disposition", `attachment; filename="${demoFilename}"`);
        return res.json(demoBackup);

      }

      // ── MODO PRODUCCIÓN (con DATABASE_URL) ──
      const mysql = await import("mysql2/promise");
      connection = await mysql.default.createConnection(process.env.DATABASE_URL);

      const quote = String.fromCharCode(96);
      const [tableRows] = await connection.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
      const excludedTables = new Set(["sessions", "__drizzle_migrations"]);
      const allTables = (tableRows as any[]).map((row) => String(Object.values(row)[0]));
      const unsafeTableNames = allTables.filter((table) => !isSafeSqlIdentifier(table));
      if (unsafeTableNames.length > 0) {
        throw new Error("Hay tablas con nombres no compatibles con el formato de backup: " + unsafeTableNames.join(", "));
      }
      const tables = allTables.filter((table) => !excludedTables.has(table)).sort();

      if (tables.length === 0) throw new Error("No se encontraron tablas de datos para respaldar.");

      await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
      const modulos: Record<string, any> = {};
      for (const table of tables) {
        const entry = RESTORE_TABLE_ALLOWLIST.find((candidate) => candidate.table === table);
        const key = entry?.key ?? "tabla_" + table;
        if (Object.prototype.hasOwnProperty.call(modulos, key)) {
          throw new Error("Clave de módulo duplicada al respaldar la tabla " + table);
        }
        const [rows] = await connection.query("SELECT * FROM " + quote + table + quote);
        modulos[key] = {
          descripcion: entry ? entry.key.replace(/_/g, " ") : table,
          total: (rows as any[]).length,
          datos: rows,
        };
      }
      const localFiles = await snapshotLocalUploads();
      await connection.commit();

      const backup: any = {
        meta: {
          version: APP_VERSION,
          formatVersion: 2,
          generatedAt: new Date().toISOString(),
          mode: "production",
          description: "Backup completo ELECTRONAT — datos y archivos locales",
          includedTables: tables,
          excluded: [
            "sessions: sesiones temporales; se invalidan después de restaurar",
            "__drizzle_migrations: control interno de migraciones",
            "secretos y variables de entorno de Railway",
            "código fuente, disponible en GitHub",
          ],
        },
        modulos,
        files: localFiles,
      };
      backup.meta.localFileCount = backup.files.length;
      await connection.end();

      const filename = `electronat-backup-${new Date().toISOString().slice(0, 10)}.json`;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.json(backup);

    } catch (error: any) {
      console.error("[Backup] Error:", error);
      try { await connection?.end(); } catch {}
      return res.status(500).json({ error: error.message });
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // RESTAURAR BACKUP — Solo sesión Admin autenticada + CSRF + Allowlist estricta
  // ──────────────────────────────────────────────────────────────────────────
  app.post(
    "/api/admin/restore",
    express.json({ limit: "100mb" }),
    validateCSRF,
    async (req, res) => {
      const admin = await requireAdminRequest(req, res);
      if (!admin) return;

      let connection: any;
      try {
        const backup = req.body;
        if (!backup || !backup.modulos || !backup.meta) {
          return res.status(400).json({
            error: "Estructura de backup inválida. Debe incluir meta y modulos.",
            hint: "Usa el archivo generado por /api/admin/backup",
          });
        }

        const modulos = backup.modulos;
        const isCompleteProductionBackup =
          backup.meta?.formatVersion === 2 && backup.meta?.mode === "production";
        const isCompleteDemoBackup =
          backup.meta?.formatVersion === 2 && backup.meta?.mode === "demo";

        if (isCompleteProductionBackup) {
          const includedTables = backup.meta.includedTables;
          const excludedTables = new Set(["sessions", "__drizzle_migrations"]);
          const invalidTables = !Array.isArray(includedTables)
            ? ["includedTables"]
            : includedTables.filter((table: any) =>
                typeof table !== "string" ||
                !isSafeSqlIdentifier(table) ||
                excludedTables.has(table)
              );
          const duplicateTables = Array.isArray(includedTables)
            ? includedTables.filter((table: string, index: number) => includedTables.indexOf(table) !== index)
            : [];
          const missingModules = Array.isArray(includedTables)
            ? includedTables.filter((table: string) => {
                const entry = RESTORE_TABLE_ALLOWLIST.find((candidate) => candidate.table === table);
                const key = entry?.key ?? "tabla_" + table;
                return !Array.isArray(modulos[key]?.datos);
              })
            : [];

          if (
            !Array.isArray(includedTables) ||
            includedTables.length === 0 ||
            invalidTables.length > 0 ||
            duplicateTables.length > 0 ||
            missingModules.length > 0 ||
            !Array.isArray(backup.files)
          ) {
            return res.status(400).json({
              error: "El archivo no es un backup completo de ELECTRONAT.",
              invalidTables,
              duplicateTables,
              missingModules,
            });
          }
        } else if (isCompleteDemoBackup) {
          const includedCollections = backup.meta.includedCollections;
          const invalidCollections = !Array.isArray(includedCollections)
            ? ["includedCollections"]
            : includedCollections.filter((name: any) =>
                typeof name !== "string" || !/^MOCK_[A-Z0-9_]+$/.test(name)
              );
          const duplicateCollections = Array.isArray(includedCollections)
            ? includedCollections.filter((name: string, index: number) => includedCollections.indexOf(name) !== index)
            : [];
          const missingModules = Array.isArray(includedCollections)
            ? includedCollections.filter((name: string) => !Array.isArray(modulos["demo_" + name]?.datos))
            : [];

          if (
            !Array.isArray(includedCollections) ||
            includedCollections.length === 0 ||
            invalidCollections.length > 0 ||
            duplicateCollections.length > 0 ||
            missingModules.length > 0 ||
            !Array.isArray(backup.files)
          ) {
            return res.status(400).json({
              error: "El archivo no es un backup completo del modo demo de ELECTRONAT.",
              invalidCollections,
              duplicateCollections,
              missingModules,
            });
          }
        }

        if (!process.env.DATABASE_URL) {
          if (isCompleteProductionBackup) {
            return res.status(400).json({
              error: "Este backup de producción debe restaurarse en una instancia conectada a MySQL.",
            });
          }

          const db = await import("../db");
          if (!isCompleteDemoBackup) {
            return res.status(400).json({
              error: "Este backup antiguo o parcial no se puede restaurar como backup completo.",
            });
          }

          const collections = Object.entries(db)
            .filter(([name, value]) => name.startsWith("MOCK_") && Array.isArray(value))
            .sort(([left], [right]) => left.localeCompare(right));
          const expectedNames = collections.map(([name]) => name);
          const includedNames: string[] = backup.meta.includedCollections;
          const missingFromBackup = expectedNames.filter((name) => !includedNames.includes(name));
          const missingOnTarget = includedNames.filter((name) => !expectedNames.includes(name));
          if (missingFromBackup.length > 0 || missingOnTarget.length > 0) {
            return res.status(409).json({
              error: "Las colecciones demo no coinciden con el archivo de backup.",
              missingFromBackup,
              missingOnTarget,
            });
          }

          const stagedUploads = await stageLocalUploadsFromBackup(backup.files);
          const previousCollections = new Map(
            collections.map(([name, rows]) => [name, [...(rows as any[])]] as const),
          );
          try {
            await activateStagedLocalUploads(stagedUploads);
            for (const [name, rows] of collections) {
              const destination = rows as any[];
              const source = modulos["demo_" + name].datos;
              destination.length = 0;
              for (const row of source) destination.push(row);
            }
            db.syncMocksToDisk();
            await finalizeStagedLocalUploads(stagedUploads);
          } catch (restoreError) {
            for (const [name, rows] of collections) {
              const destination = rows as any[];
              destination.length = 0;
              for (const row of previousCollections.get(name) || []) destination.push(row);
            }
            await rollbackStagedLocalUploads(stagedUploads).catch(() => {});
            throw restoreError;
          }

          const resultados: Record<string, any> = {};
          for (const [name, rows] of collections) {
            resultados["demo_" + name] = {
              restaurados: (rows as any[]).length,
              total: modulos["demo_" + name].datos.length,
            };
          }
          resultados.archivos_locales = { restaurados: backup.files.length, total: backup.files.length };
          return res.json({
            success: true,
            message: "Backup completo restaurado en modo demo.",
            backupFecha: backup.meta?.generatedAt || "desconocida",
            backupVersion: backup.meta?.version || "desconocida",
            modulos: resultados,
          });

        }

        if (!isCompleteProductionBackup) {
          return res.status(400).json({
            error: "Este archivo no es un backup completo de producción. Descargue uno nuevo desde ELECTRONAT.",
          });
        }

        const mysql = await import("mysql2/promise");
        connection = await mysql.default.createConnection(process.env.DATABASE_URL);
        const quote = String.fromCharCode(96);

        if (isCompleteProductionBackup) {
          const backupTables: string[] = backup.meta.includedTables;
          const [allTableRows] = await connection.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
          const excludedTables = new Set(["sessions", "__drizzle_migrations"]);
          const allTables = (allTableRows as any[]).map((row) => String(Object.values(row)[0]));
          const unsafeTableNames = allTables.filter((table) => !isSafeSqlIdentifier(table));
          if (unsafeTableNames.length > 0) {
            await connection.end();
            connection = null;
            return res.status(409).json({
              error: "La base destino tiene tablas con nombres no compatibles con este formato de backup.",
              unsafeTableNames,
            });
          }
          const liveTables = allTables
            .filter((table) => !excludedTables.has(table))
            .sort();
          const backupTableSet = new Set(backupTables);
          const liveTableSet = new Set(liveTables);
          const missingFromBackup = liveTables.filter((table) => !backupTableSet.has(table));
          const missingOnTarget = backupTables.filter((table) => !liveTableSet.has(table));
          if (missingFromBackup.length > 0 || missingOnTarget.length > 0) {
            await connection.end();
            connection = null;
            return res.status(409).json({
              error: "El esquema de la base de datos no coincide con el del backup. Use la misma versión de ELECTRONAT.",
              missingFromBackup,
              missingOnTarget,
            });
          }

          const stagedUploads = await stageLocalUploadsFromBackup(backup.files);
          const restored: Record<string, any> = {};
          let foreignKeysDisabled = false;
          let transactionStarted = false;
          let uploadsActivated = false;

          try {
            await connection.query("SET FOREIGN_KEY_CHECKS = 0");
            foreignKeysDisabled = true;
            await connection.beginTransaction();
            transactionStarted = true;

            if (allTables.includes("sessions")) {
              await connection.query("DELETE FROM " + quote + "sessions" + quote);
            }
            for (const table of backupTables) {
              await connection.query("DELETE FROM " + quote + table + quote);
            }

            for (const table of backupTables) {
              const manifestEntry = RESTORE_TABLE_ALLOWLIST.find((entry) => entry.table === table);
              const key = manifestEntry?.key ?? "tabla_" + table;
              const rows: any[] = modulos[key].datos;
              const [columnRows] = await connection.query("SHOW COLUMNS FROM " + quote + table + quote);
              const allowedColumns = new Set((columnRows as any[]).map((column) => String(column.Field)));
              let inserted = 0;

              for (const row of rows) {
                if (!row || typeof row !== "object" || Array.isArray(row)) {
                  throw new Error("Registro inválido en el módulo " + key);
                }
                const columns = Object.keys(row);
                if (columns.some((column) => !isSafeSqlIdentifier(column) || !allowedColumns.has(column))) {
                  throw new Error("El módulo " + key + " contiene columnas desconocidas.");
                }
                if (columns.length === 0) continue;

                const columnSql = columns.map((column) => quote + column + quote).join(", ");
                const placeholders = columns.map(() => "?").join(", ");
                const values = columns.map((column) => row[column]);
                await connection.query(
                  "INSERT INTO " + quote + table + quote +
                    " (" + columnSql + ") VALUES (" + placeholders + ")",
                  values,
                );
                inserted++;
              }

              restored[key] = { restaurados: inserted, total: rows.length };
            }

            const restoredFiles = await activateStagedLocalUploads(stagedUploads);
            uploadsActivated = true;
            restored.archivos_locales = { restaurados: restoredFiles, total: backup.files.length };
            await connection.commit();
            transactionStarted = false;
          } catch (error) {
            if (transactionStarted) await connection.rollback().catch(() => {});
            if (uploadsActivated) {
              await rollbackStagedLocalUploads(stagedUploads).catch((restoreError) => {
                console.error("[Restore] Could not roll back local uploads:", restoreError);
              });
            } else {
              await discardStagedLocalUploads(stagedUploads);
            }
            throw error;
          } finally {
            if (foreignKeysDisabled) {
              await connection.query("SET FOREIGN_KEY_CHECKS = 1").catch((error: any) => {
                console.error("[Restore] Could not re-enable foreign keys:", error?.message);
              });
            }
          }

          await finalizeStagedLocalUploads(stagedUploads);

          await connection.end();
          connection = null;
          const totalRestaurados = Object.values(restored)
            .reduce((sum: number, result: any) => sum + (result.restaurados || 0), 0);

          return res.json({
            success: true,
            message: "Backup completo restaurado. Las sesiones se invalidaron por seguridad.",
            backupFecha: backup.meta?.generatedAt || "desconocida",
            backupVersion: backup.meta?.version || "desconocida",
            modulos: restored,
            totalRestaurados,
          });
        }
      } catch (error: any) {
        console.error("[Restore] Error:", error);
        try { await connection?.end(); } catch {}
        return res.status(500).json({ error: error.message });
      }
  });



  console.log(`[App] Version ${APP_VERSION} starting...`);

  // tRPC API con validación CSRF
  app.use(
    "/api/trpc",
    validateCSRF, // Validar CSRF en todas las mutaciones tRPC
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError({ error, path, type }) {
        console.error(`[tRPC Error] ${type} on '${path}':`, error);
      },
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, "0.0.0.0", () => {
    console.log(`[Server] [v1.5.0] Running on port ${port}`);
    initScheduler();
  });
}

startServer().catch(console.error);
