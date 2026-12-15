"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SheetShell } from "@/components/ui/SheetShell";
import { inputClass } from "@/components/ui/input-class";
import { useTx } from "@/i18n/tx-client";
import { halfOf } from "@/lib/loans";
import { currencySymbol, formatMoney, parseToCents } from "@/lib/money";
import { repayLoan } from "@/server/actions/loans";

export type RepayAccount = { id: string; name: string; currency: string };

const amountText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Hoja para apuntar una devolución: cuánto (con atajos), fecha, cuenta opcional y nota. */
export function RepaySheet({ loanId, title, lent, remainingCents, currency, accounts, onClose }: { loanId: string; title: string; lent: boolean; remainingCents: number; currency: string; accounts: RepayAccount[]; onClose: () => void }) {
  const x = useTx();
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cents = parseToCents(amount) ?? 0;
  const over = cents > remainingCents;
  const chip = "min-h-11 rounded-full border border-border px-4 text-sm font-semibold";

  const save = () => start(async () => {
    setError(null);
    const r = await repayLoan({ loanId, amountCents: cents, paidOn: date, accountId: accountId || null, note: note.trim() || null }).catch(() => ({ ok: false, error: undefined }));
    if (!r.ok) { setError(r.error ?? x("No se ha podido completar.")); return; }
    router.refresh();
    onClose();
  });

  return (
    <SheetShell onClose={onClose} label={title}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (cents > 0 && !over && date) save(); }}>
        <div>
          <h2 className="text-xl font-bold">{title}</h2>
          <p className="text-sm text-ink-3">{x("Faltan")} <span className="money font-mono">{formatMoney(remainingCents, currency, x.locale)}</span></p>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">{x("¿Cuánto?")} ({currencySymbol(currency, x.locale)})
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" autoComplete="off" className={`${inputClass} font-mono text-xl`} />
        </label>
        <div className="-mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => setAmount(amountText(remainingCents))} className={chip}>{x("Todo lo que falta")}</button>
          <button type="button" onClick={() => setAmount(amountText(halfOf(remainingCents)))} className={chip}>{x("La mitad")}</button>
        </div>
        {over && <p role="alert" className="text-sm text-over-text">{x("Lo devuelto supera lo prestado")}</p>}
        <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Fecha")}
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </label>
        {accounts.length > 0 && (
          <label className="flex flex-col gap-1 text-sm text-ink-3">{lent ? x("Cuenta donde entra el dinero (opcional)") : x("Cuenta de donde sale el dinero (opcional)")}
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
              <option value="">{x("Sin cuenta")}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.currency !== currency ? ` · ${a.currency}` : ""}</option>)}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Nota (opcional)")}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} className={inputClass} />
        </label>
        {error && <p role="alert" className="text-sm text-over-text">{error}</p>}
        <button type="submit" disabled={pending || cents <= 0 || over || !date} className="min-h-14 rounded-full bg-accent px-6 text-base font-semibold text-on-accent disabled:opacity-50">{pending ? x("Un momento…") : x("Guardar devolución")}</button>
      </form>
    </SheetShell>
  );
}
