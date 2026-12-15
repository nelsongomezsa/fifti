-- Gastos previstos y estado de cada cargo: «Pendiente», «Pagado» o «Saltado».
-- Un cargo es una fecha de un gasto fijo, o un gasto previsto puntual (sin `recurring_id`).
-- «Pagado» = tiene un gasto apuntado: si ese gasto se borra desde cualquier sitio, el cargo vuelve solo a «Pendiente».
-- La versión publicada de la app sigue funcionando: los gastos fijos que ya existen se apuntan solos, como hasta ahora.

-- Los que ya existen quedan «el día que toca»; la app nueva manda «esperar» en los que crea
alter table public.recurring_expenses add column auto_pay boolean not null default true;

create table public.planned_charges (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  recurring_id uuid references public.recurring_expenses (id) on delete cascade,
  due_on date not null,
  description text not null check (char_length(description) between 1 and 120),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  category_id uuid references public.categories (id) on delete set null,
  account_id uuid references public.accounts (id) on delete set null,
  paid_from text not null default 'member' check (paid_from in ('member', 'pot')),
  payer_member_id uuid references public.space_members (id) on delete set null,
  skipped boolean not null default false,
  expense_id uuid references public.expenses (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (recurring_id, due_on)
);
create unique index planned_charges_expense_idx on public.planned_charges (expense_id) where expense_id is not null;
create index planned_charges_space_idx on public.planned_charges (space_id, due_on);

alter table public.planned_charges enable row level security;
alter table public.planned_charges force row level security;
create policy planned_charges_select on public.planned_charges for select to authenticated using (public.is_member(space_id));
revoke all on public.planned_charges from anon, authenticated;
grant select on public.planned_charges to authenticated;
-- Todo lo que escribe va por funciones que validan pertenencia e importes.

-- Lo ya apuntado o saltado de gastos fijos se ve como tal en el calendario
insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id, expense_id)
select distinct on (e.recurring_id, e.spent_at) e.space_id, e.recurring_id, e.spent_at, r.description, e.amount_base_cents, e.category_id, r.account_id, r.paid_from, r.payer_member_id, e.id
from public.expenses e join public.recurring_expenses r on r.id = e.recurring_id and r.space_id = e.space_id
where e.amount_base_cents > 0
order by e.recurring_id, e.spent_at, e.created_at
on conflict (recurring_id, due_on) do nothing;

insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id, skipped)
select r.space_id, r.id, k.skip_on, r.description, r.amount_cents, r.category_id, r.account_id, r.paid_from, r.payer_member_id, true
from public.recurring_skips k join public.recurring_expenses r on r.id = k.recurring_id
where k.skip_on < r.next_run
on conflict (recurring_id, due_on) do nothing;

