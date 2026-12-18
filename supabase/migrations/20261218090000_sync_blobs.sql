-- Sync (v0.6): one locked copy per account. The server can't read it: the phone locks it with the
-- rider's sync key before sending it (lib/sync-crypto.ts). Only our routes reach this table, with
-- the service role: row-level security is on and there are no policies, so the app's public key
-- can read and write nothing here. Deleting the account (auth.users) deletes its copy.

create table public.sync_blobs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Counts the puts, from 1; a put names the version it was merged from.
  version bigint not null check (version > 0),
  -- The 12-byte IV and the locked bytes, in base64.
  iv text not null check (length(iv) = 16),
  ciphertext text not null,
  -- The locked bytes' size: at most 5 MB.
  size integer not null check (size > 0 and size <= 5000000),
  updated_at timestamptz not null default now()
);

alter table public.sync_blobs enable row level security;
revoke all on table public.sync_blobs from anon, authenticated;

-- How many fetches and puts each account made per day (UTC): the routes' daily limits, shared by
-- every server instance. Older days are dropped as a new day starts.
create table public.sync_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  gets integer not null default 0,
  puts integer not null default 0,
  primary key (user_id, day)
);

alter table public.sync_usage enable row level security;
revoke all on table public.sync_usage from anon, authenticated;

-- Counts one fetch or put for today (UTC) in one statement; the count after it.
create function public.sync_count(p_user uuid, p_put boolean)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'utc')::date;
  used integer;
begin
  delete from public.sync_usage where user_id = p_user and day < today;
  insert into public.sync_usage (user_id, day, gets, puts)
  values (p_user, today, case when p_put then 0 else 1 end, case when p_put then 1 else 0 end)
  on conflict (user_id, day) do update
  set gets = public.sync_usage.gets + case when p_put then 0 else 1 end,
      puts = public.sync_usage.puts + case when p_put then 1 else 0 end
  returning case when p_put then puts else gets end into used;
  return used;
end;
$$;

-- A fetch, counted: one row, limited once over p_limit today; otherwise the copy (version null: none).
create function public.sync_get(p_user uuid, p_limit integer)
returns table (limited boolean, version bigint, iv text, ciphertext text, size integer, updated_at timestamptz)
language plpgsql
set search_path = ''
as $$
begin
  if public.sync_count(p_user, false) > p_limit then
    return query select true, null::bigint, null::text, null::text, null::integer, null::timestamptz;
    return;
  end if;
  return query
    select false, b.version, b.iv, b.ciphertext, b.size, b.updated_at
    from (select 1) as one
    left join public.sync_blobs b on b.user_id = p_user;
end;
$$;

-- A put, counted, in one call: -1 once over p_limit today; the new version; or null when
-- p_if_version isn't the copy's version (0: there is no copy yet). Two phones can't both win the
-- same version.
create function public.sync_put(p_user uuid, p_if_version bigint, p_iv text, p_ciphertext text, p_size integer, p_limit integer)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  next_version bigint;
begin
  if public.sync_count(p_user, true) > p_limit then
    return -1;
  end if;
  if p_if_version = 0 then
    insert into public.sync_blobs (user_id, version, iv, ciphertext, size)
    values (p_user, 1, p_iv, p_ciphertext, p_size)
    on conflict (user_id) do nothing
    returning version into next_version;
  else
    update public.sync_blobs
    set version = version + 1, iv = p_iv, ciphertext = p_ciphertext, size = p_size, updated_at = now()
    where user_id = p_user and version = p_if_version
    returning version into next_version;
  end if;
  return next_version;
end;
$$;

-- Only our server (the service role) runs these.
revoke all on function public.sync_count (uuid, boolean) from public, anon, authenticated;
revoke all on function public.sync_get (uuid, integer) from public, anon, authenticated;
revoke all on function public.sync_put (uuid, bigint, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.sync_count (uuid, boolean) to service_role;
grant execute on function public.sync_get (uuid, integer) to service_role;
grant execute on function public.sync_put (uuid, bigint, text, text, integer, integer) to service_role;
