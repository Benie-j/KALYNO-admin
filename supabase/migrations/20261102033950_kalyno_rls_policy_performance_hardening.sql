-- Keep policy semantics while allowing auth.uid() to be evaluated once per statement.
DROP POLICY IF EXISTS profiles_read ON public.profiles;
CREATE POLICY profiles_read ON public.profiles
  FOR SELECT TO public
  USING ((id = (SELECT auth.uid()) OR is_admin()));

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO public
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()) AND role = my_role());

DROP POLICY IF EXISTS semantic_settings_admin_write ON public.semantic_settings;
CREATE POLICY semantic_settings_admin_write ON public.semantic_settings
  FOR ALL TO public
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
  ));

DROP POLICY IF EXISTS reports_insert_own ON public.reports;
CREATE POLICY reports_insert_own ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (status = 'PENDING' AND user_id = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS reports_select_own ON public.reports;
CREATE POLICY reports_select_own ON public.reports
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS review_log_ajout_perso ON public.student_review_log;
CREATE POLICY review_log_ajout_perso ON public.student_review_log
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS review_log_lecture_perso ON public.student_review_log;
CREATE POLICY review_log_lecture_perso ON public.student_review_log
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
