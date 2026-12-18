-- Run after the migrations in an isolated database. Everything is rolled back.
begin;
do $$
declare
  fixture_endpoint text := 'https://fcm.googleapis.com/fcm/send/review-fixture';
  claimed integer;
begin
  if has_function_privilege('anon', 'public.push_upsert(text,text,text,date)', 'execute')
    or has_function_privilege('authenticated', 'public.push_upsert(text,text,text,date)', 'execute')
    or not has_function_privilege('service_role', 'public.push_upsert(text,text,text,date)', 'execute') then
    raise exception 'push_upsert must remain restricted to service_role';
  end if;
  perform public.push_upsert(fixture_endpoint, 'test-public-key', 'test-auth-key', '2027-01-15');
  select count(*) into claimed from public.push_claim('2027-01-14', '2027-01-15') where push_claim.endpoint = fixture_endpoint;
  if claimed <> 1 then raise exception 'expected the first reminder'; end if;

  -- Editing a date after the morning reminder must not allow another reminder that day.
  perform public.push_upsert(fixture_endpoint, 'test-public-key', 'test-auth-key', '2027-01-14');
  select count(*) into claimed from public.push_claim('2027-01-14', '2027-01-15') where push_claim.endpoint = fixture_endpoint;
  if claimed <> 0 then raise exception 'a date edit allowed two reminders in one day'; end if;

  perform public.push_upsert(fixture_endpoint, 'test-public-key', 'test-auth-key', '2027-01-15');
  select count(*) into claimed from public.push_claim('2027-01-15', '2027-01-16') where push_claim.endpoint = fixture_endpoint;
  if claimed <> 1 then raise exception 'expected the next day reminder'; end if;
end;
$$;
rollback;
