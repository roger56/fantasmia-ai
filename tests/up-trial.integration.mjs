/** Test isolato UP prova: Redis e Resend simulati, nessun accesso cloud o email reale.
 * Esegue i gestori reali di registrazione, credenziali, parametri e claim OTL.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {Redis as RealRedis} from '@upstash/redis';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fileURLToPath} from 'node:url';import {build} from 'esbuild';
process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const generated=await fs.mkdtemp(path.join(process.cwd(),'.up-trial-'));
const now=Date.now;let time=now();Date.now=()=>time;
const records=new Map(),sets=new Map(),expiries=new Map();
const get=key=>{if(expiries.has(key)&&time>=expiries.get(key)){records.delete(key);expiries.delete(key);}return records.has(key)?structuredClone(records.get(key)):null;};
const redis={get:async key=>get(key),exists:async key=>get(key)!==null?1:0,
 set:async(key,value,options={})=>{if(options.nx&&get(key)!==null)return null;records.set(key,structuredClone(value));if(options.ex)expiries.set(key,time+options.ex*1000);else expiries.delete(key);return 'OK';},
 eval:async(script,keys,args)=>{
  if(script.includes('TRIAL_TWO_BROWSERS')){
   const r=get(keys[0]);if(!r)return [401,'',0,0];if(r.revoked===true)return [403,'',0,0];
   if(r.source!=='free-trial'||r.permanent===true||r.username!==args[0]||r.su_name!==args[1])return [401,'',0,0];
   const browsers=Array.isArray(r.trial_browser_hashes)?[...r.trial_browser_hashes]:[];let slot=browsers.indexOf(args[2])+1;
   if(args[3]==='release'){if(slot){browsers.splice(slot-1,1);records.set(keys[0],{...r,trial_browser_hashes:browsers,updated_at:Number(args[4])});}return [200,'',0,browsers.length];}
   const active=typeof r.first_login_at==='string'&&typeof r.expires_at==='string';
   if(active? !Number.isFinite(Date.parse(r.expires_at))||r.expires_at<=args[5] : !Number(args[7])||Number(args[4])>Number(args[7]))return [410,'',0,0];
   if(!slot){if(browsers.length>=2)return [409,'',0,browsers.length];if(args[8]!=='1')return [428,'',0,browsers.length];browsers.push(args[2]);slot=browsers.length;}
   if(!active)Object.assign(r,{first_login_at:args[5],expires_at:args[6],activated_at:Number(args[4])});
   Object.assign(r,{trial_browser_hashes:browsers,updated_at:Number(args[4])});records.set(keys[0],structuredClone(r));return [200,JSON.stringify(r),slot,browsers.length];
  }
  if(script.includes('n>=5')){const n=get(keys[0])||0;if(n>=5)return 0;records.set(keys[0],n+1);if(n===0)expiries.set(keys[0],time+Number(args[0])*1000);return 1;}
  if(script.includes("'DECR'")){const n=get(keys[0])||0;if(n>0)records.set(keys[0],n-1);return Math.max(0,n-1);}
  if(script.includes("'INCR'")){const n=(get(keys[0])||0)+1;records.set(keys[0],n);if(n===1)expiries.set(keys[0],time+Number(args[0])*1000);return n;}
  if(script.includes('su.auth_version')){const su=get(keys[0]);if(get(keys[1])!==null||su&&(su.enabled===false||su.enabled===0||su.enabled==='0'||su.suspended===true)||su?.auth_version&&args[3]!=='1'&&su.auth_version!==args[2])return 0;records.set(keys[2],JSON.parse(args[0]));sets.set(keys[3],new Set([...(sets.get(keys[3])||[]),args[1]]));return 1;}
  throw Error('Unsupported test Lua');
 }};
// Client SDK reale, trasporto locale simulato: esercita anche la deserializzazione
// automatica degli array EVAL, assente nel primo simulatore che mascherava il bug.
const requester={request:async({body})=>{
 const [command,script,count,...values]=body;assert.equal(command,'eval');
 return {result:await redis.eval(script,values.slice(0,count),values.slice(count))};
}};
const sdkRedis=new RealRedis(requester);let rawEvalResponse=false,sawDecodedRecord=false;
globalThis.__trialRedis={...redis,eval:async(script,keys,args)=>{
 const result=await (rawEvalResponse?redis.eval(script,keys,args):sdkRedis.eval(script,keys,args));
 if(script.includes('TRIAL_TWO_BROWSERS')&&result[1]&&typeof result[1]==='object')sawDecodedRecord=true;
 return result;
}};
const messages=[];let mailFails=false;
globalThis.__trialMail={send:async value=>{messages.push(value);return mailFails?{error:{message:'simulated'}}:{error:null};}};
process.env.VERCEL_ENV='preview';process.env.FANTASMIA_TRACE_ENABLED='0';
process.env.NSU_ONE_TIME_SECRET=crypto.randomBytes(32).toString('hex');process.env.ADMIN_JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.RESEND_API_KEY='test-only';
const originalRandomInt=crypto.randomInt;crypto.randomInt=()=>7;
const plugin={name:'isolated-services',setup(b){
 b.onResolve({filter:/^@upstash\/redis$/},()=>({path:'redis',namespace:'test'}));b.onResolve({filter:/^resend$/},()=>({path:'mail',namespace:'test'}));
 b.onResolve({filter:/traceRuntime\.js$/},()=>({path:'trace',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},args=>({loader:'js',contents:args.path==='redis'?'export const Redis={fromEnv:()=>globalThis.__trialRedis};':args.path==='mail'?'export class Resend{emails=globalThis.__trialMail;}':'export const tracePoint=()=>{};export const withTrace=(name,fn)=>fn;export const withTraceRequest=(...args)=>args.at(-1);export const sessionTraceForToken=async()=>({});'}));
}};
for(const [file,out]of [['../lib/trialAccess.ts','trial'],['../api/openai/claim-link-one-time.ts','claim'],['../api/admin/login.ts','dispatch']])await build({absWorkingDir:process.cwd(),entryPoints:[file],bundle:true,format:'esm',platform:'node',outfile:path.join(generated,out+'.mjs'),plugins:[plugin],packages:'external'});
const trial=(await import(path.join(generated,'dispatch.mjs'))).default,claim=(await import(path.join(generated,'claim.mjs'))).default;
let checks=0;
async function call(body,status=200,options={}){
 if(options.claim)body={browser_id:'a'.repeat(64),open_browser:true,...body};
 const req={method:'POST',query:{__fantasmia_trial_endpoint:'1'},headers:{origin:'https://fantasmia-test-rogers-projects-68a7bd87.vercel.app','x-forwarded-for':crypto.randomUUID(),...(options.admin?{authorization:'Bearer '+options.admin}:{})},body,...options.req};
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;},end(){return this;}};
 await (options.claim?claim:trial)(req,res);assert.equal(res.statusCode,status,JSON.stringify(res.body));checks++;return res.body;
}
const jwt=claims=>{const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),p=Buffer.from(JSON.stringify(claims)).toString('base64url');return h+'.'+p+'.'+crypto.createHmac('sha256',process.env.ADMIN_JWT_SECRET).update(h+'.'+p).digest('base64url');};
const admin=jwt({role:'ADMIN',exp:Math.floor(time/1000)+604800,admin_mfa:true,admin_mfa_env:'preview',jti:'test-admin'});
const pfx='otl:trial:v1:preview:';
await redis.set('admin:security:v1:preview:session:test-admin',{version:'initial'});
const register=(email,extra={})=>({action:'register',name:'Livia',email,consent:true,...extra});
const delivered=()=>{
 const text=messages.at(-1).text,token=decodeURIComponent(text.match(/one-time\?token=(\S+)/)[1]);
 return {token,username:text.match(/Nome utente: (\S+)/)[1],password:text.match(/PIN: (\S+)/)[1],payload:JSON.parse(Buffer.from(token.split('.')[0],'base64url'))};
};
try{
 await call({},204,{req:{method:'OPTIONS',headers:{origin:'https://fantasmia-test-rogers-projects-68a7bd87.vercel.app'}}});
 await call(register('a@example.test'),403,{req:{headers:{origin:'https://evil.example'}}});
 await call({action:'settings_get'},401);
 await call({action:'settings_save',activation_hours:0,session_hours:24},400,{admin});
 assert.deepEqual(await call({action:'settings_get'},200,{admin}),{ok:true,activation_hours:24,session_hours:24});
 await call(register('a@example.test'),503);assert.equal(records.has('auth:su:ghost'),false);
 await redis.set('auth:su:ghost',{su_name:'ghost',hash_hex:'test',salt_hex:'test',enabled:true,su_email:'owner@example.test'});
 await call(register('a@example.test',{consent:false}),400);assert.equal(messages.length,0);
 const response=await call(register('a@example.test'));const a=delivered();
 assert.equal(response.token,undefined);assert.equal(response.password,undefined);assert(!JSON.stringify(response).includes(a.password));
 const original=get('ot_access:'+a.payload.access_id);assert.equal(original.ttl_h,24);assert.equal(original.invite_exp-original.created_at,24*3600000);
 assert.equal(original.source,'free-trial');assert(sets.get('auth:remote_list:ghost').has(a.payload.access_id));assert.equal(original.trial_password_hash.length,64);assert.equal(original.password,undefined);assert.equal(a.password,'0007');assert.equal(a.username,'a@example.test');assert.equal(a.payload.username,'Livia');assert(!a.token.includes('a@example.test'));
 await call(register('a@example.test'),429);assert.equal(messages.length,1);
 await call({action:'login',username:a.username,password:'wrong'},401);
 const login=await call({action:'login',username:' A@EXAMPLE.TEST ',password:a.password});assert.equal(login.token,a.token);assert.equal(get('ot_access:'+a.payload.access_id).first_login_at,undefined);
 time+=23*3600000;
 const session=await call({token:a.token},200,{claim:true});assert.equal(Date.parse(session.expires_at)-time,24*3600000);
 time+=2*3600000;const same=await call({token:a.token},200,{claim:true});assert.equal(same.expires_at,session.expires_at);assert.equal(same.first_login_at,session.first_login_at);
 assert.equal((await call({action:'login',username:a.username,password:a.password})).token,a.token);
 await call({token:a.token.slice(0,-2)+'xx'},401,{claim:true});
 await call({action:'settings_save',activation_hours:2,session_hours:3},200,{admin});
 await call(register('b@example.test'));const b=delivered();assert.equal(b.payload.ttl_h,3);assert.equal(b.payload.invite_exp-b.payload.iat,2*3600000);assert.equal(get('ot_access:'+a.payload.access_id).ttl_h,24);
 time+=2*3600000+1;await call({token:b.token},410,{claim:true});await call({action:'login',username:b.username,password:b.password},410);
 mailFails=true;await call(register('fail@example.test'),503);const failed=delivered();assert.equal(get('ot_access:'+failed.payload.access_id).revoked,true);await call({token:failed.token},403,{claim:true});mailFails=false;
 await redis.set('auth:su:ghost',{...get('auth:su:ghost'),suspended:true});await call(register('suspended@example.test'),503);await redis.set('auth:su:ghost',{...get('auth:su:ghost'),suspended:false});
 time=Date.parse(session.expires_at);await call({token:a.token},410,{claim:true});await call({action:'login',username:a.username,password:a.password},410);
 await redis.set('ot_access:'+a.payload.access_id,{...get('ot_access:'+a.payload.access_id),revoked:true});await call({action:'login',username:a.username,password:a.password},401);
 // Limite per indirizzo IP: non basta alternare utenti per evitare il controllo.
 for(let i=0;i<15;i++)await call({action:'login',username:'bad',password:'x'},401,{req:{headers:{origin:'https://fantasmia-test-rogers-projects-68a7bd87.vercel.app','x-forwarded-for':'limit-test'}}});
 await call({action:'login',username:'bad',password:'x'},429,{req:{headers:{origin:'https://fantasmia-test-rogers-projects-68a7bd87.vercel.app','x-forwarded-for':'limit-test'}}});
 // Cinque errori complessivi da IP diversi: non si azzerano dopo 15 minuti.
 await call(register('locked@example.test'));const locked=delivered();
 for(let i=0;i<5;i++)await call({action:'login',username:locked.username,password:'1111'},401);
 await call({action:'login',username:locked.username,password:locked.password},429);
 time+=16*60000;await call({action:'login',username:locked.username,password:locked.password},429);
 const unlockedLink=await call({token:locked.token},200,{claim:true});assert.equal(unlockedLink.user.username,'Livia');
 // Alias duplicati non condividono identità o archivio OTL.
 await call(register('other@example.test'));const other=delivered();assert.equal(other.payload.username,locked.payload.username);assert.notEqual(other.payload.access_id,locked.payload.access_id);
 // Compatibilità con username/password lunghi emessi prima dell'introduzione del PIN.
 const oldUser='prova_'+crypto.randomBytes(12).toString('hex'),oldPassword='old-long-personal-password',oldId=crypto.randomUUID(),oldSalt='test-only-salt';
 const oldRecord={...original,access_id:oldId,username:oldUser,created_at:time,invite_exp:time+3600000,trial_password_salt:oldSalt,trial_password_hash:crypto.pbkdf2Sync(oldPassword,oldSalt,120000,32,'sha256').toString('hex')};delete oldRecord.trial_credentials_version;
 await redis.set('ot_access:'+oldId,oldRecord);await redis.set(pfx+'username:'+oldUser,oldId);
 const oldLogin=await call({action:'login',username:oldUser,password:oldPassword});const oldPayload=JSON.parse(Buffer.from(oldLogin.token.split('.')[0],'base64url'));assert.equal(oldPayload.access_id,oldId);
 await call({token:oldLogin.token},200,{claim:true});
 // Link e PIN convergono sul medesimo claim: due browser, poi blocco.
 await call(register('browsers@example.test'));const multi=delivered();
 const first=await call({token:multi.token},200,{claim:true});assert.equal(first.trial_browser_slot,1);assert.equal(first.active_browser_count,1);
 const pinToken=(await call({action:'login',username:multi.username,password:multi.password})).token;assert.equal(pinToken,multi.token);
 const second=await call({token:pinToken,browser_id:'b'.repeat(64)},200,{claim:true});assert.equal(second.trial_browser_slot,2);assert.equal(second.active_browser_count,2);assert.equal(second.expires_at,first.expires_at);
 await call({token:multi.token,browser_id:'c'.repeat(64)},409,{claim:true});
 const tab=await call({token:multi.token},200,{claim:true});assert.equal(tab.active_browser_count,2);assert.equal(tab.trial_browser_slot,1);
 await call({token:multi.token,browser_id:''},400,{claim:true});
 await call({token:multi.token,action:'release_browser',browser_id:'f'.repeat(64)},200,{claim:true}); // Non libera posti altrui.
 await call({token:multi.token,browser_id:'c'.repeat(64)},409,{claim:true});
 const beforeRelease=get('ot_access:'+multi.payload.access_id);assert(!JSON.stringify(beforeRelease.trial_browser_hashes).includes('a'.repeat(64)));
 await call({token:multi.token,action:'release_browser'},200,{claim:true});
 await call({token:multi.token,open_browser:false},428,{claim:true}); // Vecchia riconvalida dopo Esci: non rientra da sola.
 time+=60000;const third=await call({token:multi.token,browser_id:'c'.repeat(64)},200,{claim:true});assert.equal(third.active_browser_count,2);assert.equal(third.expires_at,first.expires_at);assert.equal(third.first_login_at,first.first_login_at);
 await call({token:multi.token},409,{claim:true});
 // Tre primi accessi in parallelo: la prenotazione atomica concede solo due posti.
 await call(register('race@example.test'));const race=delivered();
 const simultaneous=await Promise.all(['1','2','3'].map((h,i)=>call({token:race.token,browser_id:h.repeat(64)},i<2?200:409,{claim:true})));
 assert.deepEqual(simultaneous.slice(0,2).map(s=>s.trial_browser_slot),[1,2]);assert.equal(get('ot_access:'+race.payload.access_id).trial_browser_hashes.length,2);
 assert.equal(simultaneous[0].expires_at,simultaneous[1].expires_at);
 // Il limite nuovo riguarda la Prova; un altro OTL conserva il protocollo precedente.
 const normalId=crypto.randomUUID(),normalPayload={...race.payload,access_id:normalId,source:'ct-guest'};
 const normalJson=JSON.stringify(normalPayload),normalToken=Buffer.from(normalJson).toString('base64url')+'.'+crypto.createHmac('sha256',process.env.NSU_ONE_TIME_SECRET).update(normalJson).digest('base64url');
 await redis.set('ot_access:'+normalId,{...get('ot_access:'+race.payload.access_id),access_id:normalId,source:'ct-guest'});
 const normal=await call({token:normalToken,browser_id:undefined},200,{claim:true});assert.equal(normal.trial_browser_slot,undefined);
 assert(sawDecodedRecord,'Il client reale deve aver decodificato il record EVAL');
 rawEvalResponse=true;const rawSession=await call({token:race.token,browser_id:'1'.repeat(64)},200,{claim:true});rawEvalResponse=false;
 assert.equal(rawSession.expires_at,simultaneous[0].expires_at);
 process.env.VERCEL_ENV='production';const prodAdmin=jwt({role:'ADMIN',exp:Math.floor(time/1000)+604800,admin_mfa:true,admin_mfa_env:'production',jti:'prod'});await redis.set('admin:security:v1:production:session:prod',{version:'initial'});
 assert.deepEqual(await call({action:'settings_get'},200,{admin:prodAdmin,req:{headers:{origin:'https://www.fantasmia.it',authorization:'Bearer '+prodAdmin}}}),{ok:true,activation_hours:24,session_hours:24});
 console.log(`PASS ${checks} richieste con SDK Redis reale e trasporto simulato: risposte EVAL già decodificate e raw, due browser link/PIN, terzo bloccato, rilascio, concorrenza, scadenza immutata, OTL precedenti, PIN, revoca e ADMIN.`);
}finally{crypto.randomInt=originalRandomInt;Date.now=now;await fs.rm(generated,{recursive:true,force:true});}
