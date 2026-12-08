// Installed protected readiness authorization. Not a business-traffic grant.
// The desktop controller must independently verify the signed release/build,
// final stopped backup, platform mutex and actual database before writing.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
import {assertInstalledSelection} from './installed-release-selection.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const digest=b=>createHash('sha256').update(b).digest('hex');
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function plain(p,directory){
 if(!path.isAbsolute(p)||!samePath(fs.realpathSync(p),p))throw Error('Invalid installed startup evidence path.');
 const st=fs.lstatSync(p);if(directory?!st.isDirectory():!st.isFile())throw Error('Invalid installed startup evidence type.');
 return st;
}
function snapshot(p,limit=65536){
 const first=plain(p,false);
 if(first.size<1||first.size>limit)throw Error('Invalid installed startup evidence size.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  const before=fs.fstatSync(fd);if(!stable(before,first))throw Error('Installed startup evidence replaced.');
  const raw=fs.readFileSync(fd);
  if(raw.length!==before.size||!stable(before,fs.fstatSync(fd))||!stable(before,plain(p,false)))throw Error('Installed startup evidence changed.');
  return {raw,digest:digest(raw)};
 }finally{fs.closeSync(fd);}
}
function present(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function parsed(s){return JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function writeNew(p,record){const fd=fs.openSync(p,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}syncDir(path.dirname(p));}
export function installedStartupLocations(platform=process.platform,environment=process.env,home=os.homedir()){
 if(!['win32','linux'].includes(platform))throw Error('Unsupported installed startup platform.');
 const state=platform==='win32'?path.join(environment.LOCALAPPDATA||'','RS Nextward','ARS Distributor'):path.join(home,'.local','share','ars-hardware');
 if(!path.isAbsolute(state))throw Error('Installed state unavailable.');
 const control=platform==='win32'?path.join(state,'desktop-control'):state;
 return {state,control,runtime:path.join(state,'runtime'),platform};
}
const holdKeys=['id','previous','candidate'];
function validHold(h){return h?.schema===1&&h.kind==='installed-update-pending'&&idOk(h.id)&&hex(h.previous)&&hex(h.candidate)&&h.previous!==h.candidate&&h.activationAllowed===false;}
function compare(a,b,keys){return keys.every(k=>a[k]===b[k]);}
const blocked=['activation.json','handoff-pending.json','cloud-recovery-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-previous.json','runtime-failed-candidate.json','switch-journal.json','runtime-migration-interrupted.json'];
export function observeInstalledStartupInventory(loc){
 plain(loc.state,true);plain(loc.control,true);plain(loc.runtime,true);
 for(const name of blocked)if(present(path.join(loc.control,name)))throw Error('Unrelated recovery evidence blocks protected startup.');
 if(fs.readdirSync(loc.control).some(n=>/^(runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure|commit-intent-)/i.test(n)))throw Error('Unrelated recovery evidence blocks protected startup.');
 if(['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json', '.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json'].some(n=>present(path.join(loc.runtime,n))))throw Error('Writer reconciliation required.');
 // Existing platform shutdown markers must be present and retained; no
 // permission to skip a legacy recovery incident is implied.
 const names=loc.platform==='win32'?['maintenance.json','maintenance-shutdown.json']:['maintenance-hold.json'];
 const maintenance=Object.fromEntries(names.map(n=>[n,snapshot(path.join(loc.control,n)).digest]));
 const hold=snapshot(path.join(loc.control,'installed-update-pending.json')),h=parsed(hold);
 if(!validHold(h))throw Error('Invalid installed update hold.');
 const db=snapshot(path.join(loc.control,'database-binding.json')),b=parsed(db);
 if(b?.schema!==1||b.activationAllowed!==false||b.database!=='hardware_pos_ars'||!/^\d{1,20}$/.test(b.systemIdentifier)||!/^\d{1,10}$/.test(b.databaseOid)||String(b.port)!==(loc.platform==='win32'?'5433':'5434')||b.volume!==(loc.platform==='win32'?'ars-windows-pilot_pilot_pgdata':'ars-mint_data'))throw Error('Registered installed database binding required.');
 const config=snapshot(path.join(loc.runtime,'.env.local'));
 return {hold:h,holdDigest:hold.digest,maintenance,databaseBindingDigest:db.digest,runtimeConfigDigest:config.digest,database:{database:b.database,databaseOid:b.databaseOid,systemIdentifier:b.systemIdentifier}};
}
export function prepareInstalledStartupHold(loc,intent,confirmation){
 if(confirmation!=='INSTALL VERIFIED UPDATE'||!idOk(intent?.id)||!hex(intent.previous)||!hex(intent.candidate)||intent.previous===intent.candidate)throw Error('Explicit bound installed update required.');
 plain(loc.control,true);
 const hold={schema:1,kind:'installed-update-pending',...Object.fromEntries(holdKeys.map(k=>[k,intent[k]])),activationAllowed:false};
 writeNew(path.join(loc.control,'installed-update-pending.json'),hold);
 return Object.freeze(hold);
}
function archive(loc,id){
 if(!idOk(id))throw Error('Invalid update identity.');
 const folder=path.join(loc.state,'installed-update-recovery',id);
 plain(folder,true);return folder;
}
function attemptFile(folder,attempt,revision){
 if(!['candidate','previous'].includes(attempt)||!hex(revision))throw Error('Exact startup attempt revision required.');
 return path.join(folder,'protected-'+attempt+'-'+revision+'.json');
}
function validateAttempt(a,loc,observed){
 if(a?.schema!==1||a.kind!=='installed-protected-startup'||a.activationAllowed!==false||!compare(a,observed.hold,holdKeys)||!hex(a.backup)||!hex(a.revision)||!hex(a.serverDigest)||!hex(a.releaseDigest)||!['candidate','previous'].includes(a.attempt)||a.releaseDigest!==a[a.attempt]||typeof a.version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(a.version)||!Number.isSafeInteger(a.owner?.pid)||a.owner.pid<1||typeof a.owner.started!=='string'||!a.owner.started||a.owner.started.length>128||!a.database||!compare(a.database,observed.database,['database','databaseOid','systemIdentifier'])||a.holdDigest!==observed.holdDigest||a.databaseBindingDigest!==observed.databaseBindingDigest||a.runtimeConfigDigest!==observed.runtimeConfigDigest||JSON.stringify(a.maintenance)!==JSON.stringify(observed.maintenance))throw Error('Installed startup authorization binding mismatch.');
 plain(a.project,true);
 if(!samePath(path.resolve(a.runtime),loc.runtime)||!samePath(a.runtime,loc.runtime))throw Error('Unexpected permanent runtime.');
 const staged=path.join(loc.state,loc.platform==='win32'?'prepared-releases':'staged-releases',a.version);
 if(a.attempt==='candidate'&&!samePath(a.project,staged))throw Error('Candidate is outside managed release storage.');
 if(loc.platform==='linux'&&!samePath(fs.realpathSync(path.join(loc.state,'project')),a.project))throw Error('Selected Mint release mismatch.');
 return a;
}
export async function recordInstalledStartupAttempt(loc,{scope,journal,project,version,serverDigest,releaseDigest,attempt,verifyRelease}){
 if(!scope?.owner||typeof scope.assertActive!=='function'||typeof verifyRelease!=='function'||!['candidate','previous'].includes(attempt))throw Error('Protected installed startup scope required.');
 const check=async()=>{if(await scope.assertActive()!==true||scope.signal?.aborted)throw Error('Installed startup protection lost.');};
 await check();const observed=observeInstalledStartupInventory(loc);
 const folder=archive(loc,observed.hold.id);
 const store=await openInstalledUpdateJournal(path.join(folder,'journal'),async()=>{await check();return true;});
 const actual=await store.readJournal();
 const wanted=attempt==='candidate'?'candidate-selected':'previous-selected';
 if(actual.phase!==wanted||actual.revision!==journal?.revision||!compare(actual,observed.hold,holdKeys)||actual[attempt]!==releaseDigest)throw Error('Selected release journal mismatch.');
 if(await verifyRelease({project,version,digest:releaseDigest,serverDigest})!==true)throw Error('Unverified installed release.');
 const record={schema:1,kind:'installed-protected-startup',...Object.fromEntries(holdKeys.map(k=>[k,actual[k]])),backup:actual.backup,revision:actual.revision,attempt,releaseDigest,serverDigest,project,version,runtime:loc.runtime,owner:{pid:scope.owner.pid,started:scope.owner.started},database:observed.database,holdDigest:observed.holdDigest,maintenance:observed.maintenance,databaseBindingDigest:observed.databaseBindingDigest,runtimeConfigDigest:observed.runtimeConfigDigest,activationAllowed:false};
 validateAttempt(record,loc,observeInstalledStartupInventory(loc));await assertInstalledSelection(loc,{project,version,digest:releaseDigest,serverDigest});await check();
 // Each selected journal revision gets its own immutable authorization.
 // A repeated attempt at the SAME revision is deliberately rejected.
 writeNew(attemptFile(folder,attempt,actual.revision),record);
 await check();return Object.freeze(record);
}
// The child loads this once, then checks that the exact evidence remains
// unchanged throughout its readiness-only lifetime.
export function captureInstalledStartupEvidence(loc,{id,attempt,revision,project,runtime,version,serverDigest}){
 if(!['candidate','previous'].includes(attempt)||!idOk(id))throw Error('Invalid installed startup request.');
 const file=attemptFile(archive(loc,id),attempt,revision);
 const raw=snapshot(file),record=validateAttempt(parsed(raw),loc,observeInstalledStartupInventory(loc));
 if(record.id!==id||record.attempt!==attempt||record.revision!==revision||!samePath(record.project,project)||!samePath(record.runtime,runtime)||record.version!==version||record.serverDigest!==serverDigest)throw Error('Installed startup executable or context mismatch.');
 const assertCurrent=()=>{
  if(snapshot(file).digest!==raw.digest)throw Error('Installed startup authorization changed.');
  validateAttempt(record,loc,observeInstalledStartupInventory(loc));return true;
 };
 assertCurrent();
 async function verifySelectedJournal(assertProtected){
  assertCurrent();
  await assertInstalledSelection(loc,{project:record.project,version:record.version,digest:record.releaseDigest,serverDigest:record.serverDigest});
  const store=await openInstalledUpdateJournal(path.join(archive(loc,id),'journal'),assertProtected);
  const actual=await store.readJournal();
  if(actual.phase!==(attempt==='candidate'?'candidate-selected':'previous-selected')||actual.revision!==record.revision||!compare(actual,record,[...holdKeys,'backup']))throw Error('Installed startup journal changed before authentication.');
  assertCurrent();return true;
 }
 return Object.freeze({record:Object.freeze(record),assertCurrent,verifySelectedJournal});
}
