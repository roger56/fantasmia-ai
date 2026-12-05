/**
 * FANTASMIA — CONTINUA TU — API COLLABORAZIONE (Preview TEST)
 * Percorso: AI/lib/continuaTuCollaborate.ts
 *
 * POST JSON, `action`:
 *  read    {story_id,access_token}
 *  invite  {story_id,access_token,display_name}    QUALSIASI autore invitato
 *  start   {story_id,access_token}                 lock 15 minuti
 *  renew   {story_id,access_token,lease_token}     rinnovo esplicito, niente polling
 *  publish {story_id,access_token,lease_token,content}
 *  finish  {story_id,access_token}                 SOLO creatore
 *  archive_export {story_id,access_token} + JWT NSU   SOLO creatore autentico
 *
 * L'invito personale è una capability: un URL pubblico NON deve includere
 * credenziali SU. Le stringhe segrete sono memorizzate solo sotto SHA-256.
 * Questa API è disponibile soltanto su Vercel Preview.
 * Nessun nuovo processo serverless: /api/admin/login è il dispatcher.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import crypto from "node:crypto";
import { authenticatedNsu } from "./continuaTuIdentity.js";

type Query = { query: string; params: string[] };
type Result = { rows?: (string | null)[][] };
// Valore provvisorio per il test; in versione definitiva sarà letto dalla
// configurazione ADMIN/SU (incluso GHOST) e fissato sulla singola storia.
const MAX_AUTHORS_TEST = 10;
const ALLOWED_ORIGINS: Array<string | RegExp> = [
  /^https:\/\/fantasmia-[a-z0-9-]+-rogers-projects-68a7bd87\.vercel\.app$/,
  /^https:\/\/fantasmia-web-[a-z0-9-]+\.vercel\.app$/,
  "http://localhost:5173",
];

function hash(value: string) { return crypto.createHash("sha256").update(value).digest("hex"); }
function tokenValid(s: unknown): s is string {
  return typeof s === "string" && s.length >= 32 && s.length <= 160 && /^[a-zA-Z0-9_-]+$/.test(s);
}
function uuidValid(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
}

function cors(req: NextApiRequest, res: NextApiResponse): boolean {
  const origin = String(req.headers.origin ?? "");
  res.setHeader("Access-Control-Allow-Methods","POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type,Authorization");
  res.setHeader("Vary","Origin");
  if (!origin) return true;
  if (!ALLOWED_ORIGINS.some((rule) => typeof rule === "string" ? origin === rule : rule.test(origin))) return false;
  res.setHeader("Access-Control-Allow-Origin",origin);
  return true;
}

/**
 * Neon SQL over HTTPS.
 * Ogni operazione di lettura/scrittura è una SINGOLA istruzione SQL atomica,
 * anche con CTE. Non sono mai interpolate stringhe ricevute dal client.
 */
class CtQueryFailure extends Error {
  constructor(readonly diagnosticCode: string, readonly operation: string) {
    super(diagnosticCode);
    this.name = "CtQueryFailure";
  }
}

