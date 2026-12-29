import {execFile} from 'node:child_process';
import {lstat, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createPublicKey} from 'node:crypto';
import {promisify} from 'node:util';
import {configureOfficialWindowsDiscovery} from './official-windows-update-channel.mjs';

const run = promisify(execFile);

export async function inspectDesktopFeedConfig(state) {
 const feedFile=join(state,'release-feed-url.txt'),trust=join(state,'release-signing-public.pem');
 const entries=await Promise.all([feedFile,trust].map(async path=>{
  try{return await lstat(path);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 }));
 if(!entries[1])return {issue:'missing-trust'};
 if(!entries[0])return {issue:'missing-feed'};
 if(entries.some(entry=>!entry.isFile()||entry.isSymbolicLink()||entry.size<1)||entries[0].size>2048||entries[1].size>65536)return {issue:'invalid-config'};
 const feed=(await readFile(feedFile,'utf8')).trim();
 try{
  const url=new URL(feed);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!url.pathname.endsWith('/'))return {issue:'invalid-feed'};
 }catch{return {issue:'invalid-feed'};}
 try{createPublicKey(await readFile(trust));}catch{return {issue:'invalid-trust'};}
 return {config:{feed,trust}};
}
export async function readDesktopFeedConfig(state) {
 const result=await inspectDesktopFeedConfig(state);
 if(result.config)return result.config;
 if(result.issue==='missing-feed'||result.issue==='missing-trust')return null;
 throw Error('Invalid desktop update configuration.');
}
export async function checkDesktopFeed(state, project, platform, version, signal, {connectOfficial=false}={}) {
 let inspected=await inspectDesktopFeedConfig(state);
 // Only the registered Windows runtime opts in. No replacement of a
 // different feed, no trust repair, and no archive or activation authority.
 if(connectOfficial&&platform==='windows'&&inspected.issue==='missing-feed'){
  signal?.throwIfAborted();
  await configureOfficialWindowsDiscovery(state);
  signal?.throwIfAborted();
  inspected=await inspectDesktopFeedConfig(state);
 }
 if(!inspected.config)return {state:'unconfigured',configurationIssue:inspected.issue};
 const {feed,trust}=inspected.config;
 const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ['path', 'systemroot', 'windir', 'temp', 'tmp', 'node_extra_ca_certs'].includes(key.toLowerCase())));
 const {stdout} = await run(process.execPath, [
  join(project, 'scripts', 'download-signed-update.mjs'), feed, platform, version, trust
 ], {cwd: project, windowsHide: true, timeout: 20000, maxBuffer: 8192, env, signal});
 const result = JSON.parse(stdout);
 if (result.available === false) return {state: 'current'};
 if (result.available !== true || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(result.version)) {
  throw Error('Invalid signed feed result.');
 }
 return {state: 'available', version: result.version,...(typeof result.notes==='string'&&result.notes?{notes:result.notes.slice(0,640)}:{})};
}

// Only recheck metadata on a temporary outage. Never retry an install.
export function nextFeedCheckDelay(interval,state,failures){
 return state==='unavailable'?Math.min(interval,900000*2**Math.min(5,Math.max(0,failures-1))):interval;
}
export function startDesktopUpdateMonitor(check, intervalMs = 6 * 60 * 60 * 1000) {
 const controller = new AbortController();
 let status = {state: 'checking'};
 let failures=0;
 let checkedAt = null, lastStarted = 0, inFlight = null;
 async function perform() {
  try {
   const result = await check(controller.signal);
   if (!controller.signal.aborted) status = result;
  } catch {
   if (!controller.signal.aborted) status = {state: 'unavailable'};
  } finally {
   if (!controller.signal.aborted) checkedAt = new Date().toISOString();
  }
 }
 function refresh() {
  if (controller.signal.aborted) return Promise.resolve(status);
  if (inFlight) return inFlight;
  clearTimeout(timer);
  lastStarted = Date.now();
  inFlight = perform().finally(() => {
   inFlight = null;
   if (!controller.signal.aborted) {
    failures=status?.state==='unavailable'?failures+1:0;
    timer = setTimeout(refresh, nextFeedCheckDelay(intervalMs,status?.state,failures));
    timer.unref();
   }
  }).then(() => status);
  return inFlight;
 }
 let timer = setTimeout(refresh, 0);
 timer.unref();
 return {
  status: () => status,
  details: () => ({ ...status, checkedAt, checking: inFlight !== null, intervalMs }),
  checkNow: () => {
   const elapsed=Date.now()-lastStarted;
   return inFlight || (lastStarted && elapsed>=0 && elapsed<10000 ? Promise.resolve(status) : refresh());
  },
  stop: () => { controller.abort(); clearTimeout(timer); }
 };
}
