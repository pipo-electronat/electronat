import { describe, it, expect } from "vitest";
import { computeDailyCashClosureSummary } from "../../shared/cashClosure";

describe("Daily Cash Closure Summary (computeDailyCashClosureSummary)", () => {
  it("1. Calcula la apertura correcta por método cuando QR/Transfer se crean milisegundos después y evita doble conteo de apertura", () => {
    const activeOpenings = [
      {
        id: 1,
        branchId: 1,
        openingAmount: 10000000, // 100,000.00 Bs
        paymentMethod: "cash",
        openingDate: "2026-12-13",
        responsibleUserId: 999,
        status: "open",
        createdAt: "2026-12-14T00:47:00.030Z",
      },
      {
        id: 2,
        branchId: 1,
        openingAmount: 0,
        paymentMethod: "qr",
        openingDate: "2026-12-13",
        responsibleUserId: 999,
        status: "open",
        createdAt: "2026-12-14T00:47:00.033Z",
      },
      {
        id: 3,
        branchId: 1,
        openingAmount: 0,
        paymentMethod: "transfer",
        openingDate: "2026-12-13",
        responsibleUserId: 999,
        status: "open",
        createdAt: "2026-12-14T00:47:00.080Z",
      },
    ];

    const transactions = [
      // Fila sintética de apertura (debe excluirse para evitar doble conteo)
      {
        type: "income",
        category: "cash_opening",
        amount: 10000000,
        paymentMethod: "cash",
        createdAt: "2026-12-14T00:47:00.030Z",
        isOpening: true,
        isClosure: false,
      },
      // Compra COMP-UNIT-000001 (-1,000.00 Bs)
      {
        type: "expense",
        category: "purchase",
        amount: 100000,
        paymentMethod: "cash",
        createdAt: "2026-12-14T00:49:04.077Z",
        isOpening: false,
        isClosure: false,
      },
      // Venta VTA-001 (+1,500.00 Bs)
      {
        type: "income",
        category: "sale_local",
        amount: 150000,
        paymentMethod: "cash",
        createdAt: "2026-12-14T00:52:09.674Z",
        isOpening: false,
        isClosure: false,
      },
      // Almuerzo (-50.00 Bs)
      {
        type: "expense",
        category: "subsistence",
        amount: 5000,
        paymentMethod: "cash",
        createdAt: "2026-12-14T00:56:52.875Z",
        isOpening: false,
        isClosure: false,
      },
      // Cierre previo sintético (debe ignorarse)
      {
        type: "expense",
        category: "cash_closure",
        amount: 99900,
        paymentMethod: "cash",
        createdAt: "2026-12-14T00:58:00.000Z",
        isOpening: false,
        isClosure: true,
      },
    ];

    const summary = computeDailyCashClosureSummary({
      transactions,
      activeOpenings,
      userId: 999,
      branchId: 1,
    });

    expect(summary.cash.openingAmount).toBe(10000000);
    expect(summary.cash.income).toBe(150000);
    expect(summary.cash.expense).toBe(105000);
    expect(summary.cash.expected).toBe(10045000); // 100,450.00 Bs
    expect(summary.cashPurchases).toBe(100000); // 1,000.00 Bs
    expect(summary.otherCashExpenses).toBe(5000); // 50.00 Bs
    expect(summary.qr.expected).toBe(0);
    expect(summary.transfer.expected).toBe(0);
  });

  it("2. Separa movimientos QR y transferencia según su propia apertura y filtra por sucursal", () => {
    const activeOpenings = [
      {
        id: 10,
        branchId: 1,
        openingAmount: 50000,
        paymentMethod: "cash",
        responsibleUserId: 1,
        status: "open",
        createdAt: "2026-12-14T10:00:00.000Z",
      },
      {
        id: 11,
        branchId: 1,
        openingAmount: 20000,
        paymentMethod: "qr",
        responsibleUserId: 1,
        status: "open",
        createdAt: "2026-12-14T11:00:00.000Z",
      },
      {
        id: 12,
        branchId: 2,
        openingAmount: 900000,
        paymentMethod: "cash",
        responsibleUserId: 1,
        status: "open",
        createdAt: "2026-12-14T12:00:00.000Z",
      },
    ];

    const transactions = [
      { type: "income", category: "sale_local", amount: 15000, paymentMethod: "cash", createdAt: "2026-12-14T10:30:00.000Z" },
      { type: "income", category: "sale_local", amount: 30000, paymentMethod: "qr", createdAt: "2026-12-14T10:30:00.000Z" }, // antes de apertura QR
      { type: "income", category: "sale_local", amount: 45000, paymentMethod: "qr", createdAt: "2026-12-14T11:30:00.000Z" },
    ];

    const summary = computeDailyCashClosureSummary({
      transactions,
      activeOpenings,
      userId: 1,
      branchId: 1,
    });

    expect(summary.cash.expected).toBe(65000);
    expect(summary.qr.expected).toBe(65000);
    expect(summary.transfer.expected).toBe(0);
  });
});
