import { getTx } from "@/i18n/tx";
import { displayName } from "@/lib/system-names";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TagChips } from "@/components/expense/TagChips";
import { DetailDelete } from "@/components/ui/DetailDelete";
import { SwipeRow } from "@/components/ui/SwipeRow";
import { canDeleteExpense } from "@/lib/permissions";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { EditExpenseButton } from "@/components/expense/EditExpenseButton";
import { ReceiptUploader } from "@/components/expense/ReceiptUploader";
import { ActionForm } from "@/components/ui/ActionForm";
import { inputClass } from "@/components/ui/input-class";
import { formatMoney } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { REACTIONS } from "@/lib/validation/expense";
import { uuidSchema } from "@/lib/validation/spaces";
import { addComment, deleteExpenseAndGo, toggleReaction } from "@/server/actions/expenses";
import { requireUser } from "@/server/spaces";
import { redirect } from "next/navigation";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTx())("Detalle del gasto") });

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const x = await getTx();
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const user = await requireUser();
  const supabase = await createClient();

  const { data: e } = await supabase.from("expenses").select("*").eq("id", id).maybeSingle();
  // Borrado, o RLS no deja verlo: la misma pantalla en ambos casos, sin 404
  if (!e) return (
    <section className="flex flex-col items-center gap-3 py-8 text-center">
      <h1 className="text-xl font-bold">{x("Este gasto ya no existe")}</h1>
      <p className="text-sm text-ink-2">{x("Puede que se haya borrado o que no tengas acceso.")}</p>
      <Link href="/movimientos" replace className="inline-flex min-h-12 items-center rounded-full bg-accent px-6 font-semibold text-on-accent">{x("Volver a Movimientos")}</Link>
    </section>
  );
  const [{ data: members }, { data: splits }, { data: payers }, { data: priv }, { data: comments }, { data: reactions }, { data: history }, { data: tagRows }, { data: cat }, { data: sp }] =
    await Promise.all([
      supabase.from("space_members").select("id, user_id, display_name, role").eq("space_id", e.space_id),
      supabase.from("expense_splits").select("member_id, amount_cents, share_bp").eq("expense_id", id),
      supabase.from("expense_payers").select("member_id, amount_cents").eq("expense_id", id),
      supabase.from("expense_private_details").select("description, category_id, receipt_path").eq("expense_id", id).maybeSingle(),
      supabase.from("expense_comments").select("id, member_id, body, created_at").eq("expense_id", id).order("created_at"),
      supabase.from("expense_reactions").select("member_id, emoji").eq("expense_id", id),
      supabase.from("audit_log").select("id, action, at, actor").eq("row_id", id).eq("table_name", "expenses").order("at", { ascending: false }).limit(20),
      supabase.from("expense_tags").select("tags(id, name)").eq("expense_id", id),
      e.category_id ? supabase.from("categories").select("name, system_key, funds(name, color, system_key)").eq("id", e.category_id).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from("spaces").select("kind, base_currency").eq("id", e.space_id).maybeSingle(),
    ]);
  const cur: string = sp?.base_currency ?? e.currency;
  const me =members?.find((m) => m.user_id === user.id);
  const name = (mid: string) => members?.find((m) => m.id === mid)?.display_name ?? "—";
  const personal = sp?.kind === "personal";
  const canEdit = me && (me.role !== "guest" || me.id === e.created_by_member);
  const title = e.is_private ? (priv?.description ?? x("Gasto privado")) : e.description;
  const tagList = ((tagRows as unknown as { tags: { id: string; name: string } | null }[]) ?? []).flatMap((t) => (t.tags ? [t.tags] : []));
  const tags = tagList.map((t) => t.name);
  const counts = REACTIONS.map((emoji) => ({ emoji, n: reactions?.filter((r) => r.emoji === emoji).length ?? 0, mine: !!reactions?.some((r) => r.emoji === emoji && r.member_id === me?.id) }));

  // Ticket: bucket privado; se sirve solo con URL firmada de 5 minutos
  const receiptPath = e.is_private ? priv?.receipt_path : e.receipt_path;
  const receiptUrl = receiptPath ? (await supabase.storage.from("receipts").createSignedUrl(receiptPath, 300)).data?.signedUrl : null;


  return (
    <section className="flex flex-col gap-5 pt-2">
      <Link href="/movimientos" className="text-sm text-ink-2">{x("‹ Movimientos")}</Link>
      <div>
        {cat && !priv?.category_id && (
          <p className="mb-3 flex items-center gap-2 text-sm text-ink-2">
            <CategoryIcon systemName={cat.system_key} color={(cat.funds as unknown as { color: string } | null)?.color} size={32} />
            <span>{displayName(x, cat.name, cat.system_key)}{cat.funds ? <span className="text-ink-3"> · {x("Fondo")} {displayName(x, (cat.funds as unknown as { name: string }).name, (cat.funds as unknown as { system_key: string | null }).system_key)}</span> : null}</span>
          </p>
        )}
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="money mt-1 font-mono text-3xl">{formatMoney(e.amount_cents, e.currency, x.locale)}</p>
        <p className="mt-1 text-sm text-ink-3">
          {new Date(`${e.spent_at}T00:00:00Z`).toLocaleDateString(x.locale, { dateStyle: "long", timeZone: "UTC" })}
          {(priv?.category_id ? null : cat?.name) ? ` · ${cat ? displayName(x, cat.name, cat.system_key) : ""}` : ""}
          {e.currency !== cur ? <> · ≈ <span className="money">{formatMoney(e.amount_base_cents, cur, x.locale)}</span> · {x("cambio")} {e.fx_rate}</> : ""}
        </p>
        {e.is_private && <p className="mt-1 text-sm text-ink-2">{x("Gasto privado: los demás ven solo importe y reparto.")}</p>}
        {tagList.length > 0 && <TagChips expenseId={id} tags={tagList} canEdit={canDeleteExpense(e, me)} />}
      </div>

      {canEdit && (
        <div className="flex gap-3">
          <EditExpenseButton spaceId={e.space_id} prefill={{
            spaceId: e.space_id, amountCents: e.amount_cents, currency: e.currency, categoryId: e.category_id ?? priv?.category_id ?? null, description: title,
            participants: splits?.map((s) => s.member_id), payerId: payers?.[0]?.member_id, tags: tags.join(" "),
            edit:{ id, clientId: e.client_id, spentAt: e.spent_at, paidFrom: e.paid_from as "member" | "pot", splitMode: e.split_mode as "default" | "equal" | "custom", isPrivate: e.is_private },
          }} />
          <EditExpenseButton spaceId={e.space_id} label={x("Duplicar")} prefill={{
            spaceId: e.space_id, amountCents: e.amount_cents, currency: e.currency, categoryId: e.category_id ?? priv?.category_id ?? null, description: title,
            participants: splits?.map((s) => s.member_id), payerId: payers?.[0]?.member_id, tags: tags.join(" "),
          }} />
        </div>
      )}

      {!personal && (
      <div className="rounded-card border border-border bg-surface p-4">
        <h2 className="mb-2 font-semibold">{e.paid_from === "pot" ? x("Pagado desde el bote") : x("Pagó")}</h2>
        {e.paid_from === "member" && payers?.map((p) => (
          <p key={p.member_id} className="flex justify-between text-sm"><span>{name(p.member_id)}</span><span className="money font-mono">{formatMoney(p.amount_cents, cur, x.locale)}</span></p>
        ))}
        <h2 className="mb-2 mt-4 font-semibold">{x("Reparto")}</h2>
        {splits?.map((s) => (
          <p key={s.member_id} className="flex justify-between text-sm text-ink-2">
            <span>{name(s.member_id)} <span className="text-ink-3">{(s.share_bp / 100).toFixed(2).replace(".", ",")} %</span></span>
            <span className="money font-mono text-ink">{formatMoney(s.amount_cents, cur, x.locale)}</span>
          </p>
        ))}
      </div>
      )}

      {receiptUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={receiptUrl} alt={x("Foto del ticket")} className="max-h-96 w-full rounded-card border border-border object-contain" referrerPolicy="no-referrer" />
      )}
      {canEdit && <ReceiptUploader expenseId={id} hasReceipt={!!receiptPath} />}

      {!personal && (
        <>
      <div className="flex flex-wrap gap-2" role="group" aria-label={x("Reacciones")}>
        {counts.map((c) => (
          <form action={toggleReaction} key={c.emoji}>
            <input type="hidden" name="expenseId" value={id} /><input type="hidden" name="spaceId" value={e.space_id} />
            <input type="hidden" name="emoji" value={c.emoji} />
            <button aria-pressed={c.mine} aria-label={`${x("Reaccionar")} ${c.emoji}`}
              className={`min-h-11 min-w-11 rounded-full border px-3 text-sm ${c.mine ? "border-accent bg-surface-2" : "border-border"}`}>
              {c.emoji}{c.n > 0 ? ` ${c.n}` : ""}
            </button>
          </form>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="font-semibold">{x("Comentarios")}</h2>
        {comments?.map((c) => (
          // El texto se renderiza como texto (React lo escapa); nunca como HTML.
          <SwipeRow key={c.id} id={c.id} name={`${x("Comentario")}: ${c.body.slice(0, 40)}`} kind={c.member_id === me?.id ? "comment" : undefined}>
            <p className="rounded-card border border-border bg-surface px-4 py-3 text-sm">
              <span className="block text-xs text-ink-3">{name(c.member_id)}</span>{c.body}
            </p>
          </SwipeRow>
        ))}
        <ActionForm action={addComment} optimistic submit={x("Comentar")} tone="plain">
          <input type="hidden" name="expenseId" value={id} /><input type="hidden" name="spaceId" value={e.space_id} />
          <input name="body" required maxLength={500} placeholder={x("Escribe un comentario")} aria-label={x("Comentario")} className={inputClass} />
        </ActionForm>
      </div>
        </>
      )}

      <div>
        <h2 className="mb-2 font-semibold">{x("Historial")}</h2>
        <ul className="flex flex-col gap-1 text-sm text-ink-3">
          {history?.map((h) => (
            <li key={h.id}>
              {x({ insert: "Creado", update: "Editado", delete: "Borrado" }[h.action as "insert"] ?? h.action)} · {new Date(h.at).toLocaleString(x.locale)}
            </li>
          ))}
        </ul>
      </div>

      {canDeleteExpense(e, me) && (
        <DetailDelete label={x("Borrar gasto")} title={x("¿Borrar este gasto?")}
          description={x("Se quitará de la lista y de tus cuentas. Esta acción no se puede deshacer.")} action={deleteExpenseAndGo.bind(null, id)} />
      )}
    </section>
  );
}
