/**
 * FANTASMIA — CONTINUA TU — STEP API 1 (2026-12-03)
 * Percorso: AI/lib/continuaTuCreate.ts
 *
 * Test iniziale: stato della connessione e creazione atomica di una storia.
 * Solo Preview: creazione NSU autenticato; SU ammesso per vecchi test.
 * Non accede a Redis; non modifica TRACE/rooms/login.
 * Non effettuare il merge prima dei test e dell'autorizzazione.
 *
 * GET  -> verifica connessione e presenza dello schema (nessun dato personale)
 * POST -> { title, content, display_name }, Authorization: Bearer <su_jwt>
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

// Verifica esplicita HMAC del JWT già emesso da api/admin/login.ts.
// Nessun nuovo tipo di token e nessuna nuova interrogazione a Redis.
function authenticatedSu(req: NextApiRequest): string | null {
  const header = String(req.headers.authorization ?? "");
  if (!header.startsWith("Bearer ")) return null;
  const segments = header.slice(7).split(".");
  if (segments.length !== 3 || !segments.every(Boolean)) return null;
  const [headerPart, payloadPart, signature] = segments;
  const secret = process.env.ADMIN_JWT_SECRET;
  if (!secret) return null;
  const expected = crypto.createHmac("sha256", secret)
    .update(headerPart + "." + payloadPart).digest("base64url");
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(providedBuffer, expectedBuffer)) return null;
  try {
    const jwtHeader = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    if (jwtHeader.alg !== "HS256" ||
        claims.role !== "SUPERUSER" ||
        typeof claims.exp !== "number" ||
        claims.exp * 1000 <= Date.now() ||
        typeof claims.su_name !== "string" ||
        !claims.su_name.trim()) return null;
    return claims.su_name.trim();
  } catch {
    return null;
  }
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
        query: "SELECT (to_regclass('public.ct_stories') IS NOT NULL AND to_regclass('public.ct_authors') IS NOT NULL AND to_regclass('public.ct_contributions') IS NOT NULL AND to_regclass('public.ct_invitations') IS NOT NULL AND to_regclass('public.ct_write_locks') IS NOT NULL)::text AS schema_ready",
        params: [],
      }]);
      const schemaReady = result.rows?.[0]?.[0] === "true";
      return res.status(schemaReady ? 200 : 503)
        .json({ ok: schemaReady, mode: "preview", schema_ready: schemaReady });
    }

    // Creazione NSU: identità derivata dal JWT firmato, mai dichiarata
    // dal browser. Il SU rimane ammesso SOLTANTO per i test storici; non
    // riceve una proprietà AM e non potrà archiviare come NSU.
    const nsu = authenticatedNsu(req);
    const suName = authenticatedSu(req);
    if (!nsu && !suName)
      return res.status(401).json({ error: "Authenticated NSU required (or SU in Preview test)" });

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
        query: nsu
          ? "INSERT INTO ct_stories(id,title,status,creator_author_id,creator_identity_kind,creator_su_name,creator_nsu_id,max_contributions) VALUES ($1,$2,'open',$3,'NSU',$4,$5,$6)"
          : "INSERT INTO ct_stories(id,title,status,creator_author_id,max_contributions) VALUES ($1,$2,'open',$3,$4)",
        params: nsu
          ? [storyId, title, authorId, nsu.suName, nsu.nsuId, String(maxContributions)]
          : [storyId, title, authorId, String(maxContributions)],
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
      creator_identity_kind: nsu ? "NSU" : "SU_TEST",
      // Su/NSU identifiers non sono necessari in risposta: già nel JWT.
    });
  } catch (error) {
    // Nessun dettaglio SQL, token o connection string nel messaggio pubblico.
    const errorCode = error instanceof Error ? error.message : "UNKNOWN";
    if (errorCode === "CT_DB_NOT_CONFIGURED")
      return res.status(503).json({ error: "Preview database not configured" });
    return res.status(500).json({ error: "Continua Tu test API failed" });
  }
}
