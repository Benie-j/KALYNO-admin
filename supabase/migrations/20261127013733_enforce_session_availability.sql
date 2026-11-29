-- Les nouvelles séances sont masquées par défaut (les lignes existantes ne changent pas).
ALTER TABLE public.lesson_sessions ALTER COLUMN is_available SET DEFAULT false;

-- Une séance masquée n'est plus lisible par les élèves (les admins gardent tout via lesson_sessions_admin_all).
ALTER POLICY lesson_sessions_read_published ON public.lesson_sessions
USING (
  is_available
  AND EXISTS (
    SELECT 1 FROM public.chapters c
    WHERE c.id = lesson_sessions.chapter_id AND c.status = 'published'::text
  )
);

-- Les blocs d'une séance masquée ne sont plus lisibles par les élèves ; les blocs sans séance restent lisibles.
-- Le sous-select sur lesson_sessions est filtré par la politique ci-dessus.
ALTER POLICY capsules_read ON public.capsules
USING (
  is_admin()
  OR (
    chapter_is_published(chapter_id)
    AND (
      session_id IS NULL
      OR EXISTS (SELECT 1 FROM public.lesson_sessions s WHERE s.id = capsules.session_id)
    )
  )
);
