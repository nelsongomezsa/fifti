import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PlannedForm } from "@/components/plan/PlannedForm";
import { getTx } from "@/i18n/tx";
import { displayName } from "@/lib/system-names";
import { createClient } from "@/lib/supabase/server";
import { loadAccounts } from "@/server/accounts";
import { getActiveSpace, listMySpaces, requireUser } from "@/server/spaces";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTx())("Nuevo gasto previsto") });

export default async function PlannedPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const x = await getTx();
  const user = await requireUser();
  const active = await getActiveSpace(await listMySpaces());
  if (!active) return null;
  const { id } = await searchParams;
  const supabase = await createClient();
  const editing = id && /^[0-9a-f-]{36}$/i.test(id)
    ? (await supabase.from("planned_charges").select("id, description, amount_cents, due_on, category_id, account_id").eq("id", id).eq("space_id", active.id).is("recurring_id", null).is("expense_id", null).maybeSingle()).data
    : null;
  if (id && !editing) notFound();
  const [{ data: cats }, { data: rules }, accounts] = await Promise.all([
    supabase.from("categories").select("id, name, system_key").eq("space_id", active.id).eq("hidden", false).order("name"),
    supabase.from("category_rules").select("id, match_text, match_type, category_id, priority").eq("space_id", active.id),
    loadAccounts(supabase, user.id),
  ]);
  return (
    <section className="flex flex-col gap-5 pt-2">
      <Link href="/calendario" className="flex min-h-11 items-center self-start text-sm text-ink-2">‹ {x("Calendario")}</Link>
      <h1 className="text-2xl font-bold">{editing ? x("Editar gasto previsto") : x("Nuevo gasto previsto")}</h1>
      <PlannedForm
        spaceId={active.id}
        currency={active.currency}
        accounts={accounts.filter((a) => a.spaceId === active.id).map((a) => ({ id: a.id, name: a.name, isDefault: a.mine && a.isDefault }))}
        categories={(cats ?? []).map((c) => ({ id: c.id, name: displayName(x, c.name, c.system_key) }))}
        rules={(rules ?? []).map((r) => ({ id: r.id, matchText: r.match_text, matchType: r.match_type as "contains" | "starts_with" | "exact", categoryId: r.category_id, priority: r.priority }))}
        initial={editing ? { id: editing.id, description: editing.description, cents: editing.amount_cents, date: editing.due_on, category: editing.category_id ?? "", account: editing.account_id ?? "" } : undefined}
      />
    </section>
  );
}
