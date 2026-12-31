// Diagnostic evidence only. A missing intent or a known transaction outcome
// does not prove an HTTP operation, inventory update or full session settled.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const xid=s=>typeof s==='string'&&/^[1-9][0-9]{0,19}$/.test(s)&&BigInt(s)<=18446744073709551615n;
const pipeOk=s=>typeof s==='string'&&/^ars-pos-[a-f0-9]{32}$/.test(s);
const validIdentity=i=>i&&pipeOk(i.pipe)&&Number.isSafeInteger(i.pid)&&i.pid>0&&hex(i.databaseBindingDigest)&&i.database?.database==='hardware_pos_ars'&&typeof i.database.systemIdentifier==='string'&&/^\d{1,20}$/.test(i.database.systemIdentifier)&&typeof i.database.databaseOid==='string'&&/^\d{1,10}$/.test(i.database.databaseOid);
function plainControl(control){
 if(!path.isAbsolute(control)||!same(fs.realpathSync(control),control)||!fs.lstatSync(control).isDirectory())throw Error('Invalid commit evidence directory.');
}
function name(pipe,id){return 'commit-intent-'+pipe.slice(8)+'-'+id+'.json';}
export function createDesktopCommitEvidence({control,identity,checkoutDigest=()=>undefined,currentCommand=()=>undefined,verifyCheckout=undefined}){
 plainControl(control);
 if(!validIdentity(identity))throw Error('Registered desktop commit evidence identity required.');
 const binding=Object.freeze({pipe:identity.pipe,pid:identity.pid,databaseBindingDigest:identity.databaseBindingDigest,database:Object.freeze({...identity.database})});
 return Object.freeze({
  async prepare(query){
   if(typeof query!=='function')throw Error('Bound transaction query required.');
   // Avoid assigning a new transaction ID to read-only work.
   const q=await query('SELECT pg_current_xact_id_if_assigned()::text AS xid');
   if(q.rows?.length!==1||!Object.hasOwn(q.rows[0],'xid'))throw Error('Transaction ID observation failed.');
   const value=q.rows[0].xid;
   if(value===null)return undefined;
   if(!xid(value))throw Error('Invalid PostgreSQL transaction ID.');
   plainControl(control);
   const id=randomBytes(16).toString('hex'),file=path.join(control,name(binding.pipe,id));
   const checkout=checkoutDigest();
   const command=currentCommand();
   if(checkout&&command)throw Error('Two operation identities.');
   const operation=await command?.prepare(query,value);
   if(operation!==undefined&&!hex(operation))throw Error('Invalid operation checkpoint digest.');
   if(checkout!==undefined&&!hex(checkout))throw Error('Invalid checkout checkpoint digest.');
   const raw=Buffer.from(JSON.stringify({schema:1,kind:'windows-desktop-commit-intent',id,...binding,...(checkout?{checkout}:{}),...(operation?{operation}:{}),xid:value,startupAllowed:false})+'\n');
   const fd=fs.openSync(file,'wx',0o600);
   try{if(fs.writeSync(fd,raw,0,raw.length,0)!==raw.length)throw Error('Incomplete commit intent.');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   const retained=readDesktopEvidence(file,8192);
   if(!retained.raw.equals(raw))throw Error('Commit evidence changed.');
   let acknowledged=false;
   const acknowledge=()=>{
    if(acknowledged)throw Error('Commit intent already acknowledged.');
    plainControl(control);
    if(readDesktopEvidence(file,8192).digest!==retained.digest)throw Error('Commit intent changed.');
    // Only a verified COMMIT or its independently verified receipt invokes this.
    // A failure or lost acknowledgement retains the original intent.
    fs.unlinkSync(file);acknowledged=true;
    if(operation)command.acknowledged(value);
   };
   if(operation||(checkout&&verifyCheckout))acknowledge.verifyLostCommit=async()=>{
    if(acknowledged||readDesktopEvidence(file,8192).digest!==retained.digest)return false;
    if(checkout)return (await verifyCheckout(value,checkout))===true;
    const status=await command.verifyLostCommit(value,operation);
    if(status==='aborted'){
     plainControl(control);
     if(acknowledged||readDesktopEvidence(file,8192).digest!==retained.digest)return false;
     command.aborted(value);
     fs.unlinkSync(file);acknowledged=true;
    }
    return status;
   };
   return acknowledge;
  }
 });
}
// Caller must hold the actual maintenance/transaction exclusion and supply
// the bound database identity. Unknown or aged-out transaction IDs stay unknown.
export async function observeDesktopCommitIntent({control,file,identity,client,assertProtected}){
 plainControl(control);
 if(!validIdentity(identity)||typeof assertProtected!=='function'||path.dirname(file)!==control)throw Error('Protected commit observation required.');
 const retained=readDesktopEvidence(file,8192),r=parseDesktopEvidence(retained);
 if(r.schema!==1||r.kind!=='windows-desktop-commit-intent'||r.startupAllowed!==false||!pipeOk(r.pipe)||r.pipe!==identity.pipe||r.pid!==identity.pid||r.databaseBindingDigest!==identity.databaseBindingDigest||r.database?.database!==identity.database.database||r.database?.systemIdentifier!==identity.database.systemIdentifier||r.database?.databaseOid!==identity.database.databaseOid||!(/^[a-f0-9]{32}$/).test(r.id)||path.basename(file)!==name(r.pipe,r.id)||!xid(r.xid))throw Error('Commit intent binding mismatch.');
 if(await assertProtected()!==true)throw Error('Commit observation protection unavailable.');
 await verifyDesktopSessionDatabase(client,identity);
 const q=await client.query('SELECT pg_xact_status($1::xid8) AS status',[r.xid]);
 if(q.rows?.length!==1||!['committed','aborted','in progress',null].includes(q.rows[0]?.status))throw Error('Transaction outcome observation failed.');
 if(await assertProtected()!==true||readDesktopEvidence(file,8192).digest!==retained.digest)throw Error('Commit observation protection changed.');
 return Object.freeze({schema:1,kind:'windows-desktop-commit-observation',intentDigest:retained.digest,status:q.rows[0].status??'unknown',startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
}
