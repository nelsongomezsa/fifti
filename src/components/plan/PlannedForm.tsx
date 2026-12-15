"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useState } from "react";
import { inputClass } from "@/components/ui/input-class";
import { useTx } from "@/i18n/tx-client";
import { currencySymbol, parseToCents } from "@/lib/money";
import { suggestCategory } from "@/lib/nl/parse";
import { matchRule, type CategoryRule } from "@/lib/rules/match";
import { savePlanned } from "@/server/actions/charges";

type Initial = { id: string; description: string; cents: number; date: string; category: string; account: string };

/** Gasto previsto: importe, concepto, fecha, cuenta y categoría. No se repite ni cuenta como gastado hasta marcarlo pagado. */
export function PlannedForm({ spaceId, currency, categories, rules, accounts, initial }: { spaceId: string; currency: string; categories: { id: string; name: string }[]; rules: CategoryRule[]; accounts: { id: string; name: string; isDefault: boolean }[]; initial?: Initial }) {
  const x = useTx();
  const router = useRouter();
  const [amount, setAmount] = useState(initial ? (initial.cents / 100).toFixed(2).replace(".", ",") : "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [date, setDate] = useState(initial?.date ?? new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState(initial?.category ?? "");
  const [touched, setTouched] = useState(!!initial);
  const [accountId, setAccountId] = useState(() => initial?.account ?? accounts.find((a) => a.isDefault)?.id ?? "");
  const [state, formAction, pending] = useActionState(savePlanned, {});
  const valid = (parseToCents(amount) ?? 0) > 0 && description.trim().length > 0 && !!date;

  const onDescription = (text: string) => {
    setDescription(text);
    if (touched) return;
    const byRule = matchRule(rules, text)?.categoryId ?? null;
    setCategory((byRule && categories.some((c) => c.id === byRule) ? byRule : suggestCategory(text, categories)) ?? "");
  };

  useEffect(() => { if (state.ok) router.replace(`/calendario?mes=${date.slice(0, 7)}-01`); }, [state.ok, router, date]);

  const submit = () => {
    const fd = new FormData();
    if (initial) fd.set("id", initial.id);
    fd.set("spaceId", spaceId); fd.set("amount", amount); fd.set("description", description.trim()); fd.set("dueOn", date);
    fd.set("categoryId", category); fd.set("accountId", accountId);
    startTransition(() => formAction(fd));
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (valid) submit(); }}>
      <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Importe")} ({currencySymbol(currency, x.locale)})
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" autoFocus className={`${inputClass} font-mono`} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Concepto")}
        <input value={description} onChange={(e) => onDescription(e.target.value)} maxLength={120} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Fecha")}
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
      </label>
      {accounts.length > 0 && (
        <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Cuenta")}
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
            <option value="">{x("Sin cuenta")}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Categoría")}
        <select value={category} onChange={(e) => { setCategory(e.target.value); setTouched(true); }} className={inputClass}>
          <option value="">{x("Sin categoría")}</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <p className="text-xs text-ink-3">{x("Cuenta como pendiente hasta que lo marques pagado.")}</p>
      {state.error && !pending && <p role="alert" className="text-sm text-over-text">{state.error}</p>}
      <button type="submit" disabled={!valid || pending || !!state.ok} className="min-h-14 rounded-full bg-accent px-6 text-base font-semibold text-on-accent disabled:cursor-not-allowed disabled:opacity-50">{initial ? x("Guardar cambios") : x("Guardar gasto previsto")}</button>
    </form>
  );
}
