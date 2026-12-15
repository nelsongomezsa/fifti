"use client";

import { Check, Flag, Wallet } from "lucide-react";
import { SkipPayday } from "@/components/income/SkipPayday";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createElement, useState, useTransition } from "react";
import { PaySheet } from "@/components/calendar/PaySheet";
import { categoryIcon } from "@/components/ui/CategoryIcon";
import { SwipeRow } from "@/components/ui/SwipeRow";
import { useTx } from "@/i18n/tx-client";
import { monthTotals, type Charge } from "@/lib/charges";
import { formatMoney } from "@/lib/money";
import { payCharge, skipCharge, unpayCharge, type ChargeResult } from "@/server/actions/charges";

export type CalEvent = {
  date: string; label: string; cents: number; kind: "fijo" | "previsto" | "meta" | "ingreso"; payer?: string; sysName?: string | null; color?: string;
  /** Cargos (fijos y previstos): su estado y con qué fila o gasto fijo se cambia */
  chargeId?: string; recurringId?: string; status?: Charge["status"]; overdue?: boolean;
  categoryName?: string; skipped?: boolean;
  /** Cobros: la regla de la que salen (si aún se puede saltar) y su moneda */
  ruleId?: string; currency?: string;
};

const INCOME_COLOR = "var(--lime)";
const STATUS = {
  pending: { label: "Pendiente", color: "var(--warn)" },
  paid: { label: "Pagado", color: "var(--paid)" },
  skipped: { label: "Saltado", color: "var(--text-3)" },
  overdue: { label: "Vencido", color: "var(--over)" },
} as const;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isCharge = (e: CalEvent) => e.kind === "fijo" || e.kind === "previsto";
const keyOf = (e: CalEvent) => (isCharge(e) ? `${e.recurringId ?? e.chargeId}-${e.date}` : `${e.ruleId ?? e.label}-${e.date}`);
const stateOf = (e: CalEvent) => (e.status === "pending" && e.overdue ? "overdue" : e.status ?? "pending");
const dropped = (e: CalEvent) => (isCharge(e) ? e.status === "skipped" : !!e.skipped);
const dotColor = (e: CalEvent) => (isCharge(e) ? STATUS[stateOf(e)].color : e.color ?? "var(--accent)");

/**
 * Mes en cuadrícula (cada día con sus puntos según el estado) y debajo la lista «Este mes»: cada cargo con su estado,
 * que se marca con un toque o deslizando. Al tocar un día la lista enseña solo ese día.
 */
