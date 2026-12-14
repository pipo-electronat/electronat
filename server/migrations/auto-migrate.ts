import { sql } from "drizzle-orm";

/**
 * Sistema de migraciones automáticas
 * Se ejecuta al iniciar el servidor y aplica cambios necesarios al schema
 */

export interface Migration {
  id: string;
  description: string;
  execute: (db: any) => Promise<void>;
}

export const migrations: Migration[] = [
  {
    id: "001_add_warrantyStatus_field",
    description: "Agregar campo warrantyStatus a tabla units",
    execute: async (db: any) => {
      try {
        // Verificar si la columna ya existe
        const checkColumn: any = await db.execute(sql`
          SELECT COLUMN_NAME 
          FROM INFORMATION_SCHEMA.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'units' 
          AND COLUMN_NAME = 'warrantyStatus'
        `);

        if (checkColumn[0]?.length === 0) {
          console.log("  📝 Agregando campo warrantyStatus...");
          await db.execute(sql`
            ALTER TABLE units 
            ADD COLUMN warrantyStatus ENUM('active', 'expired', 'n_a') DEFAULT 'n_a'
          `);
          console.log("  ✅ Campo warrantyStatus agregado");
        } else {
          console.log("  ✓ Campo warrantyStatus ya existe");
        }
      } catch (error: any) {
        if (error.message?.includes("Duplicate column")) {
          console.log("  ✓ Campo warrantyStatus ya existe");
        } else {
          throw error;
        }
      }
    },
  },

  {
    id: "002_update_status_enum",
    description: "Actualizar enum de status con reserved y scrapped",
    execute: async (db: any) => {
      try {
        // Verificar el enum actual
        const checkEnum: any = await db.execute(sql`
          SELECT COLUMN_TYPE 
          FROM INFORMATION_SCHEMA.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'units' 
          AND COLUMN_NAME = 'status'
        `);

        const currentType = checkEnum[0]?.[0]?.COLUMN_TYPE || "";
        
        if (!currentType.includes("reserved") || !currentType.includes("scrapped")) {
          console.log("  📝 Actualizando enum de status...");
          await db.execute(sql`
            ALTER TABLE units 
            MODIFY COLUMN status ENUM('in_diagnosis', 'in_repair', 'available', 'reserved', 'sold', 'returned', 'scrapped') 
            NOT NULL DEFAULT 'in_diagnosis'
          `);
          console.log("  ✅ Enum de status actualizado");
        } else {
          console.log("  ✓ Enum de status ya está actualizado");
        }
      } catch (error: any) {
        console.error("  ⚠️  Error al actualizar status enum:", error.message);
      }
    },
  },

  {
    id: "003_ensure_units_table_structure",
    description: "Verificar estructura completa de tabla units",
    execute: async (db: any) => {
      try {
        // Verificar que todos los campos críticos existan
        const checkColumns: any = await db.execute(sql`
          SELECT COLUMN_NAME 
          FROM INFORMATION_SCHEMA.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'units'
        `);

        const existingColumns = checkColumns[0]?.map((row: any) => row.COLUMN_NAME) || [];
        const requiredColumns = [
          'id', 'code', 'rmaNumber', 'type', 'brand', 'model', 
          'status', 'warrantyStatus', 'purchasePrice', 'branchId'
        ];

        const missingColumns = requiredColumns.filter(col => !existingColumns.includes(col));

        if (missingColumns.length > 0) {
          console.log(`  ⚠️  Columnas faltantes detectadas: ${missingColumns.join(', ')}`);
        } else {
          console.log("  ✓ Estructura de tabla units verificada");
        }
      } catch (error: any) {
        console.error("  ⚠️  Error al verificar estructura:", error.message);
      }
    },
  },

  {
    id: "004_fix_inventory_transfer_items_fk",
    description: "Eliminar foreign key a products y permitir NULL en productId para inventory_transfer_items",
    execute: async (db: any) => {
      try {
        // 1. Buscar cualquier foreign key constraint en inventory_transfer_items que referencie a products o productId
        const checkFk: any = await db.execute(sql`
          SELECT CONSTRAINT_NAME 
          FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE 
          WHERE TABLE_SCHEMA = DATABASE() 
            AND TABLE_NAME = 'inventory_transfer_items' 
            AND (CONSTRAINT_NAME LIKE '%productId%' OR REFERENCED_TABLE_NAME = 'products')
        `);

        const rows = checkFk[0] || checkFk || [];
        for (const row of rows) {
          if (row.CONSTRAINT_NAME) {
            console.log(`  🗑️ Eliminando foreign key constraint: ${row.CONSTRAINT_NAME}`);
            try {
              await db.execute(sql.raw(`ALTER TABLE inventory_transfer_items DROP FOREIGN KEY \`${row.CONSTRAINT_NAME}\``));
              console.log(`  ✅ Eliminada constraint ${row.CONSTRAINT_NAME}`);
            } catch (err: any) {
              console.log(`  ℹ️ No se pudo eliminar constraint ${row.CONSTRAINT_NAME}:`, err.message);
            }
          }
        }

        // 2. Intentar eliminar explícitamente por el nombre por defecto de Drizzle si aún existe
        try {
          await db.execute(sql`
            ALTER TABLE inventory_transfer_items DROP FOREIGN KEY inventory_transfer_items_productId_products_id_fk
          `);
          console.log("  ✅ Foreign key inventory_transfer_items_productId_products_id_fk eliminada directamente");
        } catch (e) {
          // Ya no existe o fue eliminada en el paso 1
        }

        // 3. Modificar columna productId para permitir NULL y con DEFAULT NULL
        try {
          await db.execute(sql`
            ALTER TABLE inventory_transfer_items MODIFY COLUMN productId INT NULL DEFAULT NULL
          `);
          console.log("  ✅ Columna productId modificada a NULL DEFAULT NULL");
        } catch (e: any) {
          console.log("  ℹ️ Modificar productId:", e.message);
        }

        // 4. Asegurar que unitId permita NULL y DEFAULT NULL
        try {
          await db.execute(sql`
            ALTER TABLE inventory_transfer_items MODIFY COLUMN unitId INT NULL DEFAULT NULL
          `);
        } catch (e: any) {}

      } catch (error: any) {
        console.error("  ⚠️ Error en migración 004_fix_inventory_transfer_items_fk:", error.message);
      }
    },
  },

  {
    id: "005_add_scrap_unit_resolution",
    description: "Agregar 'scrap_unit' al enum resolutionType de la tabla repairs",
    execute: async (db: any) => {
      try {
        const checkEnum: any = await db.execute(sql`
          SELECT COLUMN_TYPE 
          FROM INFORMATION_SCHEMA.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'repairs' 
          AND COLUMN_NAME = 'resolutionType'
        `);

        const currentType = checkEnum[0]?.[0]?.COLUMN_TYPE || "";
        if (!currentType.includes("scrap_unit")) {
          await db.execute(sql`
            ALTER TABLE repairs 
            MODIFY COLUMN resolutionType ENUM('return_to_customer', 'return_to_inventory', 'scrap_unit') NULL
          `);
          console.log("  ✅ Enum resolutionType actualizado con 'scrap_unit'");
        }
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 005_add_scrap_unit_resolution:", error.message);
      }
    },
  },

  {
    id: "006_add_cancelled_ar_status",
    description: "Agregar 'cancelled' al enum status de la tabla accountsReceivable",
    execute: async (db: any) => {
      try {
        const checkEnum: any = await db.execute(sql`
          SELECT COLUMN_TYPE 
          FROM INFORMATION_SCHEMA.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'accountsReceivable' 
          AND COLUMN_NAME = 'status'
        `);

        const currentType = checkEnum[0]?.[0]?.COLUMN_TYPE || "";
        if (currentType && !currentType.includes("cancelled")) {
          await db.execute(sql`
            ALTER TABLE accountsReceivable 
            MODIFY COLUMN status ENUM('unpaid', 'partially_paid', 'paid', 'overdue', 'cancelled') NOT NULL DEFAULT 'unpaid'
          `);
          console.log("  ✅ Enum accountsReceivable.status actualizado con 'cancelled'");
        }
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 006_add_cancelled_ar_status:", error.message);
      }
    },
  },

  {
    id: "007_add_branch_id_to_cash_openings",
    description: "Agregar columna branchId a la tabla cash_openings para aislamiento por sucursal",
    execute: async (db: any) => {
      try {
        const checkCol: any = await db.execute(sql`
          SELECT COLUMN_NAME
          FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'cash_openings'
          AND COLUMN_NAME = 'branchId'
        `);
        const rows = Array.isArray(checkCol) ? checkCol[0] : checkCol;
        if (!Array.isArray(rows) || rows.length === 0) {
          await db.execute(sql`
            ALTER TABLE cash_openings
            ADD COLUMN branchId INT NOT NULL DEFAULT 1 AFTER id
          `);
          console.log("  ✅ Columna branchId agregada a cash_openings");
        }
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 007_add_branch_id_to_cash_openings:", error.message);
      }
    },
  },

  {
    id: "008_add_fx_to_accounts_payable",
    description: "Agregar campos de moneda original y tipo de cambio pactado a accountsPayable",
    execute: async (db: any) => {
      try {
        const colsToAdd = [
          { name: "originalCurrency", ddl: "ADD COLUMN originalCurrency ENUM('BOB','USD','CLP') DEFAULT 'BOB' AFTER balance" },
          { name: "originalTotalAmount", ddl: "ADD COLUMN originalTotalAmount DOUBLE NULL AFTER originalCurrency" },
          { name: "originalPaidAmount", ddl: "ADD COLUMN originalPaidAmount DOUBLE DEFAULT 0 AFTER originalTotalAmount" },
          { name: "originalBalance", ddl: "ADD COLUMN originalBalance DOUBLE NULL AFTER originalPaidAmount" },
          { name: "agreedExchangeRate", ddl: "ADD COLUMN agreedExchangeRate DOUBLE NULL AFTER originalBalance" },
        ];
        for (const col of colsToAdd) {
          const checkCol: any = await db.execute(sql`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountsPayable' AND COLUMN_NAME = ${col.name}
          `);
          const rows = Array.isArray(checkCol) ? checkCol[0] : checkCol;
          if (!Array.isArray(rows) || rows.length === 0) {
            await db.execute(sql.raw(`ALTER TABLE accountsPayable ${col.ddl}`));
          }
        }
        console.log("  ✅ Columnas FX agregadas a accountsPayable");
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 008_add_fx_to_accounts_payable:", error.message);
      }
    },
  },

  {
    id: "009_add_mixed_sales_support",
    description: "Agregar método 'mixed' a sales.paymentMethod y crear tabla salePayments",
    execute: async (db: any) => {
      try {
        const checkEnum: any = await db.execute(sql`
          SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales' AND COLUMN_NAME = 'paymentMethod'
        `);
        const currentType = checkEnum[0]?.[0]?.COLUMN_TYPE || "";
        if (currentType && !currentType.includes("mixed")) {
          await db.execute(sql`
            ALTER TABLE sales MODIFY COLUMN paymentMethod ENUM('cash','qr','transfer','credit','mixed') NOT NULL
          `);
        }
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS salePayments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            saleId INT NOT NULL,
            method ENUM('cash','qr','transfer','credit') NOT NULL,
            amount INT NOT NULL,
            reference VARCHAR(255) NULL,
            createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        console.log("  ✅ Soporte para pagos mixtos en ventas verificado");
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 009_add_mixed_sales_support:", error.message);
      }
    },
  },

  {
    id: "010_add_store_visibility_to_units",
    description: "Agregar columnas showInStore y hideSoldFromStore en units para tienda online integrada",
    execute: async (db: any) => {
      try {
        const colsToAdd = [
          { name: "showInStore", ddl: "ADD COLUMN showInStore INT NOT NULL DEFAULT 1 AFTER tiktokUrl" },
          { name: "hideSoldFromStore", ddl: "ADD COLUMN hideSoldFromStore INT NOT NULL DEFAULT 0 AFTER showInStore" },
        ];
        for (const col of colsToAdd) {
          const checkCol: any = await db.execute(sql`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'units' AND COLUMN_NAME = ${col.name}
          `);
          const rows = Array.isArray(checkCol) ? checkCol[0] : checkCol;
          if (!Array.isArray(rows) || rows.length === 0) {
            await db.execute(sql.raw(`ALTER TABLE units ${col.ddl}`));
          }
        }
        console.log("  ✅ Columnas de visibilidad en tienda agregadas a units");
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 010_add_store_visibility_to_units:", error.message);
      }
    },
  },

  {
    id: "011_upgrade_system_settings_longtext",
    description: "Ampliar columna systemSettings.value a LONGTEXT para banners e imágenes del carrusel de tienda",
    execute: async (db: any) => {
      try {
        await db.execute(sql`
          ALTER TABLE systemSettings MODIFY COLUMN value LONGTEXT NOT NULL
        `);
        console.log("  ✅ Columna systemSettings.value ampliada a LONGTEXT");
      } catch (error: any) {
        console.error("  ⚠️ Error en migración 011_upgrade_system_settings_longtext:", error.message);
      }
    },
  },
];

