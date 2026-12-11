/** TRACE 2.4: import ESM espliciti per il runtime Node.js; logica operativa invariata. */
/** FANTASMIA TRACE 5B-R2 / 2.1 — AI/api/openai/claim-link-one-time.ts.
 * Solo osservatori di ingresso/errori; argomenti e risultati originali conservati. */
import {tracePoint as __fantasmiaTracePoint,withTrace as __fantasmiaWithTrace,withTraceRequest as __fantasmiaWithTraceRequest} from "../../lib/traceRuntime.js";
/** TRACE 5B-R2 / 2.1: config OTL dopo claim esistente. */
import {sessionTraceForToken} from '../../lib/traceRuntime.js';
import {manageTrialBrowser,validTrialBrowserId} from '../../lib/trialBrowsers.js';
import type { NextApiRequest, NextApiResponse } from "next";
import crypto from "crypto";
import { Redis } from "@upstash/redis";
const redis = Redis.fromEnv();

/*
==============================================================================
 Fantasmia — claim-link-one-time.ts
 Validazione One-Time Token con tracciabilità SUPERUSER
==============================================================================

 SCOPO
 Questo endpoint valida un One-Time Token firmato via HMAC e restituisce
 al frontend i dati della sessione NSU remota.

 REGOLA ARCHITETTURALE
 - I One-Time Token possono essere creati solo da un SUPERUSER autenticato.
 - Ogni token contiene il su_name del SUPERUSER che lo ha creato.
 - su_name è incluso nel payload firmato e quindi non può essere alterato
   dal client senza invalidare la firma HMAC.
 - ADMIN non è un creatore valido di One-Time Token.

 DURATA
 - Il default attuale della sessione è 5 ore.
 - Il limite operativo attuale è 1-24 ore.
 - L'invito deve essere attivato entro 12 ore dalla creazione.
 - Dal primo accesso, la sessione dura per il TTL configurato
   (es. 5 ore).
 - La struttura è predisposta per future durate maggiori.

 PAYLOAD FIRMATO ATTESO
   - type: "NSU_ONE_TIME"
   - username: string
   - su_name: string
   - ttl_h: number
   - invite_exp: number
   - permanent: false
   - client_email?: string
   - su_email?: string
   - created_by: "SU"
   - v?: number

 RISPOSTA AL FRONTEND
   - user.username
   - su_name
   - first_login_at
   - expires_at
   - ttl_h
   - permanent
   - client_email
   - su_email
   - created_by: "SU"

 TRACCIABILITÀ
 Il campo su_name mantiene il legame:
     One-Time Token -> NSU -> SUPERUSER

 Questo legame potrà essere usato anche per:
   - instradamento delle storie verso l'archivio del SU corretto;
   - attribuzione dei consumi;
   - futura contabilizzazione dei costi.

 ENV RICHIESTA
   - NSU_ONE_TIME_SECRET
==============================================================================
*/



type ApiOk = {
  ok: true;
  user: { username: string; type: "NSU_ONE_TIME" };
  profileName: string;
  su_name: string;
  access_id: string;
  first_login_at: string;
  expires_at: string | null;
  ttl_h: number;
  permanent: boolean;
  client_email?: string;
  su_email?: string;
  created_by: "SU";
  trial_browser_slot?: number;
  active_browser_count?: number;
  max_browsers?: number;
};

type ApiErr = { ok: false; error: string };
type Body = { token?: string; browser_id?: string; action?: 'release_browser'; open_browser?: boolean };

// CORS allowlist
const allowedOrigins: Array<string | RegExp> = [
  "https://fantasmia.it",
  "https://www.fantasmia.it",
   "https://fantas-ia.it",
  "https://www.fantas-ia.it",
  "https://fantasmia-web.vercel.app",
  "https://fantasmia.it",
  "https://www.fantasmia.it",
  // Preview Vercel del frontend Fantasmia
/^https:\/\/fantasmia-web-.*\.vercel\.app$/,
/^https:\/\/fantasmia-[a-z0-9-]+-rogers-projects-68a7bd87\.vercel\.app$/,
  /^https:\/\/.*\.lovableproject\.com$/,
  /^https:\/\/.*\.lovable\.app$/,
  "https://lovable.app",
  "https://www.lovable.app",
  "https://lovable.dev",
  /^https:\/\/.*\.lovable\.dev$/,
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8080",
];

