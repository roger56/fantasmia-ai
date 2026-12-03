/*
 FANTASMIA — CONTINUA TU — LIMITE CONTRIBUTI PER STORIA
 PERCORSO: AI/docs/continua-tu-max-contributions-test.sql
 Eseguire SOLO sul database Neon TEST "fantasmia-continua-tu-test".

 Le storie precedenti mantengono limite 30.
 Le nuove storie possono registrare un limite tra 4 e 30.
 Il TEST 13 creerà una nuova storia NSU con limite 4.
 Non modifica contributi, autori, inviti né lock.
*/
BEGIN;

ALTER TABLE public.ct_stories
  ADD COLUMN IF NOT EXISTS max_contributions INTEGER NOT NULL DEFAULT 30;

DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_constraint
   WHERE conname = 'ct_stories_max_contributions_range'
     AND conrelid = 'public.ct_stories'::regclass
 ) THEN
   ALTER TABLE public.ct_stories
     ADD CONSTRAINT ct_stories_max_contributions_range
     CHECK (max_contributions BETWEEN 4 AND 30);
 END IF;
END $$;

COMMIT;

SELECT
  title,
  status,
  max_contributions,
  (SELECT COUNT(*) FROM public.ct_contributions c WHERE c.story_id=s.id)
    AS contributi_attuali
FROM public.ct_stories s
ORDER BY s.created_at DESC
LIMIT 8;
