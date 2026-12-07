import {saveSuOwnedRecord} from './adminSuperusers.js';
/** AI/lib/continuaTuGuest.ts — iscrizione facoltativa degli invitati CT.
 * GHOST è un SU ESISTENTE creato manualmente dall'ADMIN: questo modulo non lo crea,
 * non cambia le sue credenziali e non restituisce token/password al visitatore.
 * L'OTL segue il protocollo NSU_ONE_TIME v2 esistente, con identità per access_id.
 */
import type {NextApiRequest,NextApiResponse} from 'next';
import crypto from 'node:crypto';
import {Redis} from '@upstash/redis';
import {Resend} from 'resend';
import {isContinuaTuInvitedGuest} from './continuaTuCollaborate.js';
import {ctEnabled,ctOriginAllowed,ctProduction} from './continuaTuDatabase.js';

export default async function continuaTuGuest(req:NextApiRequest,res:NextApiResponse){
 if(!ctEnabled())return res.status(404).json({error:'Not found'});
 const origin=String(req.headers.origin||'');
 res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store');
 if(!ctOriginAllowed(origin))return res.status(403).json({error:'Origine non consentita.'});
 res.setHeader('Access-Control-Allow-Origin',origin);
 res.setHeader('Access-Control-Allow-Methods','POST,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 try{
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
  const email=typeof body?.email==='string'?body.email.trim().toLowerCase():'';
  const name=typeof body?.name==='string'?body.name.trim():'';
  if(body?.action!=='register'||!name||name.length>60||/[\r\n<>]/.test(name)||email.length>254||
   !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)||body?.consent!==true)
    return res.status(400).json({error:'Inserisci nome, email valida e conferma la richiesta di accesso.'});
  if(!await isContinuaTuInvitedGuest(body.story_id,body.access_token))
    return res.status(403).json({error:'L’invito personale non è valido o è scaduto.'});
  const secret=process.env.NSU_ONE_TIME_SECRET,mailKey=process.env.RESEND_API_KEY;
  if(!secret||!mailKey)return res.status(503).json({error:'L’accesso di prova non è disponibile in questo momento.'});
  const redis=Redis.fromEnv();
  // Solo lettura del SU che l'utente definisce manualmente nell'ADMIN.
  const ghost=await redis.get<any>('auth:su:ghost');
  if(!ghost?.su_name||String(ghost.su_name).toLowerCase()!=='ghost'||!ghost.hash_hex||!ghost.salt_hex||
    ghost.enabled===false||ghost.suspended===true)
    return res.status(503).json({error:'L’accesso di prova non è ancora disponibile. Potrai riprovare più tardi.'});
  const digest=(value:string)=>crypto.createHash('sha256').update(value).digest('hex');
  const invitationKey='ct:guest:'+(ctProduction()?'production':'preview')+':invite:'+digest(body.access_token);
  const emailKey='ct:guest:'+(ctProduction()?'production':'preview')+':mail:'+digest(email);
  // Un invito non può essere usato come servizio di invio email arbitrario.
  // Limite conservativo di un invio per invito/email ogni 12 ore, senza polling.
  if(!await redis.set(invitationKey,'pending',{nx:true,ex:43200}))
    return res.status(429).json({error:'Una richiesta è già stata inviata da questo invito. Controlla la tua email o riprova più tardi.'});
  if(!await redis.set(emailKey,'pending',{nx:true,ex:43200})){
    await redis.del(invitationKey);
    return res.status(429).json({error:'Una richiesta per questa email è già stata inviata. Controlla la posta o riprova più tardi.'});
  }
  const accessId=crypto.randomUUID(),now=Date.now();
  const ttl_h=5,invite_exp=now+12*60*60*1000;
  const username=name.slice(0,20)+'_'+accessId.slice(0,8);
  const su_email=typeof ghost.su_email==='string'?ghost.su_email:undefined;
  let recorded=false;
  try{
   const record={access_id:accessId,su_name:'ghost',username,revoked:false,created_at:now,
    invite_exp,ttl_h,permanent:false,label:'Iscrizione da Continua Tu',client_email:email,
    ...(su_email?{su_email}:{}),source:'ct-guest',consent_at:new Date(now).toISOString()};
   if(!await saveSuOwnedRecord(redis,'ghost','ot_access:'+accessId,'auth:remote_list:ghost',accessId,record,undefined,true)) throw Error('SU_SUSPENDED');
   recorded=true;
   const payload={v:2,type:'NSU_ONE_TIME',username,access_id:accessId,su_name:'ghost',ttl_h,iat:now,
    invite_exp,permanent:false,client_email:email,...(su_email?{su_email}:{}),created_by:'SU',source:'ct-guest'};
   const json=JSON.stringify(payload);
   const token=Buffer.from(json).toString('base64url')+'.'+crypto.createHmac('sha256',secret).update(json).digest('base64url');
   const link=origin+'/one-time?token='+encodeURIComponent(token);
   const {error}=await new Resend(mailKey).emails.send({
    from:'FantasMia <noreply@fantasmia.it>',to:[email],subject:'Il tuo accesso personale a Fantasmia',
    text:`Ciao ${name},\n\nhai richiesto di provare Fantasmia dopo aver partecipato a una storia Continua Tu.\n\nApri il tuo collegamento personale entro 12 ore:\n${link}\n\nDal primo accesso avrai ${ttl_h} ore per creare le tue storie. Il collegamento è personale: non inoltrarlo.\n\nSe non hai richiesto questo accesso, ignora il messaggio.\nFantasmia`
   });
   if(error)throw Error('CT_GUEST_MAIL_FAILED');
   // Il token è consegnato solo all'indirizzo richiesto, mai nella risposta pubblica.
   return res.status(200).json({ok:true,message:'Ti abbiamo inviato un’email con il tuo accesso personale a Fantasmia. Controlla anche la cartella spam.'});
  }catch{
   // Manteniamo il limite di invio anche in caso di esito email incerto.
   // Il record viene revocato: un'email eventualmente consegnata non concede accesso.
   if(recorded){const rec=await redis.get<any>('ot_access:'+accessId);if(rec)await redis.set('ot_access:'+accessId,{...rec,revoked:true});}
   return res.status(503).json({error:'Invio non riuscito. Riprova più tardi.'});
  }
 }catch{
  return res.status(503).json({error:'Iscrizione temporaneamente non disponibile. Riprova più tardi.'});
 }
}