function isOriginAllowed(origin: string) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","isOriginAllowed_L113_C1");

  return allowedOrigins.some((o) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","callback_L114_C30"), ((typeof o === "string" ? o === origin : o.test(origin)))));
}

function setCors(req: NextApiRequest, res: NextApiResponse) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","setCors_L117_C1");

  const origin = req.headers.origin || "";
  if (origin && isOriginAllowed(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, X-Requested-With");
    res.setHeader("Vary", "Origin");
    return true;
  }
  if (!origin) return true;
  return false;
}

// base64url -> utf8
function b64urlToString(s: string) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","b64urlToString_L132_C1");

  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Buffer.from(b64, "base64").toString("utf8");
}

// HMAC SHA256 su JSON payload -> base64url
function sign(payloadJson: string, secret: string) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","sign_L138_C1");

  return crypto
    .createHmac("sha256", secret)
    .update(payloadJson)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function normalizeOptionalString(value: unknown): string | undefined {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","normalizeOptionalString_L148_C1");

  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}



  async function handler(req: NextApiRequest, res: NextApiResponse<ApiOk | ApiErr | {ok:true;released:true}>) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","handler_L156_C1");

  const corsOk = setCors(req, res);

  if (req.method === "OPTIONS") {
    if (!corsOk) return res.status(403).json({ ok: false, error: "CORS origin not allowed" });
    return res.status(204).end();
  }

  if (!corsOk) return res.status(403).json({ ok: false, error: "CORS origin not allowed" });
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const secret = process.env.NSU_ONE_TIME_SECRET;
  if (!secret) return res.status(500).json({ ok: false, error: "Missing NSU_ONE_TIME_SECRET" });

  let body: Body = {};
  try {
    body = (typeof req.body === "string" ? JSON.parse(req.body) : (req.body ?? {})) as Body;
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","handler_L156_C1",true);

    body = {};
  }

  const token = (body.token || "").trim();
  if (!token) return res.status(400).json({ ok: false, error: "Missing token" });

  const parts = token.split(".");
  if (parts.length !== 2) {
    return res.status(400).json({ ok: false, error: "Invalid token format" });
  }

  const payloadB64 = parts[0];
  const sig = parts[1];

  let payloadJson = "";
  try {
    payloadJson = b64urlToString(payloadB64);
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","handler_L156_C1",true);

    return res.status(400).json({ ok: false, error: "Invalid token payload" });
  }

  const expectedSig = sign(payloadJson, secret);
  if (sig !== expectedSig) {
    return res.status(401).json({ ok: false, error: "Invalid token signature" });
  }

  let payload: any = null;
  try {
    payload = JSON.parse(payloadJson);
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/openai/claim-link-one-time.ts","handler_L156_C1",true);

    return res.status(400).json({ ok: false, error: "Invalid token JSON" });
  }

  const username = typeof payload?.username === "string" ? payload.username.trim() : "";
  const access_id =
    typeof payload?.access_id === "string"
      ? payload.access_id.trim()
      : "";

  const ttl_h_raw = typeof payload?.ttl_h === "number" ? payload.ttl_h : 5;
  const ttl_h = Math.max(1, Math.min(Math.floor(ttl_h_raw), 24));
  const inviteExp = typeof payload?.invite_exp === "number" ? payload.invite_exp : 0;
  const permanent = payload?.permanent === true;
  const client_email = normalizeOptionalString(payload?.client_email);
  const su_email = normalizeOptionalString(payload?.su_email);

  const su_name =
    typeof payload?.su_name === "string"
      ? payload.su_name.trim().toLowerCase()
      : "";

  const created_by = payload?.created_by === "SU" ? "SU" : "";

  const now = Date.now();

  if (
    payload?.type !== "NSU_ONE_TIME" ||
    !username ||
    !access_id ||
    !su_name ||
    created_by !== "SU"
  ) {
    return res.status(400).json({
      ok: false,
      error: "Token payload not valid",
    });
  }
  let accessRecord = await redis.get<any>(`ot_access:${access_id}`);

  if (!accessRecord) {
    return res.status(401).json({
      ok: false,
      error: "Remote access not found",
    });
  }

  if (accessRecord.revoked === true) {
    return res.status(403).json({
      ok: false,
      error: "Remote access revoked",
    });
  }

  if (
    accessRecord.su_name !== su_name ||
    accessRecord.username !== username
  ) {
    return res.status(401).json({
      ok: false,
      error: "Remote access mismatch",
    });
  }
  // La Prova usa al massimo due browser, tanto dal link quanto da email/PIN.
  // Gli altri OTL e gli NSU permanenti mantengono le regole già esistenti.
  let browserInfo: {trial_browser_slot:number;active_browser_count:number;max_browsers:number}|undefined;
  if (accessRecord.source === 'free-trial' && !permanent) {
    if (!validTrialBrowserId(body.browser_id)) return res.status(400).json({ok:false,error:'Aggiorna questa pagina per verificare il browser della prova.'});
    const managed = await manageTrialBrowser(redis,{accessId:access_id,username,suName:su_name,browserId:body.browser_id,release:body.action==='release_browser',open:body.open_browser===true,now,ttlHours:ttl_h,inviteExp});
    if (managed.status !== 200) return res.status(managed.status).json({ok:false,error:managed.status===409
      ? 'Questa prova è già aperta in due browser. Premi «Esci dalla prova» in uno dei due prima di entrare qui.'
      : managed.status===428 ? 'Riapri il collegamento personale o accedi con email e PIN per entrare nella prova da questo browser.'
      : managed.status===410 ? 'Questa prova è scaduta.' : 'Accesso di prova non disponibile.'});
    if (body.action === 'release_browser') return res.status(200).json({ok:true,released:true});
    accessRecord=managed.record;
    browserInfo={trial_browser_slot:managed.slot,active_browser_count:managed.count,max_browsers:2};
  } else if (body.action === 'release_browser') return res.status(400).json({ok:false,error:'Operazione non disponibile per questo accesso.'});

  // Se l'accesso non è ancora stato attivato, l'invito deve essere
  // utilizzato entro la finestra prevista dalla creazione.
  const hasExistingSession =
    typeof accessRecord.first_login_at === "string" &&
    (permanent || typeof accessRecord.expires_at === "string");

  if (!permanent && !hasExistingSession) {
    if (!inviteExp || now > inviteExp) {
      return res.status(410).json({
        ok: false,
        error: "Invite expired",
      });
    }
  }

  let firstLoginAt: string;
  let expiresAt: string | null;

  if (hasExistingSession) {
    firstLoginAt = accessRecord.first_login_at;
    expiresAt = accessRecord.expires_at;

    if (!permanent && expiresAt) {
      const expiresMs = new Date(expiresAt).getTime();

      if (!Number.isFinite(expiresMs) || now >= expiresMs) {
        return res.status(410).json({
          ok: false,
          error: "Remote session expired",
        });
      }
    }
  } else {
    const first = new Date(now);
    const expires = new Date(now + ttl_h * 60 * 60 * 1000);

    firstLoginAt = first.toISOString();
    expiresAt = permanent ? null : expires.toISOString();

    await redis.set(`ot_access:${access_id}`, {
      ...accessRecord,
      first_login_at: firstLoginAt,
      expires_at: expiresAt,
      activated_at: now,
      updated_at: now,
    });
  }

  return res.status(200).json({
    ok: true,
    ...(await sessionTraceForToken(token)),
    user: { username, type: "NSU_ONE_TIME" },
    profileName: username,
    su_name,
    access_id,
    first_login_at: firstLoginAt,
    expires_at: expiresAt,
    ttl_h,
    permanent,
    client_email,
    su_email,
    created_by: "SU",
    ...browserInfo,
  });
}

export default __fantasmiaWithTrace("api/openai/claim-link-one-time.ts",handler);

