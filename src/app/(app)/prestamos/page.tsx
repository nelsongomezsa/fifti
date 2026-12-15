import type { Metadata } from "next";
import Link from "next/link";
import { ScrollToHash } from "@/components/ui/ScrollToHash";
import { EmptyState } from "@/components/ui/EmptyState";
import { ActionForm } from "@/components/ui/ActionForm";
import { inputClass } from "@/components/ui/input-class";
import { getTx } from "@/i18n/tx";
import { formatMoney } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { CurrencySelect } from "@/components/money/CurrencySelect";
import { LoanCard } from "@/components/loans/LoanCard";
import { SwipeHint } from "@/components/ui/SwipeHint";
import { createLoan } from "@/server/actions/loans";
import { loadAccounts } from "@/server/accounts";
import { loadLoans, loanTotals } from "@/server/loans";
import { listMySpaces, requireUser } from "@/server/spaces";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTx())("Préstamos") });

export default async function LoansPage() {
  const x = await getTx();
  const user = await requireUser();
  const back = <Link href="/ajustes" className="min-h-11 self-start text-sm text-ink-2">{x("‹ Ajustes")}</Link>;
  if (user.is_anonymous) return <section className="flex flex-col gap-4 pt-2">{back}<p className="text-ink-2">{x("Necesitas una cuenta.")}</p></section>;
  const supabase = await createClient();
  const [rows, { data: mem }, allAccounts] = await Promise.all([
    loadLoans(supabase, user.id),
    supabase.from("space_members").select("user_id, display_name").not("user_id", "is", null).neq("user_id", user.id),
    loadAccounts(supabase, user.id),
  ]);
  const people = [...new Map((mem ?? []).map((m) => [m.user_id as string, m.display_name])).entries()];
  const accounts = allAccounts.filter((a) => a.mine || a.kind === "shared").map((a) => ({ id: a.id, name: a.name, currency: a.currency }));
  // Cada préstamo va en su moneda; los totales, en la de tu espacio Personal con el cambio de hoy
  const home = (await listMySpaces()).find((s) => s.kind === "personal")?.currency ?? "EUR";
  const t = await loanTotals(rows, home);
  const fmt = (c: number) => formatMoney(c, home, x.locale);
  const today = new Date().toISOString().slice(0, 10);
  const open = rows.filter((r) => r.remainingCents > 0), closed = rows.filter((r) => r.remainingCents === 0);
  const item = (r: (typeof rows)[number]) => <LoanCard key={r.id} loan={r} today={today} accounts={accounts} />;

  return (
    <section className="flex flex-col gap-4 pt-2">
      {back}
      <ScrollToHash />
      <h1 className="text-2xl font-bold">{x("Préstamos")}</h1>
      <p className="text-sm text-ink-2">{x("Lo que has dejado o te han dejado. Es privado: solo lo ves tú, salvo que lo compartas con alguien de tus burbujas.")}</p>
      <p className="money font-mono text-lg">{x("Te deben")} {fmt(t.owedToMe)} · {x("Debes")} {fmt(t.iOwe)}</p>
      {rows.some((r) => r.mine) && <SwipeHint />}
      {open.length === 0 ? <EmptyState title={x("No hay préstamos pendientes")} text={x("Apunta lo que dejas o te dejan y Fifti te recuerda lo que falta por devolver, sin mezclarlo con tus gastos.")} actionLabel={x("Apuntar un préstamo")} href="#nuevo-prestamo" /> : <ul className="flex flex-col gap-2">{open.map(item)}</ul>}
      {closed.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2 text-sm text-ink-3">{x("Devueltos")} ({closed.length})</summary><ul className="mt-2 flex flex-col gap-2">{closed.map(item)}</ul></details>}

      <h2 className="text-lg font-semibold">{x("Apuntar un préstamo")}</h2>
      <div id="nuevo-prestamo" className="scroll-mt-4 rounded-card border border-border bg-surface p-4">
        <ActionForm action={createLoan} optimistic submit={x("Guardar préstamo")} className="flex flex-col gap-3">
          <select name="direction" defaultValue="lent" aria-label={x("Tipo")} className={inputClass}><option value="lent">{x("Le dejé dinero")}</option><option value="borrowed">{x("Me dejaron dinero")}</option></select>
          <input name="personName" required maxLength={40} placeholder={x("Marta")} aria-label={x("Persona")} className={inputClass} />
          {people.length > 0 && (
            <select name="linkedUserId" defaultValue="" aria-label={x("Vincular con alguien de tus burbujas")} className={inputClass}>
              <option value="">{x("Sin vincular")}</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <div className="flex gap-2">
            <input name="amount" required inputMode="decimal" placeholder="50,00" aria-label={x("Importe")} className={`${inputClass} min-w-0 flex-1 font-mono`} />
            <CurrencySelect name="currency" defaultValue={home} aria-label={x("Moneda del préstamo")} className="min-h-12 w-28 shrink-0 rounded-card border border-border bg-surface px-2 text-sm text-ink" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-ink-3">{x("Fecha")}<input type="date" name="loanDate" defaultValue={today} className={inputClass} /></label>
            <label className="flex flex-col gap-1 text-xs text-ink-3">{x("Recordar el (opcional)")}<input type="date" name="remindOn" className={inputClass} /></label>
          </div>
          <input name="note" maxLength={80} placeholder={x("Nota (opcional)")} aria-label={x("Nota")} className={inputClass} />
          {people.length > 0 && <label className="flex min-h-11 items-center gap-2 text-sm text-ink-2"><input type="checkbox" name="shared" value="1" className="size-5" />{x("Compartirlo con esa persona (solo si la has vinculado)")}</label>}
        </ActionForm>
      </div>
    </section>
  );
}
