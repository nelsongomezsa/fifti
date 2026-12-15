/** Cuánto va devuelto de un préstamo, para la barra (0-100). */
export function loanProgress(amountCents: number, remainingCents: number): { paidCents: number; percent: number } {
  const paidCents = Math.max(0, amountCents - remainingCents);
  return { paidCents, percent: amountCents > 0 ? Math.min(100, Math.floor((paidCents * 100) / amountCents)) : 0 };
}

/** Atajo «La mitad» de lo que falta: céntimos enteros, nunca cero. */
export const halfOf = (remainingCents: number) => Math.max(1, Math.round(remainingCents / 2));
