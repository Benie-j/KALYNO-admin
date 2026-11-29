-- KALYNO production hardening: preserve all existing student data.
-- 1) Rotate the database-to-Edge-Function shared secret into Supabase Vault.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'kalyno_notify_content_webhook_secret_v2'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'kalyno_notify_content_webhook_secret_v2',
      'Shared secret for the KALYNO database notification webhook'
    );
  END IF;
END
$$;

-- Only the Edge Function's service_role may retrieve the webhook secret.
CREATE OR REPLACE FUNCTION public.get_notify_content_webhook_secret()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_secret text;
BEGIN
  SELECT decrypted_secret
    INTO v_secret
    FROM vault.decrypted_secrets
   WHERE name = 'kalyno_notify_content_webhook_secret_v2'
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_secret IS NULL OR length(v_secret) < 32 THEN
    RAISE EXCEPTION 'KALYNO webhook secret is not configured';
  END IF;
  RETURN v_secret;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_notify_content_webhook_secret() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notify_content_webhook_secret() TO service_role;

-- Trigger function reads the rotated secret from Vault. No credential remains in function source.
CREATE OR REPLACE FUNCTION public.notify_content_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_secret text;
BEGIN
  SELECT decrypted_secret
    INTO v_secret
    FROM vault.decrypted_secrets
   WHERE name = 'kalyno_notify_content_webhook_secret_v2'
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_secret IS NULL OR length(v_secret) < 32 THEN
    RAISE EXCEPTION 'KALYNO notification webhook secret is not configured';
  END IF;

  PERFORM net.http_post(
    url := 'https://nscxeuaouowaemlqjagk.supabase.co/functions/v1/notify-content',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    body := jsonb_build_object(
      'type', TG_OP,
      'table', TG_TABLE_NAME,
      'schema', TG_TABLE_SCHEMA,
      'record', to_jsonb(NEW),
      'old_record', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'KALYNO notify_content_push failed for %.%: %', TG_TABLE_SCHEMA, TG_TABLE_NAME, SQLERRM;
  RETURN NEW;
END;
$function$;

-- Privileged trigger-only functions must not be callable through the public Data API.
REVOKE ALL ON FUNCTION public.notify_content_push() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bump_content_version() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_profile_level_from_student_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- Harden the content version trigger's search path.
CREATE OR REPLACE FUNCTION public.bump_content_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE public.content_meta
     SET version = version + 1,
         updated_at = pg_catalog.now()
   WHERE id = 1;
  RETURN NULL;
END;
$function$;

-- Resolve the two mutable search_path advisor findings.
CREATE OR REPLACE FUNCTION public.cards_sync_correct_answers()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.correct_index IS DISTINCT FROM OLD.correct_index
     AND NEW.correct_indices IS NOT DISTINCT FROM OLD.correct_indices THEN
    NEW.correct_indices := CASE
      WHEN NEW.correct_index IS NULL THEN NULL
      ELSE ARRAY[NEW.correct_index]
    END;
  END IF;

  IF NEW.correct_indices IS NULL OR pg_catalog.cardinality(NEW.correct_indices) = 0 THEN
    IF NEW.correct_index IS NOT NULL THEN
      NEW.correct_indices := ARRAY[NEW.correct_index];
    END IF;
  ELSE
    NEW.correct_index := NEW.correct_indices[1];
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.faq_items_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$function$;

-- Remove duplicate student policies; keep one authenticated, owner-scoped policy per operation.
DROP POLICY IF EXISTS carte_ajout_perso ON public.student_card_progress;
DROP POLICY IF EXISTS carte_lecture_perso ON public.student_card_progress;
DROP POLICY IF EXISTS carte_maj_perso ON public.student_card_progress;

DROP POLICY IF EXISTS histo_ajout_perso ON public.student_review_log;
DROP POLICY IF EXISTS histo_lecture_perso ON public.student_review_log;

-- Lesson progress was using broad PUBLIC policies. Restrict it to signed-in owners.
DROP POLICY IF EXISTS lecons_ajout_perso ON public.student_lesson_progress;
DROP POLICY IF EXISTS lecons_lecture_perso ON public.student_lesson_progress;
DROP POLICY IF EXISTS lecons_maj_perso ON public.student_lesson_progress;

CREATE POLICY student_lesson_progress_select_own
  ON public.student_lesson_progress FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE POLICY student_lesson_progress_insert_own
  ON public.student_lesson_progress FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY student_lesson_progress_update_own
  ON public.student_lesson_progress FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- push_log is an internal service-only deduplication table, never a client API.
REVOKE ALL ON TABLE public.push_log FROM anon, authenticated;

-- Add missing indexes for actual foreign-key lookup paths.
CREATE INDEX IF NOT EXISTS cards_capsule_id_idx ON public.cards (capsule_id);
CREATE INDEX IF NOT EXISTS explorer_banners_chapter_id_idx ON public.explorer_banners (chapter_id);
CREATE INDEX IF NOT EXISTS explorer_banners_level_id_idx ON public.explorer_banners (level_id);
CREATE INDEX IF NOT EXISTS profiles_level_id_idx ON public.profiles (level_id);

-- Drop only the two advisor-confirmed exact duplicate indexes.
DROP INDEX IF EXISTS public.student_card_progress_user_reviewed_idx;
DROP INDEX IF EXISTS public.student_review_log_user_time;
