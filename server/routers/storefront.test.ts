import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { storeRouter } from "./store";
import { unitsRouter } from "./units";
import { salesRouter } from "./sales";
import { settingsRouter } from "./settings";
import * as dbModule from "../db";
import type { TrpcContext } from "../_core/context";

const createPublicContext = (): TrpcContext => ({
  user: null,
  req: { protocol: "http", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  branchId: undefined,
});

const createAdminContext = (userId = 1, branchId = 1): TrpcContext => ({
  user: {
    id: userId,
    openId: `admin-store-test-${userId}`,
    username: `admin_store_${userId}`,
    email: "admin@test.local",
    name: "Admin Store Test",
    loginMethod: "traditional",
    role: "admin",
    status: "active",
    allowedModules: null,
    assignedBranchIds: '["all"]',
    passwordHash: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  } as any,
  req: { protocol: "http", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  branchId,
});

describe("Integrated Online Storefront (/tienda)", () => {
  const demoFilePath = path.resolve(process.cwd(), "server/demo_data.json");
  const companyConfigPath = path.resolve(process.cwd(), "server/company_config.json");
  let originalDemoSnapshot: string | null = null;
  let originalCompanyConfigSnapshot: string | null = null;

  beforeAll(() => {
    originalDemoSnapshot = fs.existsSync(demoFilePath) ? fs.readFileSync(demoFilePath, "utf-8") : null;
    originalCompanyConfigSnapshot = fs.existsSync(companyConfigPath)
      ? fs.readFileSync(companyConfigPath, "utf-8")
      : null;
  });

  beforeEach(() => {
    dbModule.MOCK_UNITS.length = 0;
    dbModule.MOCK_UNIT_EVENTS.length = 0;
    dbModule.MOCK_PURCHASES.length = 0;
    dbModule.MOCK_PURCHASE_ITEMS.length = 0;
    dbModule.MOCK_FINANCIAL_TRANSACTIONS.length = 0;
    dbModule.MOCK_SALES.length = 0;
    dbModule.MOCK_SALE_ITEMS.length = 0;
    dbModule.MOCK_SALE_PAYMENTS.length = 0;
    dbModule.MOCK_ACCOUNTS_PAYABLE.length = 0;
    dbModule.MOCK_ACCOUNTS_RECEIVABLE.length = 0;
    dbModule.MOCK_WARRANTIES.length = 0;
    if (!dbModule.MOCK_USERS.some((u: any) => u.id === 1)) {
      dbModule.MOCK_USERS.push({ id: 1, name: "Admin", username: "admin", role: "admin" });
    }
  });

  afterAll(() => {
    if (originalDemoSnapshot !== null) {
      fs.writeFileSync(demoFilePath, originalDemoSnapshot, "utf-8");
    }
    if (originalCompanyConfigSnapshot !== null) {
      fs.writeFileSync(companyConfigPath, originalCompanyConfigSnapshot, "utf-8");
    } else if (fs.existsSync(companyConfigPath)) {
      fs.unlinkSync(companyConfigPath);
    }
  });

  it("1. Sanitiza costos y proveedor en endpoints públicos, respeta showInStore y excluye equipos de taller/baja", async () => {
    const adminCaller = unitsRouter.createCaller(createAdminContext());
    const publicCaller = storeRouter.createCaller(createPublicContext());

    // Unidad pública disponible con oferta y currencyInfo sensible dentro de specs
    await adminCaller.create({
      code: "STR-LT-01",
      type: "laptop",
      brand: "Lenovo",
      model: "ThinkPad X1",
      serialNumber: "SN-SECRET-999",
      purchasePrice: 200000,
      salePrice: 350000,
      discountPrice: 315000,
      wholesalePrice: 290000,
      condition: 9,
      batteryHealth: "90",
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      supplierId: 1,
      branchId: 1,
      specs: {
        cpu: "Core i7-1165G7",
        ram: "16GB",
        storage: "512GB NVMe",
        currencyInfo: { currency: "USD", originalUnitPrice: 250, exchangeRate: 11.5 },
      },
    });

    // Unidad disponible pero marcada como OCULTA en tienda
    await adminCaller.create({
      code: "STR-LT-HIDDEN",
      type: "laptop",
      brand: "HP",
      model: "EliteBook Privada",
      purchasePrice: 150000,
      salePrice: 260000,
      status: "available",
      showInStore: false,
      paymentMethod: "credit",
      branchId: 1,
    });

    // Unidad en taller (aunque showInStore sea true, no debe mostrarse públicamente)
    await adminCaller.create({
      code: "STR-LT-REPAIR",
      type: "laptop",
      brand: "Dell",
      model: "Latitude Taller",
      purchasePrice: 120000,
      salePrice: 220000,
      status: "in_repair",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
    });

    const catalog = await publicCaller.getCatalog();
    expect(catalog.total).toBe(1);
    expect(catalog.items).toHaveLength(1);

    const item: any = catalog.items[0];
    expect(item.code).toBe("STR-LT-01");
    expect(item.hasDeal).toBe(true);
    expect(item.effectivePrice).toBe(315000);
    expect(item.discountPct).toBe(10);
    expect(item.grade).toBe("A");

    // Verificación estricta de privacidad: ningún costo/proveedor/serial expuesto
    expect(item.purchasePrice).toBeUndefined();
    expect(item.supplierId).toBeUndefined();
    expect(item.serialNumber).toBeUndefined();
    expect(item.wholesalePrice).toBeUndefined();
    expect(item.specs.currencyInfo).toBeUndefined();
    expect(item.specs.cpu).toBe("Core i7-1165G7");

    // Detalle directo de unidad oculta debe fallar con NOT_FOUND
    await expect(publicCaller.getUnitDetail({ code: "STR-LT-HIDDEN" })).rejects.toThrow(/no se encuentra disponible/);
    await expect(publicCaller.getUnitDetail({ code: "STR-LT-REPAIR" })).rejects.toThrow(/no se encuentra disponible/);
  });

  it("2. Al vender un equipo aparece como VENDIDO en la tienda con sugerencias similares, y luego se puede ocultar manualmente", async () => {
    const adminCtx = createAdminContext();
    const unitsCaller = unitsRouter.createCaller(adminCtx);
    const salesCaller = salesRouter.createCaller(adminCtx);
    const publicCaller = storeRouter.createCaller(createPublicContext());

    const unit1 = await unitsCaller.create({
      code: "STR-SALE-01",
      type: "laptop",
      brand: "Apple",
      model: "MacBook Air M1",
      purchasePrice: 320000,
      salePrice: 480000,
      condition: 9,
      batteryHealth: "90",
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
    });

    // Equipo similar disponible para verificar recomendación automática
    await unitsCaller.create({
      code: "STR-SALE-02",
      type: "laptop",
      brand: "Apple",
      model: "MacBook Pro M1",
      purchasePrice: 400000,
      salePrice: 590000,
      condition: 10,
      batteryHealth: "100",
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
    });

    // Vender el primer equipo (crédito para no requerir apertura de caja física en este test)
    await salesCaller.create({
      branchId: 1,
      customerName: "Cliente Web",
      customerPhone: "70011223",
      customerTaxId: "998877",
      paymentMethod: "credit",
      paymentStatus: "pending",
      items: [{ unitId: unit1.unitId, pricingType: "unit", quantity: 1, basePrice: 480000 }],
    });

    // Sigue visible en /tienda marcado como "sold" y sugiere alternativa similar
    const afterSaleCatalog = await publicCaller.getCatalog();
    expect(afterSaleCatalog.total).toBe(2);
    expect(afterSaleCatalog.stats.soldTotal).toBe(1);
    const soldItem = afterSaleCatalog.items.find((i: any) => i.code === "STR-SALE-01");
    expect(soldItem?.status).toBe("sold");

    const soldDetail = await publicCaller.getUnitDetail({ code: "STR-SALE-01" });
    expect(soldDetail.product.status).toBe("sold");
    expect(soldDetail.similarUnits).toHaveLength(1);
    expect(soldDetail.similarUnits[0].code).toBe("STR-SALE-02");

    // Ocultar equipo vendido desde el módulo Catálogo
    await unitsCaller.setStoreVisibility({ unitIds: [unit1.unitId], hideSoldFromStore: true });

    const afterHideCatalog = await publicCaller.getCatalog();
    expect(afterHideCatalog.total).toBe(1);
    expect(afterHideCatalog.items[0].code).toBe("STR-SALE-02");
    await expect(publicCaller.getUnitDetail({ code: "STR-SALE-01" })).rejects.toThrow();

    // Volver a mostrar el vendido si se desea
    await unitsCaller.setStoreVisibility({ unitIds: [unit1.unitId], hideSoldFromStore: false });
    const afterRestoreCatalog = await publicCaller.getCatalog();
    expect(afterRestoreCatalog.total).toBe(2);
  });

  it("3. Agrupa productos fungibles con stock disponible consolidado en la tienda", async () => {
    const unitsCaller = unitsRouter.createCaller(createAdminContext());
    const publicCaller = storeRouter.createCaller(createPublicContext());

    await unitsCaller.create({
      code: "STR-CHG-01",
      type: "charger",
      brand: "Lenovo",
      model: "USB-C 65W",
      purchasePrice: 6000,
      salePrice: 12000,
      quantity: 3,
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
    });

    // Marcar uno vendido -> deben quedar 2 disponibles agrupados en 1 tarjeta
    dbModule.MOCK_UNITS[0].status = "sold";

    const catalog = await publicCaller.getCatalog({ type: "charger" });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0].isFungible).toBe(true);
    expect(catalog.items[0].stockCount).toBe(2);
    expect(catalog.items[0].status).toBe("available");
  });

  it("4. Extrae videoId y embedUrl de TikTok en getUnitDetail para vista previa de video", async () => {
    const unitsCaller = unitsRouter.createCaller(createAdminContext());
    const publicCaller = storeRouter.createCaller(createPublicContext());

    await unitsCaller.create({
      code: "STR-VID-01",
      type: "laptop",
      brand: "Asus",
      model: "ROG Zephyrus",
      purchasePrice: 300000,
      salePrice: 450000,
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
      tiktokUrl: "https://www.tiktok.com/@mpshop/video/73829183921",
    });

    const detail = await publicCaller.getUnitDetail({ code: "STR-VID-01" });
    expect(detail.videoMeta?.videoId).toBe("73829183921");
    expect(detail.videoMeta?.embedUrl).toBe("https://www.tiktok.com/embed/v2/73829183921");
  });

  it("5. Filtra laptops por etiquetas explícitas (Trabajo, Estudio, Diseño, Gaming) y las excluye de specs visibles", async () => {
    const unitsCaller = unitsRouter.createCaller(createAdminContext());
    const publicCaller = storeRouter.createCaller(createPublicContext());

    const laptopA = await unitsCaller.create({
      code: "STR-TAG-01",
      type: "laptop",
      brand: "Lenovo",
      model: "ThinkPad E14",
      purchasePrice: 180000,
      salePrice: 280000,
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
      specs: { cpu: "Core i5-1235U", ram: "16GB", storeUsageTags: ["office", "study"] },
    });

    const laptopB = await unitsCaller.create({
      code: "STR-TAG-02",
      type: "laptop",
      brand: "Asus",
      model: "TUF F15",
      purchasePrice: 350000,
      salePrice: 520000,
      status: "available",
      showInStore: true,
      paymentMethod: "credit",
      branchId: 1,
      specs: { cpu: "Core i7-12700H", ram: "16GB", gpu: "RTX 3060" },
    });

    // Etiquetar laptopB explícitamente para Diseño & Gaming desde Catálogo
    await unitsCaller.setStoreVisibility({
      unitIds: [laptopB.unitId],
      usageTags: ["design", "gaming"],
    });

    const gamingRes = await publicCaller.getCatalog({ usageTask: "gaming" });
    expect(gamingRes.items.map((i: any) => i.code)).toEqual(["STR-TAG-02"]);
    expect(gamingRes.items[0].usageTags).toEqual(["design", "gaming"]);
    expect((gamingRes.items[0].specs as any).storeUsageTags).toBeUndefined();

    const officeRes = await publicCaller.getCatalog({ usageTask: "office" });
    expect(officeRes.items.map((i: any) => i.code)).toEqual(["STR-TAG-01"]);

    // Cambiar etiquetas de laptopA a Design también
    await unitsCaller.setStoreVisibility({
      unitIds: [laptopA.unitId],
      usageTags: ["office", "study", "design"],
    });
    const designRes = await publicCaller.getCatalog({ usageTask: "design" });
    expect(designRes.items.map((i: any) => i.code).sort()).toEqual(["STR-TAG-01", "STR-TAG-02"]);
  });

  it("6. Persiste múltiples banners del carrusel en Settings y los entrega a la tienda pública", async () => {
    const settingsCaller = settingsRouter.createCaller(createAdminContext());
    const publicCaller = storeRouter.createCaller(createPublicContext());

    await settingsCaller.updateCompanyConfig({
      storeBanners: [
        {
          id: "b1",
          image: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
          badge: "NUEVO",
          title: "Laptops Corporativas",
          subtitle: "Desde Bs. 2.400",
          linkCode: "STR-001",
          ctaLabel: "Ver equipo",
        },
        {
          id: "b2",
          image: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
          badge: "GAMING",
          title: "Serie RTX",
        },
      ],
      storeCarouselIncludeUnits: false,
    });

    const catalog = await publicCaller.getCatalog();
    expect(catalog.company.storeBanners).toHaveLength(2);
    expect(catalog.company.storeBanners[0].title).toBe("Laptops Corporativas");
    expect(catalog.company.storeCarouselIncludeUnits).toBe(false);
  });
});
