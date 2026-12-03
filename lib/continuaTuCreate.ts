/**
 * FANTASMIA — CONTINUA TU — STEP API 1 (2026-12-03)
 * Percorso: AI/lib/continuaTuCreate.ts
 *
 * Test iniziale: stato della connessione e creazione atomica di una storia.
 * Solo Preview: creazione riservata a NSU remoto abbonato; SU NON ammesso.
 * Non accede a Redis; non modifica TRACE/rooms/login.
 * Non effettuare il merge prima dei test e dell'autorizzazione.
 *
 * GET  -> verifica connessione e presenza dello schema (nessun dato personale)
 * POST -> { title, content, display_name }, Authorization: Bearer <nsu_jwt>
 *         crea una storia, l'autore, il primo contributo e un invito personale
 *         in una singola transazione PostgreSQL.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import crypto from "node:crypto";
import { authenticatedNsu } from "./continuaTuIdentity.js";

// Solo le anteprime del progetto WEB; il wildcard *.vercel.app NON è accettato.
const ALLOWED_ORIGINS = [
  /^https:\/\/fantasmia-[a-z0-9-]+-rogers-projects-68a7bd87\.vercel\.app$/,
  /^https:\/\/fantasmia-web-[a-z0-9-]+\.vercel\.app$/,
  "http://localhost:5173",
];

function cors(req: NextApiRequest, res: NextApiResponse): boolean {
  const origin = String(req.headers.origin ?? "");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Vary", "Origin");
  if (!origin) return true;
  if (!ALLOWED_ORIGINS.some((rule) =>
    typeof rule === "string" ? rule === origin : rule.test(origin)
  )) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  return true;
}

type Query = { query: string; params: string[] };
type NeonResult = { rows?: Array<Array<string | null>> };
type NeonResponse = { results?: NeonResult[] } & NeonResult;

/**
 * Esegue SQL parametrizzato tramite il protocollo PostgreSQL-over-HTTPS di Neon.
 * Il batch "queries" è una transazione indivisibile, con rollback su errore.
 * La connection string non viene mai inviata al browser o registrata nei log.
 * Nessuna dipendenza npm aggiuntiva richiesta.
 */
