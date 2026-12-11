/** AI/lib/adminSuperusers.ts — gestione centrale SU riservata all'ADMIN.
 * Il dispatcher esistente verifica JWT e CORS prima di chiamare questo modulo.
 * Nessun archivio/browser viene importato. Risposte costruite per whitelist:
 * hash, PIN, token e identificativi dei dispositivi non lasciano il server.
 */
import crypto from 'node:crypto';
import type {NextApiRequest, NextApiResponse} from 'next';
import type {Redis} from '@upstash/redis';

const suKey = (name:string) => `auth:su:${name}`;
const deletedKey = (name:string) => `auth:su_deleted:${name}`;
const normalize = (value:unknown) => String(value ?? '').trim().replace(/\s+/g,' ').toLowerCase();
const disabled = (record:any) => record?.enabled === false || record?.enabled === 0 || record?.enabled === '0' || record?.suspended === true;
const revision = (record:any):string => String(record.admin_revision ?? record.updated_at ?? 'legacy');
const nullable = (value:unknown) => value === undefined || value === null || value === '' ? null : value;

/** Solo dopo la verifica della firma SU. I vecchi record senza versione restano validi.
 * Sospensione/reset eliminano la possibilità di creare nuovi accessi con vecchi JWT.
 * I JWT NSU e gli accessi OTL già emessi non vengono revocati da questo controllo.
 */
export async function suAccessAllowed(redis:Redis,name:string,req:NextApiRequest):Promise<boolean> {
  const record=await redis.get<any>(suKey(name));
  if(!record) return !await redis.exists(deletedKey(name)); // compatibilità del solo flusso legacy
  if(disabled(record)) return false;
  if(record.auth_version) {
    try {
      const payload=JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1],'base64url').toString());
      if(payload.auth_version!==record.auth_version) return false;
    } catch { return false; }
  }
  return true;
}

/** Inserimento atomico di un NSU/accesso e del suo indice. Condivide il controllo
 * di stato con l'eliminazione, evitando record orfani durante richieste simultanee.
 * Usato dopo autenticazione/autorizzazione specifica del chiamante.
 */
export async function saveSuOwnedRecord(redis:Redis,name:string,key:string,index:string,id:string,record:any,version?:string,automatic=false) {
  const result=await redis.eval<string[],number>(`
    local raw=redis.call('GET',KEYS[1])
    if redis.call('EXISTS',KEYS[2])==1 then return 0 end
    if raw then
      local su=cjson.decode(raw)
      if su.enabled==false or su.enabled==0 or su.enabled=='0' or su.suspended==true then return 0 end
      if ARGV[4]~='1' and su.auth_version and su.auth_version~=ARGV[3] then return 0 end
    end
    redis.call('SET',KEYS[3],ARGV[1]); redis.call('SADD',KEYS[4],ARGV[2]); return 1
  `,[suKey(name),deletedKey(name),key,index],[JSON.stringify(record),id,version||'',automatic?'1':'0']);
  return result===1;
}

async function getMany(redis:Redis,keys:string[]):Promise<any[]> {
  const result:any[]=[];
  for(let offset=0;offset<keys.length;offset+=100) result.push(...await redis.mget<any[]>(...keys.slice(offset,offset+100)));
  return result;
}

/** Le scansioni complete sono solo su apertura scheda/eliminazione, non periodiche. */
async function scanKeys(redis:Redis,pattern:string) {
  const found=new Set<string>();let cursor='0';let pages=0;
  do {
    const [next,keys]=await redis.scan(cursor,{match:pattern,count:200});cursor=String(next);
    keys.forEach(key=>found.add(key));
    if(++pages>=100&&cursor!=='0')throw new Error('Directory scan incomplete');
  }while(cursor!=='0');
  return [...found];
}
const recordRevision=(record:any)=>crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');

/** Scheda completa: rende visibili anche credenziali e accessi storici non indicizzati.
 * Non si importano profili locali e non si ricreano utenze o indici. */
