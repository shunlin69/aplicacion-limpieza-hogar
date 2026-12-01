-- =============================================================
-- Turnos de varios días seguidos ("bloques").
--
-- Para no cargar tanto a quien le toca, un turno puede durar varios
-- días seguidos con la MISMA lista y los MISMOS puntos:
--   lunes y martes        -> lo que antes era del lunes
--   miércoles y jueves    -> lo que antes era del miércoles
--   viernes               -> igual que antes
--
--   * shift_templates.duration_days: días para hacerlo (1 = como antes).
--   * shifts.end_date: último día del turno (copia fija al repartir;
--     la pone la base de datos sola al crear el turno).
--   * Hecho en cualquiera de sus días -> puntos completos.
--   * El plazo para hacerlo tarde sigue siendo "hasta que empieza el
--     siguiente turno de la casa", contado desde el último día. Con
--     lunes-martes y miércoles-jueves seguidos, el bloque del lunes
--     queda "no hecho" el miércoles (ya no hay día de atraso), y el
--     viernes conserva su atraso del fin de semana.
--
-- shift_cutoff() ahora mira el último día del turno, así que el resto
-- de las reglas que lo usan (marcar ítems, terminar, fotos, no hechos,
-- quejas) quedan bien sin cambiarlas.
-- =============================================================

-- 1. Días para hacer cada turno
alter table public.shift_templates
  add column duration_days int not null default 1 check (duration_days between 1 and 7);

-- 2. Último día de cada turno ya repartido (los antiguos duran un día)
alter table public.shifts add column end_date date;
update public.shifts set end_date = date;
alter table public.shifts alter column end_date set not null;
alter table public.shifts add constraint shifts_end_date_check check (end_date >= date);

-- Al repartir, el último día sale de los días que da el turno en ese momento
create or replace function public.set_shift_end_date()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.end_date is null then
    select new.date + (t.duration_days - 1) into new.end_date
    from public.shift_templates t where t.id = new.template_id;
    new.end_date := coalesce(new.end_date, new.date);
  end if;
  return new;
end;
$$;
revoke execute on function public.set_shift_end_date() from public, anon, authenticated;
create trigger set_shift_end_date before insert on public.shifts
  for each row execute function public.set_shift_end_date();

-- 3. Turnos que se armaron marcando dos días seguidos (ej: lunes + martes)
--    pasan a ser UN turno de dos días que empieza el primero.
update public.shift_templates
set duration_days = 2,
    weekdays = array[least(weekdays[1], weekdays[2])],
    name = case name when 'Lunes' then 'Lunes y martes' when 'Miércoles' then 'Miércoles y jueves' else name end
where recurrence = 'weekly' and cardinality(weekdays) = 2 and abs(weekdays[2] - weekdays[1]) = 1;

-- Los turnos pendientes que aún no empiezan toman los días nuevos
update public.shifts s
set end_date = s.date + (t.duration_days - 1)
from public.shift_templates t
where t.id = s.template_id and t.duration_days > 1 and s.status = 'pending'
  and s.date >= public.household_today(s.household_id);

-- 4. Plazo: el siguiente día en que EMPIEZA un turno de la casa, contado
--    desde el último día del turno que empieza en p_date.
create or replace function public.shift_cutoff(p_household uuid, p_date date)
returns date language plpgsql stable security definer set search_path = '' as $$
declare
  v_end date;
  v_next date;
begin
  select greatest(p_date, max(s.end_date)) into v_end
  from public.shifts s where s.household_id = p_household and s.date = p_date;
  v_end := coalesce(v_end, p_date);
  select min(g.d)::date into v_next
  from generate_series(v_end + 1, v_end + 60, interval '1 day') as g(d)
  join public.shift_templates t on t.household_id = p_household and t.active
  where (t.recurrence = 'weekly' and extract(isodow from g.d)::int = any (t.weekdays))
     or (t.recurrence = 'every_n_days' and g.d::date >= t.anchor_date
         and (g.d::date - t.anchor_date) % t.interval_days = 0);
  return coalesce(v_next, v_end + 7);
