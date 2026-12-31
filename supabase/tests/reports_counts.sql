-- Run after the migrations in an isolated database (v0.8.0). Everything is rolled back.
begin;
do $$
declare
  kept boolean;
  n_reports integer;
  counted integer;
  names integer;
begin
  -- Only the service role runs them.
  if has_function_privilege('anon', 'public.report_claim(text,text,jsonb,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.report_claim(text,text,jsonb,integer)', 'execute')
    or not has_function_privilege('service_role', 'public.report_claim(text,text,jsonb,integer)', 'execute') then
    raise exception 'report_claim must remain restricted to service_role';
  end if;
  if has_function_privilege('anon', 'public.count_add(text[],integer)', 'execute')
    or has_function_privilege('authenticated', 'public.count_add(text[],integer)', 'execute')
    or not has_function_privilege('service_role', 'public.count_add(text[],integer)', 'execute') then
    raise exception 'count_add must remain restricted to service_role';
  end if;
  if has_table_privilege('anon', 'public.reports', 'select') or has_table_privilege('anon', 'public.daily_counts', 'select') then
    raise exception 'the public key must not read the tables';
  end if;

  -- The day's limit: two kept, the third refused.
  delete from public.reports;
  kept := public.report_claim('0.8.0', 'The S41 card shows no platform.', null, 2);
  if not kept then raise exception 'expected the first report kept'; end if;
  kept := public.report_claim('0.8.0', 'Second.', '{"from":"S Westend","to":"Mauerpark","routes":[]}'::jsonb, 2);
  if not kept then raise exception 'expected the second report kept'; end if;
  kept := public.report_claim('0.8.0', 'Third.', null, 2);
  if kept then raise exception 'the day''s limit let a third report through'; end if;
  select count(*) into n_reports from public.reports;
  if n_reports <> 2 then raise exception 'expected 2 reports, got %', n_reports; end if;

  -- What a report may hold.
  begin
    perform public.report_claim('not a version', 'x', null, 100);
    raise exception 'a bad version was kept';
  exception when check_violation then null;
  end;
  begin
    perform public.report_claim('0.8.0', '', null, 100);
    raise exception 'an empty text was kept';
  exception when check_violation then null;
  end;

  -- Older than 180 days goes (the nightly job's statement).
  update public.reports set created_at = now() - interval '181 days' where text = 'Second.';
  delete from public.reports where created_at < now() - interval '180 days';
  select count(*) into n_reports from public.reports;
  if n_reports <> 1 then raise exception 'expected the old report deleted'; end if;

  -- Counts: one more per name per call, a name once per call, and no new name past the limit.
  delete from public.daily_counts;
  perform public.count_add(array['search', 'search', 'station:S Westend'], 3);
  perform public.count_add(array['search', 'plan_no_result', 'station:S+U Gesundbrunnen'], 3);
  select n into counted from public.daily_counts where name = 'search';
  if counted <> 2 then raise exception 'expected search counted twice, got %', counted; end if;
  select count(*) into names from public.daily_counts;
  if names <> 3 then raise exception 'expected the day''s 3 names only, got %', names; end if;

  -- The nightly prune: a finished day's station under 5 goes; other names and today's stay.
  insert into public.daily_counts (day, name, n) values
    (current_date - 2, 'station:S Westend', 4),
    (current_date - 2, 'station:S+U Gesundbrunnen', 5),
    (current_date - 2, 'search', 1);
  delete from public.daily_counts where name like 'station:%' and n < 5 and day < (now() at time zone 'Europe/Berlin')::date;
  if exists (select 1 from public.daily_counts where day = current_date - 2 and name = 'station:S Westend') then
    raise exception 'a station counted 4 times was kept';
  end if;
  if not exists (select 1 from public.daily_counts where day = current_date - 2 and name = 'station:S+U Gesundbrunnen') then
    raise exception 'a station counted 5 times was deleted';
  end if;
  if not exists (select 1 from public.daily_counts where day = current_date - 2 and name = 'search') then
    raise exception 'the prune deleted a count that is not a station';
  end if;
end;
$$;
rollback;
