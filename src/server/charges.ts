import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { occurrenceNumber, rotationPayer, type Frequency, type UpcomingCharge } from "@/lib/calendar";
import { CHARGE_COLUMNS, monthCharges, type Charge, type ChargeRowData, type ChargeRule } from "@/lib/charges";
import { addMonths } from "@/lib/money";

/** Cargos previstos de un mes en un espacio, con su estado. Todo por RLS. */
export async function loadMonthCharges(supabase: SupabaseClient, spaceId: string, month: string, todayIso: string): Promise<Charge[]> {
  const [{ data: rows }, { data: recurring }, { data: skips }] = await Promise.all([
    supabase.from("planned_charges").select(CHARGE_COLUMNS).eq("space_id", spaceId).gte("due_on", month).lt("due_on", addMonths(month, 1)).limit(2000),
    supabase.from("recurring_expenses").select("id, description, amount_cents, frequency, day, day2, next_run, category_id, payer_member_id, rotation, rotation_pos").eq("space_id", spaceId).eq("active", true),
    supabase.from("recurring_skips").select("recurring_id, skip_on"),
  ]);
  const rules: ChargeRule[] = (recurring ?? []).map((r) => {
    const rule = { id: r.id as string, description: r.description as string, amountCents: r.amount_cents as number, frequency: r.frequency as Frequency, day: r.day as number, day2: r.day2 as number | null, nextRun: r.next_run as string };
    return { ...rule, categoryId: r.category_id as string | null, payerId: (date: string) => rotationPayer((r.rotation as string[] | null) ?? [], r.rotation_pos as number, occurrenceNumber(rule, date)) ?? (r.payer_member_id as string | null) };
  });
  const skipped = new Set((skips ?? []).map((s) => `${s.recurring_id}|${s.skip_on}`));
  return monthCharges((rows ?? []) as unknown as ChargeRowData[], rules, skipped, month, todayIso);
}

/**
 * Para las listas de «próximos pagos» (todos los espacios que se ven, o uno): qué fechas de gastos fijos ya tienen fila
 * y qué cargos guardados faltan por pagar.
 */
export async function loadUpcomingStored(supabase: SupabaseClient, fromIso: string, toIso: string, spaceId?: string) {
  const q = supabase.from("planned_charges").select("id, space_id, recurring_id, due_on, description, amount_cents, skipped, expense_id").gte("due_on", fromIso).lte("due_on", toIso).limit(2000);
  const { data } = await (spaceId ? q.eq("space_id", spaceId) : q);
  const taken = new Set<string>();
  const pending: UpcomingCharge[] = [];
  for (const c of data ?? []) {
    if (c.recurring_id) taken.add(`${c.recurring_id}|${c.due_on}`);
    if (c.expense_id || c.skipped) continue;
    pending.push({ date: c.due_on, label: c.description, cents: c.amount_cents, spaceId: c.space_id, ...(c.recurring_id ? { kind: "fijo" as const, id: c.recurring_id } : { kind: "previsto" as const, id: c.id }) });
  }
  return { taken, pending };
}

/** Lo pendiente de pagar de cada fondo (por la categoría del cargo); sin categoría, por separado. */
export function pendingByFund(charges: readonly Charge[], catToFund: ReadonlyMap<string, string>) {
  const byFund: Record<string, number> = {};
  let fixed = 0, other = 0;
  for (const c of charges) {
    if (c.status !== "pending") continue;
    const fund = c.categoryId ? catToFund.get(c.categoryId) : undefined;
    if (fund) byFund[fund] = (byFund[fund] ?? 0) + c.cents;
    else if (c.recurringId) fixed += c.cents;
    else other += c.cents;
  }
  return { byFund, fixed, other };
}
