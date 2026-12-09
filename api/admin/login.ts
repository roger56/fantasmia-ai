import adminSecurity, {adminSecurityActions,startAdminLogin,allowAdminPasswordAttempt,verifyAdminSession,isAdminBearer} from '../../lib/adminSecurity.js';
/** TRACE 2.4: import ESM espliciti per il runtime Node.js; logica operativa invariata. */
/** FANTASMIA TRACE 5B-R2 / 2.3 — AI/api/admin/login.ts.
 * Il solo URL diagnostico viene riscritto qui da Vercel; login e altre action
 * mantengono il percorso originale. Nessuna nuova funzione serverless. */
import traceEndpoint from '../../lib/traceEndpoint.js';
// Modulo Continua Tu isolato: riutilizza questa funzione serverless nel piano Hobby.
import continuaTuCreateHandler from '../../lib/continuaTuCreate.js';
import continuaTuCollaborate from '../../lib/continuaTuCollaborate.js';
import continuaTuGuest from '../../lib/continuaTuGuest.js';
import trialAccess from '../../lib/trialAccess.js';
import adminSuperusers, {suAccessAllowed, saveSuOwnedRecord, removeNsuRecord} from '../../lib/adminSuperusers.js';
/** FANTASMIA TRACE 5B-R2 / 2.1 — AI/api/admin/login.ts.
 * Solo osservatori di ingresso/errori; argomenti e risultati originali conservati. */
import {tracePoint as __fantasmiaTracePoint,withTrace as __fantasmiaWithTrace,withTraceRequest as __fantasmiaWithTraceRequest} from "../../lib/traceRuntime.js";
/** TRACE 5B-R2 / 2.1: config post-verifica; OFF nessuna lettura aggiuntiva. */
import {sessionTraceForToken} from '../../lib/traceRuntime.js';
// api/admin/login.ts
/*
  ==================================================
  FantasMIA / Fantasmia - API ADMIN LOGIN
  ==================================================

  SCOPO DEL MODULO

  Questa API Next/Vercel gestisce:

  1. login ADMIN legacy
  2. creazione e login SUPERUSER
  3. creazione, lista, disabilitazione, reset PIN e login NSU
  4. generazione JWT per ADMIN / SUPERUSER / NSU
  5. salvataggio credenziali e profili su Upstash Redis
  6. gestione CORS per domini ufficiali, Lovable preview e localhost

  NOTE IMPORTANTI

  - Le credenziali non devono essere scritte nel codice.
  - Redis viene letto tramite Redis.fromEnv(), quindi usa:
      UPSTASH_REDIS_REST_URL
      UPSTASH_REDIS_REST_TOKEN

  - La firma JWT usa:
      ADMIN_JWT_SECRET

  - Il dominio ufficiale storico resta:
      fantasmia.it
      www.fantasmia.it

  - Nuovi domini aggiunti:
      fantas-ia.it
      www.fantas-ia.it

  - DEFAULT_HUB_URL è opzionale.
    Se contiene un IP locale tipo 192.168.x.x, ha senso per il client locale,
    ma non è raggiungibile direttamente da Vercel.

  SICUREZZA

  - Password SU/NSU salvate con PBKDF2 SHA-256.
  - Verifica hash con timingSafeEqual.
  - Cookie httpOnly.
  - Nessun log di password, token o chiavi private.
*/

import type { NextApiRequest, NextApiResponse } from "next";
import cookie from "cookie";
import crypto from "crypto";
import { Redis } from "@upstash/redis";

type Role = "ADMIN" | "SUPERUSER" | "NSU";

type ApiOk =
  // Risposta esistente di nsu_authorize_writing: sola autorizzazione temporale.
  // Correzione SOLO del tipo TypeScript (nessuna modifica al runtime).
  | { success: true; write_authorized_until: string }
  | {
      success: true;
      token: string;
      role?: Role;
      hub_url?: string;
      su_name?: string;
    }
  | {
      success: true;
      su_name: string;
      su_email: string;
      su_cell: string;
      hub_url?: string;
    }
  | {
      success: true;
      items: any[];
    }
  | {
      success: true;
      su_name: string;
      nsu_id: string;
      display_name?: string;
      su_email?: string;
      write_authorized_until?: string | null;
      first_login_authorization?: boolean;
      access_type?: "local" | "remote";
      permanent_remote?: boolean;
      authorized_browser_count?: number;
      max_browsers?: number;
      token: string;
      role: "NSU";
      hub_url?: string;
    };

type ApiErr = { error: string };

type Body =
  | { password?: string; action?: undefined }
  | {
    action: "su_create";
    su_name?: string;
    su_password?: string;
    su_email?: string;
    su_cell?: string;
    hub_url?: string;
  }
  | { action: "su_login"; su_name?: string; su_password?: string }
  | { action: "su_profile" }
  | { action: "nsu_create"; nsu_id?: string; nsu_pin?: string; display_name?: string; hub_url?: string; authorization_hours?: number; access_type?: "local" | "remote" }
  | { action: "nsu_list" }
  | { action: "nsu_disable"; nsu_id?: string; enabled?: boolean }
  | { action: "nsu_reset_pin"; nsu_id?: string; nsu_pin?: string }
  | { action: "nsu_reset_browsers"; nsu_id?: string }
  | { action: "nsu_login"; su_name?: string; nsu_id?: string; nsu_pin?: string; browser_id?: string; session_id?: string }
  | { action: "nsu_validate_session" };