async function directory(redis:Redis,name:string,complete=false) {
  const [credentials,remotes]=await Promise.all([
    redis.smembers<string[]>(`auth:nsu_list:${name}`),redis.smembers<string[]>(`auth:remote_list:${name}`)
  ]);
  const indexed=new Set([...credentials.map(id=>`auth:nsu:${name}:${id}`),...remotes.map(id=>`ot_access:${id}`)]);
  const keys=new Set(indexed);
  if(complete) {
    const [local,remote]=await Promise.all([scanKeys(redis,`auth:nsu:${globEscape(name)}:*`),scanKeys(redis,'ot_access:*')]);
    local.forEach(key=>keys.add(key));remote.forEach(key=>keys.add(key));
  }
  const allKeys=[...keys],rows=await getMany(redis,allKeys),items:any[]=[];
  rows.forEach((record,index)=>{
    const key=allKeys[index],credential=key.startsWith(`auth:nsu:${name}:`);
    if(!record || (record.su_name&&normalize(record.su_name)!==name))return;
    if(!credential&&normalize(record.su_name)!==name)return;
    const id=key.slice(credential?`auth:nsu:${name}:`.length:'ot_access:'.length);
    const kind=credential?(record.access_type==='remote'?'remote':'local'):(record.permanent===true?'remote':'otl');
    items.push({id:(credential?'credentials:':'access:')+id,revision:recordRevision(record),indexed:indexed.has(key),
      name:credential?(record.display_name||record.nsu_id||id):(record.username||'NSU remoto'),
      kind,enabled:credential?(record.enabled===true||record.enabled===1||record.enabled==='1'):record.revoked!==true,
      email:credential?'':String(record.client_email||''),
      created_at:nullable(record.created_at),last_login:nullable(record.last_login||record.first_login_at),
      write_authorized_until:credential?nullable(record.write_authorized_until):null,
      expires_at:credential?null:nullable(record.expires_at),invite_expires_at:credential?null:nullable(record.invite_exp),
      first_login_pending:credential&&record.first_login_pending===true,
      initial_authorization_hours:credential?nullable(record.initial_authorization_hours):null,
      duration_hours:credential?null:nullable(record.ttl_h)});
  });
  items.sort((a,b)=>a.kind.localeCompare(b.kind)||String(a.name).localeCompare(String(b.name),'it'));
  return {items,counts:{local:items.filter(i=>i.kind==='local').length,remote:items.filter(i=>i.kind==='remote').length,otl:items.filter(i=>i.kind==='otl').length}};
}

/** Rimuove un singolo account/accesso dal server e dal suo indice, mai archivi locali.
 * ADMIN: SU sospeso, revisione scheda e revisione della riga confermata.
 * SU: solo proprie utenze, su_name ricavato dal JWT verificato dal dispatcher.
 */