/** Il codice SQLSTATE identifica l'errore senza esporre SQL, parametri o dettagli. */
async function query(sql: string, params: string[], operation = "query"): Promise<Result> {
  const connectionString = process.env.CONTINUA_TU_TEST_DATABASE_URL;
  if (!connectionString) throw Error("CT_DB_NOT_CONFIGURED");
  const parsed = new URL(connectionString);
  if (!["postgresql:", "postgres:"].includes(parsed.protocol) ||
      !/^([a-z0-9-]+\.)+neon\.tech$/i.test(parsed.hostname))
    throw Error("CT_DB_INVALID_HOST");
  const host = parsed.hostname.replace(/^[^.]+\./,"api.");
  const response = await fetch("https://" + host + "/sql",{
    method:"POST",
    headers:{
      "Neon-Connection-String":connectionString,
      "Neon-Raw-Text-Output":"true",
      "Neon-Array-Mode":"true",
      "Content-Type":"application/json",
    },
    body:JSON.stringify({query:sql,params}),
    signal:AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    // Il messaggio/DETAIL del database può contenere dati o credenziali:
    // viene scartato. Esporre soltanto HTTP e SQLSTATE strutturato.
    const failure: unknown = await response.json().catch(() => null);
    const sqlstate = failure && typeof failure === "object" &&
      "code" in failure && typeof failure.code === "string" &&
      /^[0-9A-Z]{5}$/.test(failure.code) ? failure.code : "UNKNOWN";
    throw new CtQueryFailure(
      "CT_DB_HTTP_" + response.status + "_SQLSTATE_" + sqlstate, operation
    );
  }
  const result = await response.json() as Result;
  if (!Array.isArray(result.rows)) throw Error("CT_RESPONSE_INVALID");
  return result;
}

const accessFilter = `
  i.story_id = $1 AND i.token_hash = $2 AND i.revoked_at IS NULL
  AND i.expires_at > now() AND i.author_id IS NOT NULL
`;

/** Registrazione facoltativa riservata a chi ha un invito personale non creatore. */
export async function isContinuaTuInvitedGuest(storyId:string,token:string):Promise<boolean>{
  if(!uuidValid(storyId)||!tokenValid(token))return false;
  const result=await query(`
    SELECT 1 FROM ct_invitations i JOIN ct_stories s ON s.id=i.story_id
    WHERE i.story_id=$1 AND i.token_hash=$2 AND i.revoked_at IS NULL
      AND i.expires_at>now() AND s.expires_at>now()
      AND i.author_id IS NOT NULL AND i.author_id<>s.creator_author_id
  `,[storyId,hash(token)]);
  return Boolean(result.rows?.length);
}

/** Non espone mai il token degli altri autori. */
export default async function continuaTuCollaborate(req:NextApiRequest,res:NextApiResponse) {
  if (process.env.VERCEL_ENV !== "preview") return res.status(404).json({error:"Not found"});
  if (!cors(req,res)) return res.status(403).json({error:"Origin not allowed"});
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({error:"Method not allowed"});
  res.setHeader("Cache-Control","no-store");

  let requestAction = "parse";
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== "object")
      return res.status(400).json({error:"Invalid request"});
    const action = String(body.action || "");
    // Non registrare mai un valore arbitrario inviato dal client.
    requestAction = [
      "owner_list_completed", "creator_link_reset", "owner_status", "owner_open", "owner_export",
      "archive_export", "read", "invite", "start", "renew", "publish", "finish"
    ].includes(action) ? action : "unknown";

    // Recupero autorizzato del collegamento del creatore dopo chiusura:
    // nessun token originario viene letto dal DB (contiene solo hash).
    // Solo lo stesso NSU REMOTO con JWT firmato puo' elencare le PROPRIE
    // storie concluse o invalidare il proprio vecchio link. Nessun polling.
    if (["owner_list_completed","creator_link_reset","owner_status","owner_open","owner_export"].includes(action)) {
      const owner=authenticatedNsu(req);
      if(!owner || owner.accessType!=="remote")
        return res.status(401).json({error:"NSU remote subscriber authentication required"});

      if(action === "owner_status") {
        // Verifica all'accesso oppure su richiesta esplicita: NO polling.
        // L'invito scaduto interrompe la collaborazione anche se il
        // destinatario non ha mai aperto il collegamento.
        await query(`
          UPDATE ct_stories SET status='interrupted',
            interrupted_at=now(),interrupted_reason='author_timeout',updated_at=now()
          WHERE creator_identity_kind='NSU' AND creator_su_name=$1
            AND creator_nsu_id=$2 AND status='open'
            AND (expires_at<=now() OR
                 (turn_deadline_at IS NOT NULL AND turn_deadline_at<=now()))
        `,[owner.suName,owner.nsuId]);
        const statuses=await query(`
          SELECT s.id::text,s.title,s.status,s.interrupted_reason,
            (SELECT COUNT(*) FROM ct_contributions c WHERE c.story_id=s.id)::text,
            s.max_contributions::text
          FROM ct_stories s
          WHERE s.creator_identity_kind='NSU'
            AND s.creator_su_name=$1 AND s.creator_nsu_id=$2
            AND s.expires_at>now()
          ORDER BY s.created_at DESC LIMIT 20
        `,[owner.suName,owner.nsuId]);
        return res.status(200).json({ok:true,stories:(statuses.rows||[]).map(([id,title,status,reason,count,maximum])=>({
          id,title,status,interrupted_reason:reason,contribution_count:Number(count),max_contributions:Number(maximum)
        }))});
      }
      if(action === "owner_list_completed") {
        const results=await query(`
          SELECT s.id::text,s.title
          FROM ct_stories s
          WHERE s.creator_identity_kind='NSU'
            AND s.creator_su_name=$1 AND s.creator_nsu_id=$2
            AND s.status IN ('completed','interrupted') AND s.expires_at>now()
          ORDER BY s.completed_at DESC NULLS LAST,s.created_at DESC
          LIMIT 20
        `,[owner.suName,owner.nsuId]);
        return res.status(200).json({ok:true,stories:(results.rows||[]).map(([id,title])=>({id,title}))});
      }

      if(!uuidValid(body.story_id))
        return res.status(400).json({error:"Invalid story id"});

      if(action === "owner_export"){
        // Il JWT firmato identifica già il proprietario: nessun copia/incolla
        // della capability necessario. Gli invitati privi di JWT non entrano qui.
        const owned=await query(`
          SELECT s.id::text,s.title,s.status FROM ct_stories s
          WHERE s.id=$1 AND s.creator_identity_kind='NSU'
            AND s.creator_su_name=$2 AND s.creator_nsu_id=$3
            AND s.status IN ('completed','interrupted') AND s.expires_at>now()
        `,[body.story_id,owner.suName,owner.nsuId]);
        if(!owned.rows?.length)return res.status(403).json({error:"Storia non disponibile per l’importazione nel tuo archivio."});
        const parts=await query(`
          SELECT c.sequence_number::text,c.content,a.display_name
          FROM ct_contributions c JOIN ct_authors a ON a.id=c.author_id AND a.story_id=c.story_id
          WHERE c.story_id=$1 ORDER BY c.sequence_number
        `,[body.story_id]);
        const contributions=(parts.rows||[]).map(([sequence,content,author])=>({sequence_number:Number(sequence),content:content||"",author:author||""}));
        return res.status(200).json({ok:true,story_id:body.story_id,title:owned.rows[0][1],status:owned.rows[0][2],
          contributions,contribution_count:contributions.length,text:contributions.map(c=>c.content).join(" "),
          owner_nsu_id:owner.nsuId,owner_su_name:owner.suName});
      }
      const resetToken=crypto.randomBytes(32).toString("base64url");
      // UPDATE singolo e atomico: cambia esclusivamente il token del link
      // creatore, lasciando intatti autori, contributi e inviti degli altri.
      // Il link precedente del creatore non sara' piu' valido.
      const result=await query(`
        UPDATE ct_invitations i
        SET token_hash=$4
        FROM ct_stories s
        WHERE s.id=$1 AND i.story_id=s.id
          AND i.author_id=s.creator_author_id
          AND s.creator_identity_kind='NSU'
          AND s.creator_su_name=$2 AND s.creator_nsu_id=$3
          AND (s.status IN ('completed','interrupted') OR ($5='owner_open' AND s.status='open')) AND s.expires_at>now()
          AND i.revoked_at IS NULL AND i.expires_at>now()
        RETURNING s.id::text,s.title
      `,[body.story_id,owner.suName,owner.nsuId,hash(resetToken),action]);
      if(!result.rows?.length)
        return res.status(403).json({error:"No eligible completed story owned by this NSU, or creator invitation expired"});
      res.setHeader("Pragma","no-cache");
      return res.status(200).json({
        ok:true,story_id:result.rows[0][0],title:result.rows[0][1],
        creator_access_token:resetToken
      });
    }

    if (!uuidValid(body.story_id) || !tokenValid(body.access_token))
      return res.status(400).json({error:"Invalid story or personal invitation"});
    const storyId: string = body.story_id;
    const accessHash = hash(body.access_token);

    // Nessun polling: scadenza riconciliata solo alla prossima richiesta
    // esplicita, anche se il destinatario non ha mai aperto il link.
    // La storia viene mantenuta su Neon nello stato 'interrupted'.
    await query(`
      UPDATE ct_stories SET status='interrupted',
          interrupted_at=now(),interrupted_reason='author_timeout',updated_at=now()
      WHERE id=$1 AND status='open'
        AND (expires_at<=now() OR
             (turn_deadline_at IS NOT NULL AND turn_deadline_at<=now()))
    `,[storyId],"reconcile_expiry");

    if (action === "archive_export") {
      // Esportazione riservata al creatore iniziale:
      // servono ENTRAMBI il token personale del creatore e il JWT NSU
      // con la stessa identità SU/NSU memorizzata al momento della creazione.
      // La sola conoscenza del link NON dà accesso all'AM di altri utenti.
      // Non cancella mai la storia online; una conferma locale verrà aggiunta
      // solo dopo la verifica della scrittura IndexedDB.
      const owner=authenticatedNsu(req);
      if(!owner) return res.status(401).json({error:"Authenticated NSU session required"});
      const owned=await query(`
        SELECT s.id::text,s.title,s.status
        FROM ct_stories s
        JOIN ct_invitations i ON i.story_id=s.id AND i.author_id=s.creator_author_id
        WHERE s.id=$1 AND s.creator_identity_kind='NSU'
        AND s.creator_su_name=$3 AND s.creator_nsu_id=$4
        AND s.status IN ('completed','interrupted')
        AND i.token_hash=$2 AND i.revoked_at IS NULL
        AND i.expires_at>now() AND s.expires_at>now()
      `,[storyId,accessHash,owner.suName,owner.nsuId]);
      if(!owned.rows?.length) {
        // Diagnostica sicura SOLO Preview: l'NSU ha già dimostrato di
        // possedere un JWT firmato. Indichiamo quale condizione non coincide
        // senza restituire alcun identificativo, token, alias o contenuto.
        // Il primo controllo attribuisce la storia al JWT prima di
        // distinguere tra link del creatore e link di un autore invitato.
        const ownership=await query(`
          SELECT s.status,s.expires_at>now() AS valid_story
          FROM ct_stories s
          WHERE s.id=$1 AND s.creator_identity_kind='NSU'
            AND s.creator_su_name=$2 AND s.creator_nsu_id=$3
        `,[storyId,owner.suName,owner.nsuId]);
        if(!ownership.rows?.length) return res.status(403).json({
          error:"CT_ARCHIVE_OWNER_MISMATCH: questa storia non appartiene all'NSU server attualmente autenticato"
        });
        if(!["completed","interrupted"].includes(ownership.rows[0][0]||"")) return res.status(409).json({
          error:"CT_ARCHIVE_NOT_COMPLETED: la storia e' ancora aperta"
        });
        if(ownership.rows[0][1]!=="true") return res.status(403).json({
          error:"CT_ARCHIVE_STORY_EXPIRED: la storia non e' piu' valida"
        });
        const creatorLink=await query(`
          SELECT i.id::text FROM ct_invitations i
          JOIN ct_stories s ON s.id=i.story_id
          WHERE s.id=$1 AND i.author_id=s.creator_author_id
            AND i.token_hash=$2 AND i.revoked_at IS NULL
            AND i.expires_at>now()
        `,[storyId,accessHash]);
        if(!creatorLink.rows?.length) return res.status(403).json({
          error:"CT_ARCHIVE_CREATOR_LINK_MISMATCH: usa il collegamento personale del creatore, non quello di un autore invitato"
        });
        return res.status(403).json({error:"CT_ARCHIVE_DENIED"});
      }
      const parts=await query(`
        SELECT c.sequence_number::text,c.content,a.display_name
        FROM ct_contributions c
        JOIN ct_authors a ON a.id=c.author_id AND a.story_id=c.story_id
        WHERE c.story_id=$1 ORDER BY c.sequence_number
      `,[storyId]);
      const normalized=(parts.rows||[]).map(([ordinal,content,author])=>({
        sequence_number:Number(ordinal),content:content||"",author:author||"",
      }));
      return res.status(200).json({
        ok:true,story_id:storyId,title:owned.rows[0][1],
        status:owned.rows[0][2],contribution_count:normalized.length,
        text:normalized.map(c=>c.content).join(" "),
        contributions:normalized,
        owner_nsu_id:owner.nsuId,
        owner_su_name:owner.suName,
      });
    }

    if (action === "read") {
      // Riconcilia anche storie di test già giunte a 30 contributi prima
      // dell'introduzione della chiusura automatica. Autorizzazione personale
      // obbligatoria e aggiornamento idempotente (solo se ancora 'open').
      // Questa è un'azione esplicita di lettura, NON un polling.
      await query(`
        UPDATE ct_stories s
        SET status='completed',completed_at=now(),updated_at=now()
        WHERE s.id=$1 AND s.status='open' AND s.expires_at>now()
        AND (SELECT COUNT(*) FROM ct_contributions c WHERE c.story_id=s.id) >= s.max_contributions
        AND EXISTS (
          SELECT 1 FROM ct_invitations i
          WHERE i.story_id=s.id AND i.token_hash=$2 AND i.revoked_at IS NULL
          AND i.expires_at>now() AND i.author_id IS NOT NULL
        )
        RETURNING s.id::text
      `,[storyId,accessHash]);
      const result = await query(`
        SELECT s.title,s.status,s.expires_at::text,a.display_name AS viewer_name,
               a.id::text AS viewer_id,s.creator_author_id::text AS creator_id,
               (SELECT COUNT(*) FROM ct_authors aa WHERE aa.story_id=s.id)::text,
               s.max_contributions::text,s.step_hours::text,s.min_lines::text,
               s.turn_deadline_at::text,s.interrupted_reason
        FROM ct_invitations i
        JOIN ct_authors a ON a.id=i.author_id AND a.story_id=i.story_id
        JOIN ct_stories s ON s.id=i.story_id
        WHERE ${accessFilter}
        AND s.expires_at > now()
      `,[storyId,accessHash]);
      if (!result.rows?.length) return res.status(403).json({error:"Personal invitation invalid or expired"});
      const [title,status,expiresAt,viewerName,viewerId,creatorId,authorCount,maxContributions,stepHours,minLines,turnDeadline,interruptedReason] = result.rows[0];
      const rows = await query(`
        SELECT c.sequence_number::text,c.content,a.display_name,
               c.created_at::text,a.id::text
        FROM ct_contributions c JOIN ct_authors a
        ON a.id=c.author_id AND a.story_id=c.story_id
        WHERE c.story_id=$1 ORDER BY c.sequence_number
      `,[storyId]);
      // Nessun polling: la pagina può aggiornarsi solo su iniziativa dell'utente.
      const currentLock = await query(`
        SELECT a.display_name,l.expires_at::text
        FROM ct_write_locks l JOIN ct_authors a ON a.id=l.author_id
        WHERE l.story_id=$1 AND l.expires_at>now()
      `,[storyId]);
      return res.status(200).json({
        ok:true,story_id:storyId,title,status,expires_at:expiresAt,viewer_name:viewerName,
        contributions_max:Number(maxContributions),
        authors_max:Math.min(Number(maxContributions),MAX_AUTHORS_TEST),
        step_hours:stepHours?Number(stepHours):null,
        min_lines:minLines?Number(minLines):null,
        turn_deadline_at:turnDeadline,
        interrupted_reason:interruptedReason,
        authors_count:Number(authorCount),
        contributions_count:(rows.rows||[]).length,
        is_creator:viewerId===creatorId,
        contributions:(rows.rows||[]).map(([sequence_number,content,author,created_at,author_id])=>({
          sequence_number:Number(sequence_number),content,author,created_at,
          is_mine:author_id===viewerId,
        })),
        writing:currentLock.rows?.length ? {
          author:currentLock.rows[0][0],expires_at:currentLock.rows[0][1]
        }:null,
      });
    }

    if (action === "invite") {
      const name = typeof body.display_name === "string" ? body.display_name.trim() : "";
      if (!name || name.length>100) return res.status(400).json({error:"Invalid author name"});
      const authorId=crypto.randomUUID();
      const inviteId=crypto.randomUUID();
      const invitation=crypto.randomBytes(32).toString("base64url");
      const result=await query(`
        WITH valid_inviter AS (
          UPDATE ct_stories s
          SET turn_deadline_at=CASE
                WHEN s.step_hours IS NULL THEN NULL
                ELSE now()+make_interval(hours=>s.step_hours) END,
              updated_at=now()
          WHERE s.id=$1 AND s.status='open' AND s.expires_at>now()
            AND EXISTS (
              SELECT 1 FROM ct_invitations i
              JOIN ct_authors inviter ON inviter.id=i.author_id AND inviter.story_id=s.id
              WHERE i.story_id=s.id AND i.token_hash=$2 AND i.revoked_at IS NULL
                AND i.expires_at>now()
                AND (s.step_hours IS NULL OR inviter.id=(
                  SELECT c.author_id FROM ct_contributions c
                  WHERE c.story_id=s.id ORDER BY c.sequence_number DESC LIMIT 1
                ))
            )
            AND (SELECT COUNT(*) FROM ct_contributions c WHERE c.story_id=s.id) < s.max_contributions
            AND (SELECT COUNT(*) FROM ct_authors aa WHERE aa.story_id=s.id) < LEAST(10,s.max_contributions)
            AND (s.step_hours IS NULL OR (
              s.turn_deadline_at IS NULL
              AND (SELECT COUNT(*) FROM ct_authors aa WHERE aa.story_id=s.id)=
                  (SELECT COUNT(*) FROM ct_contributions cc WHERE cc.story_id=s.id)
            ))
          RETURNING s.id,s.expires_at
        ), added_author AS (
          INSERT INTO ct_authors(id,story_id,display_name,is_creator)
          SELECT $3::uuid,id,$4,false FROM valid_inviter
          RETURNING id,story_id
        ), added_invitation AS (
          INSERT INTO ct_invitations(id,story_id,author_id,token_hash,expires_at)
          SELECT $5::uuid,a.story_id,a.id,$6,s.expires_at
          FROM added_author a JOIN ct_stories s ON s.id=a.story_id
          RETURNING author_id
        )
        SELECT author_id::text FROM added_invitation
      `,[storyId,accessHash,authorId,name,inviteId,hash(invitation)]);
      if (!result.rows?.length) return res.status(409).json({error:"Invito non disponibile: nella V2 puo' invitare soltanto l'ultimo autore che ha scritto, uno alla volta; verificare anche la scadenza e il numero di step"});
      return res.status(201).json({ok:true,story_id:storyId,author_id:authorId,
        display_name:name,invitation_token:invitation});
    }

    if (action === "start") {
      const lease=crypto.randomBytes(32).toString("base64url");
      const result=await query(`
        INSERT INTO ct_write_locks(story_id,author_id,lock_token_hash,acquired_at,expires_at)
        SELECT s.id,a.id,$3,now(),now()+interval '15 minutes'
        FROM ct_stories s
        JOIN ct_invitations i ON i.story_id=s.id
        JOIN ct_authors a ON a.id=i.author_id AND a.story_id=s.id
        WHERE ${accessFilter}
          AND s.status='open' AND s.expires_at>now()
          AND (s.step_hours IS NULL OR (s.turn_deadline_at>now()
            AND NOT EXISTS (SELECT 1 FROM ct_contributions cc WHERE cc.story_id=s.id AND cc.author_id=a.id)
            AND (SELECT COUNT(*) FROM ct_authors aa WHERE aa.story_id=s.id)=
                (SELECT COUNT(*) FROM ct_contributions cc WHERE cc.story_id=s.id)+1))
          AND (SELECT COUNT(*) FROM ct_contributions c WHERE c.story_id=s.id) < s.max_contributions
          AND a.id IS DISTINCT FROM (
            SELECT c.author_id FROM ct_contributions c WHERE c.story_id=s.id
            ORDER BY c.sequence_number DESC LIMIT 1
          )
        ON CONFLICT (story_id) DO UPDATE SET
          author_id=EXCLUDED.author_id,
          lock_token_hash=EXCLUDED.lock_token_hash,
          acquired_at=EXCLUDED.acquired_at,
          expires_at=EXCLUDED.expires_at
        WHERE ct_write_locks.expires_at<=now()
        RETURNING expires_at::text
      `,[storyId,accessHash,hash(lease)]);
      if (!result.rows?.length) return res.status(409).json({
        error:"Writing unavailable: active lease, closed story or same author as last contribution"
      });
      return res.status(200).json({ok:true,lease_token:lease,expires_at:result.rows[0][0]});
    }

    if (action === "renew") {
      if (!tokenValid(body.lease_token)) return res.status(400).json({error:"Invalid lease"});
      const result=await query(`
        UPDATE ct_write_locks l SET expires_at=now()+interval '15 minutes'
        FROM ct_invitations i,ct_stories s
        WHERE l.story_id=$1 AND s.id=l.story_id AND i.story_id=l.story_id
        AND i.author_id=l.author_id AND i.token_hash=$2 AND i.revoked_at IS NULL
        AND i.expires_at>now() AND s.status='open' AND s.expires_at>now()
        AND (s.step_hours IS NULL OR s.turn_deadline_at>now())
        AND l.lock_token_hash=$3 AND l.expires_at>now()
        RETURNING l.expires_at::text
      `,[storyId,accessHash,hash(body.lease_token)]);
      if (!result.rows?.length) return res.status(409).json({error:"Lease expired or not owned"});
      return res.status(200).json({ok:true,expires_at:result.rows[0][0]});
    }

    if (action === "publish") {
      if (!tokenValid(body.lease_token)) return res.status(400).json({error:"Invalid lease"});
      const content=typeof body.content==="string" ? body.content.trim():"";
      if (!content || content.length>10000) return res.status(400).json({error:"Invalid contribution"});
      // La verifica e' anche lato server, non aggirabile dal browser.
      const rules=await query(`
        SELECT s.min_lines::text FROM ct_stories s
        JOIN ct_invitations i ON i.story_id=s.id
        WHERE s.id=$1 AND i.token_hash=$2 AND i.revoked_at IS NULL
      `,[storyId,accessHash],"publish_rules");
      if(!rules.rows?.length) return res.status(403).json({error:"Personal invitation invalid"});
      const minLines=Number(rules.rows[0][0]||1);
      const effectiveLines=content.split(/\r?\n/).filter(line=>line.trim()).length;
      if(effectiveLines<minLines) return res.status(400).json({
        error:"Scrivi almeno "+minLines+" righe non vuote prima di pubblicare (attuali: "+effectiveLines+")"
      });
      // DELETE ... RETURNING serializza il possesso del lock. Se una verifica
      // fallisce, non compare alcun contributo; il client conserva il testo.
      const result=await query(`
        WITH owned_lease AS (
          DELETE FROM ct_write_locks l
          USING ct_invitations i,ct_stories s
          WHERE l.story_id=$1 AND i.story_id=l.story_id AND s.id=l.story_id
          AND i.author_id=l.author_id AND i.token_hash=$2
          AND i.revoked_at IS NULL AND i.expires_at>now()
          AND l.lock_token_hash=$3 AND l.expires_at>now()
          AND s.status='open' AND s.expires_at>now()
          AND (s.step_hours IS NULL OR s.turn_deadline_at>now())
          RETURNING l.story_id,l.author_id
        ), inserted AS (
          INSERT INTO ct_contributions(id,story_id,author_id,sequence_number,content)
          SELECT $4::uuid,l.story_id,l.author_id,
              (SELECT COALESCE(MAX(c.sequence_number),0)+1
               FROM ct_contributions c WHERE c.story_id=l.story_id),$5
          FROM owned_lease l
          WHERE (SELECT COUNT(*) FROM ct_contributions c WHERE c.story_id=l.story_id) < (SELECT ss.max_contributions FROM ct_stories ss WHERE ss.id=l.story_id)
          AND l.author_id IS DISTINCT FROM (
            SELECT c.author_id FROM ct_contributions c
            WHERE c.story_id=l.story_id ORDER BY c.sequence_number DESC LIMIT 1
          )
          ON CONFLICT (story_id,sequence_number) DO NOTHING
          RETURNING sequence_number,story_id
        ), advanced AS (
          UPDATE ct_stories s
          SET status=CASE WHEN i.sequence_number>=s.max_contributions
                          THEN 'completed' ELSE 'open' END,
              completed_at=CASE WHEN i.sequence_number>=s.max_contributions
                                THEN now() ELSE s.completed_at END,
              turn_deadline_at=NULL,updated_at=now()
          FROM inserted i
          WHERE s.id=i.story_id AND s.status='open'
          RETURNING s.id
        ) SELECT sequence_number::text FROM inserted
      `,[storyId,accessHash,hash(body.lease_token),crypto.randomUUID(),content],"publish_contribution");
      if (!result.rows?.length) return res.status(409).json({error:"Lease invalid, contribution already published or maximum contributions reached"});
      return res.status(201).json({ok:true,sequence_number:Number(result.rows[0][0])});
    }

    if (action === "finish") {
      const result=await query(`
        UPDATE ct_stories s SET status='completed',completed_at=now(),updated_at=now()
        WHERE s.id=$1 AND s.status='open' AND s.expires_at>now()
        AND s.step_hours IS NULL -- V2: step prefissati, nessuna chiusura anticipata
        AND EXISTS (
          SELECT 1 FROM ct_invitations i
          WHERE i.story_id=s.id AND i.author_id=s.creator_author_id
          AND i.token_hash=$2 AND i.revoked_at IS NULL AND i.expires_at>now()
        )
        AND NOT EXISTS (
          SELECT 1 FROM ct_write_locks l
          WHERE l.story_id=s.id AND l.expires_at>now()
        )
        RETURNING s.id::text
      `,[storyId,accessHash]);
      if (!result.rows?.length) return res.status(409).json({error:"Creator required, active writer or story already completed"});
      return res.status(200).json({ok:true,status:"completed"});
    }

    return res.status(400).json({error:"Unknown action"});
  } catch (error) {
    // Solo codici controllati: mai error.message del provider, stack,
    // parametri, token, connection string o testo della storia.
    const knownCodes = ["CT_DB_NOT_CONFIGURED", "CT_DB_INVALID_HOST", "CT_RESPONSE_INVALID"];
    const code = error instanceof CtQueryFailure ? error.diagnosticCode :
      error instanceof Error && knownCodes.includes(error.message) ? error.message :
      error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name) ?
        "CT_DB_TIMEOUT" : "CT_INTERNAL_ERROR";
    const operation = error instanceof CtQueryFailure ? error.operation : "request";
    const diagnosticId = crypto.randomUUID();
    console.error("[ContinuaTu]", {diagnosticId, action:requestAction, operation, code});
    return res.status(500).json({
      error:"Continua Tu test failed [" + operation + ": " + code + "]",
      diagnostic_id:diagnosticId
    });
  }
}

