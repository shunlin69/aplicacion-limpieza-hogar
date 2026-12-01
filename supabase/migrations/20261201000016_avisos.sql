-- =============================================================
-- Avisos del hogar.
--
-- Un admin escribe un aviso (ej: "cambiaron los turnos") y le llega a
-- todos los integrantes como notificación. En la app aparece arriba en
-- Hoy hasta que cada uno toca "¡Entendido!". Queda registrado quién lo
-- abrió (lo vio en la app) y quién lo leyó (tocó "¡Entendido!").
-- Cuando todos lo leyeron, a quien lo escribió le llega un aviso.
--
-- Deben leerlo todos los integrantes que ya estaban cuando se envió,
-- menos quien lo escribió.
-- =============================================================

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  author_member_id uuid references public.household_members (id) on delete set null,
  title text not null check (char_length(title) between 3 and 80),
  body text not null check (char_length(body) between 3 and 800),
  created_at timestamptz not null default now(),
  all_read_at timestamptz -- cuándo terminaron de leerlo todos
);
create index on public.announcements (household_id, created_at desc);

create table public.announcement_reads (
  announcement_id uuid not null references public.announcements (id) on delete cascade,
  member_id uuid not null references public.household_members (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  seen_at timestamptz not null default now(), -- lo vio en la app
  read_at timestamptz, -- tocó "¡Entendido!"
  primary key (announcement_id, member_id)
);
create index on public.announcement_reads (household_id);

alter table public.announcements enable row level security;
alter table public.announcement_reads enable row level security;
create policy "integrantes leen" on public.announcements for select to authenticated using (public.is_member(household_id));
create policy "integrantes leen" on public.announcement_reads for select to authenticated using (public.is_member(household_id));
-- Altas y cambios solo por las funciones de abajo

-- ¿Este integrante debe leer el aviso? (ya estaba en el hogar y no lo escribió)
create or replace function public.announcement_recipient(p_a public.announcements, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members m
    where m.id = p_member and m.household_id = p_a.household_id
      and m.id is distinct from p_a.author_member_id and m.joined_at <= p_a.created_at
  );
$$;

-- Publica un aviso y lo manda como notificación a todos (uso interno)
create or replace function public.publish_announcement(p_household uuid, p_author uuid, p_title text, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_a public.announcements;
  v_snip text;
  m record;
begin
  insert into public.announcements (household_id, author_member_id, title, body)
  values (p_household, p_author, trim(p_title), trim(p_body))
  returning * into v_a;
  -- En la notificación va el primer párrafo, cortado en una palabra si es largo
  v_snip := split_part(v_a.body, E'\n', 1);
  if char_length(v_snip) > 120 then v_snip := regexp_replace(left(v_snip, 120), '\s+\S*$', '') || '…'; end if;
  for m in
    select hm.id, hm.user_id from public.household_members hm
    where hm.household_id = p_household and public.announcement_recipient(v_a, hm.id)
  loop
    perform public.queue_notification(p_household, m.user_id, 'aviso', 'aviso:' || v_a.id || ':' || m.user_id,
      '📣 ' || v_a.title,
      v_snip || ' Ábrelo en la app y toca ¡Entendido!');
  end loop;
  perform public.kick_push();
  return v_a.id;
end;
$$;

-- Un admin envía un aviso desde la app
create or replace function public.create_announcement(p_household uuid, p_title text, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin(p_household) then raise exception 'Solo un admin puede enviar avisos'; end if;
  if char_length(trim(coalesce(p_title, ''))) < 3 then raise exception 'Ponle un título al aviso'; end if;
  if char_length(trim(coalesce(p_body, ''))) < 3 then raise exception 'Escribe el mensaje del aviso'; end if;
  if char_length(trim(p_title)) > 80 then raise exception 'El título puede tener hasta 80 letras'; end if;
  if char_length(trim(p_body)) > 800 then raise exception 'El mensaje puede tener hasta 800 letras'; end if;
  return public.publish_announcement(p_household, public.my_member_id(p_household), p_title, p_body);
end;
$$;

-- Marca el aviso como visto (al aparecer en la app) o leído (al tocar "¡Entendido!").
-- Cuando lo leyeron todos, le avisa a quien lo escribió.
create or replace function public.mark_announcement(p_id uuid, p_confirm boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.announcements;
  v_me uuid;
  v_total int;
  v_read int;
  v_author uuid;
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found or not public.is_member(v_a.household_id) then raise exception 'Aviso no encontrado'; end if;
  v_me := public.my_member_id(v_a.household_id);
  if not public.announcement_recipient(v_a, v_me) then return; end if; -- quien lo escribió no cuenta

  insert into public.announcement_reads (announcement_id, member_id, household_id, read_at)
  values (p_id, v_me, v_a.household_id, case when p_confirm then now() end)
  on conflict (announcement_id, member_id) do update
    set read_at = coalesce(public.announcement_reads.read_at, excluded.read_at);

  if v_a.all_read_at is null then
    select count(*) into v_total from public.household_members hm
      where hm.household_id = v_a.household_id and public.announcement_recipient(v_a, hm.id);
    select count(*) into v_read from public.announcement_reads r
      join public.household_members hm on hm.id = r.member_id
      where r.announcement_id = p_id and r.read_at is not null;
    if v_read >= v_total then
      update public.announcements set all_read_at = now() where id = p_id;
      select user_id into v_author from public.household_members where id = v_a.author_member_id;
      if v_author is not null then
        perform public.queue_notification(v_a.household_id, v_author, 'aviso_leido', 'aviso_leido:' || p_id,
          '✅ Todos leyeron tu aviso',
          '“' || v_a.title || '”: lo leyeron las ' || v_total || ' personas del hogar.', './#/ajustes');
        perform public.kick_push();
      end if;
    end if;
  end if;
end;
$$;

revoke execute on function public.announcement_recipient(public.announcements, uuid) from public, anon, authenticated;
revoke execute on function public.publish_announcement(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.create_announcement(uuid, text, text) from public, anon;
revoke execute on function public.mark_announcement(uuid, boolean) from public, anon;
grant execute on function public.create_announcement(uuid, text, text) to authenticated;
grant execute on function public.mark_announcement(uuid, boolean) to authenticated;

alter publication supabase_realtime add table public.announcements, public.announcement_reads;