export async function removeNsuRecord(redis:Redis,name:string,target:string,options:{suRevision?:string;nsuRevision?:string;suspended?:boolean;authVersion?:string}={}) {
  const credential=target.startsWith('credentials:'),remote=target.startsWith('access:');
  const id=target.slice(credential?'credentials:'.length:'access:'.length);
  if((!credential&&!remote)||!id||id.length>200||/[\u0000-\u001f]/.test(id))throw new InputError('Identificativo utenza non valido.');
  const key=credential?`auth:nsu:${name}:${id}`:`ot_access:${id}`;
  const record=await redis.get<any>(key);
  if(record&&((record.su_name&&normalize(record.su_name)!==name)||(!credential&&normalize(record.su_name)!==name)))throw new InputError('L’utenza appartiene a un altro SU.');
  if(options.nsuRevision&&(!record||recordRevision(record)!==options.nsuRevision))return false;
  const owner=await redis.get<any>(suKey(name));
  if(!owner||(options.suRevision&&revision(owner)!==options.suRevision))return false;
  if(!options.suspended&&owner.auth_version&&owner.auth_version!==options.authVersion)return false;
  const updatedOwner={...owner,admin_revision:crypto.randomUUID(),updated_at:Date.now()};
  const result=await redis.eval<string[],number>(`
    local rawSu=redis.call('GET',KEYS[1]);if not rawSu then return 0 end
    local su=cjson.decode(rawSu)
    if (su.admin_revision or tostring(su.updated_at or 'legacy'))~=ARGV[1] then return 0 end
    local isDisabled=su.enabled==false or su.enabled==0 or su.enabled=='0' or su.suspended==true
    if (ARGV[3]=='1')~=isDisabled then return 0 end
    local function same(a,b)
      if type(a)~=type(b) then return false end
      if type(a)~='table' then return a==b end
      for k,v in pairs(a) do if not same(v,b[k]) then return false end end
      for k,v in pairs(b) do if a[k]==nil then return false end end
      return true
    end
    local raw=redis.call('GET',KEYS[2])
    if ARGV[2]=='' then if raw then return 0 end
    else if not raw or not same(cjson.decode(raw),cjson.decode(ARGV[2])) then return 0 end end
    redis.call('DEL',KEYS[2]);redis.call('SREM',KEYS[3],ARGV[4]);
    redis.call('SET',KEYS[1],ARGV[5]);return 1
  `,[suKey(name),key,credential?`auth:nsu_list:${name}`:`auth:remote_list:${name}`],
    [revision(owner),record?JSON.stringify(record):'',options.suspended?'1':'0',id,JSON.stringify(updatedOwner)]);
  return result===1;
}

function publicSu(record:any,name:string,counts:any) {
  return {su_name:name,display_name:String(record.display_name||''),su_email:String(record.su_email||''),
    su_cell:String(record.su_cell||''),hub_url:String(record.hub_url||''),organization_type:String(record.organization_type||''),
    cei:String(record.cei||''),contract:nullable(record.contract),max_nsu:nullable(record.max_nsu),
    enabled:!disabled(record),created_at:nullable(record.created_at),updated_at:nullable(record.updated_at),
    revision:revision(record),counts,system_use:name==='ghost'?'ct-guest':null};
}

class InputError extends Error {}
function text(value:unknown,label:string,max:number,required=false) {
  if(typeof value!=='string') throw new InputError(`${label}: valore non valido.`);
  const clean=value.trim();
  if((required&&!clean)||clean.length>max||/[\u0000-\u001f]/.test(clean)) throw new InputError(`${label}: valore non valido.`);
  return clean;
}
/** Accetta solo campi amministrativi: credenziali/versioni non sono aggiornabili dal body. */
function fields(body:any) {
  const email=text(body.su_email,'Email',254,true).toLowerCase();
  const cell=text(body.su_cell,'Cellulare',40,true);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError('Email non valida.');
  if(!/^\+?[\d\s-]{8,}$/.test(cell)) throw new InputError('Cellulare non valido.');
  const hub=text(body.hub_url??'','Indirizzo Hub',500);
  if(hub) {try {const url=new URL(hub);if(!['http:','https:'].includes(url.protocol)||url.username||url.password) throw Error();}catch {throw new InputError('Indirizzo Hub non valido: usa http:// o https://.');}}
  const contract=body.contract===null||body.contract===''||body.contract===undefined?null:body.contract;
  if(contract!==null&&!['Free','Family','Fantasy'].includes(contract)) throw new InputError('Contratto non valido.');
  const max=body.max_nsu===null||body.max_nsu===''||body.max_nsu===undefined?null:body.max_nsu;
  if(max!==null&&(!Number.isInteger(max)||max<1||max>1000)) throw new InputError('Massimo NSU: inserisci un intero da 1 a 1000, oppure lascia vuoto.');
  return {su_email:email,su_cell:cell,hub_url:hub,display_name:text(body.display_name??'','Nome visualizzato',100),
    organization_type:text(body.organization_type??'','Organizzazione',100),cei:text(body.cei??'','CEI',80),contract,max_nsu:max};
}
export function newSuPassword(password:unknown) {
  if(typeof password!=='string'||password.length<4||password.length>128||password!==password.trim()) throw new InputError('Password: da 4 a 128 caratteri, senza spazi iniziali o finali.');
  const salt=crypto.randomBytes(16),hash=crypto.pbkdf2Sync(password,salt,120000,32,'sha256');
  return {scheme:'pbkdf2_sha256',iterations:120000,salt_hex:salt.toString('hex'),hash_hex:hash.toString('hex'),keylen:32,digest:'sha256'};
}

