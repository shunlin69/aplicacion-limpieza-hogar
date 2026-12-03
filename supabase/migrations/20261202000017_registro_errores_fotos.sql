-- =============================================================
-- Registro de errores del celular.
-- Cuando una foto no se puede preparar, subir o registrar, la app anota
-- qué paso falló, el tipo y peso del archivo y el navegador. Así se puede
-- encontrar la causa sin pedirle capturas a nadie.
--   * Cada persona solo puede anotar sus propios errores, en su hogar.
--   * Nadie los lee desde la app: se revisan desde Supabase.
--   * Se borran solos a los 60 días (tarea diaria a las 04:30 UTC).
-- =============================================================

create table public.client_errors (
  id bigint generated always as identity primary key,
  household_id uuid references public.households (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  context text not null check (char_length(context) between 1 and 40),
  detail jsonb not null default '{}'::jsonb check (pg_column_size(detail) <= 4000),
  created_at timestamptz not null default now()
);
create index on public.client_errors (created_at desc);
create index on public.client_errors (household_id);
create index on public.client_errors (user_id);

alter table public.client_errors enable row level security;
create policy "cada uno anota sus errores" on public.client_errors
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (household_id is null or public.is_member(household_id)));

-- Solo anotar: ni leer, ni cambiar, ni borrar desde la app
revoke all on public.client_errors from anon, authenticated;
grant insert (household_id, context, detail) on public.client_errors to authenticated;

-- Limpieza: borra lo que tenga más de 60 días
create or replace function public.purge_client_errors()
returns int language sql security definer set search_path = '' as $$
  with d as (delete from public.client_errors where created_at < now() - interval '60 days' returning 1)
  select count(*)::int from d;
$$;
revoke execute on function public.purge_client_errors() from public, anon, authenticated;
select cron.schedule('errores-viejos', '30 4 * * *', $$ select public.purge_client_errors(); $$);
