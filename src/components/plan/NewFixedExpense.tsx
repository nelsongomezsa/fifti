"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useState } from "react";
import { useTx } from "@/i18n/tx-client";
import { nextOccurrence, type NewFrequency } from "@/lib/calendar";
import { pastThisMonth } from "@/lib/charges";
import { currencySymbol, formatMoney, parseToCents } from "@/lib/money";
import { suggestCategory } from "@/lib/nl/parse";
import { matchRule, type CategoryRule } from "@/lib/rules/match";
import { deleteRecurringAndGo, saveRecurring } from "@/server/actions/plan";

const FREQS: { id: NewFrequency; label: string; every: string }[] = [
  { id: "monthly", label: "Mensual", every: "Cada mes" }, { id: "weekly", label: "Semanal", every: "Cada semana" },
  { id: "biweekly", label: "Quincenal", every: "Cada dos semanas" },
  { id: "semimonthly", label: "2 al mes", every: "Dos veces al mes" },
  { id: "quarterly", label: "Trimestral", every: "Cada trimestre" }, { id: "yearly", label: "Anual", every: "Cada año" },
];
const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];
const FIELD = "min-h-12 w-full rounded-card border border-border bg-surface px-4 text-base text-ink placeholder:text-ink-3";

/** Nuevo gasto fijo: importe grande, concepto con categoría sugerida, frecuencia, día de pago tocando un número y próximo pago calculado. */
export function NewFixedExpense({ spaceId, currency, categories, rules, notify, initial, accounts = [] }: { currency: string; accounts?:{ id: string; name: string; isDefault: boolean }[]; spaceId: string; categories: { id: string; name: string }[]; rules: CategoryRule[]; notify: { on: boolean; days: number }; initial?: { id: string; description: string; cents: number; freq: NewFrequency; day: number; day2?: number; category: string; remindDays?: number | null; autoPay?: boolean } }) {
  const x = useTx();
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState(initial ? (initial.cents / 100).toFixed(2).replace(".", ",") : "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [freq, setFreq] = useState<NewFrequency>(initial?.freq ?? "monthly");
  const [day, setDay] = useState(() => initial?.day ?? Math.min(28, new Date().getUTCDate()));
  const [day2, setDay2] = useState(initial?.day2 ?? 15);
  const [month, setMonth] = useState(new Date().getUTCMonth() + 1);
  const [category, setCategory] = useState(initial?.category ?? "");
  const [touched, setTouched] = useState(!!initial);
  const [confirmDel, setConfirmDel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const [accountId, setAccountId] = useState(() => accounts.find((a) => a.isDefault)?.id ?? "");
  const [state, formAction, pending] = useActionState(saveRecurring, {});
  const [autoPay, setAutoPay] = useState(initial?.autoPay ?? false);
  const [past, setPast] = useState<"none" | "pending" | "paid">("none");

  // Nulo = sin ajuste propio: sigue lo que diga Notificaciones y no se manda al guardar
  const [remind, setRemind] = useState<number | null>(initial?.remindDays ?? null);
  const remindDays = remind ?? notify.days;
  const remindOn = notify.on && remindDays > 0;

  const cents = parseToCents(amount) ?? 0;
  // «Dos veces al mes»: los dos días en orden, y el primero como mucho el 27 para que siempre haya dos fechas
  const first = Math.min(day, day2), second = Math.max(day, day2);
  const twiceOk = freq !== "semimonthly" || (first !== second && first <= 27);
  const next = freq === "semimonthly" ? nextOccurrence(freq, first, today, month, second) : nextOccurrence(freq, day, today, month);
  // Días de este mes en los que ya habría tocado (solo al crearlo)
  const passed = initial || !twiceOk ? [] : pastThisMonth(freq, freq === "semimonthly" ? first : day, today, second, month);
  const nextLabel = new Date(`${next}T00:00:00Z`).toLocaleDateString(x.locale, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  const every = FREQS.find((f) => f.id === freq)!.every;
  const valid = cents > 0 && description.trim().length > 0 && twiceOk;

  const onDescription = (text: string) => {
    setDescription(text);
    if (touched) return;
    const byRule = matchRule(rules, text)?.categoryId ?? null;
    setCategory((byRule && categories.some((c) => c.id === byRule) ? byRule : suggestCategory(text, categories)) ?? "");
  };
  const byWeekday = (f: NewFrequency) => f === "weekly" || f === "biweekly";
  const changeFreq = (f: NewFrequency) => {
    setFreq(f);
    if (f === "semimonthly") { setDay(1); setDay2(15); }
    else if (byWeekday(f)) setDay(((new Date().getUTCDay() + 6) % 7) + 1);
    else if (byWeekday(freq)) setDay(Math.min(28, new Date().getUTCDate()));
  };

  useEffect(() => { if (state.ok) router.replace("/plan?vista=fijos"); }, [state.ok, router]);

  const remove = (id: string) => {
    setDeleting(true); setDelError(null);
    startTransition(async () => {
      try {
        const r = await deleteRecurringAndGo(id);
        setDelError(r.error); setDeleting(false);
      } catch (err) {
        unstable_rethrow(err); // la redirección la gestiona el router
        setDelError(x("No se ha podido completar.")); setDeleting(false);
      }
    });
  };

  const submit = () => {
    const fd = new FormData();
    fd.set("autoPay", autoPay ? "1" : "0");
    if (passed.length > 0 && past !== "none") fd.set("past", past);
    if (initial) fd.set("id", initial.id);
    if (accounts.length > 0) fd.set("accountId", accountId);
    fd.set("spaceId", spaceId); fd.set("description", description.trim()); fd.set("amount", amount); fd.set("frequency", freq);
    fd.set("day", String(day)); if (freq === "semimonthly") fd.set("day2", String(day2));
    fd.set("nextRun", next); if (category) fd.set("categoryId", category);
    if (remind !== null) fd.set("remind", String(remind));
    startTransition(() => formAction(fd));
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); if (valid) submit(); }}>
      <div>
        <p className="t-label">{x(every)}</p>
        <div className="mt-1 flex items-baseline gap-2 rounded-card border border-border bg-surface px-4 py-3 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" aria-label={x("Importe")} autoFocus
            className="t-display w-full min-w-0 border-0 bg-transparent p-0 text-ink !outline-none placeholder:text-ink-3" />
          <span className="t-figure text-ink-3">{currencySymbol(currency, x.locale)}</span>
        </div>
        {cents > 0 && <p className="money text-xs text-ink-3">{formatMoney(cents, currency, x.locale)}</p>}
      </div>

      <div className="flex flex-col gap-2">
        <input value={description} onChange={(e) => onDescription(e.target.value)} maxLength={120} placeholder={x("Concepto")} aria-label={x("Concepto")} className={FIELD} />
        <label className="relative inline-flex min-h-11 w-fit max-w-full items-center gap-2 rounded-full border border-border bg-surface-2 px-4 text-sm focus-within:ring-2 focus-within:ring-accent">
          <span className="text-ink-3">{category && !touched ? x("Sugerida") : x("Categoría")}:</span>
          <span className="truncate font-medium text-ink">{categories.find((c) => c.id === category)?.name ?? x("Sin categoría")}</span>
          <span aria-hidden className="text-ink-3">▾</span>
          <select value={category} onChange={(e) => { setCategory(e.target.value); setTouched(true); }} aria-label={x("Categoría")} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
            <option value="">{x("Sin categoría")}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>

      <div role="group" aria-label={x("Frecuencia")} className="grid grid-cols-3 gap-2">
        {FREQS.map((f) => (
          <button key={f.id} type="button" aria-pressed={freq === f.id} onClick={() => changeFreq(f.id)}
            className={`min-h-11 rounded-full border px-1 text-sm font-medium ${freq === f.id ? "border-accent bg-accent text-on-accent" : "border-border text-ink-2"}`}>{x(f.label)}</button>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <p className="t-label">{byWeekday(freq) ? x("Día de la semana") : x("Día del pago")}</p>
        {freq === "yearly" && (
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label={x("Mes")} className={FIELD}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Date(Date.UTC(2026, i, 1)).toLocaleDateString(x.locale, { month: "long", timeZone: "UTC" })}</option>)}
          </select>
        )}
        {freq === "semimonthly" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              {([[x("Primer día"), day, setDay], [x("Segundo día"), day2, setDay2]] as const).map(([name, value, set]) => (
                <label key={name} className="flex flex-col gap-1 text-xs text-ink-3">{name}
                  <select value={value} onChange={(e) => set(Number(e.target.value))} className={FIELD}>
                    {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <p className="text-xs text-ink-3">{x("Si el mes no tiene ese día, se usa el último.")}</p>
            {!twiceOk && <p role="alert" className="text-sm text-over-text">{x("Elige dos días distintos; el primero, como mucho el 27")}</p>}
          </>
        ) : byWeekday(freq) ? (
          <div className="grid grid-cols-7 gap-1.5" role="group" aria-label={x("Día de la semana")}>
            {WEEKDAYS.map((w, i) => <button key={w} type="button" aria-pressed={day === i + 1} onClick={() => setDay(i + 1)} className={`min-h-11 rounded-card border font-mono text-sm ${day === i + 1 ? "border-accent bg-accent text-on-accent" : "border-border text-ink-2"}`}>{x(w)}</button>)}
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1.5" role="group" aria-label={x("Día del pago")}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <button key={d} type="button" aria-pressed={day === d} onClick={() => setDay(d)} className={`min-h-11 rounded-card border font-mono text-sm ${day === d ? "border-accent bg-accent text-on-accent" : "border-border text-ink-2"}`}>{d}</button>)}
          </div>
        )}
        <p className="text-sm text-ink-2" aria-live="polite">{x("Próximo pago")}: <strong className="text-ink first-letter:uppercase">{nextLabel}</strong></p>
      </div>

      {passed.length > 0 && (
        <fieldset className="flex flex-col rounded-card border border-border bg-surface px-4 py-2">
          <legend className="sr-only">{x("Días de este mes que ya han pasado")}</legend>
          <p aria-hidden className="pt-1 text-sm font-medium">{x("Este mes ya habría tocado:")} {passed.map((d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(x.locale, { day: "numeric", month: "short", timeZone: "UTC" })).join(", ")}</p>
          {([["none", x("Empezar el mes que viene o en el próximo pago")], ["pending", x("Cuentan: están pendientes")], ["paid", x("Cuentan: ya están pagados")]] as const).map(([value, text]) => (
            <label key={value} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="radio" name="past" checked={past === value} onChange={() => setPast(value)} className="size-5 accent-[var(--accent)]" />{text}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="flex flex-col rounded-card border border-border bg-surface px-4 py-2">
        <legend className="sr-only">{x("Al llegar el día")}</legend>
        <p aria-hidden className="pt-1 text-sm font-medium">{x("Al llegar el día")}</p>
        {([[false, x("Esperar a que lo marque yo")], [true, x("Marcarlo pagado solo el día que toca")]] as const).map(([value, text]) => (
          <label key={String(value)} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="radio" name="autoPay" checked={autoPay === value} onChange={() => setAutoPay(value)} className="size-5 accent-[var(--accent)]" />{text}
          </label>
        ))}
      </fieldset>

      {accounts.length > 1 && (
        <label className="flex min-h-14 items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 text-sm font-medium">{x("Cuenta")}
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="min-h-11 max-w-[60%] rounded-card border border-border bg-surface-2 px-3 text-ink">
            <option value="">{x("Sin cuenta")}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <div className="flex flex-col gap-2 rounded-card border border-border bg-surface px-4 py-2">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span id="remind-label" className="text-sm font-medium">{x("Avisarme antes")}</span>
          <button type="button" role="switch" aria-checked={remindOn} aria-labelledby="remind-label" disabled={!notify.on} onClick={() => setRemind(remindOn ? 0 : notify.days)}
            className="grid min-h-11 min-w-12 shrink-0 place-items-center disabled:opacity-50">
            <span aria-hidden className={`block h-7 w-12 rounded-full p-0.5 ${remindOn ? "bg-accent" : "bg-track"}`}><span className={`block size-6 rounded-full bg-bg transition-transform ${remindOn ? "translate-x-5" : ""}`} /></span>
          </button>
        </div>
        {remindOn && (
          <select value={remindDays} onChange={(e) => setRemind(Number(e.target.value))} aria-label={x("Días de antelación")} className={FIELD}>
            <option value={1}>{x("1 día antes")}</option><option value={3}>{x("3 días antes")}</option><option value={7}>{x("7 días antes")}</option>
          </select>
        )}
        <p className="pb-1 text-xs text-ink-3">{notify.on ? x("Solo para este gasto fijo.") : x("Los avisos de gastos fijos están desactivados.")} <Link href="/ajustes#notificaciones" className="underline">{x("Ajustes → Notificaciones")}</Link></p>
      </div>

      {pending && <p role="status" className="text-sm text-ink-2">✓ {x("Gasto fijo guardado.")}</p>}
      {initial && (
        <div className="rounded-card border border-over p-4">
          {!confirmDel ? (
            <button type="button" onClick={() => setConfirmDel(true)} className="min-h-12 w-full rounded-full border border-over font-semibold text-over-text">{x("Borrar gasto fijo")}</button>
          ) : (
            <div role="alertdialog" aria-label={x("¿Borrar este gasto fijo?")} className="flex flex-col gap-3">
              <p className="text-sm text-ink-2">{x("¿Borrar este gasto fijo?")} {x("Dejará de salir en el calendario, también lo que esté pendiente. Los gastos ya apuntados se conservan.")}</p>
              {delError && <p role="alert" className="text-sm text-over-text">{delError}</p>}
              <div className="flex gap-2">
                <button type="button" disabled={deleting} onClick={() => setConfirmDel(false)} className="min-h-12 flex-1 rounded-full border border-border font-semibold">{x("Cancelar")}</button>
                <button type="button" disabled={deleting} onClick={() => remove(initial.id)} className="min-h-12 flex-1 rounded-full bg-over font-semibold text-on-accent disabled:opacity-60">{deleting ? x("Borrando…") : x("Borrar")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {state.error && !pending && <p role="alert" className="text-sm text-over-text">{state.error}</p>}
      <button type="submit" disabled={!valid || pending || !!state.ok} className="min-h-14 rounded-full bg-accent px-6 text-base font-semibold text-on-accent disabled:cursor-not-allowed disabled:opacity-50">{initial ? x("Guardar cambios") : x("Guardar gasto fijo")}</button>
    </form>
  );
}