-- ───────── Piezas internas ─────────
-- Apunta el gasto de un cargo. `p_actor` es quien lo marca (nulo en la tarea diaria).
create or replace function public._charge_expense(p_charge uuid, p_amount bigint, p_date date, p_actor uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.planned_charges; v_cur char(3); v_exp uuid; v_payer uuid; v_account uuid; s record;
begin
  select * into c from public.planned_charges where id = p_charge;
  select base_currency into v_cur from public.spaces where id = c.space_id and archived_at is null;
  if v_cur is null then raise exception 'Este espacio está archivado'; end if;
  v_payer := case when c.paid_from = 'member' then coalesce(c.payer_member_id, p_actor,
    (select id from public.space_members where space_id = c.space_id and role = 'owner' limit 1)) end;
  v_account := c.account_id;
  if c.recurring_id is not null then select account_id into v_account from public.recurring_expenses where id = c.recurring_id; end if;
  -- La cuenta solo vale si sigue en este espacio y sin archivar; si el cargo no lleva cuenta, no se le pone ninguna
  if v_account is not null and not exists (select 1 from public.accounts where id = v_account and space_id = c.space_id and archived_at is null) then v_account := null; end if;

  perform set_config('fifti.no_default_account', '1', true);
  insert into public.expenses (space_id, client_id, description, category_id, spent_at, amount_cents, currency, amount_base_cents,
                               paid_from, split_mode, recurring_id, account_id, created_by_member)
  values (c.space_id, gen_random_uuid(), c.description, c.category_id, p_date, p_amount, v_cur, p_amount,
          c.paid_from, 'default', c.recurring_id, v_account,
          coalesce(p_actor, v_payer, (select id from public.space_members where space_id = c.space_id and role = 'owner' limit 1)))
  returning id into v_exp;
  perform set_config('fifti.no_default_account', '', true);
  if c.paid_from = 'member' then insert into public.expense_payers values (v_exp, v_payer, p_amount); end if;
  for s in select * from public._default_split(c.space_id, p_amount) loop
    insert into public.expense_splits values (v_exp, s.member_id, s.share_bp, s.amount_cents);
  end loop;
  update public.planned_charges set expense_id = v_exp, skipped = false where id = p_charge;
  return v_exp;
end; $$;
revoke all on function public._charge_expense(uuid, bigint, date, uuid) from public, anon, authenticated;

-- El cargo de un gasto fijo en una fecha: el que ya existe o, si la fecha toca de verdad, uno nuevo (bloqueado).
create or replace function public._charge_for(p_recurring uuid, p_date date)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare r public.recurring_expenses; v_id uuid; v_run date; v_n integer := 0; v_turns integer; v_payer uuid; i integer := 0;
begin
  select * into r from public.recurring_expenses where id = p_recurring for update;
  if not found then raise exception 'Gasto fijo no encontrado'; end if;
  select id into v_id from public.planned_charges where recurring_id = p_recurring and due_on = p_date for update;
  if found then return v_id; end if;
  v_run := r.next_run;
  while v_run < p_date and i < 60 loop
    if not exists (select 1 from public.recurring_skips k where k.recurring_id = r.id and k.skip_on = v_run) then v_n := v_n + 1; end if;
    v_run := public._next_income_date(v_run, r.frequency, r.day, r.day2);
    i := i + 1;
  end loop;
  if p_date is null or v_run <> p_date then raise exception 'Ese día no toca este gasto fijo'; end if;
  v_turns := coalesce(cardinality(r.rotation), 0);
  v_payer := case when r.paid_from = 'member' and v_turns > 1 then r.rotation[((r.rotation_pos + v_n) % v_turns) + 1] else r.payer_member_id end;
  insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id)
  values (r.space_id, r.id, p_date, r.description, r.amount_cents, r.category_id, r.account_id, r.paid_from, v_payer)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public._charge_for(uuid, date) from public, anon, authenticated;

-- ───────── Marcar pagado, volver a pendiente y saltar ─────────
-- Devuelve el gasto apuntado. Marcarlo dos veces devuelve el mismo: no se duplica.
create or replace function public.pay_charge(p_charge uuid, p_recurring uuid, p_date date, p_amount bigint, p_paid_on date)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.planned_charges; v_id uuid := p_charge; v_space uuid; v_me uuid; v_amount bigint; v_on date := coalesce(p_paid_on, current_date);
begin
  if v_id is not null then select space_id into v_space from public.planned_charges where id = v_id;
  else select space_id into v_space from public.recurring_expenses where id = p_recurring; end if;
  select id into v_me from public.space_members where space_id = v_space and user_id = auth.uid() and role in ('owner', 'member');
  if v_me is null then raise exception 'No autorizado'; end if;
  if v_id is null then v_id := public._charge_for(p_recurring, p_date); end if;
  select * into c from public.planned_charges where id = v_id for update;
  if c.expense_id is not null then return c.expense_id; end if;
  v_amount := coalesce(p_amount, c.amount_cents);
  if v_amount <= 0 or v_amount > 100000000000 then raise exception 'Importe no válido'; end if;
  -- Un día de margen por las zonas horarias
  if v_on > current_date + 1 or v_on < current_date - 400 then raise exception 'Fecha de pago no válida'; end if;
  if c.recurring_id is not null then delete from public.recurring_skips where recurring_id = c.recurring_id and skip_on = c.due_on; end if;
  return public._charge_expense(v_id, v_amount, v_on, v_me);
end; $$;

