/*
 FANTASMIA — CONTINUA TU — MIGRAZIONE PROPRIETARIO V1
 PERCORSO: AI/docs/continua-tu-neon-owner-migration.sql
 Database: SOLO fantasmia-continua-tu-test / neondb (Neon Preview).

 MOTIVO
 Il creator della storia collaborativa ha un token personale (capability),
 ma per l'archiviazione in AM serve anche la sua identità NSU autenticata.
 Non basta il possesso del link per dichiararsi proprietario dell'AM.

 CAMPI:
   creator_identity_kind: NSU (NA sarà aggiunto dopo GHOST)
   creator_su_name: identificativo del SU di riferimento
   creator_nsu_id: identificativo NSU emesso dal sistema auth
   am_archive_confirmed_at: data di conferma client (NON cancellazione Neon)

 Le storie di test già create dal SU restano prive di identità NSU:
 non potranno essere trasferite automaticamente a un AM.
 Nessuna modifica a TRACE, Classroom, Redis o dati esistenti.
*/
BEGIN;

ALTER TABLE public.ct_stories
  ADD COLUMN IF NOT EXISTS creator_identity_kind TEXT,
  ADD COLUMN IF NOT EXISTS creator_su_name TEXT,
  ADD COLUMN IF NOT EXISTS creator_nsu_id TEXT,
  ADD COLUMN IF NOT EXISTS am_archive_confirmed_at TIMESTAMPTZ;

-- Controlla coerenza dei record nuovi, ma conserva quelli vecchi:
-- i NULL dei test legacy sono ammessi.
DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_constraint WHERE conname='ct_creator_identity_kind_check'
 ) THEN
   ALTER TABLE public.ct_stories ADD CONSTRAINT ct_creator_identity_kind_check
     CHECK (creator_identity_kind IS NULL OR creator_identity_kind IN ('NSU','NA'));
 END IF;
END $$;

COMMIT;

-- SOLO LETTURA: verifica le colonne appena disponibili.
SELECT column_name,data_type
FROM information_schema.columns
WHERE table_schema='public' AND table_name='ct_stories'
  AND column_name IN (
    'creator_identity_kind','creator_su_name','creator_nsu_id','am_archive_confirmed_at'
  )
ORDER BY column_name;
