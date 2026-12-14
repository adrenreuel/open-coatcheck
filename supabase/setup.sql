-- Bag check: Supabase setup. Paste all of this into the SQL editor and press Run.
-- Safe to run again.

create table if not exists public.bags (
  tag  text primary key check (tag ~ '^\d{1,4}$'),
  zone text not null check (zone ~ '^([A-L][1-8]|S[1-6]|FL|FM|FR|AX|AY|AZ|AXF|AXB|AYF|AYB|AZF|AZB)$'),
  at   bigint not null
);

create table if not exists public.history (
  id        text primary key,
  tag       text not null,
  zone      text not null,
  check_in  bigint,
  check_out bigint not null
);
create index if not exists history_out_idx on public.history (check_out desc);

create table if not exists public.config (
  key   text primary key,
  value jsonb not null
);

-- Row-level security: only signed-in staff can read or change anything.
alter table public.bags    enable row level security;
alter table public.history enable row level security;
alter table public.config  enable row level security;

drop policy if exists staff_all on public.bags;
drop policy if exists staff_all on public.history;
drop policy if exists staff_all on public.config;
create policy staff_all on public.bags    for all to authenticated using (true) with check (true);
create policy staff_all on public.history for all to authenticated using (true) with check (true);
create policy staff_all on public.config  for all to authenticated using (true) with check (true);

revoke all on public.bags, public.history, public.config from anon;
grant select, insert, update, delete on public.bags, public.history, public.config to authenticated;

-- Check out: the bag leaves the room and goes into the history (kept to the newest 2000).
create or replace function public.checkout_bag(p_tag text, p_out bigint)
returns void language plpgsql security invoker set search_path = public as $$
declare b public.bags;
begin
  delete from public.bags where tag = p_tag returning * into b;
  if b.tag is null then return; end if;
  insert into public.history (id, tag, zone, check_in, check_out)
  values (b.tag || '-' || b.at, b.tag, b.zone, b.at, p_out)
  on conflict (id) do update set zone = excluded.zone, check_out = excluded.check_out;
  delete from public.history where id in (
    select id from public.history order by check_out desc offset 2000);
end $$;

-- Undo a check out: the bag goes back with its original check-in time.
create or replace function public.undo_checkout(p_id text)
returns void language plpgsql security invoker set search_path = public as $$
declare h public.history;
begin
  delete from public.history where id = p_id returning * into h;
  if h.id is null then return; end if;
  insert into public.bags (tag, zone, at) values (h.tag, h.zone, coalesce(h.check_in, h.check_out))
  on conflict (tag) do update set zone = excluded.zone, at = excluded.at;
end $$;

revoke execute on function public.checkout_bag(text, bigint) from public, anon;
revoke execute on function public.undo_checkout(text) from public, anon;
grant execute on function public.checkout_bag(text, bigint) to authenticated;
grant execute on function public.undo_checkout(text) to authenticated;

-- Live updates between iPads.
do $$
declare t text;
begin
  foreach t in array array['bags', 'history', 'config'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
