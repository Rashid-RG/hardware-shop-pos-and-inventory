import {validateAccountCredential} from './windows-account-credentials.mjs';

// Only the dedicated Windows TEST profile calls this wrapper. A receipt changes
// the local expiry hint only. Every protected operation still verifies the live
// device, its owner revision, and any revocation with the service.
export function effectiveDevice(record,receipts){
 const device=validateAccountCredential('device-'+record.id,record);
 const applicable=receipts.filter(r=>r.deviceId===device.id&&r.ownerId===device.ownerId&&r.email===device.email&&r.origin===device.origin);
 let expiresAt=device.expiresAt;
 for(const entry of applicable.sort((a,b)=>a.previousExpiry-b.previousExpiry)){
  const r=validateAccountCredential('lease-'+entry.id,entry);
  if(r.previousExpiry!==expiresAt||r.expiresAt>device.expiresAt+150*86400)throw Error('Device expiry chain requires review.');
  expiresAt=r.expiresAt;
 }
 return Object.freeze({...device,expiresAt});
}
export function withDeviceReceipts(store){
 let receipts;
 const list=()=>receipts??=store.listLeases();
 return Object.freeze({...store,
  async listDevices(){
   const devices=await store.listDevices();
   if(!devices.length)return [];
   const all=await list();
   return devices.map(d=>effectiveDevice(d,all));
  },
  async read(key){
   const record=await store.read(key);
   return key.startsWith('device-')?effectiveDevice(record,await list()):record;
  },
  async write(key,record){
   const result=await store.write(key,record);
   if(key.startsWith('lease-'))receipts=undefined;
   return result;
  }
 });
}

export async function maintainDevice({store,broker,owner,origin,stillCurrent,now=Math.floor(Date.now()/1000)}){
 if(!await stillCurrent())throw Error('Owner session unavailable.');
 const devices=(await store.listDevices()).filter(d=>d.origin===origin&&d.email===owner.email.toLowerCase()&&d.expiresAt>now);
 if(devices.length!==1)return {renewed:false,connected:false};
 // Reading a local expiry is not evidence of a live connection. Probe the
 // verified service even when renewal is months or weeks away.
 if(devices[0].expiresAt>now+7*86400){
  if(!await stillCurrent())throw Error('Owner session changed.');
  const d=devices[0];
  const current=await broker.inspectDevice({deviceId:d.id,expectedEmail:owner.email});
  if(!await stillCurrent()||current.deviceId!==d.id||current.ownerId!==d.ownerId||
   current.email!==d.email||current.expiresAt!==d.expiresAt||d.expiresAt<=Math.floor(Date.now()/1000))
   throw Error('Connection unconfirmed.');
  return {renewed:false,connected:true};
 }
 if(!await stillCurrent())throw Error('Owner session changed.');
 const result=await broker.renewDevice({deviceId:devices[0].id,expectedEmail:owner.email});
 if(!await stillCurrent())throw Error('Owner session changed.');
 return {renewed:true,connected:true,expiresAt:result.expiresAt};
}
