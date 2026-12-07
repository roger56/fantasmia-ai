/** AI/lib/adminSecurity.ts — verifica ADMIN via email, server-side e fail-closed.
 * Nessun token operativo dopo la sola password. Challenge monouso, tentativi e
 * invii limitati, impostazioni separate Preview/Production. Non modifica TRACE.
 */
import crypto from 'node:crypto';
import {serialize} from 'cookie';
import {Resend} from 'resend';
import type {NextApiRequest,NextApiResponse} from 'next';
import type {Redis} from '@upstash/redis';

const environment=()=>process.env.VERCEL_ENV==='production'?'production':'preview';
const prefix=()=>`admin:security:v1:${environment()}:`;
const settingsKey=()=>prefix()+'settings';
const defaultEmail='quando.ruggero@gmail.com';
const lifetime=300;
const key=()=>{const secret=process.env.ADMIN_JWT_SECRET;if(!secret)throw Error('ADMIN_SECURITY_UNAVAILABLE');return secret;};
const mac=(text:string)=>crypto.createHmac('sha256',key()).update(text).digest('hex');
const encoded=(value:any)=>Buffer.from(JSON.stringify(value)).toString('base64url');
const mask=(email:string)=>email.replace(/^(.{1,2})[^@]*(@.*)$/,'$1…$2');
const tokenFrom=(req:NextApiRequest)=>{
  const auth=String(req.headers.authorization||'');if(auth.startsWith('Bearer '))return auth.slice(7);
  const part=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('admin_jwt='));
  return part?decodeURIComponent(part.slice(10)):'';
};
async function settings(redis:Redis){return await redis.get<any>(settingsKey())||{email:defaultEmail,revision:'initial'};}
function claims(req:NextApiRequest):any|null {
  try{
    const [h,p,s,extra]=tokenFrom(req).split('.');if(!h||!p||!s||extra)return null;
    const expected=crypto.createHmac('sha256',key()).update(h+'.'+p).digest();const actual=Buffer.from(s,'base64url');
    if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))return null;
    const header=JSON.parse(Buffer.from(h,'base64url').toString()),body=JSON.parse(Buffer.from(p,'base64url').toString());
    if(header.alg!=='HS256'||body.role!=='ADMIN'||typeof body.exp!=='number'||body.exp*1000<=Date.now())return null;
    return body;
  }catch{return null;}
}
export function isAdminBearer(req:NextApiRequest){
  try{return JSON.parse(Buffer.from(tokenFrom(req).split('.')[1],'base64url').toString()).role==='ADMIN';}catch{return false;}
}
export async function verifyAdminSession(redis:Redis,req:NextApiRequest):Promise<boolean>{
  try{
    const c=claims(req);if(!c||c.admin_mfa!==true||c.admin_mfa_env!==environment()||typeof c.jti!=='string')return false;
    const [session,config]=await Promise.all([redis.get<any>(prefix()+'session:'+c.jti),settings(redis)]);
    return Boolean(session&&session.version===config.revision);
  }catch{return false;}
}
async function limit(redis:Redis,bucket:string,max:number,seconds:number){
  const result=await redis.eval<string[],number>(`
    local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return n
  `,[prefix()+'limit:'+bucket],[String(seconds)]);
  return result<=max;
}
export async function allowAdminPasswordAttempt(redis:Redis,req:NextApiRequest){
  const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim();
  return limit(redis,'password:'+mac(ip),30,900);
}
async function sendChallenge(redis:Redis,purpose:'login'|'email',email:string,version:string,jti?:string){
  if(!process.env.RESEND_API_KEY)throw Error('ADMIN_SECURITY_UNAVAILABLE');
  if(!await limit(redis,'mail:'+mac(email),5,900))return null;
  const id=crypto.randomBytes(24).toString('base64url'),code=String(crypto.randomInt(10000)).padStart(4,'0');
  const challenge={purpose,email,version,jti:jti||null,digest:mac(id+':'+code),attempts:5,created_at:Date.now()};
  await redis.set(prefix()+'challenge:'+id,challenge,{ex:lifetime});
  try{
    const result=await new Resend(process.env.RESEND_API_KEY).emails.send({
      from:'Fantasmia <noreply@fantasmia.it>',to:[email],subject:purpose==='login'?'Codice di accesso amministratore Fantasmia':'Conferma email amministratore Fantasmia',
      text:`Il tuo codice di verifica Fantasmia è: ${code}\n\nÈ valido per 5 minuti e può essere usato una sola volta. Se non hai richiesto questa operazione, ignora il messaggio.`,
    });
    if(result.error)throw Error('MAIL_FAILED');
    return {challenge_id:id,masked_email:mask(email),expires_in:lifetime,purpose};
  }catch{await redis.del(prefix()+'challenge:'+id);throw Error('ADMIN_SECURITY_UNAVAILABLE');}
}
async function consume(redis:Redis,id:unknown,code:unknown,purpose:string,jti=''){
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(id)||typeof code!=='string'||!/^\d{4}$/.test(code))return null;
  const result=await redis.eval<string[],string|null>(`
    local raw=redis.call('GET',KEYS[1]);if not raw then return nil end
    local c=cjson.decode(raw)
    if c.purpose~=ARGV[2] or (ARGV[3]~='' and c.jti~=ARGV[3]) then return nil end
    if c.digest~=ARGV[1] then
      c.attempts=c.attempts-1;local ttl=redis.call('PTTL',KEYS[1])
      if c.attempts<=0 or ttl<=0 then redis.call('DEL',KEYS[1]) else redis.call('SET',KEYS[1],cjson.encode(c),'PX',ttl) end
      return nil
    end
    redis.call('DEL',KEYS[1]);return raw
  `,[prefix()+'challenge:'+id],[mac(id+':'+code),purpose,jti]);
  return typeof result==='string'?JSON.parse(result):result;
}
function clearCookie(res:NextApiResponse){res.setHeader('Set-Cookie',serialize('admin_jwt','',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'none',path:'/',maxAge:0}));}
export async function startAdminLogin(redis:Redis,req:NextApiRequest,res:NextApiResponse){
  res.setHeader('Cache-Control','no-store');
  try{
    const config=await settings(redis),challenge=await sendChallenge(redis,'login',config.email,config.revision);
    if(!challenge)return res.status(429).json({error:'Troppi invii. Attendi prima di richiedere un altro codice.'});
    clearCookie(res);return res.status(200).json({success:true,requires_verification:true,...challenge});
  }catch{return res.status(503).json({error:'Invio del codice non disponibile. Riprova più tardi.'});}
}
export const adminSecurityActions=new Set(['admin_login_verify','admin_login_resend','admin_session_check','admin_logout','admin_security_get','admin_email_start','admin_email_verify']);
export default async function adminSecurity(req:NextApiRequest,res:NextApiResponse,redis:Redis,body:any){
  res.setHeader('Cache-Control','no-store');
  try{
    if(body.action==='admin_login_verify'){
      const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0];
      if(!await limit(redis,'verify:'+mac(ip),30,900))return res.status(429).json({error:'Troppi tentativi. Attendi prima di riprovare.'});
      const c=await consume(redis,body.challenge_id,body.code,'login');const config=await settings(redis);
      if(!c||c.version!==config.revision)return res.status(401).json({error:'Codice non valido, scaduto o già utilizzato. Richiedine uno nuovo.'});
      const jti=crypto.randomUUID(),now=Math.floor(Date.now()/1000),exp=now+3600;
      const h=encoded({alg:'HS256',typ:'JWT'}),p=encoded({role:'ADMIN',admin_mfa:true,admin_mfa_env:environment(),jti,iat:now,exp});
      const token=h+'.'+p+'.'+crypto.createHmac('sha256',key()).update(h+'.'+p).digest('base64url');
      await redis.set(prefix()+'session:'+jti,{version:config.revision},{ex:3600});
      res.setHeader('Set-Cookie',serialize('admin_jwt',token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'none',path:'/',maxAge:3600}));
      return res.status(200).json({success:true,token,role:'ADMIN'});
    }
    if(body.action==='admin_login_resend'){
      if(typeof body.challenge_id!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(body.challenge_id))return res.status(400).json({error:'Richiesta non valida.'});
      const old=await redis.get<any>(prefix()+'challenge:'+body.challenge_id);const config=await settings(redis);
      if(!old||old.purpose!=='login'||old.version!==config.revision)return res.status(401).json({error:'Richiesta scaduta. Inserisci nuovamente la password.'});
      const remaining=await redis.ttl(prefix()+'challenge:'+body.challenge_id);
      if(remaining>lifetime-60)return res.status(429).json({error:'Attendi un minuto prima di richiedere un nuovo codice.'});
      const next=await sendChallenge(redis,'login',config.email,config.revision);
      if(!next)return res.status(429).json({error:'Troppi invii. Attendi prima di riprovare.'});
      await redis.del(prefix()+'challenge:'+body.challenge_id);return res.status(200).json({success:true,requires_verification:true,...next});
    }
    if(body.action==='admin_logout'){
      clearCookie(res);const c=claims(req);if(c?.jti)await redis.del(prefix()+'session:'+c.jti);return res.status(200).json({success:true});
    }
    if(!await verifyAdminSession(redis,req))return res.status(401).json({error:'Accedi come ADMIN con password e codice email.'});
    if(body.action==='admin_session_check')return res.status(200).json({success:true});
    const config=await settings(redis),c=claims(req)!;
    if(body.action==='admin_security_get')return res.status(200).json({success:true,email:config.email,revision:config.revision});
    if(body.action==='admin_email_start'){
      const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
      if(email.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))return res.status(400).json({error:'Email non valida.'});
      const challenge=await sendChallenge(redis,'email',email,config.revision,c.jti);
      if(!challenge)return res.status(429).json({error:'Troppi invii. Attendi prima di riprovare.'});
      return res.status(200).json({success:true,...challenge});
    }
    if(body.action==='admin_email_verify'){
      const challenge=await consume(redis,body.challenge_id,body.code,'email',c.jti);
      if(!challenge||challenge.version!==config.revision)return res.status(401).json({error:'Codice non valido o scaduto. Richiedi una nuova verifica.'});
      const next={email:challenge.email,revision:crypto.randomUUID(),updated_at:Date.now()};
      const changed=await redis.eval<string[],number>(`
        local raw=redis.call('GET',KEYS[1]);local rev='initial'
        if raw then rev=cjson.decode(raw).revision end
        if rev~=ARGV[1] then return 0 end
        local ttl=redis.call('TTL',KEYS[2]);if ttl<=0 then return 0 end
        redis.call('SET',KEYS[1],ARGV[2]);redis.call('SET',KEYS[2],ARGV[3],'EX',ttl);return 1
      `,[settingsKey(),prefix()+'session:'+c.jti],[config.revision,JSON.stringify(next),JSON.stringify({version:next.revision})]);
      if(!changed)return res.status(409).json({error:'Impostazioni cambiate. Ricarica la pagina.'});
      return res.status(200).json({success:true,email:next.email,revision:next.revision});
    }
    return res.status(400).json({error:'Operazione non valida.'});
  }catch{return res.status(503).json({error:'Verifica amministratore temporaneamente non disponibile. Riprova.'});}
}
