/** UP9: gestori reali di stanza/gruppo ed esportazione CT, servizi simulati. */
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';import {build} from 'esbuild';
process.chdir(path.dirname(fileURLToPath(import.meta.url)));const generated=await fs.mkdtemp(path.join(process.cwd(),'.up9-'));
const records=new Map();globalThis.__up9Redis={get:async k=>structuredClone(records.get(k)||null),set:async(k,v)=>{records.set(k,structuredClone(v));return 'OK';},sadd:async()=>1};
const storyId=crypto.randomUUID(),parts=[['1','Primo autore.\n\nCapoverso manuale.','Uno'],['2','Secondo autore.','Due']];let queryCount=0;
globalThis.__up9Query=async sql=>{queryCount++;if(sql.includes('SELECT c.sequence_number'))return {rows:parts};if(sql.includes('SELECT s.id::text,s.title,s.status'))return {rows:[[storyId,'CT di prova','completed']]};if(sql.includes('UPDATE ct_stories'))return {rows:[]};throw Error('SQL non previsto: '+sql);};
const sources={redis:'export const Redis={fromEnv:()=>globalThis.__up9Redis};',trace:'export const tracePoint=()=>{};export const withTrace=(name,fn)=>fn;export const withTraceRequest=(...args)=>args.at(-1);',security:'export const verifyAdminSession=async()=>true;',
 ct:'export const ctEnabled=()=>true;export const ctOriginAllowed=()=>true;export const ctQuery=(sql)=>globalThis.__up9Query(sql);export class CtQueryFailure extends Error{};',
 owner:'export const authenticatedNsu=()=>({accessType:"remote",suName:"su",nsuId:"owner"});'};
const plugin={name:'up9-isolation',setup(b){b.onResolve({filter:/.*/},args=>{
 if(args.path==='@upstash/redis')return {path:'redis',namespace:'test'};
 if(/traceRuntime\.js$/.test(args.path))return {path:'trace',namespace:'test'};
 if(/adminSecurity\.js$/.test(args.path))return {path:'security',namespace:'test'};
 if(/continuaTuDatabase\.js$/.test(args.path))return {path:'ct',namespace:'test'};
 if(/continuaTuIdentity\.js$/.test(args.path))return {path:'owner',namespace:'test'};
 });b.onLoad({filter:/.*/,namespace:'test'},args=>({loader:'js',contents:sources[args.path]}));}};
for(const [file,out]of [['../api/admin/rooms.ts','rooms'],['../lib/continuaTuCollaborate.ts','ct']])await build({absWorkingDir:process.cwd(),entryPoints:[file],bundle:true,format:'esm',platform:'node',outfile:path.join(generated,out+'.mjs'),plugins:[plugin],packages:'external'});
const rooms=(await import(path.join(generated,'rooms.mjs'))).default,ct=(await import(path.join(generated,'ct.mjs'))).default;
process.env.ADMIN_JWT_SECRET=crypto.randomBytes(32).toString('hex');
const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),p=Buffer.from(JSON.stringify({role:'ADMIN',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
const admin=h+'.'+p+'.'+crypto.createHmac('sha256',process.env.ADMIN_JWT_SECRET).update(h+'.'+p).digest('base64url');let checks=0;
async function call(handler,body,status=200,isAdmin=false){const req={method:'POST',headers:{origin:'https://www.fantasmia.it',...(isAdmin?{authorization:'Bearer '+admin}:{})},body};const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;},end(){return this;}};await handler(req,res);assert.equal(res.code,status,JSON.stringify(res.body));checks++;return res.body;}
const until=Date.now()+3600000,incipit='Una sera.';
records.set('groups:group:grp-test',{group_id:'grp-test',activity_title:'Test',expected_writers:2,rooms:['r1','r2'],writers:['w1','w2'],turn_number:1,total_turns:4,status:'active',turn_paused:false,turn_ends_at:until,submitted_this_turn:[],expires_at:until});
for(const room of ['r1','r2'])records.set('rooms:room:'+room,{room_name:room,activity_title:room,room_mode:'CONTINUA_TU',incipit,story_so_far:incipit,story_so_far_at_turn_start:incipit,writers:['w1','w2'],current_writer_index:0,turn_ends_at:until,expires_at:until});
try{
 const first=await call(rooms,{action:'group_submit_text',group_id:'grp-test',writer_id:'w1',text:'Primo contributo.\n\nCapoverso voluto.'});assert.equal(first.room_state.story_so_far,'Una sera.\nPrimo contributo.\n\nCapoverso voluto.');assert.equal(first.room_state.story_so_far_at_turn_start,incipit);
 const frozen=await call(rooms,{action:'get_my_assignment',group_id:'grp-test',writer_id:'w1'});assert.equal(frozen.story_so_far_frozen,incipit);assert.equal(frozen.story_so_far_live,first.room_state.story_so_far);
 await call(rooms,{action:'group_submit_text',group_id:'grp-test',writer_id:'w1',text:'Duplicato'},409);
 const turn=await call(rooms,{action:'group_advance_turn',group_id:'grp-test',turn_s:300},200,true);assert.equal(turn.assignments.w2,'r1');
 const rotated=await call(rooms,{action:'get_my_assignment',group_id:'grp-test',writer_id:'w2'});assert.equal(rotated.story_so_far_frozen,first.room_state.story_so_far);
 const second=await call(rooms,{action:'group_submit_text',group_id:'grp-test',writer_id:'w2',text:'Secondo contributo.'});assert.equal(second.room_state.story_so_far,first.room_state.story_so_far+'\nSecondo contributo.');assert.equal(second.room_state.story_so_far_at_turn_start,first.room_state.story_so_far);
 await call(rooms,{action:'group_submit_text',group_id:'grp-test',writer_id:'estraneo',text:'No'},403);
 const single=await call(rooms,{action:'submit_text',room:'r2',writer_id:'w1',text:'Nella stanza singola.'});assert.equal(single.room_state.story_so_far,incipit+'\nNella stanza singola.');
 const owner=await call(ct,{action:'owner_export',story_id:storyId});assert.equal(owner.text,'Primo autore.\n\nCapoverso manuale.\nSecondo autore.');assert.deepEqual(owner.contributions.map(c=>c.author),['Uno','Due']);
 const personal=await call(ct,{action:'archive_export',story_id:storyId,access_token:'a'.repeat(43)});assert.equal(personal.text,owner.text);assert.deepEqual(personal.contributions,owner.contributions);assert(queryCount>=5);
 console.log(`PASS UP9 API: ${checks} richieste, stanza/gruppo con separatore singolo, snapshot congelati e rotazione invariati, capoversi manuali, no duplicazione, entrambe le esportazioni CT con autori intatti.`);
}finally{await fs.rm(generated,{recursive:true,force:true});}
