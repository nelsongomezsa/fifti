"use client";

import { useState } from "react";
import { SheetShell } from "@/components/ui/SheetShell";
import { inputClass } from "@/components/ui/input-class";
import { useTx } from "@/i18n/tx-client";
import { currencySymbol, parseToCents } from "@/lib/money";

/** «Marcar pagado»: el importe, por si cambió, y el día en que se pagó. */
export function PaySheet({ name, cents, currency, onPay, onClose }: { name: string; cents: number; currency: string; onPay: (amountCents: number, paidOn: string) => void; onClose: () => void }) {
  const x = useTx();
  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState((cents / 100).toFixed(2).replace(".", ","));
  const [date, setDate] = useState(today);
  const value = parseToCents(amount) ?? 0;
  return (
    <SheetShell onClose={onClose} label={x("Marcar como pagado")}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (value > 0 && date) onPay(value, date); }}>
        <div>
          <h2 className="text-xl font-bold">{x("Marcar como pagado")}</h2>
          <p className="truncate text-sm text-ink-3">{name}</p>
        </div>
        <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Importe")} ({currencySymbol(currency, x.locale)})
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputClass} font-mono`} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink-3">{x("Fecha del pago")}
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </label>
        <p className="text-xs text-ink-3">{x("Se apunta como gasto con este importe y esta fecha.")}</p>
        <button type="submit" disabled={value <= 0 || !date} className="min-h-14 rounded-full bg-accent px-6 text-base font-semibold text-on-accent disabled:opacity-50">{x("Apuntar el pago")}</button>
      </form>
    </SheetShell>
  );
}
