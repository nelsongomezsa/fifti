import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addMonths, monthStart, plannedFor, sumByFund } from "@/lib/money";
import { monthIncome, pendingPaydays } from "@/lib/paydays";
import { sumIn } from "@/server/fx";
import { loadMonthCharges, pendingByFund } from "@/server/charges";
import { loadIncomeRules } from "@/server/income-rules";

export type PlanData = {
  month: string;
  plan: { id: string; status: "draft" | "active" | "closed"; notes: string | null } | null;
  members: { id: string; user_id: string | null; display_name: string; role: string }[];
  funds: { id: string; name: string; kind: string; color: string; rollover: boolean; system_key: string | null; linked_space_id?: string | null }[];
  expected: Record<string, number>; // memberId -> previsto
  actual: Record<string, number>; // memberId -> ingresos reales del mes
  allocations: Record<string, { mode: "percent" | "amount"; value: number; planned: number; carry: number }>;
  spentByFund: Record<string, number>;
  uncategorized: number;
  totalSpent: number;
  /** Hay un plan con al menos un fondo asignado. Sin plan no se muestran porcentajes ni rojos. */
  configured: boolean;
  /** Mes del que se ha copiado el reparto y que nadie ha cambiado todavía (para el aviso) */
  copiedFrom: string | null;
  /** Hay un plan de un mes anterior: sin él, y solo entonces, se enseña «Configura tu plan» */
  hasPrevious: boolean;
  /** Cargos «Pendiente» del mes en curso (fijos y previstos): no son gasto todavía, pero restan en la previsión */
  pending: { byFund: Record<string, number>; fixed: number; other: number; total: number };
  /** Ingreso del mes con el que se reparte y se prevé: incluye los cobros repetidos que aún faltan */
  income: number;
  /** Cobros del mes de los ingresos que se repiten (hechos y por llegar), en la moneda en que se cobran si es una sola */
  paydays: { count: number; cents: number; currency: string; approximate: boolean } | null;
};

type IncomeRow = { member_id: string; expected_cents: number };
type AllocationRow = { fund_id: string; mode: "percent" | "amount"; value: number; planned_cents: number; carry_cents: number };
type PlanRow = {
  id: string; month: string; status: "draft" | "active" | "closed"; notes: string | null; filled_at: string | null; copied_from: string | null;
  plan_incomes: IncomeRow[] | null; plan_allocations: AllocationRow[] | null;
};

const PLAN_COLUMNS = "id, month, status, notes, filled_at, copied_from, plan_incomes(member_id, expected_cents), plan_allocations(fund_id, mode, value, planned_cents, carry_cents)";
/** Un plan cuenta como tal si reparte algo: la fila que solo lleva el sobrante del mes anterior, no. */
const hasSplit = (rows: AllocationRow[] | null | undefined) => !!rows?.some((a) => a.value > 0 || a.planned_cents > 0);

/** El último plan con reparto anterior a ese mes. */
async function previousPlan(supabase: SupabaseClient, spaceId: string, month: string): Promise<PlanRow | null> {
  const { data } = await supabase.from("monthly_plans").select(PLAN_COLUMNS).eq("space_id", spaceId).lt("month", month).order("month", { ascending: false }).limit(24);
  return ((data ?? []) as unknown as PlanRow[]).find((p) => hasSplit(p.plan_allocations)) ?? null;
}

/**
 * Datos del plan de un mes: previsto, ingresos reales y gasto por fondo. Todo por RLS.
 * Un mes sin reparto propio usa el último plan anterior; si es el mes en curso, además lo guarda (una sola vez).
 */