/*
  ==================================================
  CORS
  ==================================================

  Con credenziali/cookie non si può usare "*".
  Occorre riflettere solo gli origin autorizzati.

  Nuovi domini aggiunti:
  - https://fantas-ia.it
  - https://www.fantas-ia.it
*/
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

function isOriginAllowed(origin: string): boolean {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","isOriginAllowed_L152_C1");

  return allowedOrigins.some((item) =>
    (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","callback_L153_C30"), (typeof item === "string" ? item === origin : item.test(origin)))
  );
}

function applyCors(req: NextApiRequest, res: NextApiResponse) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","applyCors_L158_C1");

  const origin = String(req.headers.origin || "").trim();

  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, X-Requested-With, Authorization"
  );
  res.setHeader("Access-Control-Max-Age", "86400");

  if (!origin) {
    return { ok: true, origin: "" };
  }

  if (!isOriginAllowed(origin)) {
    return { ok: false, origin };
  }

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Vary", "Origin");

  return { ok: true, origin };
}

/*
  ==================================================
  JWT
  ==================================================
*/

const b64url = (obj: any): string =>
  (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","b64url_L189_C16"), (Buffer.from(JSON.stringify(obj))
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")));

function signJwt(payload: any, jwtSecret: string): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","signJwt_L196_C1");

  const header = { alg: "HS256", typ: "JWT" };
  const toSign = `${b64url(header)}.${b64url(payload)}`;

  const signature = crypto
    .createHmac("sha256", jwtSecret)
    .update(toSign)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${toSign}.${signature}`;
}

/*
  ==================================================
  REDIS / UPSTASH
  ==================================================
*/

const redis = Redis.fromEnv();

/*
  ==================================================
  REDIS KEYS
  ==================================================
*/

const KEY_SU = (suName: string) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","KEY_SU_L225_C16"), (`auth:su:${suName}`));
const KEY_NSU = (suName: string, nsuId: string) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","KEY_NSU_L226_C17"), (`auth:nsu:${suName}:${nsuId}`));
const KEY_NSU_LIST = (suName: string) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","KEY_NSU_LIST_L227_C22"), (`auth:nsu_list:${suName}`));
const KEY_REMOTE_LIST = (suName: string) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","KEY_REMOTE_LIST_L228_C25"), (`auth:remote_list:${suName}`));
const KEY_REMOTE_ACCESS = (accessId: string) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","KEY_REMOTE_ACCESS_L229_C27"), (`ot_access:${accessId}`));

/*
  ==================================================
  NORMALIZZAZIONI INPUT
  ==================================================
*/

function normalizeSuName(value: any): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","normalizeSuName_L237_C1");

  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeNsuId(value: any): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","normalizeNsuId_L241_C1");

  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\-_]/g, "")
    .slice(0, 40);
}

function normalizePin4(value: any): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","normalizePin4_L250_C1");

  const pin = String(value || "").trim();
  return /^\d{4}$/.test(pin) ? pin : "";
}

function normalizeOpaqueId(value: any): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","normalizeOpaqueId_L255_C1");

  const id = String(value || "").trim();
  return id.length >= 8 && id.length <= 200 ? id : "";
}

function hashOpaqueId(value: string): string {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","hashOpaqueId_L260_C1");

  return crypto.createHash("sha256").update(value).digest("hex");
}

/*
  ==================================================
  PASSWORD HASHING
  ==================================================
*/

function hashPasswordPBKDF2(plain: string, saltHex?: string) {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","hashPasswordPBKDF2_L270_C1");

  const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
  const iterations = 120_000;
  const keylen = 32;
  const digest = "sha256";

  const hash = crypto.pbkdf2Sync(plain, salt, iterations, keylen, digest);

  return {
    scheme: "pbkdf2_sha256",
    iterations,
    salt_hex: salt.toString("hex"),
    hash_hex: hash.toString("hex"),
    keylen,
    digest,
  };
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","timingSafeEqualHex_L288_C1");

  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");

  if (a.length !== b.length) {
    return false;
  }

  return crypto.timingSafeEqual(a, b);
}

/*
  ==================================================
  VERIFICA TOKEN ADMIN / SUPERUSER
  ==================================================
*/

async function verifyAdminBearer(req: NextApiRequest): Promise<boolean> {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifyAdminBearer_L305_C1");

  const auth = String(req.headers.authorization || "").trim();

  if (!auth.startsWith("Bearer ")) {
    return false;
  }

  const token = auth.slice(7);
  const [header, payloadEncoded, signature] = token.split(".");

  if (!header || !payloadEncoded || !signature) {
    return false;
  }

  const secret = process.env.ADMIN_JWT_SECRET;

  if (!secret) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${payloadEncoded}`)
    .digest("base64url");

  if (expectedSignature !== signature) {
    return false;
  }

  let payload: any;

  try {
    payload = JSON.parse(Buffer.from(payloadEncoded, "base64url").toString());
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifyAdminBearer_L305_C1",true);

    return false;
  }

  if (payload.role !== "ADMIN") {
    return false;
  }

  if (typeof payload.exp !== "number") {
    return false;
  }

  if (payload.exp * 1000 < Date.now()) {
    return false;
  }

  return verifyAdminSession(redis,req);
}