async function neonQueries(queries: Query[]): Promise<NeonResult[]> {
  const connectionString = process.env.CONTINUA_TU_TEST_DATABASE_URL;
  if (!connectionString) throw new Error("CT_DB_NOT_CONFIGURED");
  const parsed = new URL(connectionString);
  if (!["postgresql:", "postgres:"].includes(parsed.protocol) ||
      !/^([a-z0-9-]+\.)+neon\.tech$/i.test(parsed.hostname)) {
    throw new Error("CT_DB_INVALID_HOST");
  }
  const apiHost = parsed.hostname.replace(/^[^.]+\./, "api.");
  const response = await fetch("https://" + apiHost + "/sql", {
    method: "POST",
    headers: {
      "Neon-Connection-String": connectionString,
      "Neon-Raw-Text-Output": "true",
      "Neon-Array-Mode": "true",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      queries.length === 1 ? queries[0] : { queries }
    ),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("CT_DB_QUERY_FAILED_" + response.status);
  const json = (await response.json()) as NeonResponse;
  if (queries.length === 1) return [json];
  if (!Array.isArray(json.results) || json.results.length !== queries.length)
    throw new Error("CT_DB_RESPONSE_INVALID");
  return json.results;
}

export default async function continuaTuCreateHandler(req: NextApiRequest, res: NextApiResponse) {
  // Critico: impossibile usare accidentalmente il database di TEST in produzione.
  if (process.env.VERCEL_ENV !== "preview")
    return res.status(404).json({ error: "Not found" });

  if (!cors(req, res))
    return res.status(403).json({ error: "Origin not allowed" });
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST")
    return res.status(405).json({ error: "Method not allowed" });
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.method === "GET") {
      // Verifica schema senza creare storie o leggere dati degli autori.
      const [result] = await neonQueries([{
        query: "SELECT (to_regclass('public.ct_stories') IS NOT NULL AND to_regclass('public.ct_authors') IS NOT NULL AND to_regclass('public.ct_contributions') IS NOT NULL AND to_regclass('public.ct_invitations') IS NOT NULL AND to_regclass('public.ct_write_locks') IS NOT NULL)::text AS schema_ready, EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='ct_stories' AND column_name='max_contributions')::text AS max_contributions_ready",
        params: [],
      }]);
      const schemaReady = result.rows?.[0]?.[0] === "true";
      const limitColumnReady = result.rows?.[0]?.[1] === "true";
      const ready = schemaReady && limitColumnReady;
      return res.status(ready ? 200 : 503)
        .json({ ok: ready, mode: "preview", schema_ready: schemaReady,
          max_contributions_ready: limitColumnReady,
          ...(!limitColumnReady ? {error:"Neon TEST: missing max_contributions column; run the migration SQL"} : {}) });
    }

    // Solo un NSU remoto (utente abbonato) puo' creare storie.
    // La firma JWT e la scadenza sono verificate dal backend. Un SU o NSU
    // locale/temporaneo non puo' ottenere una storia cambiando il client.
    const nsu = authenticatedNsu(req);
    if (!nsu) return res.status(401).json({error:"Authenticated NSU session required"});
    if (nsu.accessType !== "remote")
      return res.status(403).json({error:"Continua Tu: creation reserved for remote subscriber NSU"});

    // Diagnosi non distruttiva: prima di un INSERT, verifica la migrazione.
    const [schemaCheck] = await neonQueries([{
      query:"SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='ct_stories' AND column_name='max_contributions')::text",
      params:[]
    }]);
    if (schemaCheck.rows?.[0]?.[0] !== "true")
      return res.status(503).json({error:"Neon TEST schema not updated: max_contributions column missing"});

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== "object")
      return res.status(400).json({ error: "Invalid request" });
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const content = typeof body.content === "string" ? body.content.trim() : "";
    const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
    // Per ogni storia il limite è registrato in Neon; il test NSU usa 4.
    // Fino alla configurazione ADMIN/GHOST il server accetta 4..30.
    const maxContributions = body.max_contributions === undefined ? 30 : body.max_contributions;
    if (!Number.isInteger(maxContributions) || maxContributions < 4 || maxContributions > 30)
      return res.status(400).json({ error: "max_contributions must be between 4 and 30" });
    if (!title || title.length > 150 || !content || content.length > 10000 ||
        !displayName || displayName.length > 100)
      return res.status(400).json({ error: "Invalid title, content or display_name" });

    const storyId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const contributionId = crypto.randomUUID();
    const invitationId = crypto.randomUUID();
    const creatorToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(creatorToken).digest("hex");

    // Il vincolo ct_stories_creator_fk è DEFERRABLE (come nello schema V1.1).
    // Tutte e quattro le INSERT sono atomiche: nessun record orfano.
    await neonQueries([
      {
        query: "INSERT INTO ct_stories(id,title,status,creator_author_id,creator_identity_kind,creator_su_name,creator_nsu_id,max_contributions) VALUES ($1,$2,'open',$3,'NSU',$4,$5,$6)",
        params: [storyId, title, authorId, nsu.suName, nsu.nsuId, String(maxContributions)],
      },
      {
        query: "INSERT INTO ct_authors(id,story_id,display_name,is_creator) VALUES ($1,$2,$3,true)",
        params: [authorId, storyId, displayName],
      },
      {
        query: "INSERT INTO ct_contributions(id,story_id,author_id,sequence_number,content) VALUES ($1,$2,$3,1,$4)",
        params: [contributionId, storyId, authorId, content],
      },
      {
        query: "INSERT INTO ct_invitations(id,story_id,author_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,now()+interval '30 days')",
        params: [invitationId, storyId, authorId, tokenHash],
      },
    ]);
    // La capability personale viene restituita una volta sola; solo hash in SQL.
    return res.status(201).json({
      ok: true, story_id: storyId, author_id: authorId,
      creator_access_token: creatorToken, contribution_number: 1,
      max_contributions: maxContributions,
      creator_identity_kind: "NSU",
      // Su/NSU identifiers non sono necessari in risposta: già nel JWT.
    });
  } catch (error) {
    // Nessun dettaglio SQL, token o connection string nel messaggio pubblico.
    const errorCode = error instanceof Error ? error.message : "UNKNOWN";
    if (errorCode === "CT_DB_NOT_CONFIGURED")
      return res.status(503).json({ error: "Preview database not configured" });
    // Log solo codice, non SQL, dati personali, token o connection string.
    console.error("[CT_CREATE_TEST] "+(/^[A-Z0-9_]+$/.test(errorCode) ? errorCode : "INTERNAL_ERROR"));
    return res.status(500).json({ error: "Continua Tu test API failed; CT_CREATE_INTERNAL" });
  }
}
