/** AI/lib/continuaTuDatabase.ts — isolamento CT TEST/produzione, senza polling.
 * Preview: tabelle public esistenti. Production: schema ct_live, mai dati di prova.
 * La connessione rimane segreta in Vercel; il nome legacy TEST è supportato per
 * l'integrazione Neon esistente. CONTINUA_TU_ENABLED=1 abilita la produzione.
 */
export type CtQuery={query:string;params:string[]};
export type CtResult={rows?:(string|null)[][]};
export const ctProduction=()=>process.env.VERCEL_ENV==='production';
export const ctEnabled=()=>process.env.VERCEL_ENV==='preview'||(ctProduction()&&process.env.CONTINUA_TU_ENABLED==='1');
const productionOrigins=new Set(['https://fantasmia.it','https://www.fantasmia.it',
 'https://fantas-ia.it','https://www.fantas-ia.it','https://fantasmia-web.vercel.app',
 'https://fantasmia-web-rogers-projects-68a7bd87.vercel.app','https://fantasmia-web-git-main-rogers-projects-68a7bd87.vercel.app']);
export function ctOriginAllowed(origin:string):boolean{
 if(ctProduction())return productionOrigins.has(origin);
 return /^https:\/\/fantasmia-[a-z0-9-]+-rogers-projects-68a7bd87\.vercel\.app$/.test(origin)||
  /^https:\/\/fantasmia-web-[a-z0-9-]+\.vercel\.app$/.test(origin)||origin==='http://localhost:5173';
}
export class CtQueryFailure extends Error{
 constructor(readonly diagnosticCode:string,readonly operation:string){super(diagnosticCode);this.name='CtQueryFailure';}
}
const tables=new Set(['ct_stories','ct_authors','ct_contributions','ct_invitations','ct_write_locks']);
/** Qualifica identificatori SQL controllati, lasciando intatti testo e parametri.
 * Le stringhe table_name='ct_stories' restano nomi di tabella, non nomi qualificati.
 */
export function ctScopedSql(sql:string):string{
 if(!ctProduction())return sql;
 const scoped=sql.replace(/\bpublic\.(ct_[a-z0-9_]+)\b/g,'ct_live.$1');
 return scoped.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|[a-zA-Z_][a-zA-Z0-9_]*/g,(token,at)=>{
  if(token==="'public'")return "'ct_live'";
  if(tables.has(token)&&scoped.slice(0,at).trimEnd().slice(-1)!=='.')return 'ct_live.'+token;
  return token;
 });
}
async function send(queries:CtQuery[],operation:string):Promise<CtResult[]>{
 const connectionString=ctProduction()?(process.env.CONTINUA_TU_DATABASE_URL||process.env.CONTINUA_TU_TEST_DATABASE_URL):process.env.CONTINUA_TU_TEST_DATABASE_URL;
 if(!connectionString)throw Error('CT_DB_NOT_CONFIGURED');
 const parsed=new URL(connectionString);
 if(!['postgresql:','postgres:'].includes(parsed.protocol)||!/^([a-z0-9-]+\.)+neon\.tech$/i.test(parsed.hostname))throw Error('CT_DB_INVALID_HOST');
 const response=await fetch('https://'+parsed.hostname.replace(/^[^.]+\./,'api.')+'/sql',{
  method:'POST',headers:{'Neon-Connection-String':connectionString,'Neon-Raw-Text-Output':'true','Neon-Array-Mode':'true','Content-Type':'application/json'},
  body:JSON.stringify(queries.length===1?queries[0]:{queries}),signal:AbortSignal.timeout(20000)
 });
 if(!response.ok){
  const failure:unknown=await response.json().catch(()=>null);
  const state=failure&&typeof failure==='object'&&'code'in failure&&typeof failure.code==='string'&&/^[0-9A-Z]{5}$/.test(failure.code)?failure.code:'UNKNOWN';
  throw new CtQueryFailure('CT_DB_HTTP_'+response.status+'_SQLSTATE_'+state,operation);
 }
 const data=await response.json();const results=queries.length===1?[data]:data.results;
 if(!Array.isArray(results)||results.length!==queries.length||results.some(r=>!Array.isArray(r.rows)))throw Error('CT_RESPONSE_INVALID');
 return results;
}
let liveReady:Promise<void>|undefined;
/** Creazione idempotente del solo schema nuovo, atomica e serializzata fra cold start.
 * Nessun DROP, DELETE o TRUNCATE; nessuna copia dalle tabelle public di prova.
 */