function verifySuBearer(req: NextApiRequest): { ok: boolean; su_name?: string } {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifySuBearer_L357_C1");

  const auth = String(req.headers.authorization || "").trim();

  if (!auth.startsWith("Bearer ")) {
    return { ok: false };
  }

  const token = auth.slice(7);
  const [header, payloadEncoded, signature] = token.split(".");

  if (!header || !payloadEncoded || !signature) {
    return { ok: false };
  }

  const secret = process.env.ADMIN_JWT_SECRET;

  if (!secret) {
    return { ok: false };
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${payloadEncoded}`)
    .digest("base64url");

  if (expectedSignature !== signature) {
    return { ok: false };
  }

  let payload: any;

  try {
    payload = JSON.parse(Buffer.from(payloadEncoded, "base64url").toString());
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifySuBearer_L357_C1",true);

    return { ok: false };
  }

  if (payload.role !== "SUPERUSER") {
    return { ok: false };
  }

  if (typeof payload.exp !== "number") {
    return { ok: false };
  }

  if (payload.exp * 1000 < Date.now()) {
    return { ok: false };
  }

  const suName = normalizeSuName(payload.su_name);

  if (!suName) {
    return { ok: false };
  }

  return { ok: true, su_name: suName };
}

function verifyNsuBearer(req: NextApiRequest): {
  ok: boolean;
  su_name?: string;
  nsu_id?: string;
  access_type?: "local" | "remote";
  session_hash?: string;
} {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifyNsuBearer_L415_C1");

  const auth = String(req.headers.authorization || "").trim();
  if (!auth.startsWith("Bearer ")) return { ok: false };

  const token = auth.slice(7);
  const [header, payloadEncoded, signature] = token.split(".");
  const secret = process.env.ADMIN_JWT_SECRET;
  if (!header || !payloadEncoded || !signature || !secret) return { ok: false };

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${payloadEncoded}`)
    .digest("base64url");
  if (expectedSignature !== signature) return { ok: false };

  try {
    const payload = JSON.parse(Buffer.from(payloadEncoded, "base64url").toString());
    if (payload.role !== "NSU" || typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) {
      return { ok: false };
    }
    const suName = normalizeSuName(payload.su_name);
    const nsuId = normalizeNsuId(payload.nsu_id);
    if (!suName || !nsuId) return { ok: false };
    return {
      ok: true,
      su_name: suName,
      nsu_id: nsuId,
      access_type: payload.access_type === "remote" ? "remote" : "local",
      session_hash: typeof payload.session_hash === "string" ? payload.session_hash : undefined,
    };
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","verifyNsuBearer_L415_C1",true);

    return { ok: false };
  }
}

/*
  ==================================================
  HUB URL
  ==================================================

  Priorità:
  1. hub_url salvato nel record SU/NSU
  2. DEFAULT_HUB_URL da Vercel env
*/
function resolveHubUrl(record: any): string | undefined {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","resolveHubUrl_L465_C1");

  return record?.hub_url || process.env.DEFAULT_HUB_URL || undefined;
}

