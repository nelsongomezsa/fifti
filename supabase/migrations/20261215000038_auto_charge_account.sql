-- Los gastos fijos que se apuntan solos llevan la cuenta de su regla, como al marcarlos «Pagado»: así bajan su saldo.
-- Solo desde ahora: lo ya apuntado no se toca (los saldos pueden haberse ajustado a mano).

create or replace function public.process_recurring()
returns integer language plpgsql security definer set search_path = public, pg_temp
as $$
declare r public.recurring_expenses; c public.planned_charges; n integer := 0; v_run date; v_exp uuid; v_cur char(3); v_creator uuid; v_payer uuid; v_pos integer; v_n integer; i integer; s record; v_skip boolean; v_account uuid;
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
        -- La cuenta solo vale si sigue en este espacio y sin archivar. Sin tipo de cambio para su moneda, el gasto se apunta
        -- igualmente sin cuenta: perder el cobro sería peor
        v_account := (select a.id from public.accounts a where a.id = r.account_id and a.space_id = r.space_id and a.archived_at is null
          and public._fx(v_cur, a.currency, v_run, true) is not null);
        begin
          insert into public.expenses (space_id, client_id, description, category_id, spent_at, amount_cents, currency, amount_base_cents, paid_from, split_mode, recurring_id, account_id, created_by_member)
          values (r.space_id, gen_random_uuid(), r.description, r.category_id, v_run, r.amount_cents, v_cur, r.amount_cents, r.paid_from, 'default', r.id, v_account, v_creator)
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
