-- L'appli KALYNO lit public.home_messages(message) ; le dashboard admin écrit dans public.coach_messages(content).
-- Vue de liaison : l'appli lit les messages publiés par l'admin sans changement de code. RLS de coach_messages conservée.
create or replace view public.home_messages
with (security_invoker = true) as
select id, level_id, content as message, is_active, position
from public.coach_messages;

grant select on public.home_messages to anon, authenticated;
