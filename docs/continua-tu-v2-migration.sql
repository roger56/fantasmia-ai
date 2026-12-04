/*
 FANTASMIA — CONTINUA TU V2 — MIGRAZIONE NEON PREVIEW
 Percorso AI/docs/continua-tu-v2-migration.sql
 ESEGUIRE SOLO su fantasmia-continua-tu-test / neondb.
 Non eseguire su dati di produzione.

 Ogni storia NSU ha al massimo una collaborazione attiva.
 I record storici restano inalterati (colonne V2 NULL sulle storie V1).
 Le nuove storie prevedono un invito per step, con termine fissato
 quando il link viene generato (invio esterno non rilevabile).
 Scadenza: stato interrupted e testo conservato.
*/
BEGIN;
ALTER TABLE public.ct_stories
  ADD COLUMN IF NOT EXISTS step_hours INTEGER,
  ADD COLUMN IF NOT EXISTS min_lines INTEGER,
  ADD COLUMN IF NOT EXISTS turn_deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS interrupted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS interrupted_reason TEXT;

-- Supporto al nuovo stato: evitare di presumere il nome del CHECK V1.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname, pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    WHERE con.conrelid='public.ct_stories'::regclass
      AND con.contype='c'
      AND pg_get_constraintdef(con.oid) LIKE '%status%'
      AND pg_get_constraintdef(con.oid) LIKE '%completed%'
  LOOP
    EXECUTE format('ALTER TABLE public.ct_stories DROP CONSTRAINT %I',c.conname);
  END LOOP;
  ALTER TABLE public.ct_stories ADD CONSTRAINT ct_stories_status_v2_check
    CHECK (status IN ('open','completed','interrupted'));
END $$;

ALTER TABLE public.ct_stories
  ADD CONSTRAINT ct_stories_step_hours_v2_check
  CHECK (step_hours IS NULL OR step_hours IN (2,5,24,48)),
  ADD CONSTRAINT ct_stories_min_lines_v2_check
  CHECK (min_lines IS NULL OR min_lines BETWEEN 1 AND 20);

-- Nota: verificare/chiudere eventuali più storie legacy 'open' dello stesso NSU
-- PRIMA di creare l'indice unico. Non eliminarle automaticamente.
-- CREATE UNIQUE INDEX ... si esegue in uno STEP separato dopo la verifica.
COMMIT;

SELECT id::text,title,creator_su_name,creator_nsu_id,status
FROM public.ct_stories
WHERE creator_identity_kind='NSU' AND status='open'
ORDER BY creator_su_name,creator_nsu_id,created_at;

-- SOLO DOPO aver verificato l'assenza di doppioni per ciascun NSU
-- (da usare come seconda istruzione, fuori dalla transazione sopra):
-- CREATE UNIQUE INDEX IF NOT EXISTS ct_one_open_nsu_v2
--   ON public.ct_stories(creator_su_name,creator_nsu_id)
--   WHERE creator_identity_kind='NSU' AND status='open';
