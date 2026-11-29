-- El plan continúa solo: un mes sin plan hereda el último, sin duplicar y sin tocar los meses cerrados.
-- `filled_at`: el mes ya tiene su propio reparto (guardado, copiado o vaciado a propósito). La fila que crea el cierre
-- de un mes solo para llevar el sobrante queda en nulo y se rellena después.
-- `copied_from`: mes del que se copió, mientras nadie lo haya cambiado (sirve para el aviso).
alter table public.monthly_plans
  add column filled_at timestamptz,
  add column copied_from date check (copied_from is null or extract(day from copied_from) = 1);

update public.monthly_plans p set filled_at = now()
where exists (select 1 from public.plan_incomes i where i.plan_id = p.id)
   or exists (select 1 from public.plan_allocations a where a.plan_id = p.id and (a.value > 0 or a.planned_cents > 0));

-- Guardar el plan conserva el sobrante que pasó del mes anterior (antes se perdía al editar el reparto)
create or replace function public.save_plan(p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_space uuid := (p ->> 'space_id')::uuid; v_month date := (p ->> 'month')::date; v_id uuid; v_status public.plan_status; v_pct integer; r record;
  v_carry jsonb := '{}'::jsonb;
begin
  if not public.is_full_member(v_space) then raise exception 'No autorizado'; end if;
  if extract(day from v_month) <> 1 then raise exception 'Mes no válido'; end if;
  select id, status into v_id, v_status from public.monthly_plans where space_id = v_space and month = v_month for update;
  if v_id is null then
    insert into public.monthly_plans (space_id, month, notes) values (v_space, v_month, left(p ->> 'notes', 500)) returning id into v_id;
  else
    if v_status = 'closed' then raise exception 'El mes está cerrado: reábrelo para editarlo'; end if;
    update public.monthly_plans set notes = left(p ->> 'notes', 500) where id = v_id;
    select coalesce(jsonb_object_agg(fund_id, carry_cents), '{}'::jsonb) into v_carry from public.plan_allocations where plan_id = v_id and carry_cents > 0;
    delete from public.plan_incomes where plan_id = v_id;
    delete from public.plan_allocations where plan_id = v_id;
  end if;
  update public.monthly_plans set filled_at = now(), copied_from = null where id = v_id;
  for r in select (e ->> 'member_id')::uuid mid, (e ->> 'expected_cents')::bigint amt from jsonb_array_elements(coalesce(p -> 'incomes', '[]'::jsonb)) e loop
    if not exists (select 1 from public.space_members where id = r.mid and space_id = v_space) then raise exception 'Miembro ajeno al espacio'; end if;
    insert into public.plan_incomes (plan_id, member_id, expected_cents) values (v_id, r.mid, r.amt);
  end loop;
  select coalesce(sum((e ->> 'value')::bigint) filter (where e ->> 'mode' = 'percent'), 0) into v_pct from jsonb_array_elements(coalesce(p -> 'allocations', '[]'::jsonb)) e;
  if v_pct > 10000 then raise exception 'Los porcentajes de los fondos superan el 100 %%'; end if;
  for r in select (e ->> 'fund_id')::uuid fid, (e ->> 'mode')::public.alloc_mode md, (e ->> 'value')::bigint val, (e ->> 'planned_cents')::bigint pl
           from jsonb_array_elements(coalesce(p -> 'allocations', '[]'::jsonb)) e loop
    if not exists (select 1 from public.funds where id = r.fid and space_id = v_space) then raise exception 'Fondo ajeno al espacio'; end if;
    insert into public.plan_allocations (plan_id, fund_id, mode, value, planned_cents, carry_cents)
    values (v_id, r.fid, r.md, r.val, r.pl, coalesce((v_carry ->> r.fid::text)::bigint, 0));
    v_carry := v_carry - r.fid::text;
  end loop;
  -- Fondos con sobrante que no venían en el formulario
  insert into public.plan_allocations (plan_id, fund_id, mode, value, planned_cents, carry_cents)
  select v_id, c.key::uuid, 'amount', 0, 0, c.value::bigint from jsonb_each_text(v_carry) c;
  return v_id;
end; $$;

-- Copia en un mes sin reparto el último plan anterior. Devuelve el plan relleno, o nulo si no había nada que hacer.
-- `p_incomes` sustituye el ingreso previsto de quien tiene cobros que se repiten (los de ese mes).
create or replace function public.continue_plan(p_space uuid, p_month date, p_incomes jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare cur public.monthly_plans; src public.monthly_plans; v_id uuid; r record;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_full_member(p_space) then raise exception 'No autorizado'; end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Mes no válido'; end if;
  -- Dos aperturas a la vez (o el cron dos veces) se ponen en fila
  perform pg_advisory_xact_lock(hashtextextended(p_space::text || p_month::text, 0));
  select * into cur from public.monthly_plans where space_id = p_space and month = p_month for update;
  if found and (cur.status = 'closed' or cur.filled_at is not null
      or exists (select 1 from public.plan_allocations where plan_id = cur.id and (value > 0 or planned_cents > 0))) then
    return null;
  end if;
  select * into src from public.monthly_plans m where m.space_id = p_space and m.month < p_month
    and exists (select 1 from public.plan_allocations a where a.plan_id = m.id and (a.value > 0 or a.planned_cents > 0))
    order by m.month desc limit 1;
  if not found then return null; end if;
  v_id := cur.id;
  if v_id is null then
    insert into public.monthly_plans (space_id, month) values (p_space, p_month) returning id into v_id;
  end if;
  update public.monthly_plans set filled_at = now(), copied_from = src.month, notes = coalesce(notes, src.notes) where id = v_id;
  insert into public.plan_incomes (plan_id, member_id, expected_cents)
  select v_id, member_id, expected_cents from public.plan_incomes where plan_id = src.id
  on conflict (plan_id, member_id) do nothing;
  for r in select (e ->> 'member_id')::uuid mid, (e ->> 'expected_cents')::bigint amt from jsonb_array_elements(coalesce(p_incomes, '[]'::jsonb)) e loop
    if not exists (select 1 from public.space_members where id = r.mid and space_id = p_space) then raise exception 'Miembro ajeno al espacio'; end if;
    insert into public.plan_incomes (plan_id, member_id, expected_cents) values (v_id, r.mid, r.amt)
    on conflict (plan_id, member_id) do update set expected_cents = excluded.expected_cents;
  end loop;
  -- El sobrante que ya hubiera en este mes se queda; el del mes de origen no se copia
  insert into public.plan_allocations (plan_id, fund_id, mode, value, planned_cents)
  select v_id, fund_id, mode, value, planned_cents from public.plan_allocations where plan_id = src.id and (value > 0 or planned_cents > 0)
  on conflict (plan_id, fund_id) do update set mode = excluded.mode, value = excluded.value, planned_cents = excluded.planned_cents;
  return v_id;
end; $$;

-- «Empezar de cero»: el mes se queda sin reparto (conservando el sobrante) y no se vuelve a copiar solo
create or replace function public.reset_plan(p_space uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare cur public.monthly_plans; v_id uuid;
begin
  if not public.is_full_member(p_space) then raise exception 'No autorizado'; end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Mes no válido'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_space::text || p_month::text, 0));
  select * into cur from public.monthly_plans where space_id = p_space and month = p_month for update;
  if found and cur.status = 'closed' then raise exception 'El mes está cerrado: reábrelo para editarlo'; end if;
  v_id := cur.id;
  if v_id is null then
    insert into public.monthly_plans (space_id, month) values (p_space, p_month) returning id into v_id;
  end if;
  delete from public.plan_incomes where plan_id = v_id;
  delete from public.plan_allocations where plan_id = v_id and carry_cents = 0;
  update public.plan_allocations set mode = 'amount', value = 0, planned_cents = 0 where plan_id = v_id;
  update public.monthly_plans set filled_at = now(), copied_from = null, notes = null where id = v_id;
end; $$;

revoke all on function public.continue_plan(uuid, date, jsonb) from public, anon;
grant execute on function public.continue_plan(uuid, date, jsonb) to authenticated, service_role;
revoke all on function public.reset_plan(uuid, date) from public, anon;
grant execute on function public.reset_plan(uuid, date) to authenticated;
