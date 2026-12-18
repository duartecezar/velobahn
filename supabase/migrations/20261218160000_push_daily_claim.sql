-- A date edit must not reset the once-per-phone, per-Berlin-day reminder guard.
-- Keep the existing function's invoker security, restricted grants and empty search path.
create or replace function public.push_upsert(p_endpoint text, p_p256dh text, p_auth text, p_ticket_end date)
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
      updated_at = now();
$$;