export async function loadPlan(supabase: SupabaseClient, spaceId: string, month: string, extraByFund: Record<string, number> = {}, opts: { uncategorizedToDaily?: boolean } = {}): Promise<PlanData> {
  const next = addMonths(month, 1);
  const chargesP = month === monthStart(new Date()) ? loadMonthCharges(supabase, spaceId, month, new Date().toISOString().slice(0, 10)) : Promise.resolve([]);
  const [{ data: planData }, { data: members }, { data: funds }, { data: cats }, { data: incomes }, { data: expenses }] = await Promise.all([
    supabase.from("monthly_plans").select(PLAN_COLUMNS).eq("space_id", spaceId).eq("month", month).maybeSingle(),
    supabase.from("space_members").select("id, user_id, display_name, role").eq("space_id", spaceId).order("joined_at"),
    supabase.from("funds").select("id, name, kind, color, rollover, system_key, linked_space_id").eq("space_id", spaceId).order("position"),
    supabase.from("categories").select("id, fund_id").eq("space_id", spaceId),
    supabase.from("incomes").select("member_id, amount_cents, currency, original_amount_cents, original_currency, rule_id").eq("space_id", spaceId).gte("received_at", month).lt("received_at", next),
    supabase.from("expenses").select("category_id, amount_base_cents").eq("space_id", spaceId).gte("spent_at", month).lt("spent_at", next).limit(5000),
  ]);
  // Ingresos previstos y asignaciones llegan en la misma consulta del plan (antes eran dos rondas más)
  const plan = planData as unknown as PlanRow | null;
  let pi = plan?.plan_incomes ?? [];
  let pa = plan?.plan_allocations ?? [];
  const previous = hasSplit(pa) ? null : await previousPlan(supabase, spaceId, month);
  // Se continúa el plan si el mes no tiene reparto propio, ni está cerrado, ni se vació a propósito
  const continues = !!previous && plan?.status !== "closed" && !plan?.filled_at;
  if (continues) {
    const carry = new Map(pa.map((a) => [a.fund_id, a.carry_cents]));
    const copied = (previous.plan_allocations ?? []).filter((a) => a.value > 0 || a.planned_cents > 0);
    const ids = new Set(copied.map((a) => a.fund_id));
    pa = [...copied.map((a) => ({ ...a, carry_cents: carry.get(a.fund_id) ?? 0 })), ...pa.filter((a) => !ids.has(a.fund_id))];
    pi = previous.plan_incomes ?? [];
  }

  const catToFund = new Map((cats ?? []).map((c) => [c.id, c.fund_id as string]));
  const sums = sumByFund((expenses ?? []).map((e) => ({ categoryId: e.category_id as string | null, cents: e.amount_base_cents as number })), catToFund);
  const spentByFund: Record<string, number> = {};
  let totalSpent = 0;
  for (const [k, v] of sums) { totalSpent += v; if (k) spentByFund[k] = v; }
  // En la burbuja personal, lo que no tiene categoría cuenta en el fondo "Día a día"
  const daily = opts.uncategorizedToDaily ? (funds ?? []).find((f) => f.system_key === "fund.daily") : undefined;
  if (daily && (sums.get(null) ?? 0) > 0) { spentByFund[daily.id] = (spentByFund[daily.id] ?? 0) + sums.get(null)!; sums.delete(null); }
  for (const [k, v] of Object.entries(extraByFund)) { spentByFund[k] = (spentByFund[k] ?? 0) + v; totalSpent += v; }

  const waiting = pendingByFund(await chargesP, catToFund);
  if (daily && waiting.other > 0) { waiting.byFund[daily.id] = (waiting.byFund[daily.id] ?? 0) + waiting.other; waiting.other = 0; }
  const pendingCharges = { ...waiting, total: Object.values(waiting.byFund).reduce((a, b) => a + b, waiting.fixed + waiting.other) };

  const actual: Record<string, number> = {};
  for (const i of incomes ?? []) actual[i.member_id] = (actual[i.member_id] ?? 0) + i.amount_cents;
  const expected: Record<string, number> = Object.fromEntries(pi.map((r) => [r.member_id, r.expected_cents]));
  const { pending, repeating, paydays } = await loadPaydays(supabase, spaceId, month, incomes ?? []);
  // Quien tiene cobros que se repiten prevé los de ESE mes (2 o 3 si es cada dos semanas), no la cifra del mes anterior
  const fromPaydays: IncomeRow[] = plan?.status === "closed" ? [] : [...repeating].map((id) => ({ member_id: id, expected_cents: (actual[id] ?? 0) + (pending[id] ?? 0) }));
  for (const r of fromPaydays) expected[r.member_id] = r.expected_cents;
  const income = monthIncome((members ?? []).map((m) => m.id), actual, expected, pending, repeating);

  let planId = plan?.id ?? null;
  // El mes en curso se guarda; los demás solo se enseñan. La función no duplica aunque se llame varias veces
  if (continues && month === monthStart(new Date())) {
    const { data: saved } = await supabase.rpc("continue_plan", { p_space: spaceId, p_month: month, p_incomes: fromPaydays });
    planId = (saved as string | null) ?? planId;
  }
  const allocations: PlanData["allocations"] = Object.fromEntries(pa.map((a) => [a.fund_id, { mode: a.mode, value: a.value, planned: a.planned_cents, carry: a.carry_cents }]));
  // Con cobros que se repiten, las partidas por % salen de lo que de verdad entra este mes. Un mes cerrado no se recalcula.
  if (repeating.size > 0 && (plan || continues) && plan?.status !== "closed") {
    for (const p of plannedFor(income, pa.map((a) => ({ fundId: a.fund_id, mode: a.mode, value: a.value })))) {
      if (allocations[p.fundId]!.mode === "percent") allocations[p.fundId]!.planned = p.plannedCents;
    }
  }
  return {
    month, plan: planId ? { id: planId, status: plan?.status ?? "active", notes: plan?.notes ?? previous?.notes ?? null } : null,
    members: members ?? [], funds: funds ?? [],
    expected, actual, allocations, pending: pendingCharges,
    spentByFund, uncategorized: sums.get(null) ?? 0, totalSpent, configured: hasSplit(pa), income, paydays,
    copiedFrom: continues ? previous.month : plan?.copied_from ?? null, hasPrevious: !!previous || hasSplit(pa),
  };
}

