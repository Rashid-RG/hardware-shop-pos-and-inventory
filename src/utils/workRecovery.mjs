import {openDurableWorkRecords} from './durableWorkRecords.mjs';
// Device-local encrypted working copies. No posting or replay authority.
// One independent slot per editor instance, never a shared last-writer-wins record.
const prefix='ars-work-1:',ttl=7*86400000;
const bytes=new TextEncoder();
const encode=data=>{let out='';for(let i=0;i<data.length;i+=8192)out+=String.fromCharCode(...data.subarray(i,i+8192));return btoa(out);};
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export function workSnapshot(fields){
 const raw=JSON.stringify(fields,(k,v)=>{
  if(/password|secret|token|privatekey|otp|authorization|credential|requestbody|requestid|signature|imageurl|^image$|^file$|^pin$|^cvv$/i.test(k))return undefined;
  if(typeof v==='string'&&/^data:/i.test(v))return undefined;
  return v;
 });
 if(!raw||bytes.encode(raw).length>262144)throw Error('Working copy too large');
 return raw;
}
export async function openVault(secret,storage,resume=false){
 if(!/^[a-f0-9]{64}$/.test(secret))throw Error('Draft identity unavailable');
 const raw=Uint8Array.from(secret.match(/../g),h=>parseInt(h,16));
 const id=(resume?'ars-resume-1:':prefix)+encode(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)))+':';
 const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
 const params=(name,iv)=>({name:'AES-GCM',iv,additionalData:bytes.encode(name)});
 // Real browser profiles need a durable commit, not a synchronous readback.
 // In-memory Storage adapters remain synchronous for isolated unit tests.
 const durable=typeof window!=='undefined'&&typeof Storage!=='undefined'&&storage instanceof Storage&&storage===window.localStorage
  ?await openDurableWorkRecords(storage,id):null;
 const versions=new Map();
 return {
  async put(slot,title,fields){
   const name=id+slot,version=(versions.get(slot)||0)+1;
   versions.set(slot,version);
   const iv=crypto.getRandomValues(new Uint8Array(12));
   const body=bytes.encode(JSON.stringify({title,at:Date.now(),fields:JSON.parse(workSnapshot(fields))}));
   const cipher=await crypto.subtle.encrypt(params(name,iv),key,body);
   if(versions.get(slot)!==version)return false;
   const record=JSON.stringify([encode(iv),encode(new Uint8Array(cipher))]);
   if(durable)await durable.put(name,record);
   else{
    storage.setItem(name,record);
    if(storage.getItem(name)!==record)throw Error('Draft storage not verified');
   }
   return versions.get(slot)===version;
  },
  remove(slot){
   versions.set(slot,(versions.get(slot)||0)+1);
   if(durable)return durable.remove(id+slot);
   storage.removeItem(id+slot);
  },
  async list(allowPartial=false){
   const entries=[],records=durable?await durable.list():[];
   if(!durable)for(let i=0;i<storage.length;i++){
    const name=storage.key(i);if(name?.startsWith(id))records.push([name,storage.getItem(name)]);
   }
   for(const [name,record] of records){
    if(!record)continue;
    try{
    const [iv,data]=JSON.parse(record);
    const decoded=await crypto.subtle.decrypt(params(name,decode(iv)),key,decode(data));
    const item=JSON.parse(new TextDecoder().decode(decoded));
    if(Date.now()-item.at>ttl){
     if(durable)await durable.remove(name,record);
     else if(storage.getItem(name)===record)storage.removeItem(name);
     continue;
    }
    entries.push({...item,slot:name.slice(id.length)});
    }catch(error){
     if(!allowPartial)throw error;
     entries.push({slot:name.slice(id.length),title:'Unreadable recovery copy — original retained',at:0,fields:{}});
    }
   }
   return entries.sort((a,b)=>b.at-a.at);
  }
 };
}

