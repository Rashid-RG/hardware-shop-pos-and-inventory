import {execFileSync,spawn} from 'node:child_process';
import {randomBytes,randomInt} from 'node:crypto';
import {join,resolve} from 'node:path';
import {networkInterfaces,userInfo} from 'node:os';
import {existsSync,mkdirSync,readFileSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
import pg from 'pg';
import {prepare} from './shop.mjs';

const root=realpathSync(process.cwd());
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&
  process.env.RUNNER_OS==='Windows'&&process.env.RUNNER_TEMP&&root===resolve(process.env.RUNNER_TEMP,'ars-trial-check');
assert.equal(process.platform,'win32');
if(!ci){
 assert.equal(userInfo().username.toLowerCase(),'wdagutilityaccount','Windows Sandbox only');
 assert.equal(root.toLowerCase(),'c:\\arspractice');
 assert(!Object.values(networkInterfaces()).flat().some(n=>!n.internal),'Restart with networking disabled');
}
assert.equal(JSON.parse(readFileSync('package.json')).version,'1.1.22');
for(const path of ['.env','.env.local','uploads','backups','practice-data'])assert(!existsSync(path),'Fresh practice folder required.');
const local=join(root,'practice-data'),data=join(local,'database'),pw=join(local,'initial.txt');
mkdirSync(local);
const dbKey=randomBytes(32).toString('hex'), port=30183;
const env={};
for(const key of ['SystemRoot','SystemDrive','WINDIR','ComSpec','PATHEXT','OS'])if(process.env[key])env[key]=process.env[key];
for(const key of ['USERPROFILE','HOME','TEMP','TMP','APPDATA','LOCALAPPDATA'])env[key]=local;
env.PATH=join(process.env.SystemRoot,'System32');
const bin=join(root,'postgres','bin');
const run=(name,args)=>execFileSync(join(bin,name+'.exe'),args,{env,timeout:100000,stdio:'inherit'});
// Avoid the Windows dynamic port range on hosted runners. Never attach to
// an existing service or reuse another cluster after a failed start.
async function checkPort(port){
 const probe=createServer();
 probe.listen({port,host:'127.0.0.1',exclusive:true});
 await once(probe,'listening');
 await new Promise(done=>probe.close(done));
}
await checkPort(port);
async function databasePort(){
 for(let attempt=0;attempt<12;attempt++){
  const candidate=randomInt(32000,48000);
  try{await checkPort(candidate);return candidate;}
  catch(e){if(!['EADDRINUSE','EACCES'].includes(e.code))throw e;}
 }
 throw Error('No free local practice database port.');
}
let app,started=false;
try{
 console.log('PRACTICE ONLY   Creating a new database inside this session.');
 writeFileSync(pw,dbKey+'\n',{flag:'wx'});
 run('initdb',['-D',data,'-U','practice','-A','scram-sha-256','--pwfile='+pw,'-E','UTF8','--locale=C']);
 unlinkSync(pw);
 const dbPort=await databasePort();
 const log=join(data,'startup.log');
 try{
   run('pg_ctl',['-w','-t','75','-D',data,'-l',log,'-o','-h 127.0.0.1 -p '+dbPort+' -c shared_buffers=32MB -c max_connections=30 -c jit=off','start']);
 }catch(error){
   // Only this new cluster's startup diagnostics, before any login or SQL.
   if(ci&&existsSync(log)){
     const details=readFileSync(log,'utf8').split(/\r?\n/).filter(line=>/FATAL:|PANIC:|WARNING:|could not|denied/i.test(line));
     console.error('Practice database startup:',details.slice(-5).join(' ').replaceAll(dbKey,'[hidden]').slice(0,1200));
   }
   throw error;
 }
 started=true;
 const connectionString='postgresql://practice:'+dbKey+'@127.0.0.1:'+dbPort+'/postgres';
 const db=new pg.Client({connectionString,connectionTimeoutMillis:8000});
 await db.connect();
 try{
   const check=(await db.query("SELECT current_setting('data_directory') AS location")).rows[0];
   assert.equal(realpathSync(check.location).toLowerCase(),data.toLowerCase());
   const index='dist/index.html';
   const html=readFileSync(index,'utf8').replace('<title>RS Nextward ERP</title>','<title>PRACTICE ONLY | ARS 1.1.22</title>')
     .replace('</head>','<style>body:after{content:"PRACTICE ONLY   /   1.1.22";position:fixed;bottom:0;left:0;background:#962336;color:white;padding:3px 10px;font:bold 12px Arial;z-index:2147483647;pointer-events:none}@media print{body:after{content:"TEST ONLY"}}</style></head>');
   assert(html.includes('PRACTICE ONLY'));
   writeFileSync(index,html);
   const url='http://127.0.0.1:'+port;
   app=spawn(process.execPath,['dist/server.cjs'],{stdio:'inherit',env:{...env,NODE_ENV:'production',DATABASE_URL:connectionString,PORT:String(port),
       ARS_LISTEN_HOST:'127.0.0.1',CORS_ALLOWED_ORIGINS:url,JWT_SECRET:randomBytes(48).toString('hex')}});
   const login=await prepare(app,db,port,ci);
   const page=await fetch(url,{redirect:'error'});
   assert(page.ok&&(await page.text()).includes('PRACTICE ONLY'));
   if(!ci){
     console.log('\nPRACTICE ONLY   Use this temporary login inside Windows Sandbox.\n\n   '+login.email+'\n   '+login.password+'\n\nLeave this console open. Close Windows Sandbox to discard the shop.\n');
     const edge=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
       .filter(Boolean).map(d=>join(d,'Microsoft','Edge','Application','msedge.exe')).find(existsSync);
     if(!edge)throw Error('Edge is unavailable in this Windows Sandbox. Close the sandbox.');
     spawn(edge,['--no-first-run','--user-data-dir='+join(local,'browser'),'--app='+url],{stdio:'ignore'}).unref();
   }
 }finally{await db.end();}
 if(!ci)await once(app,'exit');
}finally{
 if(app&&app.exitCode===null){app.kill();await once(app,'exit');}
 if(started)run('pg_ctl',['-w','-D',data,'-m','fast','stop']);
}
