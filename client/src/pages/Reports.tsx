import { useState, useEffect } from "react";
import { trpc } from "../utils/trpc";
import { format } from "date-fns";
import * as XLSX from "xlsx";
import {
  generateOrdersPDF,
  generateSalesPDF,
  generatePurchasesPDF,
  generateInventoryPDF,
  generateFinancePDF,
  generateCustomersPDF,
  generateInventoryMovementsPDF,
  generateAuditPDF,
} from "../utils/pdfReports";
import {
  Download,
  FileText,
  Calendar,
  DollarSign,
  Package,
  Users,
  Activity,
  History,
  ShoppingCart,
  FileSpreadsheet,
  Store,
  Layers,
} from "lucide-react";
import { useBranch } from "@/contexts/BranchContext";

export default function Reports() {
  const { activeBranchId, branches } = useBranch();
  const [selectedBranchId, setSelectedBranchId] = useState<number>(activeBranchId || 1);

  // Sincronizar si cambia la sucursal activa en el contexto global
  useEffect(() => {
    if (activeBranchId) {
      setSelectedBranchId(activeBranchId);
    }
  }, [activeBranchId]);

  const [dateRange, setDateRange] = useState({
    startDate: format(new Date(new Date().setDate(new Date().getDate() - 30)), "yyyy-MM-dd"),
    endDate: format(new Date(), "yyyy-MM-dd"),
  });
  const [selectedReport, setSelectedReport] = useState("sales");

  const currentBranch = branches?.find((b: any) => b.id === selectedBranchId);
  const branchLabel = selectedBranchId === 0 ? "Consolidado General (Todas las Sucursales)" : (currentBranch?.name || `Sucursal #${selectedBranchId}`);

  // Queries para obtener datos filtrados por sucursal
  const ordersQuery = trpc.reports.ordersReport.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    branchId: selectedBranchId,
  });

  const salesQuery = trpc.reports.salesReport.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    branchId: selectedBranchId,
  });

  const purchasesQuery = (trpc.reports as any).purchasesReport.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    branchId: selectedBranchId,
  });

  const inventoryQuery = trpc.reports.inventoryReport.useQuery({
    branchId: selectedBranchId,
  });

  const movementsQuery = trpc.reports.inventoryMovementsReport.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    branchId: selectedBranchId,
  });

  const financeQuery = trpc.reports.financeReport.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    branchId: selectedBranchId,
  });

  const customersQuery = trpc.reports.customersReport.useQuery();

  const auditQuery = trpc.audit.list.useQuery({
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    limit: 200,
  });

  const { data: companyConfig } = trpc.settings.getCompanyConfig.useQuery();

  const isLoading =
    ordersQuery.isLoading ||
    salesQuery.isLoading ||
    purchasesQuery.isLoading ||
    inventoryQuery.isLoading ||
    movementsQuery.isLoading ||
    financeQuery.isLoading ||
    customersQuery.isLoading ||
    auditQuery.isLoading;

  const enrichedConfig = {
    ...companyConfig,
    branchName: branchLabel,
  };

  // Funciones de descarga PDF
  const downloadOrdersReport = () => {
    if (ordersQuery.data) {
      const doc = generateOrdersPDF(ordersQuery.data, dateRange, enrichedConfig);
      doc.save(`reporte-pedidos-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadSalesReport = () => {
    if (salesQuery.data) {
      const doc = generateSalesPDF(salesQuery.data, dateRange, enrichedConfig);
      doc.save(`reporte-ventas-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadPurchasesReport = () => {
    if (purchasesQuery.data) {
      const doc = generatePurchasesPDF(purchasesQuery.data, dateRange, enrichedConfig);
      doc.save(`reporte-compras-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadInventoryReport = () => {
    if (inventoryQuery.data) {
      const doc = generateInventoryPDF(inventoryQuery.data, enrichedConfig);
      doc.save(`reporte-inventario-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadMovementsReport = () => {
    if (movementsQuery.data) {
      const doc = generateInventoryMovementsPDF(
        movementsQuery.data.movements,
        movementsQuery.data.products,
        enrichedConfig
      );
      doc.save(`reporte-movimientos-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadFinanceReport = () => {
    if (financeQuery.data) {
      const doc = generateFinancePDF(
        financeQuery.data.transactions,
        financeQuery.data.closures,
        enrichedConfig
      );
      doc.save(`reporte-financiero-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadCustomersReport = () => {
    if (customersQuery.data) {
      const doc = generateCustomersPDF(customersQuery.data, enrichedConfig);
      doc.save(`reporte-clientes-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  const downloadAuditReport = () => {
    if (auditQuery.data) {
      const doc = generateAuditPDF(auditQuery.data, enrichedConfig);
      doc.save(`reporte-auditoria-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    }
  };

  // Funciones de descarga EXCEL (.xlsx)
  const downloadOrdersExcel = () => {
    if (!ordersQuery.data || ordersQuery.data.length === 0) return;
    const rows = ordersQuery.data.map((o: any) => ({
      "Nº Pedido": o.orderNumber,
      "Sucursal": branchLabel,
      "Cliente": o.customer?.name || o.customerName || "N/A",
      "Celular": o.customer?.phone || o.customer?.whatsapp || o.customer?.clientNumber || "-",
      "Fecha": o.createdAt ? format(new Date(o.createdAt), "dd/MM/yyyy HH:mm") : "-",
      "Estado":
        o.status === "pending"
          ? "Pendiente"
          : o.status === "assigned"
          ? "Asignado"
          : o.status === "in_transit"
          ? "En camino"
          : o.status === "delivered"
          ? "Entregado"
          : o.status === "cancelled"
          ? "Cancelado"
          : o.status || "-",
      "Total (Bs.)": (o.totalPrice || 0) / 100,
      "Estado de Pago": o.paymentStatus || "pendiente",
      "Método de Pago": o.paymentMethod || "-",
      "Repartidor": o.deliveryPerson?.name || "-",
      "Dirección": o.shippingAddress || o.customer?.address || "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Pedidos");
    XLSX.writeFile(wb, `reporte-pedidos-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadSalesExcel = () => {
    if (!salesQuery.data || salesQuery.data.length === 0) return;
    const rows = salesQuery.data.map((s: any) => ({
      "Nº Venta": s.saleNumber,
      "Sucursal": branchLabel,
      "Cliente": s.customerName || s.customer?.name || "Venta anónima",
      "Fecha": s.createdAt ? format(new Date(s.createdAt), "dd/MM/yyyy HH:mm") : "-",
      "Canal": s.saleChannel === "delivery" ? "Delivery" : "Local",
      "Método Pago":
        s.paymentMethod === "cash"
          ? "Efectivo"
          : s.paymentMethod === "qr"
          ? "QR"
          : s.paymentMethod === "transfer"
          ? "Transferencia"
          : s.paymentMethod === "credit"
          ? "Crédito"
          : s.paymentMethod || "-",
      "Subtotal (Bs.)": (s.subtotal || 0) / 100,
      "Descuento (Bs.)": (s.discountAmount || 0) / 100,
      "Total (Bs.)": (s.total || 0) / 100,
      "Estado Pago": s.paymentStatus === "completed" ? "Pagado" : "Pendiente",
      "Vendedor": s.seller?.name || "-",
      "Garantía (Días)": s.warrantyDays || 30,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Ventas");
    XLSX.writeFile(wb, `reporte-ventas-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadPurchasesExcel = () => {
    if (!purchasesQuery.data || purchasesQuery.data.length === 0) return;
    const rows = purchasesQuery.data.map((p: any) => ({
      "Nº Compra": p.purchaseNumber,
      "Sucursal": branchLabel,
      "Proveedor": p.supplier?.name || "Proveedor General",
      "Fecha": p.orderDate ? format(new Date(p.orderDate), "dd/MM/yyyy HH:mm") : "-",
      "Total (Bs.)": (p.totalAmount || 0) / 100,
      "Estado": p.status,
      "Método Pago": p.paymentMethod || "cash",
      "Estado Pago": p.paymentStatus || "pending",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Compras");
    XLSX.writeFile(wb, `reporte-compras-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadInventoryExcel = () => {
    if (!inventoryQuery.data?.units || inventoryQuery.data.units.length === 0) return;
    const rows = inventoryQuery.data.units.map((u: any) => ({
      "Código": u.code,
      "Sucursal": branchLabel,
      "Tipo": u.type,
      "Marca": u.brand,
      "Modelo": u.model,
      "Condición": u.condition ? `${u.condition}/10` : "-",
      "Precio Compra (Bs.)": (u.purchasePrice || 0) / 100,
      "Precio Venta (Bs.)": (u.salePrice || 0) / 100,
      "Margen Est. (Bs.)": Math.max(0, ((u.salePrice || 0) - (u.purchasePrice || 0)) / 100),
      "Estado": u.status,
      "Nº Serie": u.serialNumber || "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventario");
    XLSX.writeFile(wb, `reporte-inventario-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadMovementsExcel = () => {
    const movements = movementsQuery.data || [];
    if (movements.length === 0) return;
    const rows = movements.map((m: any) => ({
      "Fecha": m.createdAt ? format(new Date(m.createdAt), "dd/MM/yyyy HH:mm") : "-",
      "ID Unidad": m.unitId || "-",
      "Tipo": m.eventType || "Movimiento",
      "Estado Anterior": m.fromStatus || "-",
      "Estado Nuevo": m.toStatus || "-",
      "Notas": m.notes || "-",
      "Usuario ID": m.userId || "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Movimientos");
    XLSX.writeFile(wb, `reporte-movimientos-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadFinanceExcel = () => {
    const transactions = Array.isArray(financeQuery.data) ? financeQuery.data : [];
    if (transactions.length === 0) return;
    const rows = transactions.map((t: any) => ({
      "Fecha": t.createdAt ? format(new Date(t.createdAt), "dd/MM/yyyy HH:mm") : "-",
      "Sucursal": branchLabel,
      "Tipo": t.type === "income" ? "Ingreso" : "Egreso / Gasto",
      "Categoría": t.category || "General",
      "Método Pago": t.paymentMethod || "Efectivo",
      "Monto (Bs.)": (t.amount || 0) / 100,
      "Notas / Referencia": t.notes || "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Transacciones");
    XLSX.writeFile(wb, `reporte-finanzas-${branchLabel.replace(/\s+/g, "_")}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadCustomersExcel = () => {
    if (!customersQuery.data || customersQuery.data.length === 0) return;
    const rows = customersQuery.data.map((c: any) => ({
      "Código": c.clientNumber || `CLI-${c.id}`,
      "Nombre": c.name || "-",
      "Teléfono / Celular": c.phone || "-",
      "WhatsApp": c.whatsapp || "-",
      "Dirección": c.address || "-",
      "Límite Crédito (Bs.)": (c.creditLimit || 0) / 100,
      "Fecha Registro": c.createdAt ? format(new Date(c.createdAt), "dd/MM/yyyy") : "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Clientes");
    XLSX.writeFile(wb, `reporte-clientes-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const downloadAuditExcel = () => {
    if (!auditQuery.data || auditQuery.data.length === 0) return;
    const rows = auditQuery.data.map((l: any) => ({
      "Fecha": l.createdAt ? format(new Date(l.createdAt), "dd/MM/yyyy HH:mm") : "-",
      "Entidad": l.entityType || "-",
      "ID Registro": l.entityId || "-",
      "Acción": l.action || "-",
      "Usuario": l.user?.name || l.userName || (l.userId ? `ID #${l.userId}` : "Sistema"),
      "Descripción": l.description || "-",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Auditoría");
    XLSX.writeFile(wb, `reporte-auditoria-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  // Descarga Excel de Rentabilidad por Producto (vía backend con branchId)
  const profitabilityExcelMut = (trpc.reportsExcel as any).profitabilityExcel.useMutation();
  const downloadProfitabilityExcel = async () => {
    try {
      const result = await profitabilityExcelMut.mutateAsync({
        from: dateRange.startDate,
        to: dateRange.endDate,
        branchId: selectedBranchId > 0 ? selectedBranchId : undefined,
      });
      if (result?.base64) {
        const link = document.createElement("a");
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${result.base64}`;
        link.download = result.filename ?? `Rentabilidad_${branchLabel.replace(/\s+/g, "_")}_${dateRange.startDate}_${dateRange.endDate}.xlsx`;
        link.click();
      }
    } catch (err) {
      console.error("Error generando Excel de rentabilidad:", err);
    }
  };

  const reportTypes = [
    {
      id: "sales",
      name: "Ventas",
      icon: DollarSign,
      description: "Reporte de ventas, tickets y canales",
      onDownloadPDF: downloadSalesReport,
      onDownloadExcel: downloadSalesExcel,
      dataCount: salesQuery.data?.length || 0,
    },
    {
      id: "inventory",
      name: "Inventario (Equipos)",
      icon: Package,
      description: "Stock actual, valoración y margen",
      onDownloadPDF: downloadInventoryReport,
      onDownloadExcel: downloadInventoryExcel,
      dataCount: inventoryQuery.data?.units?.length || 0,
    },
    {
      id: "profitability",
      name: "Rentabilidad por Producto",
      icon: FileSpreadsheet,
      description: "Margen bruto, costos y alertas por producto",
      onDownloadPDF: null,
      onDownloadExcel: downloadProfitabilityExcel,
      dataCount: salesQuery.data?.length || 0,
    },
    {
      id: "finance",
      name: "Finanzas y Caja",
      icon: Calendar,
      description: "Ingresos, egresos y flujo de caja",
      onDownloadPDF: downloadFinanceReport,
      onDownloadExcel: downloadFinanceExcel,
      dataCount: Array.isArray(financeQuery.data) ? financeQuery.data.length : 0,
    },
    {
      id: "purchases",
      name: "Compras a Proveedores",
      icon: ShoppingCart,
      description: "Adquisiciones y reposición de stock",
      onDownloadPDF: downloadPurchasesReport,
      onDownloadExcel: downloadPurchasesExcel,
      dataCount: purchasesQuery.data?.length || 0,
    },
    {
      id: "orders",
      name: "Pedidos / Delivery",
      icon: FileText,
      description: "Despachos y pedidos asignados",
      onDownloadPDF: downloadOrdersReport,
      onDownloadExcel: downloadOrdersExcel,
      dataCount: ordersQuery.data?.length || 0,
    },
    {
      id: "movements",
      name: "Kardex / Movimientos",
      icon: Activity,
      description: "Historial de cambios de estado y traslados",
      onDownloadPDF: downloadMovementsReport,
      onDownloadExcel: downloadMovementsExcel,
      dataCount: Array.isArray(movementsQuery.data) ? movementsQuery.data.length : 0,
    },
    {
      id: "customers",
      name: "Cartera de Clientes",
      icon: Users,
      description: "Base de datos y créditos de clientes",
      onDownloadPDF: downloadCustomersReport,
      onDownloadExcel: downloadCustomersExcel,
      dataCount: customersQuery.data?.length || 0,
    },
    {
      id: "audit",
      name: "Auditoría del Sistema",
      icon: History,
      description: "Trazabilidad de acciones de usuarios",
      onDownloadPDF: downloadAuditReport,
      onDownloadExcel: downloadAuditExcel,
      dataCount: auditQuery.data?.length || 0,
    },
  ];

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <div className="mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-slate-900 tracking-tight">
            Centro de <span className="text-teal-600">Reportes</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Generación y exportación de información operativa, financiera y estratégica por sucursal.
          </p>
        </div>

        {/* Badge de Sucursal Actual */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-teal-50 border border-teal-200 text-teal-800 rounded-lg text-sm font-semibold self-start md:self-auto">
          <Store className="w-4 h-4 text-teal-600" />
          <span>{branchLabel}</span>
        </div>
      </div>

      {/* Tarjeta de Filtros de Sucursal y Período */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 mb-6">
        <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wider mb-4 flex items-center gap-2">
          <Calendar className="w-4 h-4 text-teal-600" />
          Filtros de Generación
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Selector de Sucursal */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-slate-500" />
              Sucursal / Punto de Venta
            </label>
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none"
            >
              <option value={0}>🌐 Consolidado General (Todas las Sucursales)</option>
              {branches?.map((b: any) => (
                <option key={b.id} value={b.id}>
                  📍 {b.name} {b.isMainWarehouse ? "(Bodega Principal)" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Fecha Inicio */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Fecha Inicio</label>
            <input
              type="date"
              value={dateRange.startDate}
              onChange={(e) => setDateRange((prev) => ({ ...prev, startDate: e.target.value }))}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none"
            />
          </div>

          {/* Fecha Fin */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Fecha Fin</label>
            <input
              type="date"
              value={dateRange.endDate}
              onChange={(e) => setDateRange((prev) => ({ ...prev, endDate: e.target.value }))}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 font-medium focus:ring-2 focus:ring-teal-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Grid de Reportes con Descarga PDF y Excel */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {reportTypes.map((report) => (
          <div
            key={report.id}
            className={`bg-white rounded-xl border p-5 transition-all cursor-pointer flex flex-col justify-between ${
              selectedReport === report.id
                ? "border-teal-500 shadow-md ring-2 ring-teal-500/20"
                : "border-slate-200 hover:border-teal-300 shadow-sm"
            }`}
            onClick={() => setSelectedReport(report.id)}
          >
            <div>
              <div className="flex items-start justify-between mb-3">
                <div
                  className={`p-2.5 rounded-lg ${
                    selectedReport === report.id ? "bg-teal-100 text-teal-700" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <report.icon size={22} />
                </div>
                <span className="text-xs font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full">
                  {report.dataCount} registros
                </span>
              </div>
              <h3 className="font-bold text-slate-800 text-base mb-1">{report.name}</h3>
              <p className="text-xs text-slate-500 mb-4">{report.description}</p>
            </div>

            {/* BOTONES DE ACCIÓN (PDF / EXCEL) */}
            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-100">
              {report.onDownloadPDF ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    report.onDownloadPDF();
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold transition-colors border border-rose-200"
                >
                  <Download size={14} />
                  PDF
                </button>
              ) : (
                <div />
              )}

              {report.onDownloadExcel && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    report.onDownloadExcel();
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-xs font-bold transition-colors border border-emerald-200"
                >
                  <FileSpreadsheet size={14} />
                  Excel
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