export async function runAutoMigrations(db: any): Promise<void> {
  if (!db) {
    console.log("⚠️  Modo demo sin base de datos - migraciones omitidas");
    return;
  }

  console.log("\n🔄 Ejecutando migraciones automáticas...");

  // Crear tabla de migraciones si no existe
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS _migrations (
        id VARCHAR(255) PRIMARY KEY,
        description TEXT,
        executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch (error: any) {
    console.log("  ℹ️  Tabla _migrations ya existe o no se pudo crear");
  }

  // Obtener migraciones ya ejecutadas
  let executedMigrations: string[] = [];
  try {
    const result: any = await db.execute(sql`SELECT id FROM _migrations`);
    executedMigrations = result[0]?.map((row: any) => row.id) || [];
  } catch (error) {
    console.log("  ℹ️  No se pudieron leer migraciones previas");
  }

  // Ejecutar migraciones pendientes
  for (const migration of migrations) {
    if (executedMigrations.includes(migration.id)) {
      console.log(`⏭️  [${migration.id}] ${migration.description} - YA EJECUTADA`);
      continue;
    }

    try {
      console.log(`🔧 [${migration.id}] ${migration.description}`);
      await migration.execute(db);

      // Registrar migración como ejecutada
      try {
        await db.execute(sql`
          INSERT INTO _migrations (id, description) 
          VALUES (${migration.id}, ${migration.description})
        `);
      } catch (error) {
        // Si falla el registro, continuamos
      }

      console.log(`✅ [${migration.id}] Completada`);
    } catch (error: any) {
      console.error(`❌ [${migration.id}] Error:`, error.message);
      // No detenemos el servidor por un error de migración
    }
  }

  console.log("✅ Migraciones completadas\n");
}
