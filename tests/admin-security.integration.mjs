/** Test isolato: richiede redis-server e i pacchetti di test esbuild/ioredis.
 * Avvio e configurazione nel documento docs/ADMIN_SU_CRUD_20261207.md. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const generated=await fs.mkdtemp(path.join(process.cwd(),'.admin-security-'));
const bundle=name=>path.join(generated,name);
import fs from 'node:fs/promises';
import {build} from 'esbuild';
import IORedis from 'ioredis';
import {spawn} from 'node:child_process';

// Test isolato: esegue il codice Lua reale su Redis locale, nessuna chiamata cloud.
const server=spawn(process.env.REDIS_SERVER_BIN||'redis-server',['--port','6398','--bind','127.0.0.1','--save','','--appendonly','no','--daemonize','no']);
await new Promise((resolve,reject)=>{server.stdout.on('data',data=>{if(String(data).includes('Ready to accept connections'))resolve();});server.on('error',reject);server.on('exit',code=>reject(new Error('Redis exited '+code)));});
const raw=new IORedis(6398,'127.0.0.1');await raw.flushdb();
const parse=value=>{try{return JSON.parse(value);}catch{return value;}};
const adapter={
  get:async key=>parse(await raw.get(key)),set:async(key,value,options={})=>raw.set(key,JSON.stringify(value),...Object.entries(options).flatMap(([k,v])=>v===true?[k.toUpperCase()]:[k.toUpperCase(),v])),
  ttl:key=>raw.ttl(key),del:(...keys)=>raw.del(...keys),exists:(...keys)=>raw.exists(...keys),sadd:(...args)=>raw.sadd(...args),smembers:key=>raw.smembers(key),srem:(...args)=>raw.srem(...args),
  mget:async(...keys)=>(await raw.mget(...keys)).map(parse),scan:(cursor,opts)=>raw.scan(cursor,'MATCH',opts.match,'COUNT',opts.count),
  eval:(script,keys,args)=>raw.eval(script,keys.length,...keys,...args),
};globalThis.__testRedis=adapter;
const messages=[];globalThis.__adminMail={send:async message=>{messages.push(message);return globalThis.__mailFails?{error:{message:'failure'}}:{error:null};}};
process.env.ADMIN_PASSWORD_PLAIN='test-only-admin-password';process.env.RESEND_API_KEY='test-only-mail';
process.env.ADMIN_JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.NSU_ONE_TIME_SECRET=crypto.randomBytes(32).toString('hex');
process.env.FANTASMIA_TRACE_ENABLED='0';process.env.NODE_ENV='test';process.env.VERCEL_ENV='preview';
const traceStub=`export const tracePoint=()=>{};export const withTrace=(name,fn)=>fn;export const withTraceRequest=(...args)=>args.at(-1);export const sessionTraceForToken=async()=>({});`;
const stubs={name:'isolated-dependencies',setup(b){
  b.onResolve({filter:/^resend$/},()=>({path:'mail',namespace:'isolated'}));
  b.onResolve({filter:/@upstash\/redis/},()=>({path:'redis',namespace:'isolated'}));
  b.onResolve({filter:/traceRuntime\.js$/},()=>({path:'trace',namespace:'isolated'}));
  b.onLoad({filter:/.*/,namespace:'isolated'},args=>({contents:args.path==='mail'?`export class Resend {constructor(){this.emails=globalThis.__adminMail;}}`:args.path==='redis'?`export const Redis={fromEnv:()=>globalThis.__testRedis};`:traceStub,loader:'js'}));
}};
await build({absWorkingDir:process.cwd(),entryPoints:['../api/admin/login.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('api-test.mjs'),plugins:[stubs],packages:'external'});
await build({absWorkingDir:process.cwd(),entryPoints:['../api/openai/create-link-one-time.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('otl-test.mjs'),plugins:[stubs],packages:'external'});
const handler=(await import(bundle('api-test.mjs'))).default;
const otl=(await import(bundle('otl-test.mjs'))).default;
const secret=process.env.ADMIN_JWT_SECRET;
function jwt(role,extra={},lifetime=3600){const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),p=Buffer.from(JSON.stringify({role,...extra,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+lifetime})).toString('base64url');return h+'.'+p+'.'+crypto.createHmac('sha256',secret).update(h+'.'+p).digest('base64url');}
let admin=null;let assertions=0;
async function call(body,token=admin,expected=200,extra={},endpoint=handler){
 const req={method:'POST',headers:{origin:'https://www.fantasmia.it','x-forwarded-for':String(assertions),...(token?{authorization:'Bearer '+token}:{})},query:{},body,...extra};
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(data){this.body=data;return this;},end(){return this;}};
 await endpoint(req,res);assert.equal(res.statusCode,expected,JSON.stringify(res.body));assertions++;return res.body;
}

await build({absWorkingDir:process.cwd(),entryPoints:['../api/admin/rooms.ts'],bundle:true,format:'esm',platform:'node',outfile:bundle('rooms-test.mjs'),plugins:[stubs],packages:'external'});
const rooms=(await import(bundle('rooms-test.mjs'))).default;
const pfx='admin:security:v1:preview:';
const code=()=>messages.at(-1).text.match(/codice[^:]*:\s*(\d{4})/i)[1];
const clearLimits=async()=>{const keys=await raw.keys(pfx+'limit:*');if(keys.length)await raw.del(...keys);};
const start=()=>call({password:process.env.ADMIN_PASSWORD_PLAIN},null);
const verify=(challenge,number=code(),expected=200)=>call({action:'admin_login_verify',challenge_id:challenge.challenge_id,code:number},null,expected);
try {
 await call({password:'incorrect'},null,401);assert.equal(messages.length,0);
 const first=await start();assert.equal(first.requires_verification,true);assert.equal(first.token,undefined);assert.equal(messages[0].to[0],'quando.ruggero@gmail.com');
 const firstCode=code(),stored=await adapter.get(pfx+'challenge:'+first.challenge_id);
 assert.equal(stored.attempts,5);assert(!JSON.stringify(stored).includes('"'+firstCode+'"'));assert((await raw.ttl(pfx+'challenge:'+first.challenge_id))<=300);
 const old=jwt('ADMIN');await call({action:'admin_su_list'},old,401);await call({action:'list_rooms'},old,401,{},rooms);
 await call({action:'context'},old,401,{query:{__fantasmia_trace_endpoint:'1'}});
 for(let n=0;n<5;n++)await verify(first,firstCode==='0000'?'0001':'0000',401);
 await verify(first,firstCode,401);assert.equal(await adapter.exists(pfx+'challenge:'+first.challenge_id),0);
 let challenge=await start(),number=code();await raw.pexpire(pfx+'challenge:'+challenge.challenge_id,10);await new Promise(r=>setTimeout(r,25));await verify(challenge,number,401);
 challenge=await start();number=code();const granted=await verify(challenge,number);admin=granted.token;
 assert.equal(JSON.parse(Buffer.from(admin.split('.')[1],'base64url')).admin_mfa,true);
 await verify(challenge,number,401);await call({action:'admin_session_check'});await call({action:'admin_su_list'});await call({action:'list_rooms'},admin,200,{},rooms);
 const config=await call({action:'admin_security_get'});assert.equal(config.email,'quando.ruggero@gmail.com');
 await call({action:'admin_session_check'},admin+'invalid',401);
 await clearLimits();challenge=await start();const oldCode=code();await call({action:'admin_login_resend',challenge_id:challenge.challenge_id},null,429);
 await raw.expire(pfx+'challenge:'+challenge.challenge_id,239);
 const resent=await call({action:'admin_login_resend',challenge_id:challenge.challenge_id},null);number=code();
 await verify(challenge,oldCode,401);const other=(await verify(resent,number)).token;
 globalThis.__mailFails=true;await call({password:process.env.ADMIN_PASSWORD_PLAIN},null,503);globalThis.__mailFails=false;
 await clearLimits();for(let n=0;n<5;n++)await start();await call({password:process.env.ADMIN_PASSWORD_PLAIN},null,429);
 await clearLimits();await call({action:'admin_email_start',email:'new@example.invalid'},null,401);
 const emailChallenge=await call({action:'admin_email_start',email:'new@example.invalid'});number=code();
 assert.equal((await call({action:'admin_security_get'})).email,'quando.ruggero@gmail.com');
 await verify(emailChallenge,number,401); // un codice email non concede login
 const changed=await call({action:'admin_email_verify',challenge_id:emailChallenge.challenge_id,code:number});assert.equal(changed.email,'new@example.invalid');
 await call({action:'admin_session_check'});await call({action:'admin_session_check'},other,401);
 await clearLimits();await start();assert.equal(messages.at(-1).to[0],'new@example.invalid');
 await call({action:'admin_logout'});await call({action:'admin_session_check'},admin,401);
 console.log(`PASS: ${assertions} MFA/API checks, actual Redis Lua: password never grants token, four-digit code, expiry, attempt/send limits, replay, resend, mail failure, ADMIN endpoints/rooms/trace gate, verified email change, session revocation and logout. No email sent.`);
}finally{await raw.flushdb();await raw.quit();server.kill();await fs.rm(generated,{recursive:true,force:true});}
