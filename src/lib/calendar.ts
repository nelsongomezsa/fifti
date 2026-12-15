export type Frequency = "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "yearly";
export type RecurringLite = { id: string; description: string; amountCents: number; frequency: Frequency; day: number; day2?: number | null; nextRun: string };

/** Las dos fechas de «dos veces al mes»; un día que el mes no tiene pasa a su último día. */
const twice = (y: number, m0: number, day: number, day2: number) => [day, day2].map((d) => Date.UTC(y, m0, Math.min(d, dim(y, m0))));

// Todo son fechas de calendario en UTC: los cambios de hora no mueven ningún cobro
const STEP_DAYS: Partial<Record<Frequency, number>> = { weekly: 7, biweekly: 14 };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dim = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** Fechas (ISO) en las que cae un gasto fijo dentro del mes `monthIso` (YYYY-MM-01), a partir de su próximo cobro. */
export function projectRecurring(r: RecurringLite, monthIso: string): string[] {
  const [y, m] = monthIso.split("-").map(Number) as [number, number];
  const start = Date.UTC(y, m - 1, 1), end = Date.UTC(y, m - 1, dim(y, m - 1));
  const next = Date.parse(`${r.nextRun}T00:00:00Z`);
  const out: string[] = [];
  const every = STEP_DAYS[r.frequency];
  if (every) {
    const step = every * 86400000;
    let t = next;
    if (t > end) return [];
    if (t < start) t += Math.ceil((start - t) / step) * step;
    for (; t <= end; t += step) out.push(iso(new Date(t)));
  } else if (r.frequency === "semimonthly") {
    for (const date of twice(y, m - 1, r.day, r.day2 ?? r.day)) if (date >= next) out.push(iso(new Date(date)));
  } else if (r.frequency === "quarterly") {
    const n = new Date(next);
    const diff = (y - n.getUTCFullYear()) * 12 + (m - 1 - n.getUTCMonth());
    if (diff < 0 || diff % 3 !== 0) return [];
    const date = Date.UTC(y, m - 1, Math.min(r.day, dim(y, m - 1)));
    if (date >= next) out.push(iso(new Date(date)));
  } else if (r.frequency === "monthly") {
    if (next > end) return [];
    out.push(iso(new Date(Date.UTC(y, m - 1, Math.min(r.day, dim(y, m - 1))))));
    if (Date.UTC(y, m - 1, Math.min(r.day, dim(y, m - 1))) < next) return [];
  } else {
    const n = new Date(next);
    if (n.getUTCMonth() === m - 1 && n.getUTCFullYear() <= y) out.push(iso(new Date(Date.UTC(y, m - 1, Math.min(n.getUTCDate(), dim(y, m - 1))))));
  }
  return out;
}

/** Nº de cobro (0 = el próximo) al que corresponde una fecha proyectada; sirve para saber a quién le toca en un gasto fijo con turnos. */
export function occurrenceNumber(r: Pick<RecurringLite, "frequency" | "nextRun" | "day" | "day2"> | Pick<RecurringLite, "frequency" | "nextRun">, dateIso: string): number {
  const a = new Date(`${r.nextRun}T00:00:00Z`), b = new Date(`${dateIso}T00:00:00Z`);
  if (r.frequency === "semimonthly") {
    const { day = 1, day2 = 15 } = r as { day?: number; day2?: number | null };
    // Dos por mes: se cuenta cuál de los dos es cada fecha
    const index = (d: Date) => (d.getUTCFullYear() * 12 + d.getUTCMonth()) * 2 + (d.getTime() >= twice(d.getUTCFullYear(), d.getUTCMonth(), day, day2 ?? 15)[1]! ? 1 : 0);
    return Math.max(0, index(b) - index(a));
  }
  const every = STEP_DAYS[r.frequency];
  if (every) return Math.max(0, Math.round((b.getTime() - a.getTime()) / (every * 86400000)));
  if (r.frequency === "monthly") return Math.max(0, (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth());
  if (r.frequency === "quarterly") return Math.max(0, Math.round(((b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth()) / 3));
  return Math.max(0, b.getUTCFullYear() - a.getUTCFullYear());
}
/** Quién paga el cobro nº `n` con turnos: la rotación gira desde la posición guardada. */
export const rotationPayer = (rotation: string[], pos: number, n: number): string | null => (rotation.length > 1 ? rotation[(pos + n) % rotation.length]! : null);

export type UpcomingCharge = { date: string; label: string; cents: number; spaceId: string; kind: "fijo" | "meta" | "previsto"; id?: string };

const addDaysIso = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Próximos cobros: todos los de gastos fijos (y pagos de metas) que caen entre hoy y hoy + `days`, por orden de fecha.
 * `skips`: fechas de gastos fijos que no salen (saltadas o ya guardadas); `extra`: cargos guardados que faltan por pagar.
 */
export function upcomingCharges(recurring: (RecurringLite & { spaceId: string })[], milestones: { date: string; label: string; cents: number; spaceId: string }[], todayIso: string, days = 30, skips: ReadonlySet<string> = new Set(), extra: UpcomingCharge[] = []): UpcomingCharge[] {
  const end = addDaysIso(todayIso, days);
  const out: UpcomingCharge[] = [];
  const first = `${todayIso.slice(0, 7)}-01`;
  const months: string[] = [];
  for (let m = first; m <= end; ) { months.push(m); const d = new Date(`${m}T00:00:00Z`); m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10); }
  for (const r of recurring) {
    for (const m of months) for (const date of projectRecurring(r, m)) if (date >= todayIso && date <= end && !skips.has(`${r.id}|${date}`)) out.push({ date, label: r.description, cents: r.amountCents, spaceId: r.spaceId, kind: "fijo", id: r.id });
  }
  for (const m of milestones) if (m.date >= todayIso && m.date <= end) out.push({ ...m, kind: "meta" });
  for (const c of extra) if (c.date >= todayIso && c.date <= end) out.push(c);
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
}

export type NewFrequency = Frequency;

/** Próximo cobro de un gasto fijo que se está creando: `day` es el día del mes (o 1-7 si es semanal o cada dos semanas: lunes = 1); `month` (1-12) solo para anual. */
export function nextOccurrence(freq: NewFrequency, day: number, todayIso: string, month?: number, day2?: number): string {
  const t = new Date(`${todayIso}T00:00:00Z`);
  const y = t.getUTCFullYear(), m0 = t.getUTCMonth();
  if (freq === "semimonthly") {
    const upcoming = [...twice(y, m0, day, day2 ?? day), ...twice(y, m0 + 1, day, day2 ?? day)].find((d) => d >= t.getTime())!;
    return iso(new Date(upcoming));
  }
  if (freq === "weekly" || freq === "biweekly") {
    const isoDow = ((t.getUTCDay() + 6) % 7) + 1;
    const add = (day - isoDow + 7) % 7;
    return iso(new Date(t.getTime() + add * 86400000));
  }
  const clamp = (yy: number, mm: number) => Date.UTC(yy, mm, Math.min(day, dim(yy, mm)));
  if (freq === "yearly") {
    const mm = (month ?? m0 + 1) - 1;
    const thisYear = clamp(y, mm);
    return iso(new Date(thisYear >= t.getTime() ? thisYear : clamp(y + 1, mm)));
  }
  const thisMonth = clamp(y, m0);
  return iso(new Date(thisMonth >= t.getTime() ? thisMonth : clamp(y, m0 + 1)));
}
