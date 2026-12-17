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

-- A put in one statement: the new version, or null when p_if_version isn't the copy's version
-- (0: there is no copy yet). Two phones can't both win the same version.
create function public.sync_put(p_user uuid, p_if_version bigint, p_iv text, p_ciphertext text, p_size integer)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  next_version bigint;
begin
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

revoke all on function public.sync_put (uuid, bigint, text, text, integer) from public, anon, authenticated;
grant execute on function public.sync_put (uuid, bigint, text, text, integer) to service_role;
