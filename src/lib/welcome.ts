import type { Frequency } from "@/lib/calendar";

/** Cuentas de la bienvenida cuando ya hay gastos fijos apuntados. */
const PER_YEAR: Record<Frequency, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, quarterly: 4, yearly: 1 };

/** Lo que suman al mes, de media, unos gastos fijos de distintas frecuencias. */
export function monthlyEquivalent(items: readonly { amountCents: number; frequency: Frequency }[]): number {
  return Math.round(items.reduce((a, i) => a + i.amountCents * PER_YEAR[i.frequency], 0) / 12);
}

/**
 * Reparto propuesto: «Fijos» cubre al menos los gastos fijos y el resto de partidas se reparte lo que queda
 * en la misma proporción que la propuesta de partida. Porcentajes enteros que nunca pasan de 100.
 */
export function suggestedSplit(funds: readonly { id: string; suggested: number | null; fixed: boolean }[], fixedCents: number, incomeCents: number): Record<string, string> {
  const base = Object.fromEntries(funds.map((f) => [f.id, f.suggested === null ? "" : String(f.suggested)]));
  const target = funds.find((f) => f.fixed);
  if (!target || fixedCents <= 0 || incomeCents <= 0) return base;
  const need = Math.min(100, Math.ceil((fixedCents * 100) / incomeCents));
  if (need <= (target.suggested ?? 0)) return base;
  const others = funds.filter((f) => f !== target && f.suggested);
  const rest = others.reduce((a, f) => a + f.suggested!, 0);
  base[target.id] = String(need);
  for (const f of others) base[f.id] = String(Math.floor((f.suggested! * (100 - need)) / rest));
  return base;
}
