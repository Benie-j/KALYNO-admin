create or replace function private.guard_anon_report_user_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Guest reports use a device-local identifier. Never allow the anon API key
  -- to claim the UUID of a registered Supabase account.
  if (auth.jwt() ->> 'role') = 'anon'
     and auth.uid() is null
     and exists (
       select 1
       from auth.users u
       where u.id::text = new.user_id
     )
  then
    raise exception using
      errcode = '42501',
      message = 'anonymous_report_cannot_impersonate_account';
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_anon_report_user_id() from public;
revoke all on function private.guard_anon_report_user_id() from anon;
revoke all on function private.guard_anon_report_user_id() from authenticated;

drop trigger if exists reports_guard_anon_user_id on public.reports;
create trigger reports_guard_anon_user_id
before insert or update of user_id on public.reports
for each row
execute function private.guard_anon_report_user_id();
