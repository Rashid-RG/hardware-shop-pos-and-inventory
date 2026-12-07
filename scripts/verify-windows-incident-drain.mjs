// Read-only recognition of a retained protected shutdown. No restart authority.
import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false};
export async function verifyRetainedIncidentDrain({readIncident,native}){
 const first=await readIncident();
 if(first?.state!=='reconciliation-required'||!Number.isSafeInteger(first.pid)||first.pid<1||!/^[a-f0-9]{64}$/.test(first.incidentDigest??''))throw Error('Retained incident unavailable.');
 const binding={incidentDigest:first.incidentDigest,pid:first.pid};
 return native.withMutex(async()=>{
  if(await native.assertMutex()!==true||await native.assertIncidentStopped(binding)!==true)throw Error('Protected shutdown not verified.');
  const current=await readIncident();
  if(current?.state!==first.state||current.pid!==first.pid||current.incidentDigest!==first.incidentDigest||await native.assertMutex()!==true||await native.assertIncidentStopped(binding)!==true)throw Error('Protected shutdown evidence changed.');
  return {schema:1,state:'retained-drain-verified',...binding,...blocked};
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  if(process.platform!=='win32'||process.argv.length!==2)throw Error('Registered Windows recovery required.');
  const loc=installedStartupLocations(),project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
  const result=await verifyRetainedIncidentDrain({readIncident:()=>inspectWriterLoss(loc.runtime),native:createWindowsNativeHost({loc,toolProject:project})});
  console.log(JSON.stringify(result));
 }catch{console.log(JSON.stringify({schema:1,state:'retained-drain-unverified',...blocked}));process.exitCode=1;}
}