/*
  ==================================================
  HANDLER PRINCIPALE
  ==================================================
*/

  async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ApiOk | ApiErr>
) {
  // Dispatch diagnostico separato prima di qualsiasi logica di autenticazione.
  // Solo rewrite /api/continua-tu/create: non altera le azioni login esistenti.
  if (req.query?.__fantasmia_ct_create_endpoint === '1') return continuaTuCreateHandler(req,res);
  if (req.query?.__fantasmia_ct_collab_endpoint === '1') return continuaTuCollaborate(req,res);
  if (req.query?.__fantasmia_ct_guest_endpoint === '1') return continuaTuGuest(req,res);
  if (req.query?.__fantasmia_trial_endpoint === '1') return trialAccess(req,res);
  if (req.query?.__fantasmia_trace_endpoint === '1') {
    if(req.method!=='OPTIONS'&&isAdminBearer(req)&&!await verifyAdminSession(redis,req)){
      applyCors(req,res);return res.status(401).json({error:'Verifica ADMIN richiesta.'});
    }
    return traceEndpoint(req,res);
  }
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","handler_L475_C1");

  const cors = applyCors(req, res);

  if (req.method === "OPTIONS") {
    if (!cors.ok) {
      return res.status(403).json({ error: "CORS origin not allowed" });
    }

    return res.status(204).end();
  }

  if (!cors.ok) {
    return res.status(403).json({ error: "CORS origin not allowed" });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let body: Body | any = {};

  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {};
  } catch {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","handler_L475_C1",true);

    body = {};
  }

  const isProd = process.env.NODE_ENV === "production";
  if(adminSecurityActions.has(body?.action))return adminSecurity(req,res,redis,body);

  /*
    ==================================================
    ACTION: su_create
    Solo ADMIN.
    Crea o aggiorna un Superuser.
    ==================================================
  */
  // ADMIN CRUD separato: non restituisce credenziali o JWT SU all'amministratore.
  if (String(body?.action || '').startsWith('admin_su_') || body?.action === 'su_create') {
    if (!await verifyAdminBearer(req)) return res.status(401).json({error:'Accesso riservato all’ADMIN.'});
    return adminSuperusers(req,res,redis,body.action==='su_create'?{...body,action:'admin_su_create'}:body);
  }
  // Il blocco riguarda le sole operazioni SU. NSU già autorizzati restano operativi.
  const operationSu = verifySuBearer(req);
  if (operationSu.ok && operationSu.su_name && !await suAccessAllowed(redis,operationSu.su_name,req)) {
    return res.status(403).json({error:'Accesso SU sospeso o sessione non più valida.',code:'SU_ACCESS_DENIED'} as any);
  }

   /*
    ==================================================
    ACTION: su_profile
    Restituisce l'anagrafica del Superuser autenticato.
    ==================================================
  */
  if (body?.action === "su_profile") {
    const auth = verifySuBearer(req);

    if (!auth.ok || !auth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const stored = await redis.get<any>(KEY_SU(auth.su_name));

    if (!stored) {
      return res.status(404).json({ error: "SU not found" });
    }

    return res.status(200).json({
      success: true,
      ...(await sessionTraceForToken(String(req.headers.authorization||'').slice(7))),
      su_name: stored.su_name,
      su_email: stored.su_email || "",
      su_cell: stored.su_cell || "",
      hub_url: resolveHubUrl(stored),
    });
  }

  /*
    ==================================================
    ACTION: su_login
    Login Superuser.
    ==================================================
  */
  if (body?.action === "su_login") {
    const suName = normalizeSuName(body.su_name);
    const suPass = String(body.su_password || "").trim();

    if (!suName) {
      return res.status(400).json({ error: "missing su_name" });
    }

    if (!suPass) {
      return res.status(400).json({ error: "missing su_password" });
    }

    const stored = await redis.get<any>(KEY_SU(suName));
    if (stored?.enabled === false || stored?.enabled === 0 || stored?.enabled === '0' || stored?.suspended === true || (!stored && await redis.exists(`auth:su_deleted:${suName}`))) {
      return res.status(403).json({error:'Accesso SU sospeso o rimosso.',code:'SU_ACCESS_DENIED'} as any);
    }

    if (!stored?.hash_hex || !stored?.salt_hex) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const check = hashPasswordPBKDF2(suPass, stored.salt_hex);
    const isValid = timingSafeEqualHex(check.hash_hex, stored.hash_hex);

    if (!isValid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const jwtSecret = process.env.ADMIN_JWT_SECRET;

    if (!jwtSecret) {
      return res.status(500).json({ error: "Missing ADMIN_JWT_SECRET" });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    // Allinea il JWT server alla sessione SU dell'interfaccia (24 ore).
    // Prima il pannello restava aperto mentre il JWT scadeva dopo un'ora,
    // causando errori apparentemente inspiegabili su reset PIN e gestione NSU.
    const exp = nowSec + 24 * 60 * 60;

    const token = signJwt(
      {
        role: "SUPERUSER",
        su_name: suName,
        ...(stored.auth_version ? {auth_version:stored.auth_version} : {}),
        iat: nowSec,
        exp,
      },
      jwtSecret
    );

    res.setHeader(
      "Set-Cookie",
      cookie.serialize("su_jwt", token, {
        httpOnly: true,
        secure: isProd,
        sameSite: "none",
        path: "/",
        maxAge: 24 * 60 * 60,
      })
    );

    const hubUrl = resolveHubUrl(stored);

    return res.status(200).json({
      success: true,
      ...(await sessionTraceForToken(token)),
      token,
      role: "SUPERUSER",
      su_name: suName,
      ...(hubUrl ? { hub_url: hubUrl } : {}),
    });
  }

  /*
    ==================================================
    ACTION: nsu_create
    Solo SUPERUSER.
    Crea o aggiorna un NSU associato al SU autenticato.
    ==================================================
  */
  if (body?.action === "nsu_create") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const nsuId = normalizeNsuId(body.nsu_id);
    const pin = normalizePin4(body.nsu_pin);
    const displayName = String(body.display_name || "").trim().slice(0, 60);
    const accessType = body.access_type === "remote" ? "remote" : "local";
    const authorizationHoursRaw = Number(body.authorization_hours ?? 12);
    const authorizationHours = Number.isFinite(authorizationHoursRaw)
      ? Math.max(1, Math.min(24, Math.floor(authorizationHoursRaw)))
      : 12;

    if (!nsuId) {
      return res.status(400).json({ error: "missing/invalid nsu_id" });
    }

    if (!pin) {
      return res.status(400).json({ error: "missing/invalid nsu_pin (must be 4 digits)" });
    }

    const suStored = await redis.get<any>(KEY_SU(suName));
    const hubUrlInput = String(body.hub_url || "").trim();
    const hubUrl = hubUrlInput || resolveHubUrl(suStored);

    const passwordRecord = hashPasswordPBKDF2(pin);
    const now = Date.now();
    const existingNsu = await redis.get<any>(KEY_NSU(suName, nsuId));

    const nsuRecord = {
      // Mantiene tutti i metadati e collegamenti già presenti.
      // In particolare, un reset/aggiornamento non deve riattivare
      // l'autorizzazione iniziale né perdere dati associativi.
      ...(existingNsu || {}),
      su_name: suName,
      nsu_id: nsuId,
      display_name: displayName || nsuId,
      enabled: 1,
      access_type: accessType,
      // Il primo accesso locale con credenziali attiva automaticamente 12 ore
      // di scrittura. I successivi accessi restano in sola lettura,
      // salvo una nuova autorizzazione del Punto Fantasmia.
      first_login_pending: accessType === "remote"
        ? false
        : (existingNsu ? existingNsu.first_login_pending === true : true),
      write_authorized_until: accessType === "remote"
        ? null
        : (existingNsu?.write_authorized_until || null),
      authorized_browser_hashes: accessType === "remote"
        ? (Array.isArray(existingNsu?.authorized_browser_hashes) ? existingNsu.authorized_browser_hashes.slice(0, 2) : [])
        : [],
      active_session_hash: accessType === "remote" ? (existingNsu?.active_session_hash || null) : null,
      active_browser_hash: accessType === "remote" ? (existingNsu?.active_browser_hash || null) : null,
      initial_authorization_hours:
        existingNsu?.first_login_pending === false
          ? (existingNsu.initial_authorization_hours || authorizationHours)
          : authorizationHours,
      ...passwordRecord,
      created_at: existingNsu?.created_at || now,
      updated_at: now,
      ...(hubUrl ? { hub_url: hubUrl } : {}),
    };
    const suClaims=JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1],'base64url').toString());
    if (!await saveSuOwnedRecord(redis,suName,KEY_NSU(suName,nsuId),KEY_NSU_LIST(suName),nsuId,nsuRecord,suClaims.auth_version)) {
      return res.status(403).json({error:'Accesso SU sospeso o sessione non più valida.'});
    }

    return res.status(200).json({ success: true, token: "", role: "SUPERUSER" });
  }

  // Eliminazione centrale eseguita prima della cancellazione del profilo locale.
  if(body?.action==='nsu_delete') {
    const auth=verifySuBearer(req);
    if(!auth.ok||!auth.su_name)return res.status(401).json({error:'superuser only'});
    if(body.confirm_removal!==true||typeof body.target_id!=='string')return res.status(400).json({error:'Conferma la rimozione dell’utenza.'});
    try {
      const claims=JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1],'base64url').toString());
      if(!await removeNsuRecord(redis,auth.su_name,body.target_id,{authVersion:claims.auth_version}))return res.status(409).json({error:'Utenza modificata. Aggiorna l’elenco e riprova.'});
      return res.status(200).json({success:true,token:'',role:'SUPERUSER'});
    }catch {return res.status(400).json({error:'Impossibile rimuovere questa utenza dal server.'});}
  }

  /*
    ==================================================
    ACTION: nsu_register_remote
    Indicizza in modo non distruttivo un accesso remoto già esistente.
    Serve a migrare i remoti creati prima dell'anagrafica centrale.
    ==================================================
  */
  if (body?.action === "nsu_register_remote") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const accessId = String(body.access_id || "").trim();
    if (!accessId) {
      return res.status(400).json({ error: "missing access_id" });
    }

    const key = KEY_REMOTE_ACCESS(accessId);
    const stored = await redis.get<any>(key);
    if (!stored) {
      return res.status(404).json({ error: "remote access not found" });
    }
    if (normalizeSuName(stored.su_name) !== suAuth.su_name) {
      return res.status(403).json({ error: "remote access belongs to another SU" });
    }

    // Non modifica tipo, durata o revoca dell'accesso: aggiunge soltanto
    // all'indice un record già verificato come appartenente a questo SU.
    await redis.sadd(KEY_REMOTE_LIST(suAuth.su_name), accessId);

    return res.status(200).json({ success: true, token: "", role: "SUPERUSER" });
  }

  /*
    ==================================================
    ACTION: nsu_list_all
    Anagrafica centrale del SU: credenziali NSU + accessi remoti/OTL.
    ==================================================
  */
  if (body?.action === "nsu_list_all") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const credentialIds = (await redis.smembers<string[]>(KEY_NSU_LIST(suName))) || [];
    const remoteIds = (await redis.smembers<string[]>(KEY_REMOTE_LIST(suName))) || [];
    const items: any[] = [];

    for (const id of credentialIds) {
      const rec = await redis.get<any>(KEY_NSU(suName, id));
      if (!rec) continue;
      items.push({
        kind: "credentials",
        nsu_id: rec.nsu_id || id,
        display_name: rec.display_name || id,
        enabled: rec.enabled === 1 || rec.enabled === "1" || rec.enabled === true,
        created_at: rec.created_at || null,
        updated_at: rec.updated_at || null,
        write_authorized_until: rec.write_authorized_until || null,
        initial_authorization_hours: rec.initial_authorization_hours || 12,
        access_type: rec.access_type === "remote" ? "remote" : "local",
        authorized_browser_count: Array.isArray(rec.authorized_browser_hashes)
          ? rec.authorized_browser_hashes.length
          : 0,
        max_browsers: rec.access_type === "remote" ? 2 : undefined,
      });
    }

    for (const accessId of remoteIds) {
      const rec = await redis.get<any>(KEY_REMOTE_ACCESS(accessId));
      if (!rec || normalizeSuName(rec.su_name) !== suName) continue;
      items.push({
        kind: rec.permanent === true ? "remote" : "otl",
        access_id: accessId,
        nsu_id: rec.username || accessId,
        display_name: rec.username || "NSU remoto",
        enabled: rec.revoked !== true,
        permanent: rec.permanent === true,
        client_email: rec.client_email || "",
        created_at: rec.created_at || null,
        first_login_at: rec.first_login_at || null,
        expires_at: rec.expires_at || null,
      });
    }

    items.sort((a, b) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","callback_L830_C16"), (Number(b.created_at || 0) - Number(a.created_at || 0))));
    return res.status(200).json({ success: true, items });
  }

  /*
    ==================================================
    ACTION: nsu_list
    Solo SUPERUSER.

    Nota consumi Redis:
    - questa azione legge la lista NSU e poi un record per ogni NSU.
    - Se l'elenco cresce molto, può consumare molte READ.
    - Per ora manteniamo compatibilità con la struttura dati esistente.
    ==================================================
  */
  if (body?.action === "nsu_list") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const ids = (await redis.smembers<string[]>(KEY_NSU_LIST(suName))) || [];

    const items: any[] = [];

    for (const id of ids) {
      const rec = await redis.get<any>(KEY_NSU(suName, id));

      if (!rec) {
        continue;
      }

      items.push({
        nsu_id: rec.nsu_id || id,
        display_name: rec.display_name || id,
        enabled: rec.enabled === 1 || rec.enabled === "1" || rec.enabled === true,
        updated_at: rec.updated_at || null,
        created_at: rec.created_at || null,
        first_login_pending: rec.first_login_pending === true,
        write_authorized_until: rec.write_authorized_until || null,
        initial_authorization_hours: rec.initial_authorization_hours || 12,
        access_type: rec.access_type === "remote" ? "remote" : "local",
        authorized_browser_count: Array.isArray(rec.authorized_browser_hashes)
          ? rec.authorized_browser_hashes.length
          : 0,
        max_browsers: rec.access_type === "remote" ? 2 : undefined,
      });
    }

    items.sort((a, b) => {
/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","callback_L881_C16");

      const enabledA = a.enabled ? 1 : 0;
      const enabledB = b.enabled ? 1 : 0;

      if (enabledA !== enabledB) {
        return enabledB - enabledA;
      }

      return String(a.nsu_id).localeCompare(String(b.nsu_id));
    });

    return res.status(200).json({ success: true, items });
  }

  /*
    ==================================================
    ACTION: nsu_disable
    Solo SUPERUSER.
    ==================================================
  */
  if (body?.action === "nsu_disable") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const nsuId = normalizeNsuId(body.nsu_id);

    if (!nsuId) {
      return res.status(400).json({ error: "missing/invalid nsu_id" });
    }

    const key = KEY_NSU(suName, nsuId);
    const stored = await redis.get<any>(key);

    if (!stored) {
      return res.status(404).json({ error: "nsu not found" });
    }

    await redis.set(key, {
      ...stored,
      enabled: body.enabled === true ? 1 : 0,
      ...(body.enabled === true
        ? {}
        : { active_session_hash: null, active_browser_hash: null }),
      updated_at: Date.now(),
    });

    return res.status(200).json({ success: true, token: "", role: "SUPERUSER" });
  }

  /*
    ==================================================
    ACTION: nsu_authorize_writing
    Solo SUPERUSER proprietario: rinnova la scrittura di un
    NSU locale esistente senza cambiare PIN, profilo o storie.
    La nuova scadenza decorre dalla conferma del SU.
    ==================================================
  */
  if (body?.action === "nsu_authorize_writing") {
    const suAuth = verifySuBearer(req);
    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const nsuId = normalizeNsuId(body.nsu_id);
    const hours = Number(body.authorization_hours);
    if (!nsuId || !Number.isInteger(hours) || hours < 1 || hours > 24) {
      return res.status(400).json({ error: "nsu_id and authorization_hours (integer 1-24) required" });
    }

    // Il nome del SU proviene esclusivamente dal JWT verificato.
    const key = KEY_NSU(suName, nsuId);
    const stored = await redis.get<any>(key);
    if (!stored) return res.status(404).json({ error: "nsu not found" });
    if (stored.access_type === "remote") {
      return res.status(409).json({ error: "authorization renewal is for local NSU only" });
    }
    if (!(stored.enabled === 1 || stored.enabled === "1" || stored.enabled === true)) {
      return res.status(409).json({ error: "NSU disabled: enable before authorizing writing" });
    }

    const now = Date.now();
    const writeAuthorizedUntil = new Date(now + hours * 60 * 60 * 1000).toISOString();
    await redis.set(key, {
      ...stored,
      first_login_pending: false,
      write_authorized_until: writeAuthorizedUntil,
      updated_at: now,
    });
    return res.status(200).json({ success: true, write_authorized_until: writeAuthorizedUntil });
  }

  /*
    ==================================================
    ACTION: nsu_reset_pin
    Solo SUPERUSER.
    ==================================================
  */
  if (body?.action === "nsu_reset_pin") {
    const suAuth = verifySuBearer(req);

    if (!suAuth.ok || !suAuth.su_name) {
      return res.status(401).json({ error: "superuser only" });
    }

    const suName = suAuth.su_name;
    const nsuId = normalizeNsuId(body.nsu_id);
    const pin = normalizePin4(body.nsu_pin);

    if (!nsuId) {
      return res.status(400).json({ error: "missing/invalid nsu_id" });
    }

    if (!pin) {
      return res.status(400).json({ error: "missing/invalid nsu_pin (must be 4 digits)" });
    }

    const key = KEY_NSU(suName, nsuId);
    const stored = await redis.get<any>(key);

    if (!stored) {
      return res.status(404).json({ error: "nsu not found" });
    }

    const passwordRecord = hashPasswordPBKDF2(pin);

    await redis.set(key, {
      ...stored,
      ...passwordRecord,
      active_session_hash: null,
      active_browser_hash: null,
      updated_at: Date.now(),
    });

    return res.status(200).json({ success: true, token: "", role: "SUPERUSER" });
  }

  /*
    ==================================================
    ACTION: nsu_reset_browsers
    Solo SUPERUSER. Libera i due dispositivi autorizzati e termina la sessione remota.
    ==================================================
  */
  if (body?.action === "nsu_reset_browsers") {
    const suAuth = verifySuBearer(req);
    if (!suAuth.ok || !suAuth.su_name) return res.status(401).json({ error: "superuser only" });

    const nsuId = normalizeNsuId(body.nsu_id);
    if (!nsuId) return res.status(400).json({ error: "missing/invalid nsu_id" });

    const key = KEY_NSU(suAuth.su_name, nsuId);
    const stored = await redis.get<any>(key);
    if (!stored) return res.status(404).json({ error: "nsu not found" });
    if (stored.access_type !== "remote") {
      return res.status(400).json({ error: "browser reset is available only for remote NSU" });
    }

    await redis.set(key, {
      ...stored,
      authorized_browser_hashes: [],
      active_session_hash: null,
      active_browser_hash: null,
      updated_at: Date.now(),
    });
    return res.status(200).json({ success: true, token: "", role: "SUPERUSER" });
  }

  /*
    ==================================================
    ACTION: nsu_validate_session
    Controllo su evento, senza polling: una sola sessione remota può scrivere.
    ==================================================
  */
  if (body?.action === "nsu_validate_session") {
    const nsuAuth = verifyNsuBearer(req);
    if (!nsuAuth.ok || !nsuAuth.su_name || !nsuAuth.nsu_id) {
      return res.status(401).json({ error: "invalid or expired NSU session" });
    }

    const stored = await redis.get<any>(KEY_NSU(nsuAuth.su_name, nsuAuth.nsu_id));
    const enabled = stored?.enabled === 1 || stored?.enabled === "1" || stored?.enabled === true;
    if (!stored || !enabled) return res.status(403).json({ error: "NSU disabled or not found" });

    const accessType = stored.access_type === "remote" ? "remote" : "local";
    const active = accessType !== "remote"
      || (typeof nsuAuth.session_hash === "string" && nsuAuth.session_hash === stored.active_session_hash);

    return res.status(200).json({
      success: true,
      ...(active?await sessionTraceForToken(String(req.headers.authorization||'').slice(7)):(process.env.FANTASMIA_TRACE_ENABLED==='1'?{trace_config:null}:{})),
      active,
      access_type: accessType,
      authorized_browser_count: Array.isArray(stored.authorized_browser_hashes)
        ? stored.authorized_browser_hashes.length
        : 0,
      max_browsers: accessType === "remote" ? 2 : undefined,
    } as any);
  }

  /*
    ==================================================
    ACTION: nsu_login
    Login NSU.
    ==================================================
  */
  if (body?.action === "nsu_login") {
    const suName = normalizeSuName(body.su_name);
    const nsuId = normalizeNsuId(body.nsu_id);
    const pin = normalizePin4(body.nsu_pin);
    const browserId = normalizeOpaqueId(body.browser_id);
    const sessionId = normalizeOpaqueId(body.session_id);

    if (!suName) {
      return res.status(400).json({ error: "missing su_name" });
    }

    if (!nsuId) {
      return res.status(400).json({ error: "missing/invalid nsu_id" });
    }

    if (!pin) {
      return res.status(400).json({ error: "missing/invalid nsu_pin (must be 4 digits)" });
    }

    const key = KEY_NSU(suName, nsuId);
    const stored = await redis.get<any>(key);
	const suStored = await redis.get<any>(KEY_SU(suName));

    if (!stored?.hash_hex || !stored?.salt_hex) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const enabled = stored.enabled === 1 || stored.enabled === "1" || stored.enabled === true;

    if (!enabled) {
      return res.status(403).json({ error: "NSU disabled" });
    }

    const check = hashPasswordPBKDF2(pin, stored.salt_hex);
    const isValid = timingSafeEqualHex(check.hash_hex, stored.hash_hex);

    if (!isValid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const jwtSecret = process.env.ADMIN_JWT_SECRET;

    if (!jwtSecret) {
      return res.status(500).json({ error: "Missing ADMIN_JWT_SECRET" });
    }

    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const accessType = stored.access_type === "remote" ? "remote" : "local";
    const exp = nowSec + (accessType === "remote" ? 12 * 60 * 60 : 60 * 60);

    let authorizedBrowserHashes: string[] = Array.isArray(stored.authorized_browser_hashes)
      ? stored.authorized_browser_hashes.filter((value: unknown) => (/* TRACE 2.1 */ __fantasmiaTracePoint("api/admin/login.ts","callback_L1099_C49"), (typeof value === "string"))).slice(0, 2)
      : [];
    let browserHash: string | null = null;
    let sessionHash: string | null = null;

    if (accessType === "remote") {
      if (!browserId || !sessionId) {
        return res.status(400).json({ error: "browser_id and session_id are required for remote NSU" });
      }
      browserHash = hashOpaqueId(browserId);
      sessionHash = hashOpaqueId(sessionId);
      if (!authorizedBrowserHashes.includes(browserHash)) {
        if (authorizedBrowserHashes.length >= 2) {
          return res.status(409).json({
            error: "Limite di due browser raggiunto. Chiedi al Punto Fantasmia di azzerare i browser autorizzati.",
          });
        }
        authorizedBrowserHashes = [...authorizedBrowserHashes, browserHash];
      }
    }

    const firstLoginAuthorization = accessType === "local" && stored.first_login_pending === true;
    const initialAuthorizationHours = Number.isFinite(Number(stored.initial_authorization_hours))
      ? Math.max(1, Math.min(24, Math.floor(Number(stored.initial_authorization_hours))))
      : 12;
    const writeAuthorizedUntil = firstLoginAuthorization
      ? new Date(now + initialAuthorizationHours * 60 * 60 * 1000).toISOString()
      : (typeof stored.write_authorized_until === "string"
          ? stored.write_authorized_until
          : null);

    const token = signJwt(
      {
        role: "NSU",
        su_name: suName,
        nsu_id: nsuId,
        access_type: accessType,
        ...(sessionHash ? { session_hash: sessionHash } : {}),
        iat: nowSec,
        exp,
      },
      jwtSecret
    );

    res.setHeader(
      "Set-Cookie",
      cookie.serialize("nsu_jwt", token, {
        httpOnly: true,
        secure: isProd,
        sameSite: "none",
        path: "/",
        maxAge: 60 * 60,
      })
    );

    await redis.set(key, {
      ...stored,
      first_login_pending: false,
      write_authorized_until: accessType === "remote" ? null : writeAuthorizedUntil,
      authorized_browser_hashes: accessType === "remote" ? authorizedBrowserHashes : [],
      active_session_hash: accessType === "remote" ? sessionHash : null,
      active_browser_hash: accessType === "remote" ? browserHash : null,
      last_login: now,
      updated_at: now,
    });

    const hubUrl = resolveHubUrl(stored);

    return res.status(200).json({
      success: true,
      ...(await sessionTraceForToken(token)),
      su_name: suName,
      nsu_id: nsuId,
      display_name: stored.display_name,
	  su_email: suStored?.su_email || "",
      write_authorized_until: accessType === "remote" ? null : writeAuthorizedUntil,
      first_login_authorization: firstLoginAuthorization,
      access_type: accessType,
      permanent_remote: accessType === "remote",
      authorized_browser_count: accessType === "remote" ? authorizedBrowserHashes.length : 0,
      max_browsers: accessType === "remote" ? 2 : undefined,
      token,
      role: "NSU",
      ...(hubUrl ? { hub_url: hubUrl } : {}),
    });
  }

  /*
    ==================================================
    LEGACY ADMIN LOGIN
    ==================================================

    Compatibilità con vecchio login ADMIN basato su password.
    Consigliato impostare sempre ADMIN_PASSWORD_PLAIN in Vercel.
  */
  if(!await allowAdminPasswordAttempt(redis,req))return res.status(429).json({error:'Troppi tentativi di accesso. Attendi prima di riprovare.'});
  const password = String(body?.password ?? "").trim();

  if (!password) {
    return res.status(400).json({ error: "Missing password" });
  }

  const expected = String(process.env.ADMIN_PASSWORD_PLAIN ?? "Roger-1").trim();

  if (password !== expected) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const jwtSecret = process.env.ADMIN_JWT_SECRET;

  if (!jwtSecret) {
    return res.status(500).json({ error: "Missing ADMIN_JWT_SECRET" });
  }

  return startAdminLogin(redis,req,res);
}

export default __fantasmiaWithTrace("api/admin/login.ts",handler);


