-- The bike ticket's notifications (v0.6): one row per phone that turned them on. No account and no
-- IP: the phone's push address (endpoint), its two keys, and its ticket's end date. Only our
-- routes reach this table, with the service role: row-level security is on and there are no
-- policies, so the app's public key can read and write nothing here.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique check (length(endpoint) <= 1000),
  p256dh text not null,
  auth text not null,
  -- The ticket's last day, a Berlin calendar date.
  ticket_end date not null,
  -- The Berlin date it was last told: a second cron run that day tells nothing.
  last_sent_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_subscriptions_ticket_end on public.push_subscriptions (ticket_end);

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon, authenticated;

-- Kept by endpoint. A new end date (a ticket renewed) may be told again; the same date keeps when
-- it was last told.
create function public.push_upsert(p_endpoint text, p_p256dh text, p_auth text, p_ticket_end date)
returns void
language sql
set search_path = ''
as $$
  insert into public.push_subscriptions (endpoint, p256dh, auth, ticket_end)
  values (p_endpoint, p_p256dh, p_auth, p_ticket_end)
  on conflict (endpoint) do update
  set p256dh = excluded.p256dh,
      auth = excluded.auth,
      ticket_end = excluded.ticket_end,
      last_sent_on = case when public.push_subscriptions.ticket_end = excluded.ticket_end then public.push_subscriptions.last_sent_on end,
      updated_at = now();
$$;

-- This morning's: ending today or tomorrow and not told today, marked told in the same statement.
-- Two runs at once can't both take a row: the second waits for the first's lock, then finds it told.
create function public.push_claim(p_today date, p_tomorrow date)
returns table (id uuid, endpoint text, p256dh text, auth text, ticket_end date)
language sql
set search_path = ''
as $$
  update public.push_subscriptions s
  set last_sent_on = p_today
  where s.ticket_end in (p_today, p_tomorrow)
    and (s.last_sent_on is null or s.last_sent_on <> p_today)
  returning s.id, s.endpoint, s.p256dh, s.auth, s.ticket_end;
$$;

revoke all on function public.push_upsert (text, text, text, date) from public, anon, authenticated;
revoke all on function public.push_claim (date, date) from public, anon, authenticated;
grant execute on function public.push_upsert (text, text, text, date) to service_role;
grant execute on function public.push_claim (date, date) to service_role;
