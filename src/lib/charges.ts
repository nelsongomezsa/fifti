import { projectRecurring, type Frequency, type RecurringLite } from "@/lib/calendar";

/** Un cargo previsto: una fecha de un gasto fijo, o un gasto previsto puntual. */
export type Charge = {
  /** Id de la fila guardada; las fechas que aún vienen de un gasto fijo no tienen */
  id?: string;
  recurringId?: string;
  date: string;
  label: string;
  /** Lo previsto; si está pagado, lo que de verdad se apuntó */
  cents: number;
  categoryId: string | null;
  status: "pending" | "paid" | "skipped";
  /** Pendiente y con la fecha ya pasada */
  overdue: boolean;
  payerId: string | null;
  paidOn?: string;
};

export type ChargeRowData = {
  id: string; recurring_id: string | null; due_on: string; description: string; amount_cents: number; category_id: string | null;
  payer_member_id: string | null; skipped: boolean; expense_id: string | null;
  expenses?: { amount_base_cents: number; spent_at: string } | null;
};

export type ChargeRule = RecurringLite & { categoryId: string | null; payerId?: (date: string) => string | null };

export const CHARGE_COLUMNS = "id, recurring_id, due_on, description, amount_cents, category_id, payer_member_id, skipped, expense_id, expenses(amount_base_cents, spent_at)";

/** Los cargos de un mes: los guardados más las fechas de gastos fijos que aún están por venir, por orden. */
export function monthCharges(rows: readonly ChargeRowData[], rules: readonly ChargeRule[], skips: ReadonlySet<string>, month: string, todayIso: string): Charge[] {
  const prefix = month.slice(0, 7);
  const stored = new Set<string>();
  const out: Charge[] = [];
  for (const r of rows) {
    if (r.recurring_id) stored.add(`${r.recurring_id}|${r.due_on}`);
    if (r.due_on.slice(0, 7) !== prefix) continue;
    const skipped = r.skipped || (!!r.recurring_id && skips.has(`${r.recurring_id}|${r.due_on}`));
    const status = r.expense_id ? "paid" : skipped ? "skipped" : "pending";
    out.push({
      id: r.id, ...(r.recurring_id ? { recurringId: r.recurring_id } : {}), date: r.due_on, label: r.description,
      cents: r.expenses?.amount_base_cents ?? r.amount_cents, categoryId: r.category_id, status,
      overdue: status === "pending" && r.due_on < todayIso, payerId: r.payer_member_id,
      ...(r.expenses ? { paidOn: r.expenses.spent_at } : {}),
    });
  }
  for (const r of rules) {
    for (const date of projectRecurring(r, month)) {
      if (stored.has(`${r.id}|${date}`)) continue;
      const status = skips.has(`${r.id}|${date}`) ? "skipped" : "pending";
      out.push({ recurringId: r.id, date, label: r.description, cents: r.amountCents, categoryId: r.categoryId, status, overdue: status === "pending" && date < todayIso, payerId: r.payerId?.(date) ?? null });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
}

/** Total previsto del mes = pagado + pendiente. Lo saltado no cuenta. */
export function monthTotals(charges: readonly Pick<Charge, "cents" | "status">[]): { total: number; paid: number; pending: number } {
  let paid = 0, pending = 0;
  for (const c of charges) {
    if (c.status === "paid") paid += c.cents;
    else if (c.status === "pending") pending += c.cents;
  }
  return { total: paid + pending, paid, pending };
}

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Días de este mes, ya pasados, en los que habría tocado un gasto fijo que se crea hoy. `month` (1-12) solo para anual. */
export function pastThisMonth(freq: Frequency, day: number, todayIso: string, day2?: number, month?: number): string[] {
  const today = Date.parse(`${todayIso}T00:00:00Z`);
  const t = new Date(today);
  const y = t.getUTCFullYear(), m0 = t.getUTCMonth();
  const last = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
  const at = (d: number) => Date.UTC(y, m0, Math.min(d, last));
  let dates: number[];
  if (freq === "weekly" || freq === "biweekly") {
    const step = (freq === "weekly" ? 7 : 14) * DAY;
    const next = today + (((day - (((t.getUTCDay() + 6) % 7) + 1) + 7) % 7) * DAY);
    dates = [];
    for (let d = next - step; d >= Date.UTC(y, m0, 1); d -= step) dates.unshift(d);
  } else if (freq === "semimonthly") dates = [at(day), at(day2 ?? day)];
  else if (freq === "yearly") dates = (month ?? m0 + 1) === m0 + 1 ? [at(day)] : [];
  else dates = [at(day)];
  return dates.filter((d) => d < today).map(iso);
}

/** Primer cobro que cuenta al crear un gasto fijo trimestral o anual cuyo día de este mes ya pasó y cuenta. */
export function nextAfterPast(freq: Frequency, pastDate: string, next: string): string {
  if (freq !== "quarterly") return next;
  const d = new Date(`${pastDate}T00:00:00Z`);
  const y = d.getUTCFullYear(), m0 = d.getUTCMonth() + 3;
  return iso(Date.UTC(y, m0, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate())));
}
