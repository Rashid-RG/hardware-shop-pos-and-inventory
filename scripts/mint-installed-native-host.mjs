// Linux Mint OS-specific portion of the installed coordinator host.
// The Python owner passes real flock descriptors; no fake mutex callbacks.
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {readFile,lstat,realpath} from 'node:fs/promises';
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function createMintNativeHost({loc,toolProject,fds}={}){
 if(process.platform!=='linux'||loc?.platform!=='linux'||!Array.isArray(fds)||fds.length!==2||new Set(fds).size!==2||fds.some(fd=>!Number.isSafeInteger(fd)||fd<3)||typeof toolProject!=='string')throw Error('Inherited Mint native locks required.');
 let entered=false;
 const verifyLocks=async()=>{
  if(await realpath(toolProject)!==toolProject)throw Error('Native tool release changed.');
  for(const [i,name] of ['maintenance.lock','update.lock'].entries()){
   const file=join(loc.state,name),fd=fds[i];
   const target=await lstat(file,{bigint:true});
   const info=await readFile('/proc/self/fdinfo/'+fd,'utf8');
   if(!target.isFile()||target.uid!==BigInt(process.getuid())||await realpath('/proc/self/fd/'+fd)!==file||!info.split('\n').some(line=>{const fields=line.trim().split(/\s+/);return fields.length===9&&fields[0]==='lock:'&&fields.slice(2,5).join(' ')==='FLOCK ADVISORY WRITE'&&fields[6].split(':').at(-1)===String(target.ino)&&fields[7]==='0'&&fields[8]==='EOF';}))throw Error('Inherited native update lock unavailable.');
  }
  return true;
 };
 const run=async(args,timeoutMs=240000)=>{
  await verifyLocks();
  const result=await new Promise((resolve,reject)=>{
   const child=spawn('/usr/bin/python3',['-E','-s','-B',join(toolProject,'scripts/mint/installed-update-native.py'),...args],{cwd:toolProject,env:{...process.env,ARS_MINT_LOCK_FDS:'3,4'},stdio:['ignore','pipe','pipe',...fds]});
   let chunks=[],bytes=0,failed=false;
   const timer=setTimeout(()=>{failed=true;child.kill('SIGTERM');},timeoutMs);
   child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){failed=true;child.kill('SIGTERM');}else chunks.push(chunk);});
   child.stderr.resume();
   child.once('error',error=>{clearTimeout(timer);reject(error);});
   child.once('close',(code,signal)=>{clearTimeout(timer);if(failed||code!==0||signal){reject(Error('Mint native lifecycle operation failed. Maintenance evidence retained.'));return;}try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(Error('Invalid native lifecycle response.'));}});
  });
  await verifyLocks();return result;
 };
 return Object.freeze({
  async withMutex(work){if(entered||typeof work!=='function')throw Error('Native mutex scope already used.');await verifyLocks();entered=true;try{return await work();}finally{entered=false;}},
  async assertMutex(){return entered&&await verifyLocks();},
  async assertNativeService(){return (await run(['assert-service'])).verified===true;},
  async observeNativeDatabase(){return run(['database-identity'],60000);},
  async reviewNativeRelease(project,version,role){return run(['release-review','--project',project,'--version',version,'--role',role],300000);},
  async ensureMaintenanceShutdown({intent,previous,recover}){
   if(!entered||!idOk(intent?.id)||!hex(intent.previous)||!hex(intent.candidate)||previous?.digest!==intent.previous)throw Error('Bound native shutdown required.');
   return (await run(['shutdown','--id',intent.id,'--previous',intent.previous,'--candidate',intent.candidate,'--project',previous.project,...(recover?['--recover']:[])])).stopped===true;
  },
  async assertRecoveryStopped(authorization){
   if(!entered||authorization?.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest))throw Error('Bound stopped recovery required.');
   const r=await run(['assert-recovery-stopped','--incident-digest',authorization.incidentDigest,'--authorization-digest',authorization.authorizationDigest],30000);
   return r.stopped===true&&r.incidentDigest===authorization.incidentDigest&&r.authorizationDigest===authorization.authorizationDigest;
  },
  async assertStopped(){return (await run(['assert-stopped'],30000)).stopped===true;},
  async assertIncidentStopped(incident){
   if(!entered||!hex(incident?.incidentDigest)||!Number.isSafeInteger(incident.pid)||incident.pid<1)throw Error('Bound incident required.');
   const r=await run(['assert-incident-stopped','--incident-digest',incident.incidentDigest,'--incident-pid',String(incident.pid)],30000);
   return r.stopped===true&&r.incidentDigest===incident.incidentDigest&&r.pid===incident.pid&&r.startupAllowed===false&&r.recoveryAllowed===false;
  },
  async observeIncidentReady(authorization){
   const release=authorization?.release;
   if(!entered||authorization.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest))throw Error('Bound incident readiness required.');
   return run(['restart-incident','--incident-digest',authorization.incidentDigest,'--authorization-digest',authorization.authorizationDigest,'--project',release.project,'--version',release.version,'--release-digest',release.digest,'--server-digest',release.serverDigest,'--observe-only'],60000);
  },
  async restartIncidentAndVerify(authorization){
   const release=authorization?.release;
   if(!entered||authorization.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest))throw Error('Bound incident restart required.');
   return run(['restart-incident','--incident-digest',authorization.incidentDigest,'--authorization-digest',authorization.authorizationDigest,'--project',release.project,'--version',release.version,'--release-digest',release.digest,'--server-digest',release.serverDigest],360000);
  },
  async restartAndVerify(release){
   if(!entered||!hex(release?.digest))throw Error('Bound native restart required.');
   const ready=await run(['restart','--project',release.project,'--version',release.version],360000);
   return {...ready,digest:release.digest};
  }
 });
}
