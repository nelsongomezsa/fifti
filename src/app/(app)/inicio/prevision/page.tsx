import type { Metadata } from "next";
import Link from "next/link";
import { getTx } from "@/i18n/tx";
import { monthTotals } from "@/lib/charges";
import { loadMonthCharges } from "@/server/charges";
import { formatMoney } from "@/lib/money";
import { detailContext } from "@/server/inicio-detail";
import { loadOverview } from "@/server/overview";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTx())("Previsión de fin de mes") });

export default async function ForecastPage() {
  const { x, active, supabase, month, monthName, today } = await detailContext();
  const back = <Link href="/inicio" className="min-h-11 self-start text-sm text-ink-2">{x("‹ Inicio")}</Link>;
  if (active.kind === "group") return <section className="flex flex-col gap-4 pt-2">{back}<p className="rounded-card border border-border bg-surface p-4 text-ink-2">{x("La previsión de fin de mes es para tu burbuja personal y los hogares.")}</p></section>;

  const [o, charges] = await Promise.all([
    loadOverview(supabase, active.id, active.kind, month, today, x.locale, true),
    loadMonthCharges(supabase, active.id, month, today),
  ]);
  const b = o.outlook;
  const plannedFixed = o.funds.filter((f) => f.kind === "fixed").reduce((a2, f) => a2 + f.planned, 0);
  const spentFixed = o.funds.filter((f) => f.kind === "fixed").reduce((a2, f) => a2 + f.spent, 0);
  const fmt = (c: number) => formatMoney(c, active.currency, x.locale);

  // Lo que falta por pagar este mes: fijos y previstos en «Pendiente», también los vencidos
  const pending = charges.filter((c) => c.status === "pending");
  const pendingTotal = monthTotals(pending).pending;

  const line = (label: string, value: number, opts: { sign?: "+" | "−" | "="; strong?: boolean; hint?: React.ReactNode } = {}) => (
    <li className={`flex items-start justify-between gap-3 py-3 ${opts.strong ? "font-semibold" : ""}`}>
      <span className="min-w-0"><span className="block">{opts.sign && <span aria-hidden className="mr-2 text-ink-3">{opts.sign}</span>}{label}</span>{opts.hint && <span className="mt-0.5 block text-xs font-normal text-ink-3">{opts.hint}</span>}</span>
      <span className={`money shrink-0 font-mono ${opts.strong && value < 0 ? "text-over-text" : ""}`}>{fmt(value)}</span>
    </li>
  );

  return (
    <section className="flex flex-col gap-5 pt-2">
      {back}
      <div>
        <h1 className="text-2xl font-bold">{x("Previsión día 30")}</h1>
        <p className="text-sm text-ink-3 first-letter:uppercase">{monthName}</p>
      </div>
      <p className="text-sm text-ink-2">{x("Cuánto te sobrará a final de mes si cumples tu plan: ingresos, menos lo que ya has gastado, menos lo que aún queda previsto de gastos fijos y de gasto del día a día.")}</p>
      <ul className="divide-y divide-border rounded-card border border-border bg-surface px-4">
        {line(x("Ingresos del mes"), b.income)}
        {line(x("Llevas gastado"), b.spent, { sign: "−" })}
        {line(x("Gastos fijos que quedan por pagar"), b.pendingFixed, { sign: "−", hint: <>{x("El plan prevé")} <span className="money">{fmt(plannedFixed)}</span> {x("y llevas")} <span className="money">{fmt(spentFixed)}</span></> })}
        {line(x("Gasto del día a día que queda previsto"), b.pendingVariable, { sign: "−", hint: x("Lo que falta de tus fondos de día a día y ocio") })}
        {line(x("Te sobrará el día 30"), b.projectedLeftover, { sign: "=", strong: true })}
      </ul>

      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{x("Pagos pendientes este mes")}</h2>
        {pending.length === 0 ? <p className="text-sm text-ink-3">{x("No queda ningún pago pendiente este mes.")}</p> : (
          <>
            <ul className="flex flex-col gap-2">
              {pending.map((c, i) => (
                <li key={i} className="flex items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-3 text-sm">
                  <span className="min-w-0"><span className="block truncate">{c.label}</span><span className="text-xs text-ink-3">{new Date(`${c.date}T00:00:00Z`).toLocaleDateString(x.locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}{c.overdue ? ` · ${x("Vencido")}` : ""}</span></span>
                  <span className="money shrink-0 font-mono">{fmt(c.cents)}</span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between px-1 text-sm text-ink-2"><span>{x("Total programado")}</span><span className="money font-mono text-ink">{fmt(pendingTotal)}</span></p>
          </>
        )}
        <p className="text-xs text-ink-3">{x("La previsión resta lo que reserva tu plan o, si es más, lo que está pendiente en el calendario. Nada de esto cuenta aún como gastado.")}</p>
      </div>
      <Link href="/calendario?vista=proximos" className="inline-flex min-h-12 items-center justify-center rounded-full border border-border px-6 font-semibold">{x("Ver próximos pagos")}</Link>
    </section>
  );
}
