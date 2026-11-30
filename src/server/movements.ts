import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Tx } from "@/i18n/tx";

export type Movement = {
  key: string; date: string; created: string; title: string; cents: number; currency: string;
  kind: "expense" | "share" | "income" | "contribution" | "transfer";
  href?: string; systemKey?: string | null; color?: string;
};

/**
 * Los últimos movimientos de un espacio, de los mismos tipos que enseña Movimientos: gastos, «tu parte» de grupos,
 * ingresos, aportaciones al hogar y traspasos. Todo por RLS.
 */
export async function latestMovements(supabase: SupabaseClient, x: Tx, space: { id: string; kind: string; currency: string }, accounts: { id: string; name: string; spaceId: string; currency: string }[], limit = 3): Promise<Movement[]> {
  const own = accounts.filter((a) => a.spaceId === space.id).map((a) => a.id);
  const none = Promise.resolve({ data: [] as never[] });
  const [{ data: expenses }, { data: shares }, { data: incomes }, { data: contribs }, { data: transfers }, { data: members }] = await Promise.all([
    supabase.from("expenses").select("id, description, spent_at, created_at, amount_cents, currency, categories(system_key, funds(color))").eq("space_id", space.id).order("spent_at", { ascending: false }).order("created_at", { ascending: false }).limit(limit),
    space.kind === "personal" ? supabase.from("personal_mirror").select("id, label, amount_cents, spent_at").eq("enabled", true).order("spent_at", { ascending: false }).limit(limit) : none,
    supabase.from("incomes").select("id, source, received_at, created_at, amount_cents").eq("space_id", space.id).order("received_at", { ascending: false }).limit(limit),
    space.kind === "household" ? supabase.from("contributions").select("id, member_id, paid_cents, paid_at").eq("space_id", space.id).gt("paid_cents", 0).order("paid_at", { ascending: false }).limit(limit) : none,
    own.length ? supabase.from("account_transfers").select("id, transfer_date, created_at, amount_cents, from_account, to_account").or(`from_account.in.(${own.join(",")}),to_account.in.(${own.join(",")})`).order("transfer_date", { ascending: false }).limit(limit) : none,
    space.kind === "household" ? supabase.from("space_members").select("id, display_name").eq("space_id", space.id) : none,
  ]);
  const memberNames = new Map((members ?? []).map((m: { id: string; display_name: string }) => [m.id, m.display_name]));
  const account = new Map(accounts.map((a) => [a.id, a]));
  const base = { currency: space.currency, created: "" };
  const all: Movement[] = [
    ...(expenses ?? []).map((e) => {
      const cat = e.categories as unknown as { system_key: string | null; funds: { color: string } | null } | null;
      return { key: `e${e.id}`, kind: "expense" as const, date: e.spent_at as string, created: (e.created_at as string) ?? "", title: e.description as string, cents: e.amount_cents as number, currency: e.currency as string, href: `/movimientos/${e.id}`, systemKey: cat?.system_key, color: cat?.funds?.color };
    }),
    ...(shares ?? []).map((m: { id: string; label: string; amount_cents: number; spent_at: string }) => ({ ...base, key: `m${m.id}`, kind: "share" as const, date: m.spent_at, title: `${x("Tu parte de")} ${m.label}`, cents: m.amount_cents, href: "/movimientos" })),
    ...(incomes ?? []).map((i) => ({ ...base, key: `i${i.id}`, kind: "income" as const, date: i.received_at as string, created: (i.created_at as string) ?? "", title: i.source as string, cents: i.amount_cents as number, href: "/inicio/ingresos" })),
    ...(contribs ?? []).map((c: { id: string; member_id: string; paid_cents: number; paid_at: string }) => ({ ...base, key: `c${c.id}`, kind: "contribution" as const, date: c.paid_at, title: `${x("Aportación de")} ${memberNames.get(c.member_id) ?? "—"}`, cents: c.paid_cents, href: "/movimientos" })),
    ...(transfers ?? []).map((t: { id: string; transfer_date: string; created_at: string; amount_cents: number; from_account: string; to_account: string }) => ({ ...base, key: `t${t.id}`, kind: "transfer" as const, date: t.transfer_date, created: t.created_at ?? "", title: `${account.get(t.from_account)?.name ?? "—"} → ${account.get(t.to_account)?.name ?? "—"}`, cents: t.amount_cents, currency: account.get(t.from_account)?.currency ?? space.currency, href: `/cuentas/${t.from_account}` })),
  ];
  return all.sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created)).slice(0, limit);
}
