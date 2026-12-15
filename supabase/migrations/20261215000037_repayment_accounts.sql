-- Devoluciones de préstamos con cuenta (opcional) y nota. La devolución mueve el saldo de la cuenta, pero no es gasto ni
-- ingreso: si tú devuelves dinero, la cuenta baja; si te lo devuelven, sube. La versión publicada sigue funcionando.

alter table public.loan_repayments add column account_id uuid references public.accounts (id) on delete set null;
alter table public.loan_repayments add column note text check (note is null or char_length(note) <= 80);
-- Lo que se movió en la cuenta, en su moneda (el préstamo puede ir en otra)
alter table public.loan_repayments add column account_cents bigint check (account_cents > 0);
create index loan_repayments_account_idx on public.loan_repayments (account_id) where account_id is not null;

create or replace function public.check_repayment_account()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_acc text; v_cur text; v_rate numeric;
begin
  if new.account_id is null then new.account_cents := null; return new; end if;
  -- Al borrar la cuenta o editar otra cosa no se revisa de nuevo
  if tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id and new.amount_cents = old.amount_cents and new.paid_on = old.paid_on then
    new.account_cents := old.account_cents;
    return new;
  end if;
  select currency into v_acc from public.accounts where id = new.account_id and archived_at is null
    and (owner_user_id = new.user_id or (kind = 'shared' and public.can_see_account(id)));
  if v_acc is null then raise exception 'No autorizado'; end if;
  select currency into v_cur from public.loans where id = new.loan_id;
  v_rate := public._fx(v_cur, v_acc, new.paid_on, true);
  if v_rate is null then raise exception 'No hay tipo de cambio para la moneda de esa cuenta'; end if;
  new.account_cents := greatest(1, round(new.amount_cents * v_rate))::bigint;
  return new;
end; $$;
revoke all on function public.check_repayment_account() from public, anon, authenticated;
create trigger loan_repayments_account before insert or update on public.loan_repayments
  for each row execute function public.check_repayment_account();

create or replace function public._account_balance(p_account uuid)
returns bigint language sql stable security definer set search_path = public, pg_temp
as $$
  select a.opening_cents
    + coalesce((select sum(coalesce(i.account_cents, i.amount_cents)) from public.incomes i where i.account_id = a.id and i.received_at >= a.opening_date), 0)
    - coalesce((select sum(coalesce(e.account_cents, e.amount_base_cents)) from public.expenses e where e.account_id = a.id and e.spent_at >= a.opening_date), 0)
    + coalesce((select sum(coalesce(t.to_amount_cents, t.amount_cents)) from public.account_transfers t where t.to_account = a.id and t.transfer_date >= a.opening_date), 0)
    - coalesce((select sum(t.amount_cents) from public.account_transfers t where t.from_account = a.id and t.transfer_date >= a.opening_date), 0)
    + coalesce((select sum(j.amount_cents) from public.account_adjustments j where j.account_id = a.id and j.adjust_date >= a.opening_date), 0)
    + coalesce((select sum(case when l.direction = 'lent' then r.account_cents else -r.account_cents end)
                from public.loan_repayments r join public.loans l on l.id = r.loan_id where r.account_id = a.id and r.paid_on >= a.opening_date), 0)
  from public.accounts a where a.id = p_account;
$$;

-- Una cuenta con devoluciones apuntadas tampoco cambia de moneda
create or replace function public.check_account_currency()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.loan_repayments where account_id = new.id) then
    raise exception 'No se puede cambiar la moneda de una cuenta con movimientos';
  end if;
  return new;
end; $$;
revoke all on function public.check_account_currency() from public, anon, authenticated;
create trigger accounts_currency_repayments before update of currency on public.accounts
  for each row when (old.currency is distinct from new.currency) execute function public.check_account_currency();
