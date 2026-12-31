-- v0.8.0: "Report a problem" (docs/decisions.md P12) and the daily usage counts (P11). Only our
-- routes reach these tables, with the service role: row-level security is on and there are no
-- policies, so the app's public key can read and write nothing here. No IP, no account, no
-- identifier is kept in either. Run after the three migrations before it.

-- A report: the rider's text, the app version, and the search as shown only when they ticked
-- "Attach this search" (names and routes, never coordinates). Deleted after 180 days (below).
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  version text not null check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'),
  text text not null check (char_length(text) between 1 and 1000),
  search jsonb check (search is null or octet_length(search::text) <= 24000)
);

create index reports_created_at on public.reports (created_at);

alter table public.reports enable row level security;
revoke all on table public.reports from anon, authenticated;

-- A report kept, unless the Berlin day already has p_limit: then false and nothing kept. Two at
-- once can't pass the limit together: the second waits for the first's lock.
create function public.report_claim(p_version text, p_text text, p_search jsonb, p_limit integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  day_start timestamptz := date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
  used integer;
begin
  perform pg_advisory_xact_lock(hashtext('public.reports'));
  select count(*) into used from public.reports where created_at >= day_start;
  if used >= p_limit then
    return false;
  end if;
  insert into public.reports (version, text, search) values (p_version, p_text, p_search);
  return true;
end;
$$;

-- The usage counts: one number per Berlin day and name ("search", "plan_no_result",
-- "plan_error:<code>", and with the rider's switch on "start", "profile:…", "bike:…",
-- "elevators:…", "station:<name>"). No row per event, no time of day.
create table public.daily_counts (
  day date not null,
  name text not null check (char_length(name) between 1 and 80),
  n integer not null default 0 check (n >= 0),
  primary key (day, name)
);

alter table public.daily_counts enable row level security;
revoke all on table public.daily_counts from anon, authenticated;

-- One more for each name today (each once per call); a name new today only while the day has
-- fewer than p_limit names.
create function public.count_add(p_names text[], p_limit integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Europe/Berlin')::date;
  item text;
  names_today integer;
begin
  perform pg_advisory_xact_lock(hashtext('public.daily_counts'));
  for item in select distinct unnest(coalesce(p_names, '{}'::text[])) loop
    update public.daily_counts set n = n + 1 where day = today and name = item;
    if not found then
      select count(*) into names_today from public.daily_counts where day = today;
      if names_today < p_limit then
        insert into public.daily_counts (day, name, n) values (today, item, 1);
      end if;
    end if;
  end loop;
end;
$$;

-- Only our server (the service role) runs these.
revoke all on function public.report_claim (text, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.count_add (text[], integer) from public, anon, authenticated;
grant execute on function public.report_claim (text, text, jsonb, integer) to service_role;
grant execute on function public.count_add (text[], integer) to service_role;

-- Every night (UTC): reports older than 180 days are deleted, and a finished day's station counts
-- under 5 too, so no small count of a station is kept.
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'reports-delete-after-180-days',
  '15 2 * * *',
  $$delete from public.reports where created_at < now() - interval '180 days'$$
);

select cron.schedule(
  'daily-counts-prune-small-stations',
  '30 1 * * *',
  $$delete from public.daily_counts where name like 'station:%' and n < 5 and day < (now() at time zone 'Europe/Berlin')::date$$
);