end;
$$;

-- 5. Terminar: puntos completos en cualquiera de los días del turno
create or replace function public.complete_shift(p_shift uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_s public.shifts;
  v_today date;
  v_status public.shift_status;
  v_delta int;
  v_missing int;
begin
  v_s := public.lock_own_shift(p_shift);
  select count(*) into v_missing
  from jsonb_array_elements(v_s.snapshot -> 'spaces') sp,
       jsonb_array_elements(coalesce(sp -> 'items', '[]')) it
  where not exists (select 1 from public.shift_checks c where c.shift_id = p_shift and c.item_id = it ->> 'id' and c.checked);
  if v_missing = 1 then raise exception 'Te falta 1 cosa de la lista'; end if;
  if v_missing > 1 then raise exception 'Te faltan % cosas de la lista', v_missing; end if;
  if (select require_photo from public.households where id = v_s.household_id)
     and not exists (select 1 from public.shift_photos where shift_id = p_shift) then
    raise exception 'Agrega al menos una foto de respaldo para terminar';
  end if;

  v_today := public.household_today(v_s.household_id);
  if v_today <= v_s.end_date then
    v_status := 'done';
    v_delta := v_s.points;
  else
    v_status := 'late_done';
    v_delta := round(v_s.points / 2.0);
  end if;

  update public.shifts set status = v_status, completed_at = now(), completed_by = auth.uid() where id = p_shift;
  insert into public.points_ledger (household_id, member_id, shift_id, delta, kind)
  values (v_s.household_id, v_s.assigned_member_id, p_shift, v_delta,
          case when v_status = 'done' then 'turno_hecho' else 'turno_tarde' end);
  insert into public.activity_log (household_id, actor_user_id, verb, payload)
  values (v_s.household_id, auth.uid(), case when v_status = 'done' then 'turno_hecho' else 'turno_tarde' end,
          jsonb_build_object('turno', p_shift, 'fecha', v_s.date, 'puntos', v_delta,
                             'fotos', (select count(*) from public.shift_photos where shift_id = p_shift)));
  return jsonb_build_object('status', v_status, 'points', v_delta);
end;
$$;

-- 6. Textos de avisos: "lunes", "lunes y martes", "lunes a miércoles"
create or replace function public.dias_es(p_from date, p_to date)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_to is null or p_to <= p_from then public.dia_es(p_from)
    when p_to = p_from + 1 then public.dia_es(p_from) || ' y ' || public.dia_es(p_to)
    else public.dia_es(p_from) || ' a ' || public.dia_es(p_to)
  end;
$$;

-- Plantillas nuevas: lunes y martes, miércoles y jueves, viernes
create or replace function public.seed_household_defaults(p_household uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_cocina uuid; v_living uuid; v_comedor uuid; v_bano uuid;
  v_lun uuid; v_mie uuid; v_vie uuid;
begin
  if exists (select 1 from public.spaces where household_id = p_household) then
    return; -- ya tiene espacios: no duplica
  end if;

  insert into public.spaces (household_id, name, icon, difficulty, minutes, sort_order)
    values (p_household, 'Cocina', '🍳', 3, 40, 1) returning id into v_cocina;
  insert into public.spaces (household_id, name, icon, difficulty, minutes, sort_order)
    values (p_household, 'Baño', '🛁', 3, 30, 2) returning id into v_bano;
  insert into public.spaces (household_id, name, icon, difficulty, minutes, sort_order)
    values (p_household, 'Living', '🛋️', 2, 25, 3) returning id into v_living;
  insert into public.spaces (household_id, name, icon, difficulty, minutes, sort_order)
    values (p_household, 'Comedor', '🍽️', 1, 20, 4) returning id into v_comedor;

  insert into public.space_checklist_items (household_id, space_id, label, sort_order)
  select p_household, s, l, o from (values
    (v_cocina, 'Lavar y guardar la loza', 1),
    (v_cocina, 'Limpiar mesón y cocina (encimera)', 2),
    (v_cocina, 'Limpiar lavaplatos', 3),
    (v_cocina, 'Limpiar puertas del refrigerador y microondas', 4),
    (v_cocina, 'Sacar la basura y cambiar bolsa', 5),
    (v_cocina, 'Barrer y trapear el piso', 6),
    (v_bano, 'Limpiar WC por dentro y por fuera', 1),
    (v_bano, 'Limpiar lavamanos y llave', 2),
    (v_bano, 'Limpiar espejo', 3),
    (v_bano, 'Limpiar ducha o tina', 4),
    (v_bano, 'Vaciar papelero', 5),
    (v_bano, 'Reponer papel higiénico', 6),
    (v_bano, 'Barrer y trapear el piso', 7),
    (v_living, 'Ordenar cosas fuera de lugar', 1),
    (v_living, 'Sacudir muebles y superficies', 2),
    (v_living, 'Ordenar cojines y mantas', 3),
    (v_living, 'Aspirar o barrer el piso', 4),
    (v_living, 'Trapear el piso', 5),
    (v_comedor, 'Limpiar la mesa', 1),
    (v_comedor, 'Limpiar sillas', 2),
    (v_comedor, 'Barrer bajo la mesa', 3),
    (v_comedor, 'Trapear el piso', 4)
  ) as t(s, l, o);

  insert into public.shift_templates (household_id, name, weekdays, duration_days, sort_order)
    values (p_household, 'Lunes y martes', '{1}', 2, 1) returning id into v_lun;
  insert into public.shift_templates (household_id, name, weekdays, duration_days, sort_order)
    values (p_household, 'Miércoles y jueves', '{3}', 2, 2) returning id into v_mie;
  insert into public.shift_templates (household_id, name, weekdays, duration_days, sort_order)
    values (p_household, 'Viernes', '{5}', 1, 3) returning id into v_vie;

  insert into public.shift_template_spaces (household_id, shift_template_id, space_id) values
    (p_household, v_lun, v_bano), (p_household, v_lun, v_living),
    (p_household, v_mie, v_living), (p_household, v_mie, v_comedor), (p_household, v_mie, v_cocina),
    (p_household, v_vie, v_bano), (p_household, v_vie, v_living);
end;
$$;
revoke execute on function public.seed_household_defaults(uuid) from public, anon, authenticated;

-- 7. Recordatorios con turnos de varios días
--   Domingo 20:00            -> resumen ("te toca lunes y martes (Baño y Living)")
--   Primer día, a tu hora    -> "Hoy empieza tu turno" (o "Hoy te toca" si es de un día)
--   Último día, a tu hora    -> "Último día de tu turno" (si dura varios días y sigue pendiente)
--   Último día, 21:00        -> si sigue pendiente
--   Días de atraso           -> a su hora, mientras aún pueda ganar la mitad
create or replace function public.enqueue_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  h record;
  m record;
  s record;
  v_local timestamp;
  v_today date;
  v_time time;
  v_next date;
  v_list text;
  v_body text;
  v_cutoff date;
  v_before int;
begin
  select count(*) into v_before from public.notification_log;
  for h in select id, timezone from public.households where rotation_start is not null loop
    v_local := now() at time zone h.timezone;
    v_today := v_local::date;
    v_time := v_local::time;

    -- 1. Domingo 20:00: resumen de la semana que viene
    if extract(isodow from v_today) = 7 and v_time >= '20:00' then
      v_next := v_today + 1;
      if exists (select 1 from public.shifts where household_id = h.id and week_start = v_next) then
        for m in select hm.id, hm.user_id, hm.participates from public.household_members hm where hm.household_id = h.id loop
          if m.participates then
            select string_agg(public.dias_es(x.date, x.end_date) || ' (' || public.spaces_text(x.snapshot) || ')', ', ' order by x.date)
              into v_list from public.shifts x where x.household_id = h.id and x.week_start = v_next and x.assigned_member_id = m.id;
            v_body := case when v_list is null then 'Esta semana descansas 😴 ¡Disfrútalo!'
                           else 'Esta semana te toca: ' || v_list || '.' end;
          else
            select string_agg(public.dias_es(x.date, x.end_date) || ': ' || coalesce(p.display_name, 'sin asignar'), ' · ' order by x.date)
              into v_list
              from public.shifts x
              left join public.household_members a on a.id = x.assigned_member_id
              left join public.profiles p on p.id = a.user_id
              where x.household_id = h.id and x.week_start = v_next;
            v_body := 'Turnos de la semana: ' || coalesce(v_list, 'sin turnos') || '.';
          end if;
          perform public.queue_notification(h.id, m.user_id, 'resumen_semanal', 'resumen:' || v_next || ':' || m.user_id,
            '📅 Tu semana de limpieza', v_body, './#/semana');
        end loop;
      end if;
    end if;

    -- 2 y 3. Durante los días del turno: el primero y el último a la hora
    --        elegida, y el último a las 21:00 si sigue pendiente
    for s in
      select x.id, x.date, x.end_date, x.points, x.snapshot, a.user_id, a.reminder_time
      from public.shifts x join public.household_members a on a.id = x.assigned_member_id
      where x.household_id = h.id and v_today between x.date and x.end_date and x.status = 'pending'
    loop
      if v_today = s.end_date and v_time >= '21:00' then
        perform public.queue_notification(h.id, s.user_id, 'turno_pendiente', 'pendiente:' || s.id,
          '⏰ Tu turno sigue pendiente',
          'Termínalo antes de medianoche para ganar los ' || s.points || ' pts completos.');
      elsif v_time >= s.reminder_time then
        if v_today = s.date then
          perform public.queue_notification(h.id, s.user_id, 'turno_hoy', 'dia:' || s.id,
            case when s.end_date > s.date then '🧽 Hoy empieza tu turno' else '🧽 Hoy te toca limpiar' end,
            public.spaces_text(s.snapshot) || ' · ' || s.points || ' pts.'
              || case when s.end_date > s.date then ' Tienes hasta el ' || public.dia_es(s.end_date) || ' para hacerlo.'
                      else ' ¡Tú puedes!' end);
        elsif v_today = s.end_date then
          perform public.queue_notification(h.id, s.user_id, 'turno_ultimo_dia', 'ultimo:' || s.id,
            '🧽 Último día de tu turno',
            public.spaces_text(s.snapshot) || ' · Termínalo hoy para ganar los ' || s.points || ' pts completos.');
        end if;
      end if;
    end loop;

    -- 4. Turnos atrasados: un aviso por día a su hora, mientras aún valgan la mitad
    for s in
      select x.id, x.date, x.end_date, x.points, a.user_id, a.reminder_time
      from public.shifts x join public.household_members a on a.id = x.assigned_member_id
      where x.household_id = h.id and x.end_date < v_today and x.status = 'pending'
    loop
      v_cutoff := public.shift_cutoff(h.id, s.date);
      if v_today < v_cutoff and v_time >= s.reminder_time then
        perform public.queue_notification(h.id, s.user_id, 'turno_atrasado', 'atrasado:' || s.id || ':' || v_today,
          '⏰ Turno atrasado',
          'Tu turno del ' || public.dias_es(s.date, s.end_date) || ' sigue pendiente. Termínalo antes del ' || public.dia_es(v_cutoff)
            || ' y ganas la mitad (' || round(s.points / 2.0) || ' pts).');
      end if;
    end loop;
  end loop;
  return (select count(*) from public.notification_log) - v_before;
end;
$$;

-- 8. Avisos de cambios de turno: nombran todos los días del turno
create or replace function public.notify_swap()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_req text;
  v_tgt text;
  v_req_user uuid;
  v_tgt_user uuid;
  v_date date;
  v_end date;
  v_tdate date;
  v_tend date;
  v_dias text;
  v_tdias text;
  v_what text;
  v_key text := 'swap:' || new.id || ':' || new.status || ':';
  a record;
begin
  if tg_op = 'UPDATE' and new.status = old.status then return new; end if;
  select p.display_name, hm.user_id into v_req, v_req_user
    from public.household_members hm join public.profiles p on p.id = hm.user_id where hm.id = new.requester_member_id;
  select p.display_name, hm.user_id into v_tgt, v_tgt_user
    from public.household_members hm join public.profiles p on p.id = hm.user_id where hm.id = new.target_member_id;
  select date, end_date into v_date, v_end from public.shifts where id = new.shift_id;
  select date, end_date into v_tdate, v_tend from public.shifts where id = new.target_shift_id;
  v_dias := public.dias_es(v_date, v_end);
  v_tdias := public.dias_es(v_tdate, v_tend);
  v_what := case when new.target_shift_id is null
    then v_tgt || ' cubre a ' || v_req || ' el ' || v_dias || ' ' || to_char(v_date, 'DD/MM')
    else v_req || ' (' || v_dias || ') ⇄ ' || v_tgt || ' (' || v_tdias || ')' end;

  if tg_op = 'INSERT' then
    perform public.queue_notification(new.household_id, v_tgt_user, 'cambio', v_key || v_tgt_user,
      '🔄 Te piden un cambio de turno',
      v_req || case when new.target_shift_id is null
        then ' te pide que lo cubras el ' || v_dias || ' ' || to_char(v_date, 'DD/MM') || ' (te quedaría debiendo uno).'
        else ' te pide cambiar su turno del ' || v_dias || ' por tu turno del ' || v_tdias || '.' end);
  elsif new.status = 'pending_admin' then
    perform public.queue_notification(new.household_id, v_req_user, 'cambio', v_key || v_req_user,
      '🤝 ' || v_tgt || ' aceptó tu cambio', 'Ahora falta la aprobación de un admin.');
    -- Admins que no son parte del cambio (si no hay, todos los admins)
    for a in
      select hm.user_id from public.household_members hm
      where hm.household_id = new.household_id and hm.role = 'admin'
        and (hm.id not in (new.requester_member_id, new.target_member_id) or not exists (
          select 1 from public.household_members o
          where o.household_id = new.household_id and o.role = 'admin' and o.id not in (new.requester_member_id, new.target_member_id)))
    loop
      perform public.queue_notification(new.household_id, a.user_id, 'cambio', v_key || a.user_id,
        '🔄 Cambio por aprobar', v_what || '. Ambos están de acuerdo; falta tu aprobación.');
    end loop;
  elsif new.status = 'rejected' and new.decided_at is null then
    perform public.queue_notification(new.household_id, v_req_user, 'cambio', v_key || v_req_user,
      '🙅 ' || v_tgt || ' no puede hacer el cambio', 'Tu turno del ' || v_dias || ' sigue igual.');
  elsif new.status in ('approved', 'rejected') then
    perform public.queue_notification(new.household_id, v_req_user, 'cambio', v_key || v_req_user,
      case when new.status = 'approved' then '✅ Cambio aprobado' else '⛔ Cambio no aprobado' end, v_what || '.', './#/semana');
    perform public.queue_notification(new.household_id, v_tgt_user, 'cambio', v_key || v_tgt_user,
      case when new.status = 'approved' then '✅ Cambio aprobado' else '⛔ Cambio no aprobado' end, v_what || '.', './#/semana');
  elsif new.status = 'cancelled' and old.status = 'pending_target' then
    perform public.queue_notification(new.household_id, v_tgt_user, 'cambio', v_key || v_tgt_user,
      '✖️ ' || v_req || ' canceló su pedido', 'Ya no necesitas responder.');
  end if;
  perform public.kick_push();
  return new;
end;
$$;
