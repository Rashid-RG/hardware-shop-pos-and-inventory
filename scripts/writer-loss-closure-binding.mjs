// Non-authorizing release and closure binding. Never clears or starts POS.
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {closureBindingValid} from './writer-loss-closure.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const pathMatches=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
export function matchingReleaseReview(a,b,project,version){
 const valid=r=>r?.schema===1&&r.activationAllowed===false&&isAbsolute(r.project??'')&&pathMatches(r.project,project)&&r.version===version&&typeof version==='string'&&/^\d+\.\d+\.\d+$/.test(version)&&hex(r.digest)&&hex(r.serverDigest)&&['signed-source-and-local-build','retained-initial-installation'].includes(r.provenance);
 return valid(a)&&valid(b)&&['digest','serverDigest','provenance'].every(k=>a[k]===b[k]);
}
export function makeClosureBinding({incident,review,evidence,backup,inventory,release,expected}){
 const support=review?.state==='support-closure-approval-retained';
 if(incident?.state!=='reconciliation-required'||(!support&&review?.state!=='credential-bound-review-matched')||review.recoveryAllowed!==false||evidence?.state!=='evidence-matched'||evidence.recoveryAllowed!==false||backup?.state!=='archive-integrity-matched'||backup.incidentDigest!==incident.incidentDigest||!backup.uploadsIncluded||!hex(backup.archiveSha256)||typeof backup.archive!=='string'||!/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(backup.archive)||!matchingReleaseReview(release,release,release?.project,release?.version))throw Error('Complete verified incident inputs required.');
 const stem=backup.archive.slice(0,-5);
 const names=[backup.archive,backup.archive+'.sha256',stem+'-uploads.zip',stem+'-uploads.zip.sha256',...(backup.archive.includes('-v2-')?[stem+'.manifest.json',stem+'.manifest.json.sha256']:[])].sort();
 if(!inventory||Object.keys(inventory).length!==names.length||names.some(n=>!Object.hasOwn(inventory,n)||!hex(inventory[n]))||inventory[backup.archive]!==backup.archiveSha256)throw Error('Complete backup inventory required.');
 const binding={schema:1,...(support?{reviewMode:'signed-support'}:{}),incidentDigest:incident.incidentDigest,reviewDigest:review.reviewDigest,reconciliationDigest:evidence.evidenceDigest,finalBackupDigest:createHash('sha256').update(JSON.stringify(names.map(n=>[n,inventory[n]]))).digest('hex'),releaseDigest:release.digest,database:{database:expected?.database,systemIdentifier:expected?.systemIdentifier,databaseOid:expected?.databaseOid}};
 if(!closureBindingValid(binding))throw Error('Invalid closure binding.');
 return Object.freeze({...binding,database:Object.freeze(binding.database)});
}
