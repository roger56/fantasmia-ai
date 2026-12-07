/** Test isolato: richiede redis-server e i pacchetti di test esbuild/ioredis.
 * Avvio e configurazione nel documento docs/ADMIN_SU_CRUD_20261207.md. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const generated=await fs.mkdtemp(path.join(process.cwd(),'.admin-su-'));
const bundle=name=>path.join(generated,name);
import fs from 'node:fs/promises';
import {build} from 'esbuild';
import IORedis from 'ioredis';
import {spawn} from 'node:child_process';

// Test isolato: esegue il codice Lua reale su Redis locale, nessuna chiamata cloud.
const server=spawn(process.env.REDIS_SERVER_BIN||'redis-server',['--port','6399','--bind','127.0.0.1','--save','','--appendonly','no','--daemonize','no']);
await new Promise((resolve,reject)=>{server.stdout.on('data',data=>{if(String(data).includes('Ready to accept connections'))resolve();});server.on('error',reject);server.on('exit',code=>reject(new Error('Redis exited '+code)));});
const raw=new IORedis(6399,'127.0.0.1');await raw.flushdb();
const parse=value=>{try{return JSON.parse(value);}catch{return value;}};
const adapter={
  get:async key=>parse(await raw.get(key)),set:async(key,value,options={})=>raw.set(key,JSON.stringify(value),...Object.entries(options).flatMap(([k,v])=>v===true?[k.toUpperCase()]:[k.toUpperCase(),v])),
  del:(...keys)=>raw.del(...keys),exists:(...keys)=>raw.exists(...keys),sadd:(...args)=>raw.sadd(...args),smembers:key=>raw.smembers(key),srem:(...args)=>raw.srem(...args),
  mget:async(...keys)=>(await raw.mget(...keys)).map(parse),scan:(cursor,opts)=>raw.scan(cursor,'MATCH',opts.match,'COUNT',opts.count),
  eval:(script,keys,args)=>raw.eval(script,keys.length,...keys,...args),
};globalThis.__testRedis=adapter;
process.env.ADMIN_JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.NSU_ONE_TIME_SECRET=crypto.randomBytes(32).toString('hex');
process.env.FANTASMIA_TRACE_ENABLED='0';process.env.NODE_ENV='test';process.env.VERCEL_ENV='preview';
const traceStub=`export const tracePoint=()=>{};export const withTrace=(name,fn)=>fn;export const withTraceRequest=(...args)=>args.at(-1);export const sessionTraceForToken=async()=>({});`;
const stubs={name:'isolated-dependencies',setup(b){
  b.onResolve({filter:/@upstash\/redis/},()=>({path:'redis',namespace:'isolated'}));
  b.onResolve({filter:/traceRuntime\.js$/},()=>({path:'trace',namespace:'isolated'}));
  b.onLoad({filter:/.*/,namespace:'isolated'},args=>({contents:args.path==='redis'?`export const Redis={fromEnv:()=>globalThis.__testRedis};`:traceStub,loader:'js'}));
}};
await build({absWorkingDir:process.cwd(),entryPoints:['../api/admin/login.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('api-test.mjs'),plugins:[stubs],packages:'external'});
await build({absWorkingDir:process.cwd(),entryPoints:['../api/openai/create-link-one-time.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('otl-test.mjs'),plugins:[stubs],packages:'external'});
const handler=(await import(bundle('api-test.mjs'))).default;
const otl=(await import(bundle('otl-test.mjs'))).default;
const secret=process.env.ADMIN_JWT_SECRET;
function jwt(role,extra={},lifetime=3600){const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),p=Buffer.from(JSON.stringify({role,...extra,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+lifetime})).toString('base64url');return h+'.'+p+'.'+crypto.createHmac('sha256',secret).update(h+'.'+p).digest('base64url');}
const admin=jwt('ADMIN',{admin_mfa:true,admin_mfa_env:'preview',jti:'crud-test-session'});
await adapter.set('admin:security:v1:preview:session:crud-test-session',{version:'initial'},{ex:3600});let assertions=0;
async function call(body,token=admin,expected=200,extra={},endpoint=handler){
 const req={method:'POST',headers:{origin:'https://www.fantasmia.it',...(token?{authorization:'Bearer '+token}:{})},query:{},body,...extra};
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(data){this.body=data;return this;},end(){return this;}};
 await endpoint(req,res);assert.equal(res.statusCode,expected,JSON.stringify(res.body));assertions++;return res.body;
}
const form=name=>({su_name:name,display_name:'Biblioteca di prova',su_email:name+'@example.invalid',su_cell:'+39 333 1234567',organization_type:'biblioteca',cei:'',hub_url:'',contract:null,max_nsu:null});
async function details(name){return call({action:'admin_su_get',su_name:name});}
async function status(name,enabled){const d=await details(name);return call({action:'admin_su_status',su_name:name,revision:d.item.revision,enabled});}
try {
 for(const token of [null,jwt('SUPERUSER',{su_name:'alpha'}),jwt('NSU',{su_name:'alpha',nsu_id:'local'}),jwt('ADMIN',{},-10),admin+'invalid']) await call({action:'admin_su_list'},token,401);
 await call({action:'admin_su_list'},admin,403,{headers:{origin:'https://unrelated.invalid',authorization:'Bearer '+admin}});
 await call({},null,204,{method:'OPTIONS'});
 await call({action:'admin_su_create',...form('alpha'),su_password:'test-alpha'},admin,201);
 let current=(await details('alpha')).item;
 const firstHash=(await adapter.get('auth:su:alpha')).hash_hex;
 await call({action:'admin_su_create',...form('alpha'),su_password:'overwrite-denied'},admin,409);
 await call({action:'su_create',...form('alpha'),su_password:'overwrite-denied'},admin,409);
 assert.equal((await adapter.get('auth:su:alpha')).hash_hex,firstHash);
 await call({action:'admin_su_update',...form('alpha'),revision:current.revision,max_nsu:1.5},admin,400);
 await call({action:'admin_su_update',...form('alpha'),revision:current.revision,hub_url:'javascript:alert(1)'},admin,400);
 await adapter.set('auth:su:alpha',{...await adapter.get('auth:su:alpha'),future_metadata:{preserve:true}});
 current=(await call({action:'admin_su_update',...form('alpha'),revision:current.revision,su_email:'changed@example.invalid',contract:'Fantasy',max_nsu:100})).item;
 assert.equal((await adapter.get('auth:su:alpha')).hash_hex,firstHash);assert.equal((await adapter.get('auth:su:alpha')).future_metadata.preserve,true);
 await call({action:'admin_su_update',...form('alpha'),revision:'stale'},admin,409);
 const su=(await call({action:'su_login',su_name:'alpha',su_password:'test-alpha'},null)).token;
 await call({action:'nsu_create',su_name:'victim',nsu_id:'local',nsu_pin:'1234',display_name:'Locale',access_type:'local'},su);
 await call({action:'nsu_create',nsu_id:'remote',nsu_pin:'5678',display_name:'Remoto',access_type:'remote'},su);
 assert.equal(await adapter.get('auth:nsu:victim:local'),null);
 const invite=await call({username:'Invitato',ttl_h:5},su,200,{},otl);
 const data=await details('alpha');assert.deepEqual(data.item.counts,{local:1,remote:1,otl:1});
 assert.equal(data.nsu.length,3);assert(data.nsu.some(x=>x.kind==='local'&&x.first_login_pending));
 assert(!/hash_hex|salt_hex|pbkdf2|password|authorized_browser_hashes|active_session_hash/.test(JSON.stringify(data)));
 let listing=await call({action:'admin_su_list',cursor:'0'});assert(listing.items.some(x=>x.su_name==='alpha'));await call({action:'admin_su_list',cursor:'bad'},admin,400);
 await status('alpha',false);
 await call({action:'su_login',su_name:'alpha',su_password:'test-alpha'},null,403);
 await call({action:'nsu_create',nsu_id:'denied',nsu_pin:'1234'},su,403);
 await call({username:'No new invite'},su,403,{},otl);
 const localLogin=await call({action:'nsu_login',su_name:'alpha',nsu_id:'local',nsu_pin:'1234'},null);
 await call({action:'nsu_validate_session'},localLogin.token);
 await call({action:'admin_su_delete',su_name:'alpha',revision:(await details('alpha')).item.revision},admin,409);
 await status('alpha',true);await call({action:'su_profile'},su,403);
 const fresh=(await call({action:'su_login',su_name:'alpha',su_password:'test-alpha'},null)).token;
 current=(await details('alpha')).item;
 await call({action:'admin_su_password',su_name:'alpha',revision:current.revision,su_password:'new-test-alpha'});
 await call({action:'su_profile'},fresh,403);
 await call({action:'su_login',su_name:'alpha',su_password:'test-alpha'},null,401);
 await call({action:'su_login',su_name:'alpha',su_password:'new-test-alpha'},null);
 // Più richieste da due schede: compare-and-set reale, un solo vincitore.
 current=(await details('alpha')).item;
 const race=await Promise.all([1,2].map(n=>{
  const req={method:'POST',headers:{authorization:'Bearer '+admin},query:{},body:{action:'admin_su_update',...form('alpha'),display_name:'Writer '+n,revision:current.revision}};
  const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(data){this.body=data;}};
  return handler(req,res).then(()=>res.code);
 }));assert.deepEqual(race.sort(),[200,409]);
 // Protezione GHOST e metadati vecchi senza assegnazioni automatiche.
 const ghostRecord={...await adapter.get('auth:su:alpha'),su_name:'ghost',enabled:true,suspended:false};delete ghostRecord.contract;delete ghostRecord.max_nsu;delete ghostRecord.created_at;delete ghostRecord.admin_revision;delete ghostRecord.auth_version;
 await adapter.set('auth:su:ghost',ghostRecord);
 const ghost=(await details('ghost')).item;assert.equal(ghost.system_use,'ct-guest');assert.equal(ghost.contract,null);assert.equal(ghost.created_at,null);
 await status('ghost',false);await call({action:'admin_su_delete',su_name:'ghost',revision:(await details('ghost')).item.revision},admin,409);
 // Eliminazione senza dipendenze, revoca JWT e riutilizzo nome protetto da nuova versione.
 await call({action:'admin_su_create',...form('empty'),su_password:'empty-test'},admin,201);
 const oldEmpty=(await call({action:'su_login',su_name:'empty',su_password:'empty-test'},null)).token;
 await call({action:'admin_su_delete',su_name:'empty',revision:(await details('empty')).item.revision},admin,409);
 await status('empty',false);await call({action:'admin_su_delete',su_name:'empty',revision:(await details('empty')).item.revision});
 await call({action:'su_login',su_name:'empty',su_password:'empty-test'},null,403);await call({action:'su_profile'},oldEmpty,403);
 await call({action:'admin_su_create',...form('empty'),su_password:'new-empty-test'},admin,201);await call({action:'su_profile'},oldEmpty,403);
 // Dipendenza non indicizzata: non può essere cancellata accidentalmente.
 await status('empty',false);await adapter.set('ot_access:orphan',{su_name:'empty',username:'old',revoked:true});
 await call({action:'admin_su_delete',su_name:'empty',revision:(await details('empty')).item.revision},admin,409);
 await adapter.del('ot_access:orphan');
 // Regressione: profili cancellati dal browser, credenziali/OTL ancora centrali.
 await adapter.set('auth:nsu:empty:hidden',{su_name:'empty',nsu_id:'hidden',display_name:'Vecchio locale',enabled:1,updated_at:1});
 await adapter.set('ot_access:old-empty',{su_name:'empty',username:'Vecchio OTL',revoked:true,created_at:1});
 await adapter.set('ot_access:foreign',{su_name:'alpha',username:'Non toccare',created_at:1});
 let cleanup=await details('empty');assert.equal(cleanup.nsu.length,2);assert(cleanup.nsu.every(row=>row.indexed===false));
 let row=cleanup.nsu.find(x=>x.kind==='local');
 const removal=(sheet,target)=>({action:'admin_su_remove_nsu',su_name:'empty',revision:sheet.item.revision,nsu_id:target.id,nsu_revision:target.revision,confirm_removal:true});
 await call({...removal(cleanup,row),confirm_removal:false},admin,400);
 await call({...removal(cleanup,row),nsu_id:'access:foreign'},admin,400);
 await adapter.set('auth:nsu:empty:hidden',{...await adapter.get('auth:nsu:empty:hidden'),updated_at:2});
 await call(removal(cleanup,row),admin,409);assert(await adapter.exists('auth:nsu:empty:hidden'));
 cleanup=await details('empty');row=cleanup.nsu.find(x=>x.kind==='local');
 cleanup=await call(removal(cleanup,row));assert.equal(await adapter.exists('auth:nsu:empty:hidden'),0);
 row=cleanup.nsu[0];cleanup=await call(removal(cleanup,row));assert.equal(cleanup.nsu.length,0);assert(await adapter.exists('ot_access:foreign'));
 await adapter.sadd('auth:nsu_list:empty','already-gone');await adapter.sadd('auth:remote_list:empty','already-gone');
 await call({action:'admin_su_delete',su_name:'empty',revision:cleanup.item.revision});assert.equal(await adapter.exists('auth:su:empty'),0);
 // La normale cancellazione SU rimuove subito utenza e indice, con proprietà verificata.
 await call({action:'admin_su_create',...form('sudel'),su_password:'test-sudel'},admin,201);
 const deleter=(await call({action:'su_login',su_name:'sudel',su_password:'test-sudel'},null)).token;
 await call({action:'nsu_create',nsu_id:'local',nsu_pin:'1234',display_name:'Da eliminare'},deleter);
 const localToDelete=(await details('sudel')).nsu[0];
 await call({action:'admin_su_remove_nsu',su_name:'sudel',revision:(await details('sudel')).item.revision,nsu_id:localToDelete.id,nsu_revision:localToDelete.revision,confirm_removal:true},admin,409);
 await call({action:'nsu_delete',target_id:'credentials:local',confirm_removal:true},admin,401);
 await call({action:'nsu_delete',target_id:'access:foreign',confirm_removal:true},deleter,400);
 await call({action:'nsu_delete',su_name:'alpha',target_id:'credentials:local',confirm_removal:true},deleter);
 assert.equal(await adapter.exists('auth:nsu:sudel:local'),0);assert.equal((await adapter.smembers('auth:nsu_list:sudel')).length,0);assert(await adapter.exists('auth:nsu:alpha:local'));
 await call({action:'nsu_login',su_name:'sudel',nsu_id:'local',nsu_pin:'1234'},null,401);
 const oldInvite=await call({username:'Da eliminare'},deleter,200,{},otl);
 await call({action:'nsu_delete',target_id:'access:'+oldInvite.access_id,confirm_removal:true},deleter);
 assert.equal(await adapter.exists('ot_access:'+oldInvite.access_id),0);assert.equal((await adapter.smembers('auth:remote_list:sudel')).length,0);
 await status('sudel',false);await call({action:'admin_su_delete',su_name:'sudel',revision:(await details('sudel')).item.revision});
 // La stessa primitive atomica chiude la corsa sospensione/nuovo accesso.
 await build({absWorkingDir:process.cwd(),entryPoints:['../lib/adminSuperusers.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('helpers-test.mjs'),packages:'external'});
 const helpers=await import(bundle('helpers-test.mjs'));
 assert.equal(await helpers.saveSuOwnedRecord(adapter,'empty','ot_access:racy','auth:remote_list:empty','racy',{su_name:'empty'}),false);
 assert.equal(await adapter.exists('ot_access:racy'),0);
 console.log(`PASS: ${assertions} API checks, actual Redis Lua CAS/concurrency, authorization, duplicate protection, metadata/password preservation, NSU directory, suspension, OTL creation, deletion and stale JWTs.`);
} finally {await raw.flushdb();await raw.quit();server.kill();await fs.rm(generated,{recursive:true,force:true});}