export function CalendarMonth({ month, label, currency, offset, days, events: serverEvents, todayDay, advanceDays, canEdit = false }: { month: string; currency: string; label: string; offset: number; days: number; events: CalEvent[]; todayDay: number | null; advanceDays: number; canEdit?: boolean }) {
  const x = useTx();
  const router = useRouter();
  const [, start] = useTransition();
  // Respuesta optimista: el cambio se ve al instante; si falla, vuelve a como estaba
  const [optimistic, setOptimistic] = useState<Record<string, { from: Charge["status"]; to: Charge["status"] }>>({});
  const events = serverEvents.map((e) => { const o = optimistic[keyOf(e)]; return o && e.status === o.from ? { ...e, status: o.to } : e; });
  const byDay = new Map<number, CalEvent[]>();
  for (const e of events) { const d = Number(e.date.slice(8, 10)); byDay.set(d, [...(byDay.get(d) ?? []), e]); }
  const [sel, setSel] = useState<number | null>(null);
  const [paying, setPaying] = useState<CalEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fmt = (c: number) => formatMoney(c, currency, x.locale);
  const compact = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2).replace(".", ","));
  const icon = (e: CalEvent, size: number) => (e.kind === "meta" ? <Flag size={size} strokeWidth={2.2} /> : e.kind === "ingreso" ? <Wallet size={size} strokeWidth={2.2} /> : createElement(categoryIcon(e.sysName), { size, strokeWidth: 2.2 }));
  const money = (e: CalEvent) => formatMoney(e.cents, e.currency ?? currency, x.locale);
  const dayName = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(x.locale, { ...opts, timeZone: "UTC" });
  // Lo que se paga y lo que se cobra se cuentan aparte; los pagos de metas que faltan cuentan como pendientes
  const totals = monthTotals(events.filter((e) => e.kind !== "ingreso").map((e) => ({ cents: e.cents, status: e.status ?? "pending" })));
  const incoming = events.filter((e) => !e.skipped && e.kind === "ingreso");
  const incomingCurrency = new Set(incoming.map((e) => e.currency ?? currency)).size === 1 ? incoming[0]?.currency ?? currency : null;
  const shown = sel === null ? events : (byDay.get(sel) ?? []);

  const change = (e: CalEvent, to: Charge["status"], run: () => Promise<ChargeResult>) => {
    setError(null);
    const k = keyOf(e);
    setOptimistic((o) => ({ ...o, [k]: { from: serverEvents.find((q) => keyOf(q) === k)!.status!, to } }));
    start(async () => {
      const r = await run().catch(() => ({ ok: false, error: undefined }));
      if (!r.ok) { setOptimistic((o) => { const n = { ...o }; delete n[k]; return n; }); setError(r.error ?? x("No se ha podido completar.")); }
      else router.refresh();
    });
  };
  const target = (e: CalEvent) => (e.chargeId ? { id: e.chargeId } : { recurringId: e.recurringId!, date: e.date });
  const skip = (e: CalEvent, skipIt: boolean) => change(e, skipIt ? "skipped" : "pending", () => skipCharge({ ...target(e), skip: skipIt }));
  const unpay = (e: CalEvent) => change(e, "pending", () => unpayCharge({ id: e.chargeId! }));

  const action = "min-h-11 flex-1 rounded-full border border-border px-2 text-sm font-semibold disabled:opacity-50";

  const chargeCard = (e: CalEvent) => {
    const s = STATUS[stateOf(e)];
    const recurring = !!e.recurringId;
    const editHref = recurring ? `/fijos/nuevo?id=${e.recurringId}` : `/previsto/nuevo?id=${e.chargeId}`;
    const card = (
      <article aria-label={e.label} className={`rounded-card border border-border bg-surface p-4 ${e.status === "skipped" ? "opacity-70" : ""}`}>
        <div className="flex items-center gap-3">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: `${e.color ?? "#9AA3AF"}2e`, color: e.color ?? "var(--accent)" }}>{icon(e, 20)}</span>
          <div className="min-w-0 flex-1">
            <p className={`truncate font-medium ${e.status === "skipped" ? "line-through" : ""}`}>{e.label}</p>
            <p className="truncate text-xs text-ink-3">{dayName(e.date, { day: "numeric", month: "short" })} · {e.categoryName ?? (recurring ? x("Gasto fijo") : x("Gasto previsto"))}{e.payer ? ` · ${x("Paga")} ${e.payer}` : ""}</p>
            {recurring && e.status === "pending" && !e.overdue && advanceDays > 0 && <p className="text-xs text-ink-3">{x("aviso el")} {dayName(addDays(e.date, -advanceDays), { day: "numeric", month: "short" })}</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="money font-mono">{fmt(e.cents)}</span>
            <span className="flex items-center gap-1 text-xs font-semibold text-ink-2"><span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />{x(s.label)}</span>
          </div>
        </div>
        {canEdit && (
          <div className="mt-3 flex gap-2">
            {e.status === "pending" && (
              <>
                <button type="button" onClick={() => setPaying(e)} className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-full bg-accent px-2 text-sm font-semibold text-on-accent"><Check size={16} aria-hidden />{x("Pagado")}</button>
                <button type="button" onClick={() => skip(e, true)} className={action}>{recurring ? x("Saltar este mes") : x("Saltar")}</button>
              </>
            )}
            {e.status === "paid" && <button type="button" disabled={!e.chargeId} onClick={() => unpay(e)} className={action}>{x("Volver a pendiente")}</button>}
            {e.status === "skipped" && <button type="button" onClick={() => skip(e, false)} className={action}>{x("Volver a activarlo")}</button>}
            {(recurring || e.status !== "paid") && <Link href={editHref} className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-border text-sm font-semibold">{x("Editar")}</Link>}
          </div>
        )}
      </article>
    );
    if (!canEdit) return <div key={keyOf(e)}>{card}</div>;
    const secondary = e.status === "pending" ? { label: x("Pagado"), run: async () => setPaying(e) }
      : e.status === "skipped" ? { label: x("Reactivar"), run: async () => skip(e, false) }
      : e.chargeId ? { label: x("Pendiente"), run: async () => unpay(e) } : undefined;
    return (
      <SwipeRow key={keyOf(e)} id={e.chargeId ?? e.recurringId!} name={e.label} secondary={secondary}
        {...(!recurring ? { kind: "planned" as const } : e.status === "pending" ? { left: { label: x("Saltar"), run: () => skip(e, true) } } : {})}>
        {card}
      </SwipeRow>
    );
  };

  const plainCard = (e: CalEvent) => (e.kind === "meta" ? (
    <article key={keyOf(e)} className="rounded-card border border-border bg-surface p-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2" style={{ color: e.color }}>{icon(e, 20)}</span>
        <div className="min-w-0 flex-1"><p className="truncate font-medium">{e.label}</p><p className="truncate text-xs text-ink-3">{dayName(e.date, { day: "numeric", month: "short" })} · {x("Pago de meta")}</p></div>
        <span className="money shrink-0 font-mono">{fmt(e.cents)}</span>
      </div>
    </article>
  ) : (
    <article key={keyOf(e)} className={`rounded-card border border-border bg-surface p-4 ${e.skipped ? "opacity-70" : ""}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-lime">{icon(e, 20)}</span>
        <div className="min-w-0 flex-1">
          <p className={`truncate font-medium ${e.skipped ? "line-through" : ""}`}>{e.label}</p>
          <p className="truncate text-xs text-ink-3">{dayName(e.date, { day: "numeric", month: "short" })} · {e.skipped ? x("Cobro saltado") : x("Cobro")}</p>
        </div>
        <span className="money shrink-0 font-mono text-lime">+{money(e)}</span>
      </div>
      {canEdit && e.ruleId && (
        <div className="mt-3 flex gap-2">
          <Link href="/inicio/ingresos" className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-border text-sm font-semibold">{x("Editar")}</Link>
          <SkipPayday ruleId={e.ruleId} date={e.date} skipped={!!e.skipped} />
        </div>
      )}
    </article>
  ));

  return (
    <>
      <dl className="grid grid-cols-3 gap-2 rounded-card border border-border bg-surface p-3 text-center">
        {([[x("Total previsto"), totals.total], [x("Pagado"), totals.paid], [x("Pendiente"), totals.pending]] as const).map(([name, cents]) => (
          <div key={name} className="min-w-0"><dt className="truncate text-xs text-ink-3">{name}</dt><dd className="money truncate font-mono text-sm text-ink">{fmt(cents)}</dd></div>
        ))}
      </dl>
      {incoming.length > 0 && (
        <p className="-mt-2 flex items-center gap-2 text-sm text-ink-2"><span aria-hidden className="size-2 rounded-full" style={{ background: INCOME_COLOR }} />
          {incoming.length} {incoming.length === 1 ? x("cobro por llegar") : x("cobros por llegar")}{incomingCurrency ? <> · <span className="money font-mono text-ink">{formatMoney(incoming.reduce((a, e) => a + e.cents, 0), incomingCurrency, x.locale)}</span></> : null}</p>
      )}
      <div className="grid grid-cols-7 gap-1 text-center text-xs" role="grid" aria-label={`${x("Calendario de")} ${label}`}>
        {["L", "M", "X", "J", "V", "S", "D"].map((d) => <span key={d} className="py-1 text-ink-3" role="columnheader">{x(d)}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={`o${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const day = i + 1, list = byDay.get(day) ?? [];
          const live = list.filter((e) => !dropped(e));
          const isToday = todayDay === day, on = sel === day;
          return (
            <span key={day} role="gridcell">
              <button type="button" onClick={() => setSel(on ? null : day)} aria-pressed={on}
                aria-label={list.length ? `${day}: ${list.map((e) => `${e.kind === "ingreso" ? `${x("cobro")} ` : ""}${e.label} ${money(e)}${isCharge(e) ? ` (${x(STATUS[stateOf(e)].label)})` : e.skipped ? ` (${x("saltado")})` : ""}`).join(", ")}` : String(day)}
                className={`flex min-h-14 w-full flex-col items-center justify-start gap-0.5 rounded-card border px-0.5 py-1 transition-colors ${on ? "border-lilac bg-surface-2" : list.length ? "border-border bg-surface" : "border-transparent"} ${isToday ? "ring-2 ring-lilac" : ""}`}>
                <span className={`font-mono text-[13px] leading-none ${isToday ? "font-bold text-ink" : "text-ink-3"}`}>{day}</span>
                {list.length > 0 && (
                  <>
                    <span aria-hidden className="flex items-center gap-0.5">{list.slice(0, 3).map((e, k) => <span key={k} className="size-1.5 rounded-full" style={{ background: dotColor(e) }} />)}</span>
                    {live.some((e) => e.kind !== "ingreso")
                      ? <span className="money font-mono text-[13px] leading-none text-ink-2">{compact(live.filter((e) => e.kind !== "ingreso").reduce((a, e) => a + e.cents, 0))}</span>
                      : live.length > 0 && <span className="money font-mono text-[13px] leading-none text-lime">+{compact(live.reduce((a, e) => a + e.cents, 0))}</span>}
                  </>
                )}
              </button>
            </span>
          );
        })}
      </div>

      <section aria-labelledby="este-mes" className="flex flex-col gap-2">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h2 id="este-mes" className="font-semibold first-letter:uppercase">{sel === null ? x("Este mes") : dayName(`${month.slice(0, 8)}${String(sel).padStart(2, "0")}`, { weekday: "long", day: "numeric", month: "long" })}</h2>
          {sel !== null ? <button type="button" onClick={() => setSel(null)} className="min-h-11 text-sm text-ink-2 underline underline-offset-4">{x("Ver todo el mes")}</button>
            : canEdit && <Link href="/previsto/nuevo" className="inline-flex min-h-11 items-center text-sm text-ink-2 underline underline-offset-4">+ {x("Gasto previsto")}</Link>}
        </div>
        {error && <p role="alert" className="text-sm text-over-text">{error}</p>}
        {shown.length === 0 ? <p className="rounded-card border border-border bg-surface p-4 text-sm text-ink-3">{sel === null ? x("No hay nada este mes.") : x("No hay nada este día.")}</p>
          : shown.map((e) => (isCharge(e) ? chargeCard(e) : plainCard(e)))}
      </section>
      {paying && (
        <PaySheet name={paying.label} cents={paying.cents} currency={currency} onClose={() => setPaying(null)}
          onPay={(amountCents, paidOn) => { const e = paying; setPaying(null); change(e, "paid", () => payCharge({ ...target(e), amountCents, paidOn })); }} />
      )}
    </>
  );
}