type MonthIncomeRow = { member_id: string; amount_cents: number; currency: string; original_amount_cents: number | null; original_currency: string | null; rule_id: string | null };

/** Reglas del espacio, lo que falta por cobrar este mes (en la moneda del espacio) y el recuento de cobros. */
async function loadPaydays(supabase: SupabaseClient, spaceId: string, month: string, incomes: MonthIncomeRow[]) {
  const { rules, skips } = await loadIncomeRules(supabase, spaceId);
  const logged = incomes.filter((i) => i.rule_id);
  const due = rules.flatMap((rule) => pendingPaydays(rule, month, skips).map(() => rule));
  const repeating = new Set<string>([...logged.map((i) => i.member_id), ...due.map((r) => r.memberId)]);
  const pending: Record<string, number> = {};
  if (repeating.size === 0) return { pending, repeating, paydays: null };

  const base = logged[0]?.currency ?? ((await supabase.from("spaces").select("base_currency").eq("id", spaceId).maybeSingle()).data?.base_currency as string);
  let approximate = false;
  for (const member of new Set(due.map((r) => r.memberId))) {
    const sum = await sumIn(base, due.filter((r) => r.memberId === member).map((r) => ({ cents: r.amountCents, currency: r.currency })));
    pending[member] = sum.total;
    approximate ||= sum.approximate || sum.missing;
  }
  // Si todo se cobra en la misma moneda, el total se dice en esa; si no, en la del espacio
  const paid = [
    ...logged.map((i) => ({ cents: i.original_amount_cents ?? i.amount_cents, currency: i.original_currency ?? i.currency, base: i.amount_cents })),
    ...due.map((r) => ({ cents: r.amountCents, currency: r.currency, base: null })),
  ];
  const single = new Set(paid.map((p) => p.currency)).size === 1;
  const cents = single ? paid.reduce((a, p) => a + p.cents, 0)
    : logged.reduce((a, i) => a + i.amount_cents, 0) + Object.values(pending).reduce((a, b) => a + b, 0);
  return { pending, repeating, paydays: { count: paid.length, cents, currency: single ? paid[0]!.currency : base, approximate: !single && approximate } };
}

/** "Tu parte" de gastos de grupo reflejada en el plan personal de este mes, por fondo (solo el propio usuario la ve). */
export async function loadMirrorByFund(supabase: SupabaseClient, month: string): Promise<Record<string, number>> {
  const { data } = await supabase.from("personal_mirror").select("fund_id, amount_cents").eq("enabled", true).gte("spent_at", month).lt("spent_at", addMonths(month, 1)).limit(5000);
  const out: Record<string, number> = {};
  for (const r of data ?? []) out[r.fund_id] = (out[r.fund_id] ?? 0) + r.amount_cents;
  return out;
}
