// Mint's local desktop request is a quarantine operation, never authorization.
import {lstat,realpath,open} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
export function matchesDrainRequest(request,incident,pid){
 return request?.schema===1&&request.kind==='mint-incident-drain-request'&&Number.isSafeInteger(pid)&&pid>1&&request.pid===pid&&incident?.state==='reconciliation-required'&&incident.pid===pid&&/^[a-f0-9]{64}$/.test(incident.incidentDigest??'')&&request.incidentDigest===incident.incidentDigest&&typeof request.requestedAt==='string'&&Number.isFinite(Date.parse(request.requestedAt))&&request.startupAllowed===false&&request.recoveryAllowed===false;
}
export async function inspectIncidentDrainRequest(state,project,root,pid){
 if(process.platform!=='linux'||typeof process.getuid!=='function'||process.getuid()===0||![state,project,root].every(p=>typeof p==='string'&&isAbsolute(p)))return null;
 state=resolve(state);project=resolve(project);root=resolve(root);
 const uid=process.getuid(),ownedDir=async p=>{const s=await lstat(p);return s.isDirectory()&&s.uid===uid&&await realpath(p)===p;};
 if(!await ownedDir(state)||!await ownedDir(project)||!await ownedDir(root)||await realpath(join(state,'project'))!==project||![project,join(state,'runtime')].includes(root))return null;
 const path=join(root,'.ars-writer-drain-request.json');
 let s;try{s=await lstat(path);}catch(e){if(e.code==='ENOENT')return null;throw e;}
 if(!s.isFile()||s.uid!==uid||(s.mode&0o077)!==0||s.size<1||s.size>8192||await realpath(path)!==path)return null;
 const f=await open(path,'r');let raw;
 try{
  const a=await f.stat();if(a.dev!==s.dev||a.ino!==s.ino||a.size!==s.size)return null;
  raw=await f.readFile();const z=await f.stat();
  if(raw.length!==s.size||z.mtimeMs!==s.mtimeMs||z.ctimeMs!==s.ctimeMs)return null;
 }finally{await f.close();}
 const request=JSON.parse(raw.toString('utf8')),incident=await inspectWriterLoss(root);
 return matchesDrainRequest(request,incident,pid)?{incidentDigest:incident.incidentDigest}:null;
}
