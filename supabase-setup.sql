begin;

create table if not exists public.tarification_calculations (
  user_id uuid not null references auth.users(id) on delete cascade,
  calculation_id text not null,
  payload jsonb,
  modified_at bigint not null check (modified_at >= 0),
  mutation_id text not null,
  primary key (user_id, calculation_id),
  check (payload is null or coalesce(
    jsonb_typeof(payload) = 'object' and payload->>'id' = calculation_id, false))
);

alter table public.tarification_calculations enable row level security;
revoke all on public.tarification_calculations from public, anon, authenticated;
grant select, insert, update on public.tarification_calculations to authenticated;

drop policy if exists tarification_own_calculations on public.tarification_calculations;
create policy tarification_own_calculations
  on public.tarification_calculations
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.tarification_sync_changes(changes jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.tarification_calculations as saved
    (user_id, calculation_id, payload, modified_at, mutation_id)
  select (select auth.uid()), change.calculation_id, change.payload,
    change.modified_at, change.mutation_id
  from jsonb_to_recordset(changes) as change(
    calculation_id text, payload jsonb, modified_at bigint, mutation_id text
  )
  on conflict (user_id, calculation_id) do update set
    payload = excluded.payload,
    modified_at = excluded.modified_at,
    mutation_id = excluded.mutation_id
  where (excluded.modified_at, excluded.mutation_id) > (saved.modified_at, saved.mutation_id);
$$;

revoke all on function public.tarification_sync_changes(jsonb) from public, anon, authenticated;
grant execute on function public.tarification_sync_changes(jsonb) to authenticated;

commit;
