// Own exactly one disposable PostgreSQL container. No Compose, host directories,
// existing volumes, inherited connection strings or remote Docker endpoints.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function disposableDatabase() {
 const windows=process.platform==='win32';
 if (!windows) assert.ok(process.platform==='linux' && process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted');
 const exe=windows?path.join(process.env.ProgramFiles,'Docker','Docker','resources','bin','docker.exe'):'/usr/bin/docker';
 const name='ars113lab-'+randomUUID(), password=randomUUID()+randomUUID();
 const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|WINDIR|SYSTEMROOT|PROGRAMFILES|PROGRAMDATA)$/i.test(key)));
 const invoke=(args,extra={})=>execFileSync(exe,args,{env:{...environment,...extra},stdio:['ignore','pipe','pipe'],encoding:'utf8',windowsHide:true,timeout:30000}).trim();
 const hosts=windows?['npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine']:['unix:///var/run/docker.sock'];
 const host=hosts.find(h=>{try{return invoke(['--host',h,'version','--format','{{.Server.Os}}'])==='linux';}catch{return false;}});
 if (!host) throw Error('Docker Desktop Linux engine is unavailable locally');
 const docker=(...args)=>invoke(['--host',host,...args]);
 const offline=docker('image','ls','--no-trunc','--format','{{.Repository}}:{{.Tag}} {{.ID}}','rs-nextward/ars-postgres').split(/\r?\n/)
  .find(line=>/^rs-nextward\/ars-postgres:16-([a-f0-9]{64}) sha256:\1$/.test(line))?.split(' ')[1];
 const image=[offline,'postgres:16-alpine','postgres:16'].filter(Boolean).find(tag=>{
  try{return docker('image','inspect','--format','{{.Os}}',tag)==='linux';}catch{return false;}
 });
 if(!image) throw Error('No supported local PostgreSQL image. No download attempted');
 const label='ars.wake.lab';
 const id=invoke(['--host',host,'run','--detach','--rm','--pull=never','--name',name,'--label',label+'='+name,
  '--tmpfs','/var/lib/postgresql/data:rw,size=512m','--publish','127.0.0.1::5432',
  '-e','POSTGRES_PASSWORD','-e','POSTGRES_USER=ars','-e','POSTGRES_DB=hardware_pos_ars',image],{POSTGRES_PASSWORD:password});
 assert.match(id,/^[a-f0-9]{64}$/);
 const inspect=template=>docker('inspect','--type','container','--format',template,id);
 const owns=()=>inspect('{{.Id}} {{.Name}} {{index .Config.Labels "ars.wake.lab"}}')===id+' /'+name+' '+name;
 const cleanup=()=>{
  const running=docker('ps','-aq','--no-trunc','--filter','id='+id);
  if(!running)return;
  assert.ok(running===id && owns());
  docker('stop','--time','10',id);
 };
 try{
  assert.ok(owns());
  const endpoint=docker('port',id,'5432/tcp');
  assert.match(endpoint,/^127\.0\.0\.1:\d+$/);
  const port=Number(endpoint.split(':')[1]);
  assert.ok(port>1024 && port<=65535 && ![3000,5432,5433,5434].includes(port));
  for(let i=0;i<60;i++){
   try{
    docker('exec',id,'pg_isready','-h','127.0.0.1','-U','ars','-d','hardware_pos_ars');
    const systemIdentifier=docker('exec',id,'psql','-X','-U','ars','-d','hardware_pos_ars','-Atc','SELECT system_identifier::text FROM pg_control_system()');
    assert.match(systemIdentifier,/^\d+$/);
    return {cleanup,systemIdentifier,conn:'postgresql://ars:'+password+'@'+endpoint+'/hardware_pos_ars'};
   }catch{await delay(800);}
  }
  throw Error('Temporary PostgreSQL did not start');
 }catch(err){cleanup();throw err;}
}
