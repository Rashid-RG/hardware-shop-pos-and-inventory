'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn,spawnSync,fork}=require('node:child_process');
const {randomBytes}=require('node:crypto'),{once}=require('node:events'),{Client}=require('pg');
const win=process.platform==='win32', host='127.0.0.1', port=43111, dbPort=45471;
const url='http://'+host+':'+port, email='demo@ars.invalid';
const base=win?process.env.LOCALAPPDATA:process.env.HOME;
if(!base || !path.isAbsolute(base) || (win && !/^[A-Za-z]:\\/.test(base))) throw Error('Local profile required.');
const home=path.join(base,'ARS-Isolated-TEST-1111');
if(win && path.relative(path.join(home,'program'),__dirname)!=='')throw Error('Use the installed launcher.');
const root=path.join(home,'profile'), db=path.join(root,'store'), work=path.join(root,'web');
const rand=n=>randomBytes(n).toString('hex'), key=rand(32);
const env={};
for(const k of ['SystemRoot','WINDIR','COMSPEC','TEMP','TMP','LANG','LC_ALL','SystemDrive','PATHEXT','PATH'])
 if(process.env[k])env[k]=process.env[k];
Object.assign(env,{HOME:work,USERPROFILE:work,LOCALAPPDATA:work,APPDATA:work,PGSYSCONFDIR:work,PGPASSFILE:path.join(work,'no-credentials'),TZ:'Asia/Colombo'});
let started=false, server, closed, lock, log, phase='profile check';
function ensureDirectory(p){
 if(!fs.existsSync(p))fs.mkdirSync(p,{mode:0o700});
 const st=fs.lstatSync(p);
 if(st.isSymbolicLink()||!st.isDirectory())throw Error('Unexpected path.');
}
function pg(command,args){
 const exe=path.join(__dirname,'postgres','bin',command+(win?'.exe':''));
 const r=spawnSync(exe,args,{env,cwd:root,windowsHide:true,stdio:['ignore',log,log],timeout:85000});
 if(r.status!==0)throw Object.assign(Error(command+' failed.'),{code:command+' '+(r.error?.code||r.status||'failed')});
}
function free(n){return new Promise((ok,fail)=>{
 const t=net.createServer();t.once('error',err=>fail(Object.assign(Error('Port unavailable'),{code:'Port '+n+' '+err.code+'. No existing service was stopped.'})));
 t.listen(n,host,()=>t.close(ok));
});}
async function prepare(){
 phase='local profile';
 ensureDirectory(home);
 ensureDirectory(root);
 const identity=path.join(root,'local.json');
 if(!fs.existsSync(identity)){
   if(fs.readdirSync(root).length)throw Error('Unrecognized test folder. No reset performed.');
   fs.writeFileSync(identity,JSON.stringify({profile:'ars-local-v1',owner:rand(24),db:rand(24),jwt:rand(32),demo:rand(8)}),{flag:'wx',mode:0o600});
 }
 if(!fs.lstatSync(identity).isFile())throw Error('Unexpected file.');
 const s=JSON.parse(fs.readFileSync(identity,'utf8'));
 if(s.profile!=='ars-local-v1'||![s.owner,s.db].every(v=>/^[a-f0-9]{48}$/.test(v))||!/^[a-f0-9]{64}$/.test(s.jwt)||!/^[a-f0-9]{16}$/.test(s.demo))throw Error('Profile mismatch. No reset performed.');
 ensureDirectory(work);
 for(const f of ['.env','.env.local'])if(fs.existsSync(path.join(work,f)))throw Error('External configuration refused.');
 log=fs.openSync(path.join(root,'startup.log'),'a',0o600);
 phase='PostgreSQL initialization';
 if(!fs.existsSync(db)){
   if(fs.existsSync(path.join(root,'ready')))throw Error('Missing sample database. No reset performed.');
   const pw='init-'+rand(8)+'.tmp', file=path.join(root,pw);
   fs.writeFileSync(file,s.owner+'\n',{mode:0o600,flag:'wx'});
   try{pg('initdb',['-D','store','-U','ars_owner','--pwfile='+pw,'-A','scram-sha-256','-E','UTF8','--locale=C','--no-instructions']);}finally{fs.unlinkSync(file);}
 }
 if(!fs.lstatSync(db).isDirectory()||fs.readFileSync(path.join(db,'PG_VERSION'),'utf8').trim()!=='16')throw Error('Wrong database folder.');
 phase='starting the sample database';
 pg('pg_ctl',['-D','store','-l','postgres.log','-o','-h 127.0.0.1 -p 45471'+(win?'':' -c unix_socket_directories='),'-w','-t','60','start']);started=true;
 const admin=new Client({host,port:dbPort,database:'postgres',user:'ars_owner',password:s.owner,connectionTimeoutMillis:5000});
 await admin.connect();
 try{
   const {rows:[cfg]}=await admin.query("select current_setting('data_directory') as folder, current_setting('listen_addresses') as bind");
   if(cfg.bind!==host||path.relative(fs.realpathSync(db),fs.realpathSync(cfg.folder))!=='')throw Error('Database identity mismatch.');
   if(!(await admin.query("select 1 from pg_roles where rolname='ars_web'")).rowCount)
     await admin.query("CREATE ROLE ars_web LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '"+s.db+"'");
   if(!(await admin.query("select 1 from pg_database where datname='ars_web_test'")).rowCount){
     if(fs.existsSync(path.join(root,'ready')))throw Error('Sample data missing. Automatic reset refused.');
     await admin.query('CREATE DATABASE ars_web_test OWNER ars_web');
   }
 }finally{await admin.end();}
 return s;
}
async function api(route,body,token){
 const r=await fetch(url+'/api/'+route,{method:body?'POST':'GET',headers:{'X-ARS-Sample':key,...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok){fs.writeSync(log,route+' '+r.status+' '+'request failed'+'\n');throw Error('Local check failed ('+route+' '+r.status+').');}
 return r.json();
}
async function boot(){
 console.log('ARS Isolated TEST 1.1.11   |   Local practice shop\nStarting on this computer only. Please keep this window open.');
 phase='checking local ports';
 lock=net.createServer(c=>c.destroy());lock.listen(43112,host);await once(lock,'listening');
 await free(port);await free(dbPort);
 const s=await prepare();
 phase='starting ARS Isolated TEST';
 server=fork(path.join(__dirname,'server.cjs'),[],{cwd:work,env:{...env,NODE_ENV:'production',ARS_LISTEN_HOST:host,PORT:String(port),ARS_SAMPLE_KEY:key,JWT_SECRET:s.jwt,DATABASE_URL:'postgresql://ars_web:'+s.db+'@127.0.0.1:45471/ars_web_test',ENABLE_LOCAL_BACKUP_UI:'false',ARS_RELEASE_ID:'web-test-1111'},execArgv:['--require',path.join(__dirname,'local-network.cjs')],stdio:['ignore',log,log,'ipc'],windowsHide:true});
 closed=once(server,'exit');
 let timer;
 try{
   const [msg]=await Promise.race([once(server,'message'),closed,new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Startup timed out.')),100000)})]);
   if(msg!=='web-test-listening')throw Error('The local server did not start.');
 }finally{clearTimeout(timer);}
 phase='checking sample shop';
 await api('ready');
 const marker=path.join(root,'ready');
 if((await api('auth/setup-status')).setupRequired){
   if(fs.existsSync(marker))throw Error('Test account missing. No reset performed.');
   await api('auth/setup-admin',{name:'Practice Owner',email,password:s.demo,confirmPassword:s.demo,business:{name:'ARS Isolated TEST',address:'Practice shop',phone:'',invoicePrefix:'TEST'}});
 }
 if(!fs.existsSync(marker)){
   const {token}=await api('auth/login',{email,password:s.demo});
   const {products}=await api('db',null,token);
   for(const [name,id,costPrice,sellingPrice,quantity] of [['Claw Hammer','01',900,1250,20],['Measuring Tape 5 m','02',400,650,35],['Paint Brush 2 inch','03',160,250,48]]){
     const sku='TEST-'+id;
     if(!products.some(p=>p.sku===sku))await api('products',{name,sku,barcode:'900100'+id,category:'Tools',costPrice,sellingPrice,quantity,reorderLevel:4},token);
   }
   fs.writeFileSync(marker,'TEST shop initialized\n',{flag:'wx',mode:0o600});
 }
 await api('ready');
 console.log('RESULT Isolated TEST ready. Three sample products supplied.\nReady   '+url+'\nEmail   '+email+'\nTEST password   '+s.demo+'\n\nFictional data only. Do not share this window or use real accounts.\nWhen finished, close the TEST window and press Enter here to stop.');
 if(win && process.argv.includes('--open')){
   phase='opening Edge';
   const edge=['ProgramFiles(x86)','ProgramFiles'].map(n=>process.env[n]).filter(Boolean)
      .map(p=>path.join(p,'Microsoft','Edge','Application','msedge.exe')).find(p=>fs.existsSync(p));
   if(!edge)throw Error('Microsoft Edge is required.');
   const profile=path.join(home,'browser');
   ensureDirectory(profile);
   const ui=spawn(edge,['--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-sync','--disable-background-networking','--no-proxy-server','--app='+url],{detached:true,stdio:'ignore'});
   await once(ui,'spawn');ui.unref();
 }
 phase='running';
 const reason=await Promise.race([closed.then(()=>false),new Promise(ok=>{process.stdin.once('data',()=>ok(true));process.once('SIGINT',()=>ok(true));process.once('SIGTERM',()=>ok(true));})]);
 process.stdin.pause();if(!reason)throw Error('Local server closed.');
}
async function stop(){
 if(server?.connected)server.send('web-test-stop',()=>{});
 if(closed)await closed;
 if(started)pg('pg_ctl',['-D','store','-m','fast','-w','-t','60','stop']);
 if(lock?.listening)lock.close();
 if(log!==undefined)fs.closeSync(log);
}
boot().catch(e=>{
 console.error('STOP during '+phase+'. '+(e.code==='EADDRINUSE'?'Another Isolated TEST launcher is open.':(e.code||'Local check failed.')));
 process.exitCode=1;
}).finally(async()=>{await stop();if(!process.exitCode)console.log('Isolated TEST stopped. Practice data saved locally.');}).catch(()=>{console.error('STOP - could not confirm a clean shutdown.');process.exitCode=1;});
