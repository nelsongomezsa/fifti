"use client";

import { useState } from "react";
import { useTx } from "@/i18n/tx-client";
import { parsePercentToBp } from "@/lib/validation/spaces";

const text = (bp: number) => (bp / 100).toFixed(2).replace(".", ",");

/**
 * Porcentaje por defecto de cada persona, con la suma a la vista: si no llega a 100 se avisa antes de guardar.
 * Quien la usa le pone una `key` con los valores guardados, para que al cambiar los miembros se vuelva a rellenar.
 */
export function DefaultShares({ members }: { members: { id: string; name: string; bp: number | null }[] }) {
  const x = useTx();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(members.map((m) => [m.id, m.bp === null ? "" : text(m.bp)])));
  const parsed = members.map((m) => ((values[m.id] ?? "").trim() === "" ? 0 : parsePercentToBp(values[m.id]!)));
  const sum = parsed.reduce<number>((a, b) => a + (b ?? 0), 0);
  const invalid = parsed.some((p) => p === null);
  return (
    <>
      {members.map((m) => (
        <label key={m.id} className="flex items-center justify-between gap-3 text-sm text-ink-2">
          {m.name}
          <span className="flex items-center gap-2">
            <input name={`bp_${m.id}`} value={values[m.id] ?? ""} onChange={(e) => setValues({ ...values, [m.id]: e.target.value })} inputMode="decimal"
              className="min-h-11 w-24 rounded-card border border-border bg-surface px-3 text-right font-mono text-ink" />
            %
          </span>
        </label>
      ))}
      {invalid ? <p role="alert" className="text-sm text-over-text">{x("Porcentaje no válido")}</p>
        : sum !== 10000 ? <p role="alert" className="text-sm text-over-text">{x("Suman {total} %: tienen que sumar 100 %.").replace("{total}", text(sum).replace(/,00$/, ""))}</p>
        : null}
    </>
  );
}