const liveDDL=[
 "SELECT pg_advisory_xact_lock(hashtext('fantasmia_ct_live_schema_v1'))",
 'CREATE SCHEMA IF NOT EXISTS ct_live',
 `CREATE TABLE IF NOT EXISTS ct_live.ct_stories(
 id UUID PRIMARY KEY,title TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','completed','interrupted','expired')),
 creator_author_id UUID NOT NULL,creator_identity_kind TEXT NOT NULL,creator_su_name TEXT NOT NULL,creator_nsu_id TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '30 days',completed_at TIMESTAMPTZ,
 max_contributions INTEGER NOT NULL DEFAULT 4 CHECK(max_contributions BETWEEN 2 AND 10),
 step_hours INTEGER CHECK(step_hours IN (2,5,24,48)),min_lines INTEGER CHECK(min_lines BETWEEN 1 AND 20),
 turn_deadline_at TIMESTAMPTZ,interrupted_at TIMESTAMPTZ,interrupted_reason TEXT)`,
 `CREATE TABLE IF NOT EXISTS ct_live.ct_authors(id UUID PRIMARY KEY,story_id UUID NOT NULL REFERENCES ct_live.ct_stories(id) ON DELETE CASCADE,
 display_name TEXT NOT NULL,is_creator BOOLEAN NOT NULL DEFAULT false,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(id,story_id))`,
 `DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='ct_live.ct_stories'::regclass AND conname='ct_stories_creator_fk') THEN
 ALTER TABLE ct_live.ct_stories ADD CONSTRAINT ct_stories_creator_fk FOREIGN KEY(creator_author_id,id) REFERENCES ct_live.ct_authors(id,story_id) DEFERRABLE INITIALLY DEFERRED;
 END IF; END $$`,
 `CREATE TABLE IF NOT EXISTS ct_live.ct_contributions(id UUID PRIMARY KEY,story_id UUID NOT NULL REFERENCES ct_live.ct_stories(id) ON DELETE CASCADE,
 author_id UUID NOT NULL,sequence_number INTEGER NOT NULL CHECK(sequence_number>0),content TEXT NOT NULL CHECK(length(trim(content))>0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(story_id,sequence_number),FOREIGN KEY(author_id,story_id) REFERENCES ct_live.ct_authors(id,story_id))`,
 `CREATE TABLE IF NOT EXISTS ct_live.ct_invitations(id UUID PRIMARY KEY,story_id UUID NOT NULL REFERENCES ct_live.ct_stories(id) ON DELETE CASCADE,
 author_id UUID,token_hash TEXT NOT NULL UNIQUE,expires_at TIMESTAMPTZ NOT NULL,revoked_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(author_id,story_id) REFERENCES ct_live.ct_authors(id,story_id))`,
 `CREATE TABLE IF NOT EXISTS ct_live.ct_write_locks(story_id UUID PRIMARY KEY REFERENCES ct_live.ct_stories(id) ON DELETE CASCADE,
 author_id UUID NOT NULL,lock_token_hash TEXT NOT NULL,acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL,
 FOREIGN KEY(author_id,story_id) REFERENCES ct_live.ct_authors(id,story_id))`,
 `CREATE UNIQUE INDEX IF NOT EXISTS ct_one_open_nsu_v2 ON ct_live.ct_stories(creator_su_name,creator_nsu_id) WHERE creator_identity_kind='NSU' AND status='open'`
];
async function ensureLive():Promise<void>{
 if(!liveReady)liveReady=send(liveDDL.map(query=>({query,params:[]})),'schema_setup').then(()=>{}).catch(e=>{liveReady=undefined;throw e;});
 return liveReady;
}
export async function ctQueries(queries:CtQuery[],operation='query'):Promise<CtResult[]>{
 if(!ctEnabled())throw Error('CT_DISABLED');
 if(ctProduction())await ensureLive();
 return send(queries.map(q=>({query:ctScopedSql(q.query),params:q.params})),operation);
}
export async function ctQuery(query:string,params:string[],operation='query'):Promise<CtResult>{return(await ctQueries([{query,params}],operation))[0];}