create or replace function public.unpay_charge(p_charge uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.planned_charges; e public.expenses; me public.space_members;
begin
  select * into c from public.planned_charges where id = p_charge for update;
  if not found then raise exception 'No autorizado'; end if;
  select * into me from public.space_members where space_id = c.space_id and user_id = auth.uid() and role in ('owner', 'member');
  if not found then raise exception 'No autorizado'; end if;
  if c.expense_id is null then return; end if;
  select * into e from public.expenses where id = c.expense_id;
  if e.is_private and e.created_by_member is distinct from me.id then raise exception 'No autorizado'; end if;
  delete from public.expenses where id = c.expense_id;
end; $$;

create or replace function public.set_charge_skip(p_charge uuid, p_recurring uuid, p_date date, p_skip boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.planned_charges; v_space uuid; v_rec uuid := p_recurring; v_date date := p_date; r public.recurring_expenses; v_run date; i integer := 0;
begin
  if p_charge is not null then
    select space_id, recurring_id, due_on into v_space, v_rec, v_date from public.planned_charges where id = p_charge;
  else
    select space_id into v_space from public.recurring_expenses where id = p_recurring;
  end if;
  if v_space is null or not public.is_full_member(v_space) then raise exception 'No autorizado'; end if;
  select * into c from public.planned_charges
    where (p_charge is not null and id = p_charge) or (p_charge is null and recurring_id = v_rec and due_on = v_date) for update;
  if found then
    if c.expense_id is not null then raise exception 'Vuelve a ponerlo en «Pendiente» antes de saltarlo'; end if;
    update public.planned_charges set skipped = coalesce(p_skip, false) where id = c.id;
  elsif p_skip then
    -- Aún no hay cargo: la fecha tiene que ser una de las que vienen
    select * into r from public.recurring_expenses where id = v_rec;
    v_run := r.next_run;
    while v_run < v_date and i < 60 loop v_run := public._next_income_date(v_run, r.frequency, r.day, r.day2); i := i + 1; end loop;
    if v_date is null or v_run <> v_date then raise exception 'Ese día no toca este gasto fijo'; end if;
  end if;
  if v_rec is null then return; end if;
  if p_skip then insert into public.recurring_skips (recurring_id, skip_on) values (v_rec, v_date) on conflict do nothing;
  else delete from public.recurring_skips where recurring_id = v_rec and skip_on = v_date;
  end if;
end; $$;

-- La función anterior (la usa la versión publicada) mantiene firma y reglas, y además actualiza el cargo si existe
create or replace function public.set_recurring_skip(p_recurring uuid, p_date date, p_skip boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r public.recurring_expenses;
begin
  select * into r from public.recurring_expenses where id = p_recurring;
  if not found or not public.is_full_member(r.space_id) then raise exception 'No autorizado'; end if;
  if p_date is null or p_date < current_date or p_date > current_date + 400 then raise exception 'Solo se puede saltar una fecha que aún no ha pasado'; end if;
  if p_skip then
    insert into public.recurring_skips (recurring_id, skip_on) values (p_recurring, p_date) on conflict do nothing;
  else
    delete from public.recurring_skips where recurring_id = p_recurring and skip_on = p_date;
  end if;
  update public.planned_charges set skipped = coalesce(p_skip, false) where recurring_id = p_recurring and due_on = p_date and expense_id is null;
end; $$;

-- ───────── Gasto previsto puntual ─────────
create or replace function public.save_planned(p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_space uuid := (p ->> 'space_id')::uuid; v_id uuid := nullif(p ->> 'id', '')::uuid; v_me public.space_members;
  v_cat uuid := nullif(p ->> 'category_id', '')::uuid; v_account uuid := nullif(p ->> 'account_id', '')::uuid;
  v_due date := (p ->> 'due_on')::date; v_amount bigint := (p ->> 'amount_cents')::bigint;
begin
  select * into v_me from public.space_members where space_id = v_space and user_id = auth.uid() and role in ('owner', 'member');
  if not found then raise exception 'No autorizado'; end if;
  if exists (select 1 from public.spaces where id = v_space and archived_at is not null) then raise exception 'Este espacio está archivado'; end if;
  if v_cat is not null and not exists (select 1 from public.categories where id = v_cat and space_id = v_space) then raise exception 'Categoría ajena al espacio'; end if;
  if v_account is not null and not exists (select 1 from public.accounts where id = v_account and space_id = v_space and archived_at is null and public.can_see_account(v_account)) then
    raise exception 'No autorizado';
  end if;
  if v_due is null or v_due < current_date - 400 or v_due > current_date + 800 then raise exception 'La fecha queda demasiado lejos'; end if;
  if v_id is null then
    if (select count(*) from public.planned_charges where space_id = v_space and recurring_id is null and expense_id is null) >= 200 then raise exception 'Demasiados gastos previstos'; end if;
    insert into public.planned_charges (space_id, due_on, description, amount_cents, category_id, account_id, payer_member_id)
    values (v_space, v_due, btrim(p ->> 'description'), v_amount, v_cat, v_account, v_me.id)
    returning id into v_id;
  else
    update public.planned_charges set due_on = v_due, description = btrim(p ->> 'description'), amount_cents = v_amount, category_id = v_cat, account_id = v_account
    where id = v_id and space_id = v_space and recurring_id is null and expense_id is null;
    if not found then raise exception 'Gasto previsto no encontrado'; end if;
  end if;
  return v_id;
end; $$;

-- Borrar un gasto previsto. Si ya estaba pagado, el gasto apuntado se queda.
create or replace function public.delete_planned(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.planned_charges;
begin
  select * into c from public.planned_charges where id = p_id and recurring_id is null;
  if not found then return; end if;
  if not public.is_full_member(c.space_id) then raise exception 'No autorizado'; end if;
  delete from public.planned_charges where id = p_id;
  insert into public.audit_log (space_id, actor, table_name, row_id, action, diff)
  values (c.space_id, auth.uid(), 'planned_charges', p_id, 'delete', '{}'::jsonb);
end; $$;

-- ───────── Guardar un gasto fijo ─────────
-- Nuevo: `auto_pay` y `past` ({"status": "pending" | "paid", "dates": [...]}: días de este mes que ya pasaron y cuentan).
create or replace function public.save_recurring(p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_space uuid := (p ->> 'space_id')::uuid; v_id uuid := nullif(p ->> 'id', '')::uuid; v_me public.space_members; v_paid text := coalesce(p ->> 'paid_from', 'member');
  v_payer uuid := nullif(p ->> 'payer_member_id', '')::uuid; v_cat uuid := nullif(p ->> 'category_id', '')::uuid; v_fund uuid;
  v_rot uuid[] := coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p -> 'rotation', '[]'::jsonb))), '{}');
  v_freq public.recur_freq := coalesce(p ->> 'frequency', 'monthly')::public.recur_freq; v_day integer := (p ->> 'day')::int; v_day2 integer := (p ->> 'day2')::int;
  v_past text := p -> 'past' ->> 'status'; v_account uuid := nullif(p ->> 'account_id', '')::uuid; v_date date; v_charge uuid; v_pos integer := 0; v_next date := (p ->> 'next_run')::date;
begin
  select * into v_me from public.space_members where space_id = v_space and user_id = auth.uid() and role in ('owner', 'member');
  if not found then raise exception 'No autorizado'; end if;
  if v_freq::text <> 'semimonthly' then v_day2 := null;
  elsif v_day2 is null or v_day > 27 or v_day2 <= v_day then raise exception 'Elige dos días distintos; el primero, como mucho el 27';
  end if;
  if v_paid = 'member' then
    v_payer := coalesce(v_payer, v_me.id);
    if not exists (select 1 from public.space_members where id = v_payer and space_id = v_space) then raise exception 'Pagador no válido'; end if;
  else
    if (select kind from public.spaces where id = v_space) <> 'household' then raise exception 'Pago desde el bote no permitido'; end if;
    v_payer := null;
  end if;
  if cardinality(v_rot) > 0 then
    if v_paid <> 'member' or (select kind from public.spaces where id = v_space) = 'personal' then raise exception 'Los turnos son para gastos pagados por personas en hogares o grupos'; end if;
    if cardinality(v_rot) < 2 or cardinality(v_rot) > 8 or cardinality(v_rot) <> (select count(distinct x) from unnest(v_rot) x) then raise exception 'Turnos no válidos'; end if;
    if (select count(*) from public.space_members where space_id = v_space and id = any (v_rot)) <> cardinality(v_rot) then raise exception 'Turnos no válidos'; end if;
    v_payer := v_rot[1];
  end if;
  if v_cat is not null then
    select fund_id into v_fund from public.categories where id = v_cat and space_id = v_space;
    if v_fund is null then raise exception 'Categoría ajena al espacio'; end if;
  end if;
  if v_id is null then
    insert into public.recurring_expenses (space_id, fund_id, category_id, description, amount_cents, frequency, day, day2, next_run, payer_member_id, paid_from, detected, rotation, auto_pay)
    values (v_space, v_fund, v_cat, btrim(p ->> 'description'), (p ->> 'amount_cents')::bigint, v_freq,
            v_day, v_day2, v_next, v_payer, v_paid, coalesce((p ->> 'detected')::boolean, false), v_rot, coalesce((p ->> 'auto_pay')::boolean, true))
    returning id into v_id;

    if v_past is not null then
      if v_past not in ('pending', 'paid') or jsonb_array_length(p -> 'past' -> 'dates') > 10 then raise exception 'Datos no válidos'; end if;
      -- La cuenta elegida va antes de apuntar nada
      if p ? 'account_id' then
        if v_account is not null and not exists (select 1 from public.accounts where id = v_account and space_id = v_space and archived_at is null and public.can_see_account(v_account)) then
          raise exception 'No autorizado';
        end if;
        update public.recurring_expenses set account_id = v_account where id = v_id;
      end if;
      for v_date in select d::date from jsonb_array_elements_text(p -> 'past' -> 'dates') d order by 1 loop
        if v_date < date_trunc('month', current_date)::date or v_date >= current_date or v_date >= v_next then raise exception 'Datos no válidos'; end if;
        insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id)
        select space_id, id, v_date, description, amount_cents, category_id, account_id, paid_from,
               case when cardinality(rotation) > 1 then rotation[(v_pos % cardinality(rotation)) + 1] else payer_member_id end
        from public.recurring_expenses where id = v_id
        on conflict (recurring_id, due_on) do nothing
        returning id into v_charge;
        if v_charge is not null then
          v_pos := v_pos + 1;
          if v_past = 'paid' then perform public._charge_expense(v_charge, (p ->> 'amount_cents')::bigint, v_date, v_me.id); end if;
        end if;
      end loop;
      update public.recurring_expenses set rotation_pos = v_pos where id = v_id;
    end if;
  else
    update public.recurring_expenses set fund_id = v_fund, category_id = v_cat, description = btrim(p ->> 'description'), amount_cents = (p ->> 'amount_cents')::bigint,
      frequency = v_freq, day = v_day, day2 = v_day2, next_run = v_next,
      payer_member_id = v_payer, paid_from = v_paid, active = coalesce((p ->> 'active')::boolean, true),
      auto_pay = coalesce((p ->> 'auto_pay')::boolean, auto_pay),
      rotation_pos = case when rotation is distinct from v_rot then 0 else rotation_pos end, rotation = v_rot
    where id = v_id and space_id = v_space;
    if not found then raise exception 'Gasto fijo no encontrado'; end if;
  end if;
  return v_id;
end; $$;

-- ───────── Tarea diaria ─────────
-- Los gastos fijos «el día que toca» se apuntan; los que esperan quedan como cargo «Pendiente». Devuelve los gastos apuntados.
create or replace function public.process_recurring()
returns integer language plpgsql security definer set search_path = public, pg_temp
as $$
declare r public.recurring_expenses; c public.planned_charges; n integer := 0; v_run date; v_exp uuid; v_cur char(3); v_creator uuid; v_payer uuid; v_pos integer; v_n integer; i integer; s record; v_skip boolean;
begin
  for r in select * from public.recurring_expenses where active and next_run <= current_date for update skip locked loop
    select base_currency into v_cur from public.spaces where id = r.space_id and archived_at is null;
    continue when v_cur is null;
    v_n := coalesce(cardinality(r.rotation), 0); v_pos := r.rotation_pos;
    v_run := r.next_run; i := 0;
    while v_run <= current_date and i < 12 loop
      v_skip := exists (select 1 from public.recurring_skips k where k.recurring_id = r.id and k.skip_on = v_run);
      v_payer := case when r.paid_from = 'member' and v_n > 1 then r.rotation[(v_pos % v_n) + 1] else r.payer_member_id end;
      select * into c from public.planned_charges where recurring_id = r.id and due_on = v_run;
      if found then
        -- Ya se marcó o se saltó a mano: no se apunta otra vez
        if not v_skip and not c.skipped then v_pos := v_pos + 1; end if;
      elsif v_skip or not r.auto_pay then
        insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id, skipped)
        values (r.space_id, r.id, v_run, r.description, r.amount_cents, r.category_id, r.account_id, r.paid_from, v_payer, v_skip);
        if not v_skip then v_pos := v_pos + 1; end if; -- una ocurrencia saltada no gira el turno
      else
        v_creator := coalesce(v_payer, (select id from public.space_members where space_id = r.space_id and role = 'owner' limit 1));
        begin
          insert into public.expenses (space_id, client_id, description, category_id, spent_at, amount_cents, currency, amount_base_cents, paid_from, split_mode, recurring_id, created_by_member)
          values (r.space_id, gen_random_uuid(), r.description, r.category_id, v_run, r.amount_cents, v_cur, r.amount_cents, r.paid_from, 'default', r.id, v_creator)
          returning id into v_exp;
          if r.paid_from = 'member' then insert into public.expense_payers values (v_exp, v_payer, r.amount_cents); end if;
          for s in select * from public._default_split(r.space_id, r.amount_cents) loop
            insert into public.expense_splits values (v_exp, s.member_id, s.share_bp, s.amount_cents);
          end loop;
          insert into public.planned_charges (space_id, recurring_id, due_on, description, amount_cents, category_id, account_id, paid_from, payer_member_id, expense_id)
          values (r.space_id, r.id, v_run, r.description, r.amount_cents, r.category_id, r.account_id, r.paid_from, v_payer, v_exp);
          n := n + 1; v_pos := v_pos + 1;
        exception when others then null; -- p. ej. mes cerrado: se omite ese cobro y se sigue
        end;
      end if;
      i := i + 1;
      v_run := public._next_income_date(v_run, r.frequency, r.day, r.day2);
    end loop;
    update public.recurring_expenses set next_run = v_run, rotation_pos = v_pos where id = r.id;
  end loop;
  return n;
