import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat,realpath,readFile} from 'node:fs/promises';
import {join} from 'node:path';

const relative='installer-runtime/desktop-host/ARS-Distributors.exe';
const unavailable=()=>Error('Protected account credential unavailable.');
async function plain(file){
 const stat=await lstat(file);
 if(!stat.isFile()||stat.size<1||stat.size>16*1024*1024||
    (await realpath(file)).toLowerCase()!==file.toLowerCase())throw unavailable();
 return stat;
}
// Reuse the verified desktop executable from this release. An incomplete or
// mismatched native update must never select a shell or an executable on PATH.
export async function verifiedDeviceHost(project){
 const manifest=join(project,'PILOT-FILES.json'),exe=join(project,relative);
 await plain(manifest);
 const hash=JSON.parse((await readFile(manifest,'utf8')).replace(/^\uFEFF/,''))[relative]?.sha256;
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw unavailable();
 const before=await plain(exe);
 const observed=createHash('sha256').update(await readFile(exe)).digest('hex');
 const after=await plain(exe);
 if(observed!==hash||['dev','ino','mtimeMs','size'].some(k=>before[k]!==after[k]))throw unavailable();
 return exe;
}
export async function nativeDeviceRecord(project,mode,name,input){
 if(process.platform!=='win32'||!/^(device|lease)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(name)||
   !(mode==='Read'&&input===undefined||mode==='Write'&&name.startsWith('lease-')&&typeof input==='string'&&Buffer.byteLength(input)<=4096))
   throw unavailable();
 const exe=await verifiedDeviceHost(project);
 return new Promise((resolve,reject)=>{
  const child=execFile(exe,['--recovery-pipe'],{cwd:project,windowsHide:true,timeout:12000,maxBuffer:8192,encoding:'utf8'},(err,out)=>{
   if(err||(mode==='Write'?out!=='saved':!out))reject(unavailable());
   else resolve(out);
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(mode+' '+name+'\n'+(input||''),'utf8');
 });
}
