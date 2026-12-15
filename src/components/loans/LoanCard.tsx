"use client";

import { useState } from "react";
import { RepaySheet, type RepayAccount } from "@/components/loans/RepaySheet";
import { SwipeRow } from "@/components/ui/SwipeRow";
import { useTx } from "@/i18n/tx-client";
import { LOAN_DELETE } from "@/lib/delete-kinds";
import { loanProgress } from "@/lib/loans";
import { formatMoney } from "@/lib/money";
import { settleLoan } from "@/server/actions/loans";
import type { LoanRow } from "@/server/loans";

/** Un préstamo con todo a la vista: barra de lo devuelto, botón para devolver una parte y la lista de devoluciones. */
export function LoanCard({ loan: r, today, accounts }: { loan: LoanRow; today: string; accounts: RepayAccount[] }) {
  const x = useTx();
  const [repaying, setRepaying] = useState(false);
  const fmt = (c: number) => formatMoney(c, r.currency, x.locale);
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(x.locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const lent = r.direction === "lent";
  const open = r.mine && r.remainingCents > 0;
  const partial = lent ? x("Me han devuelto una parte") : x("Devolver una parte");
  const { paidCents, percent } = loanProgress(r.amountCents, r.remainingCents);
  const name = `${lent ? x("Le dejé a") : x("Me dejó")} ${r.personName}`;

  return (
    <li>
      <SwipeRow id={r.id} name={r.personName} kind={r.mine ? "loan" : undefined}
        confirm={r.repayments.length > 0 ? { title: x("¿Borrar este préstamo?"), description: x(LOAN_DELETE) } : undefined}
        secondary={open ? { label: partial, run: async () => setRepaying(true) } : undefined}
        extra={open ? { label: x("Pagado"), run: () => settleLoan({ loanId: r.id }) } : undefined}>
        <article aria-label={name} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-medium">{name}</p>
              <p className="text-xs text-ink-3">{day(r.loanDate)}
                {r.remindOn && r.remainingCents > 0 && r.remindOn <= today && <span className="ml-2 text-warn">{x("Toca recordarlo")}</span>}
                {!r.mine && <span className="ml-2">{x("Compartido contigo")}</span>}</p>
              {r.note && <p className="truncate text-xs text-ink-3">{r.note}</p>}
            </div>
            <span className="money shrink-0 font-mono">{r.remainingCents > 0 ? fmt(r.remainingCents) : x("Devuelto")}</span>
          </div>
          <div>
            <div role="progressbar" aria-label={x("Devuelto")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 w-full overflow-hidden rounded-full bg-track">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-1 text-xs text-ink-2">{x("Devuelto")} <span className="money font-mono">{fmt(paidCents)}</span> {x("de")} <span className="money font-mono">{fmt(r.amountCents)}</span> · {x("Faltan")} <span className="money font-mono">{fmt(r.remainingCents)}</span></p>
          </div>
          {open && <button type="button" onClick={() => setRepaying(true)} className="min-h-12 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent">{partial}</button>}
          {r.repayments.length > 0 && (
            <div className="flex flex-col gap-2 text-sm">
              <h3 className="text-ink-3">{x("Devoluciones")}</h3>
              <ul className="flex flex-col gap-2">
                {r.repayments.map((p) => (
                  <li key={p.id}>
                    <SwipeRow id={p.id} name={`${x("Devolución")} ${day(p.paidOn)}`} kind={r.mine ? "repayment" : undefined}>
                      <div className="flex min-h-11 items-center justify-between gap-3 rounded-card border border-border bg-surface-2 px-3">
                        <span className="min-w-0 truncate">{day(p.paidOn)}{p.note ? ` · ${p.note}` : ""}{p.accountId && r.mine ? ` · ${accounts.find((a) => a.id === p.accountId)?.name ?? x("Cuenta")}` : ""}</span>
                        <span className="money shrink-0 font-mono">{fmt(p.cents)}</span>
                      </div>
                    </SwipeRow>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </article>
      </SwipeRow>
      {repaying && open && <RepaySheet loanId={r.id} title={partial} lent={lent} remainingCents={r.remainingCents} currency={r.currency} accounts={accounts} onClose={() => setRepaying(false)} />}
    </li>
  );
}