end; $$;

-- ───────── Moneda, categorías y vaciado ─────────
-- Al cambiar la moneda del espacio, lo que aún está por pagar pasa al cambio de hoy (lo pagado ya es un gasto)
create or replace function public.convert_planned_charges()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update public.planned_charges set amount_cents = public._conv(amount_cents, public._fx(old.base_currency, new.base_currency, current_date), 1)
  where space_id = new.id and expense_id is null;
  return new;
end; $$;
create trigger spaces_convert_planned after update of base_currency on public.spaces
  for each row when (old.base_currency is distinct from new.base_currency) execute function public.convert_planned_charges();

-- Borrar una categoría moviendo sus movimientos también mueve sus cargos previstos
create or replace function public.delete_category(p_id uuid, p_move_to uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.categories; v_fund uuid;
begin
  select * into c from public.categories where id = p_id;
  if not found then return; end if;
  if auth.uid() is null or not public.is_full_member(c.space_id) then raise exception 'No autorizado'; end if;
  if c.system_key is not null then raise exception 'Las categorías de Fifti no se borran: se pueden ocultar'; end if;
  if p_move_to is not null then
    select fund_id into v_fund from public.categories where id = p_move_to and space_id = c.space_id and id <> p_id;
    if not found then raise exception 'No autorizado'; end if;
  end if;
  perform set_config('fifti.reassign', '1', true);
  update public.expenses set category_id = p_move_to where category_id = p_id;
  update public.expense_private_details d set category_id = p_move_to where d.category_id = p_id;
  update public.recurring_expenses set category_id = p_move_to, fund_id = coalesce(v_fund, fund_id) where category_id = p_id;
  update public.planned_charges set category_id = p_move_to where category_id = p_id;
  update public.favorites set category_id = p_move_to where category_id = p_id;
  -- Sin destino, las reglas que apuntaban a ella se van con la categoría
  if p_move_to is not null then
    update public.category_rules set category_id = p_move_to, fund_id = v_fund where category_id = p_id;
  end if;
  delete from public.categories where id = p_id;
  perform set_config('fifti.reassign', '', true);
  insert into public.audit_log (space_id, actor, table_name, row_id, action, diff)
  values (c.space_id, auth.uid(), 'categories', p_id, 'delete', jsonb_build_object('moved', p_move_to is not null));
end; $$;

-- Al vaciar un espacio también se van sus gastos previstos
create or replace function public.clear_space(p_space uuid, p_delete_accounts boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare uid uuid := auth.uid(); sp public.spaces; v_users jsonb; v_account uuid; v_accounts integer := 0; v_mine uuid[];
begin
  if uid is null or public.is_guest_user() then raise exception 'No autorizado'; end if;
  select * into sp from public.spaces where id = p_space;
  if not found or sp.created_by is distinct from uid
     or not exists (select 1 from public.space_members m where m.space_id = p_space and m.user_id = uid and m.role = 'owner') then
    raise exception 'No autorizado';
  end if;
  if sp.archived_at is not null then raise exception 'Este espacio está archivado'; end if;
  select coalesce(jsonb_agg(m.user_id), '[]'::jsonb) into v_users
    from public.space_members m where m.space_id = p_space and m.user_id is not null and m.user_id <> uid;
  -- Lo mío y lo común del espacio; las cuentas propias de otras personas quedan como están
  select coalesce(array_agg(id), '{}') into v_mine from public.accounts where space_id = p_space and (owner_user_id = uid or kind = 'shared');
  delete from public.monthly_plans where space_id = p_space;
  delete from public.settlements where space_id = p_space;
  delete from public.cross_offset_lines where space_id = p_space;
  delete from public.contributions where space_id = p_space;
  delete from public.contribution_rules where space_id = p_space;
  delete from public.savings_goals where space_id = p_space;
  delete from public.planned_charges where space_id = p_space;
  delete from public.recurring_expenses where space_id = p_space;
  delete from public.income_rules where space_id = p_space;
  delete from public.shopping_lists where space_id = p_space;
  delete from public.incomes where space_id = p_space;
  delete from public.expenses where space_id = p_space;
  delete from public.account_transfers where from_account = any (v_mine) or to_account = any (v_mine);
  delete from public.account_adjustments where account_id = any (v_mine);
  if sp.kind = 'personal' then delete from public.loans where user_id = uid; end if;
  if coalesce(p_delete_accounts, false) then
    for v_account in select id from public.accounts where space_id = p_space and owner_user_id = uid loop
      perform public._delete_account(v_account);
      v_accounts := v_accounts + 1;
    end loop;
    if v_accounts > 0 then
      insert into public.audit_log (space_id, actor, table_name, row_id, action, diff)
      values (p_space, uid, 'accounts', p_space, 'delete', jsonb_build_object('cleared_space', true, 'accounts', v_accounts));
    end if;
  end if;
  return jsonb_build_object('name', sp.name, 'kind', sp.kind, 'others', v_users, 'accounts', v_accounts);
end; $$;

revoke all on function public.pay_charge(uuid, uuid, date, bigint, date), public.unpay_charge(uuid), public.set_charge_skip(uuid, uuid, date, boolean),
  public.save_planned(jsonb), public.delete_planned(uuid) from public, anon;
grant execute on function public.pay_charge(uuid, uuid, date, bigint, date), public.unpay_charge(uuid), public.set_charge_skip(uuid, uuid, date, boolean),
  public.save_planned(jsonb), public.delete_planned(uuid) to authenticated;
revoke all on function public.convert_planned_charges() from public, anon, authenticated;
