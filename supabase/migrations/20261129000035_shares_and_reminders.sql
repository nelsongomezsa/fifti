-- Porcentaje por defecto: al entrar o salir alguien del espacio se vuelve a repartir a partes iguales, también si antes
-- se había ajustado a mano (antes la persona nueva se quedaba sin parte). Reclamar un perfil que ya existía no cambia nada.
create or replace function public._reset_shares_on_members()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_space uuid := case when tg_op = 'DELETE' then old.space_id else new.space_id end;
begin
  -- Al borrar el espacio entero sus miembros caen en cascada: no hay nada que repartir
  if exists (select 1 from public.spaces where id = v_space) then
    update public.spaces set shares_custom = false where id = v_space;
    perform public._rebalance_shares(v_space);
  end if;
  return null;
end; $$;
revoke all on function public._reset_shares_on_members() from public, anon, authenticated;
create trigger members_reset_shares after insert or delete on public.space_members
  for each row execute function public._reset_shares_on_members();

-- El porcentaje solo se cambia con set_default_shares, que exige que todos juntos sumen 100 %
revoke update (default_share_bp) on public.space_members from authenticated;

-- Los espacios que hoy no suman 100 % se reparten a partes iguales
do $$
declare s record;
begin
  for s in select space_id from public.space_members group by space_id having sum(coalesce(default_share_bp, 0)) <> 10000 loop
    update public.spaces set shares_custom = false where id = s.space_id;
    perform public._rebalance_shares(s.space_id);
  end loop;
end $$;

-- «Avisarme antes» de cada gasto fijo: nulo = como diga Notificaciones; 0 = sin aviso; 1, 3 o 7 = esos días antes
alter table public.recurring_expenses add column remind_days smallint check (remind_days in (0, 1, 3, 7));

create or replace function public.set_recurring_reminder(p_id uuid, p_days integer)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_days is not null and p_days not in (0, 1, 3, 7) then raise exception 'Antelación no válida'; end if;
  update public.recurring_expenses set remind_days = p_days where id = p_id and public.is_full_member(space_id);
  if not found then raise exception 'No autorizado'; end if;
end; $$;
revoke all on function public.set_recurring_reminder(uuid, integer) from public, anon;
grant execute on function public.set_recurring_reminder(uuid, integer) to authenticated;
