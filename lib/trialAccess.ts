/** AI/lib/trialAccess.ts — accesso autonomo di prova, sempre sotto il SU GHOST.
 * Usa il protocollo OTL v2: le credenziali recuperano lo stesso accesso e non
 * rinnovano la scadenza. Nessun SU automatico, polling o credenziale in risposta
 * alla registrazione. Configurazione OTL separata tra Preview e Production.
 */
import crypto from 'node:crypto';
import {promisify} from 'node:util';
import type {NextApiRequest,NextApiResponse} from 'next';
import {Redis} from '@upstash/redis';
import {Resend} from 'resend';
import {ctOriginAllowed} from './continuaTuDatabase.js';
import {verifyAdminSession} from './adminSecurity.js';
import {saveSuOwnedRecord} from './adminSuperusers.js';

const pbkdf2=promisify(crypto.pbkdf2);
const prefix=()=>`otl:trial:v1:${process.env.VERCEL_ENV==='production'?'production':'preview'}:`;
const digest=(value:string)=>crypto.createHash('sha256').update(value).digest('hex');
const defaultSettings={activation_hours:24,session_hours:24};
async function settings(redis:Redis){return {...defaultSettings,...await redis.get<typeof defaultSettings>(prefix()+'settings')};}
async function limit(redis:Redis,key:string,max:number,seconds:number){
 const count=await redis.eval<string[],number>(
  "local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return n",
  [prefix()+'limit:'+key],[String(seconds)]);
 return count<=max;
}
/** Prenota un tentativo prima dell’hash: al massimo cinque anche in parallelo.
 * Le riuscite restituiscono la prenotazione; gli errori restano per tutta la prova.
 * Il claim del link email non usa questo contatore e resta disponibile.
 */
async function reservePinAttempt(redis:Redis,accessId:string,seconds:number){
 return await redis.eval<string[],number>(`
  local n=tonumber(redis.call('GET',KEYS[1]) or '0')
  if n>=5 then return 0 end
  redis.call('INCR',KEYS[1]);if n==0 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end
  return 1
 `,[prefix()+'pin-failures:'+accessId],[String(seconds)])===1;
}
async function returnPinAttempt(redis:Redis,accessId:string){
 await redis.eval<string[],number>(`
  local n=tonumber(redis.call('GET',KEYS[1]) or '0')
  if n>0 then return redis.call('DECR',KEYS[1]) end;return 0
 `,[prefix()+'pin-failures:'+accessId],[]);
}
// Il segreto del server protegge anche dal dizionario dei soli 10.000 PIN su hash rubati.
const pinSecret=(pin:string,secret:string)=>crypto.createHmac('sha256',secret).update('fantasmia-trial-pin:'+pin).digest('hex');
function tokenFor(record:any,secret:string){
 const payload={v:2,type:'NSU_ONE_TIME',username:record.username,access_id:record.access_id,
  su_name:'ghost',ttl_h:record.ttl_h,iat:record.created_at,invite_exp:record.invite_exp,
  permanent:false,client_email:record.client_email,...(record.su_email?{su_email:record.su_email}:{}),
  created_by:'SU',source:'free-trial'};
 const json=JSON.stringify(payload);
 return Buffer.from(json).toString('base64url')+'.'+crypto.createHmac('sha256',secret).update(json).digest('base64url');
}
const validHours=(value:unknown)=>typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=24;
const ghostEnabled=(su:any)=>su?.su_name==='ghost'&&su.hash_hex&&su.salt_hex&&
 su.enabled!==false&&su.enabled!==0&&su.enabled!=='0'&&su.suspended!==true;

