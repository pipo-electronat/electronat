import { trpc } from "@/lib/trpc";
import { formatCurrency } from "@/lib/currency";
import { Globe } from "lucide-react";

export function MonthlyCurrencyBanner({ branchId }: { branchId?: number }) {
  const { data } = (trpc.purchases as any).getMonthlyCurrencySummary.useQuery({
    branchId,
  });

  if (!data) return null;

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
        <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
          <Globe className="h-4 w-4" />
        </div>
        <span>Inversión en Compras ({data.month}) por Divisa:</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
          USD: ${Number(data.usdTotal || 0).toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          <span className="text-[10px] font-normal text-emerald-700 ml-1">({data.usdUnitsCount} uds.)</span>
        </div>

        <div className="px-3 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 font-bold">
          CLP: {Number(data.clpTotal || 0).toLocaleString("es-BO", { maximumFractionDigits: 0 })}
          <span className="text-[10px] font-normal text-indigo-700 ml-1">({data.clpUnitsCount} uds.)</span>
        </div>

        <div className="px-3 py-1 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 font-bold">
          BOB directo: {formatCurrency(data.bobDirectCents || 0)}
        </div>

        <div className="px-3 py-1 rounded-xl bg-slate-900 text-white font-black">
          Total Equiv.: {formatCurrency(data.totalBobEquivalentCents || 0)}
        </div>
      </div>
    </div>
  );
}