/** Compare-and-set: una scheda vecchia non sovrascrive una modifica concorrente. */
async function replace(redis:Redis,name:string,expected:string,record:any) {
  return await redis.eval<string[],number>(`
    local raw=redis.call('GET',KEYS[1]); if not raw then return 0 end
    local old=cjson.decode(raw)
    local rev=old.admin_revision or tostring(old.updated_at or 'legacy')
    if rev~=ARGV[1] then return 0 end
    redis.call('SET',KEYS[1],ARGV[2]); return 1
  `,[suKey(name)],[expected,JSON.stringify(record)])===1;
}
const globEscape=(name:string)=>name.replace(/[\\*?\[\]]/g,'\\$&');

/** Il chiamante ha già verificato che il bearer sia ADMIN. */
export default async function adminSuperusers(req:NextApiRequest,res:NextApiResponse,redis:Redis,body:any) {
  res.setHeader('Cache-Control','no-store');
  try {
    const action=body.action;
    if(action==='admin_su_list') {
      const cursor=body.cursor??'0';
      if(typeof cursor!=='string'||!/^\d{1,20}$/.test(cursor)) return res.status(400).json({error:'Cursore non valido.'});
      const [next,keys]=await redis.scan(cursor,{match:'auth:su:*',count:25});
      const records=await getMany(redis,keys);
      const items=await Promise.all(records.map(async(record,index)=>{
        if(!record)return null;
        const name=keys[index].slice('auth:su:'.length);
        const {counts}=await directory(redis,name);
        return publicSu(record,name,counts);
      }));
      return res.status(200).json({success:true,items:items.filter(Boolean),cursor:String(next)});
    }
    const name=normalize(body.su_name);
    if(!name||name.length>100||/[\u0000-\u001f]/.test(name)) return res.status(400).json({error:'Nome SU non valido.'});
    if(action==='admin_su_create') {
      if(!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) return res.status(400).json({error:'Nome SU: usa lettere, numeri, punto, trattino o underscore (massimo 64 caratteri).'});
      const data=fields(body),password=newSuPassword(body.su_password),now=Date.now();
      const record={su_name:name,...data,...password,enabled:true,suspended:false,created_at:now,updated_at:now,admin_revision:crypto.randomUUID(),auth_version:crypto.randomUUID()};
      const created=await redis.eval<string[],number>(`
        if redis.call('EXISTS',KEYS[1])==1 then return 0 end
        redis.call('SET',KEYS[1],ARGV[1]);redis.call('DEL',KEYS[2]);return 1
      `,[suKey(name),deletedKey(name)],[JSON.stringify(record)]);
      if(!created)return res.status(409).json({error:'Questo nome SU è già presente. Apri la scheda per modificarlo.'});
      return res.status(201).json({success:true,item:publicSu(record,name,{local:0,remote:0,otl:0})});
    }
    const current=await redis.get<any>(suKey(name));
    if(!current)return res.status(404).json({error:'SU non trovato. Aggiorna l’elenco.'});
    if(action==='admin_su_get') {
      const data=await directory(redis,name,true);
      return res.status(200).json({success:true,item:publicSu(current,name,data.counts),nsu:data.items});
    }
    if(!['admin_su_update','admin_su_password','admin_su_status','admin_su_delete','admin_su_remove_nsu'].includes(action)) return res.status(400).json({error:'Operazione non riconosciuta.'});
    if(typeof body.revision!=='string'||body.revision!==revision(current)) return res.status(409).json({error:'La scheda è stata modificata. Riaprila prima di salvare.'});
    if(action==='admin_su_remove_nsu') {
      if(!disabled(current))return res.status(409).json({error:'Sospendi il SU prima di rimuovere utenze o accessi da questa scheda.'});
      if(body.confirm_removal!==true||typeof body.nsu_id!=='string'||typeof body.nsu_revision!=='string')return res.status(400).json({error:'Conferma la rimozione dell’utenza selezionata.'});
      if(!await removeNsuRecord(redis,name,body.nsu_id,{suRevision:body.revision,nsuRevision:body.nsu_revision,suspended:true}))return res.status(409).json({error:'L’utenza o la scheda è cambiata. Ricarica prima di rimuoverla.'});
      const record=await redis.get<any>(suKey(name)),data=await directory(redis,name,true);
      return res.status(200).json({success:true,item:publicSu(record,name,data.counts),nsu:data.items});
    }
    if(action==='admin_su_delete') {
      if(name==='ghost')return res.status(409).json({error:'GHOST è collegato all’iscrizione Continua Tu e non può essere eliminato.'});
      if(!disabled(current))return res.status(409).json({error:'Sospendi il SU prima di eliminarlo.'});
      const {items}=await directory(redis,name,true);
      if(items.length)return res.status(409).json({error:`Restano ${items.length} utenze/accessi sul server. Rimuovili singolarmente dall’elenco nella scheda prima di eliminare il SU.`});
      const removed=await redis.eval<string[],number>(`
        local raw=redis.call('GET',KEYS[1]);if not raw then return 0 end
        local su=cjson.decode(raw)
        if (su.admin_revision or tostring(su.updated_at or 'legacy'))~=ARGV[1] then return 0 end
        -- Rimuove soltanto riferimenti a record già inesistenti; mai record attivi.
        for _,id in ipairs(redis.call('SMEMBERS',KEYS[3])) do
          if redis.call('EXISTS',ARGV[2]..id)==0 then redis.call('SREM',KEYS[3],id) end
        end
        for _,id in ipairs(redis.call('SMEMBERS',KEYS[4])) do
          if redis.call('EXISTS','ot_access:'..id)==0 then redis.call('SREM',KEYS[4],id) end
        end
        if redis.call('SCARD',KEYS[3])>0 or redis.call('SCARD',KEYS[4])>0 then return 0 end
        redis.call('SET',KEYS[2],'true');redis.call('DEL',KEYS[1],KEYS[3],KEYS[4]);return 1
      `,[suKey(name),deletedKey(name),`auth:nsu_list:${name}`,`auth:remote_list:${name}`],[body.revision,`auth:nsu:${name}:`]);
      if(!removed)return res.status(409).json({error:'Dati cambiati o collegamenti presenti. Aggiorna la scheda.'});
      return res.status(200).json({success:true});
    }
    const change=action==='admin_su_update'?fields(body):action==='admin_su_password'
      ?{...newSuPassword(body.su_password),auth_version:crypto.randomUUID()}
      :typeof body.enabled==='boolean'?{enabled:body.enabled,suspended:!body.enabled,auth_version:crypto.randomUUID()}:null;
    if(!change)return res.status(400).json({error:'Stato non valido.'});
    const record={...current,...change,updated_at:Date.now(),admin_revision:crypto.randomUUID()};
    if(!await replace(redis,name,body.revision,record))return res.status(409).json({error:'La scheda è cambiata durante il salvataggio. Riaprila.'});
    const data=await directory(redis,name,true);
    return res.status(200).json({success:true,item:publicSu(record,name,data.counts)});
  } catch(error) {
    return res.status(error instanceof InputError?400:503).json({error:error instanceof InputError?error.message:'Gestione SU temporaneamente non disponibile. Riprova.'});
  }
}
