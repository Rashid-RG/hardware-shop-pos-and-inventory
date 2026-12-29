// One existing TEST installation only. The staging pin is a selector,
// never a bearer credential. Do not export the request or device record.
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readWindowsInstalledSelection} from './installed-release-selection.mjs';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {readTimeoutEvidence} from './windows-held-timeout-review.mjs';
import {supportRequestDigest} from './writer-loss-support-approval.mjs';
import {createWindowsAccountCredentialStore} from './windows-account-credentials.mjs';
import {withDeviceReceipts} from './device-maintenance.mjs';

export const staging='https://ars-account-broker-staging.e2145286.workers.dev';
const seconds=()=>Math.floor(Date.now()/1000);
function check(ok,reviewCode){
 if(!ok)throw Object.assign(Error('Dell TEST case unavailable.'),{reviewCode});
}
export function caseSelector(request,incidentAt,original){
 const requestDigest=supportRequestDigest(request);
 const caseAt=Math.floor(Date.parse(request.createdAt)/1000);
 // Both initial approval mechanisms grant 30 days. Renewal receipts
 // extend effective expiry and never replace the original DPAPI record.
 const approved=original.expiresAt-2592000;
 check(original.origin===staging&&Number.isSafeInteger(approved)&&approved>0&&
  Number.isSafeInteger(incidentAt)&&approved<incidentAt&&incidentAt<caseAt,'DEVICE-TIME');
 check(seconds()>caseAt+90&&seconds()<caseAt+604800,'CASE-TIME');
 const selector=createHash('sha256').update(JSON.stringify(
  ['ars-dell-test-1.1.10',requestDigest,caseAt,approved])).digest('base64url');
 return Object.freeze({selector,requestDigest,caseAt,incidentAt});
}
// Both 1.1.10 releases use the same private ACL verifier. The later
// credential reader added the lease record type for device renewals.
// Allow only the two reviewed scripts, normalizing Windows line endings.
export function checkDellAccountTools(project){
 const digest=name=>{
  const {raw}=readDesktopEvidence(join(project,'scripts',name));
  return createHash('sha256').update(raw.toString('latin1').replace(/\r\n/g,'\n'),'latin1').digest('hex');
 };
 check(digest('windows-cloud-credential-acl.ps1')===
  '545f71d63c6b8c5df558fcb990ce7c351d09cd117755e8e847083f51e4f4580d','ACCOUNT-ACL');
 const reader=digest('windows-account-credential.ps1');
 check([
  '8539cc34927ea5c4cadbb476a1fe7ee80146641bc2c895c2e0407e15fb42e1d8', // dd574af
  '4f7fc5539f3f9a68cc9051ee1241199b9592f6bb3551c27d2a06ab9cf8e9a6bd'  // cc9bb52
 ].includes(reader),'ACCOUNT-READER');
}
export async function loadDellCase(){
 check(process.platform==='win32'&&process.arch==='x64'&&!process.env.ARS_RUNTIME_ROOT,'WINDOWS');
 const loc=installedStartupLocations();
 const project=join(loc.state,'prepared-releases','1.1.10');
 const selected=await readWindowsInstalledSelection(loc);
 check(selected.version==='1.1.10'&&selected.project===project,'VERSION');
 const incident=await inspectWriterLoss(loc.runtime);
 check(incident.state==='reconciliation-required','INCIDENT');
 const {binding}=readTimeoutEvidence(loc,incident,project);
 const root=join(process.env.LOCALAPPDATA,'ARS-Dell-Review-3722');
 const matches=[];
 for(const name of readdirSync(root)){
  if(!name.startsWith('Case-'))continue;
  const r=parseDesktopEvidence(readDesktopEvidence(join(root,name,'request.json')));
  if(r.incidentDigest===incident.incidentDigest&&r.releaseDigest===selected.digest&&
     Object.keys(r.database).every(k=>r.database[k]===binding.database[k]))matches.push(r);
 }
 check(matches.length===1,'CASE');
 const request=matches[0];
 supportRequestDigest(request);
 const owner=await readOriginalOwner(project,Math.floor(Date.parse(incident.recordedAt)/1000));
 return {...owner,...caseSelector(request,owner.incidentAt,owner.original),request};
}
export async function readOriginalOwner(project,incidentAt){
 checkDellAccountTools(project);
 const raw=createWindowsAccountCredentialStore(project);
 const store=withDeviceReceipts(raw);

 const devices=(await store.listDevices()).filter(d=>d.origin===staging&&d.expiresAt>seconds());
 const eligible=[];
 for(const d of devices){
  const original=await raw.read('device-'+d.id);
  if(original.expiresAt-2592000<incidentAt)eligible.push(original);
 }
 check(eligible.length===1,'DEVICE');
 const device=eligible[0];
 check(device.origin===staging&&Number.isSafeInteger(device.expiresAt)&&device.expiresAt>2592000,'DEVICE');
 return {store,deviceId:device.id,email:device.email,incidentAt,
  original:{origin:device.origin,expiresAt:device.expiresAt}};
}