export default async function trialAccess(req:NextApiRequest,res:NextApiResponse){
 const origin=String(req.headers.origin||'');
 res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store');
 if(!ctOriginAllowed(origin))return res.status(403).json({error:'Origine non consentita.'});
 res.setHeader('Access-Control-Allow-Origin',origin);
 res.setHeader('Access-Control-Allow-Methods','POST,OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Content-Type,Authorization');
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='POST')return res.status(405).json({error:'Metodo non consentito.'});
 let body:any;
 try{body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};}
 catch{return res.status(400).json({error:'Richiesta non valida.'});}
 try{
  const redis=Redis.fromEnv();
  if(body.action==='settings_get'||body.action==='settings_save'){
   if(!await verifyAdminSession(redis,req))return res.status(401).json({error:'Accedi come ADMIN con password e codice email.'});
   if(body.action==='settings_save'){
    if(!validHours(body.activation_hours)||!validHours(body.session_hours))
     return res.status(400).json({error:'Inserisci durate intere comprese tra 1 e 24 ore.'});
    await redis.set(prefix()+'settings',{activation_hours:body.activation_hours,session_hours:body.session_hours});
   }
   return res.status(200).json({ok:true,...await settings(redis)});
  }
  if(body.action!=='register'&&body.action!=='login')return res.status(400).json({error:'Richiesta non valida.'});
  const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim();
  if(!await limit(redis,body.action+':ip:'+digest(ip),body.action==='register'?5:15,body.action==='register'?86400:900))
   return res.status(429).json({error:'Troppe richieste. Riprova più tardi.'});
  const secret=process.env.NSU_ONE_TIME_SECRET;
  if(!secret)return res.status(503).json({error:'L’accesso di prova non è disponibile in questo momento.'});
  const ghost=await redis.get<any>('auth:su:ghost');
  if(!ghostEnabled(ghost))return res.status(503).json({error:'L’accesso di prova non è disponibile in questo momento.'});

  if(body.action==='login'){
   const username=typeof body.username==='string'?body.username.trim().toLowerCase():'';
   const password=typeof body.password==='string'?body.password:'';
   const emailLogin=username.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(username);
   const legacyLogin=/^prova_[0-9a-f]{24}$/.test(username);
   if((!emailLogin&&!legacyLogin)||!password||password.length>128)
    return res.status(401).json({error:'Nome utente o password non validi.'});
   if(!await limit(redis,'user:'+digest(username),10,900))return res.status(429).json({error:'Troppe richieste. Riprova più tardi.'});
   const accessId=await redis.get<string>(prefix()+(emailLogin?'email:'+digest(username):'username:'+username));
   const record=accessId?await redis.get<any>('ot_access:'+accessId):null;
   const validRecord=record?.source==='free-trial'&&record.su_name==='ghost'&&record.revoked!==true&&
    (emailLogin?record.trial_credentials_version===2&&record.client_email===username:record.username===username);
   const pinLogin=validRecord&&record.trial_credentials_version===2;
   if(pinLogin&&!await reservePinAttempt(redis,accessId!,Math.max(1,Math.ceil((record.invite_exp+record.ttl_h*3600000-Date.now())/1000))))
    return res.status(429).json({error:'PIN bloccato dopo cinque tentativi errati. Usa il collegamento personale ricevuto via email.'});
   const actual=await pbkdf2(pinLogin?pinSecret(password,secret):password,record?.trial_password_salt||'unknown-trial-user',120000,32,'sha256');
   const expected=Buffer.from(record?.trial_password_hash||'00'.repeat(32),'hex');
   if(expected.length!==actual.length||!crypto.timingSafeEqual(actual,expected)||!validRecord||(pinLogin&&!/^[0-9]{4}$/.test(password)))
    return res.status(401).json({error:'Nome utente o password non validi.'});
   if(pinLogin)await returnPinAttempt(redis,accessId!);
   const expiry=record.first_login_at?Date.parse(record.expires_at):record.invite_exp;
   if(!Number.isFinite(expiry)||Date.now()>=expiry)return res.status(410).json({error:'Il tuo accesso di prova è scaduto.'});
   // Il normale claim OTL attiva la sessione soltanto al primo accesso.
   return res.status(200).json({ok:true,token:tokenFor(record,secret)});
  }

  const name=typeof body.name==='string'?body.name.trim():'';
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(!name||name.length>60||/[\r\n<>]/.test(name)||email.length>254||
   !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)||body.consent!==true)
   return res.status(400).json({error:'Inserisci nome, email valida e conferma la richiesta di accesso.'});
  if(!process.env.RESEND_API_KEY)return res.status(503).json({error:'L’accesso di prova non è disponibile in questo momento.'});
  const config=await settings(redis),mailKey=prefix()+'mail:'+digest(email);
  if(!await redis.set(mailKey,'pending',{nx:true,ex:(config.activation_hours+config.session_hours)*3600}))
   return res.status(429).json({error:'Una richiesta per questa email è già stata inviata. Controlla la posta e lo spam.'});
  const accessId=crypto.randomUUID(),now=Date.now(),username=name;
  const password=crypto.randomInt(10000).toString().padStart(4,'0'),salt=crypto.randomBytes(16).toString('hex');
  const hash=(await pbkdf2(pinSecret(password,secret),salt,120000,32,'sha256')).toString('hex');
  const record={access_id:accessId,su_name:'ghost',username,display_name:name,revoked:false,created_at:now,
   invite_exp:now+config.activation_hours*3600000,ttl_h:config.session_hours,permanent:false,
   label:'Prova autonoma Fantasmia',client_email:email,...(ghost.su_email?{su_email:ghost.su_email}:{}),
   source:'free-trial',trial_credentials_version:2,consent_at:new Date(now).toISOString(),trial_password_salt:salt,trial_password_hash:hash};
  let recorded=false;
  try{
   if(!await saveSuOwnedRecord(redis,'ghost','ot_access:'+accessId,'auth:remote_list:ghost',accessId,record,undefined,true))throw Error('TRIAL_SU_DISABLED');
   recorded=true;
   // Indice delle credenziali: nessuna seconda utenza NSU con scadenze autonome.
   await redis.set(prefix()+'email:'+digest(email),accessId,{ex:(config.activation_hours+config.session_hours)*3600});
   const link=origin+'/one-time?token='+encodeURIComponent(tokenFor(record,secret));
   const {error}=await new Resend(process.env.RESEND_API_KEY).emails.send({
    from:'FantasMia <noreply@fantasmia.it>',to:[email],subject:'La tua prova personale di Fantasmia',
    text:`Ciao ${name},\n\nprova a inventare una storia: vedrai che ti piace.\n\nApri questo collegamento entro ${config.activation_hours} ore:\n${link}\n\nDal primo accesso avrai ${config.session_hours} ore per usare Fantasmia.\n\nNome utente: ${email}\nPIN: ${password}\nNome o alias nelle storie: ${name}\n\nPuoi anche entrare da Profili → Prova Fantasmia → Ho già ricevuto l’accesso con la tua email e il PIN. Riaprirai la stessa prova, senza prolungarne la durata. Dopo cinque PIN errati usa il collegamento di questa email.\n\nLink e PIN sono personali: non inoltrarli. Se non hai richiesto la prova, ignora questa email.\nFantasmia`
   });
   if(error)throw Error('TRIAL_MAIL_FAILED');
   return res.status(200).json({ok:true,message:'Ti abbiamo inviato un’email con il link e le credenziali personali. Controlla anche la cartella spam.'});
  }catch{
   if(recorded){const current=await redis.get<any>('ot_access:'+accessId);if(current)await redis.set('ot_access:'+accessId,{...current,revoked:true});}
   return res.status(503).json({error:'Invio non riuscito. Riprova più tardi.'});
  }
 }catch{return res.status(503).json({error:'Accesso di prova temporaneamente non disponibile. Riprova più tardi.'});}
}
