/** AI/lib/trialBrowsers.ts — due browser per Prova, condivisi da link e PIN.
 * Una sola operazione Redis decide posto e prima attivazione, anche in parallelo.
 * Nessun heartbeat: un posto si libera con «Esci dalla prova» o alla scadenza.
 * Memorizza soltanto hash di identificatori casuali, mai impronte del dispositivo.
 */
import crypto from 'node:crypto';
import type {Redis} from '@upstash/redis';

export const validTrialBrowserId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export async function manageTrialBrowser(redis:Redis,input:{accessId:string;username:string;suName:string;browserId:string;release:boolean;open:boolean;now:number;ttlHours:number;inviteExp:number}){
 const hash=crypto.createHash('sha256').update(input.browserId).digest('hex');
 const result=await redis.eval<string[],[number,string|Record<string,unknown>,number,number]>(`
  -- TRIAL_TWO_BROWSERS: lettura, capienza e attivazione sono atomiche.
  local raw=redis.call('GET',KEYS[1]);if not raw then return {401,'',0,0} end
  local r=cjson.decode(raw)
  if r.revoked==true then return {403,'',0,0} end
  if r.source~='free-trial' or r.permanent==true or r.username~=ARGV[1] or r.su_name~=ARGV[2] then return {401,'',0,0} end
  local browsers=r.trial_browser_hashes or {}
  local slot=0
  for i,h in ipairs(browsers) do if h==ARGV[3] then slot=i end end
  if ARGV[4]=='release' then
   if slot>0 then table.remove(browsers,slot);r.trial_browser_hashes=browsers;r.updated_at=tonumber(ARGV[5]);redis.call('SET',KEYS[1],cjson.encode(r)) end
   return {200,'',0,#browsers}
  end
  local active=type(r.first_login_at)=='string' and type(r.expires_at)=='string'
  if active then
   -- Le scadenze emesse dal claim sono sempre ISO UTC canoniche.
   if not string.match(r.expires_at,'^%d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%d%.%d%d%dZ$') or r.expires_at<=ARGV[6] then return {410,'',0,0} end
  elseif tonumber(ARGV[8])==0 or tonumber(ARGV[5])>tonumber(ARGV[8]) then return {410,'',0,0} end
  if slot==0 then
   if #browsers>=2 then return {409,'',0,#browsers} end
   -- Una riconvalida rimasta in volo dopo «Esci» non rioccupa il posto.
   if ARGV[9]~='1' then return {428,'',0,#browsers} end
   table.insert(browsers,ARGV[3]);slot=#browsers
  end
  if not active then r.first_login_at=ARGV[6];r.expires_at=ARGV[7];r.activated_at=tonumber(ARGV[5]) end
  r.trial_browser_hashes=browsers;r.updated_at=tonumber(ARGV[5])
  local encoded=cjson.encode(r);redis.call('SET',KEYS[1],encoded)
  return {200,encoded,slot,#browsers}
 `,['ot_access:'+input.accessId],[input.username,input.suName,hash,input.release?'release':'claim',String(input.now),new Date(input.now).toISOString(),new Date(input.now+input.ttlHours*3600000).toISOString(),String(input.inviteExp),input.open?'1':'0']);
 // Upstash deserializza automaticamente anche i JSON contenuti negli array EVAL.
 // Con opzioni/client differenti può invece arrivare ancora la stringa originale.
 const record=typeof result[1]==='string'?(result[1]?JSON.parse(result[1]):null):result[1];
 return {status:Number(result[0]),record,slot:Number(result[2]),count:Number(result[3])};
}
