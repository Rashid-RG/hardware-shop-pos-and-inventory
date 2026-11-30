// Real compiled POS startup on the private native Windows CI cluster.
import assert from 'node:assert/strict';
import pg from 'pg';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {waitForInstalledRelease} from './verify-installed-release-readiness.mjs';
if(process.platform!=='win32'||process.env.ARS_NATIVE_CI!=='disposable-windows-runner'||process.env.DATABASE_URL!=='postgresql://restore_admin@127.0.0.1:55433/ars_native_ci'||process.env.PORT!=='30123'||process.env.ARS_LISTEN_HOST!=='127.0.0.1')throw Error('Private Windows native startup fixture required.');
const connectionString=process.env.DATABASE_URL;
const blocker=new pg.Client({connectionString,query_timeout:5000}),observer=new pg.Client({connectionString,query_timeout:5000});
const lock=async id=>(await observer.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
let child,closed,transaction=false,stderr='';
try{
 await blocker.connect();await observer.connect();
 await blocker.query('BEGIN');transaction=true;
 await blocker.query('LOCK TABLE public.purchase_order_items IN ACCESS EXCLUSIVE MODE');
 child=spawn(process.execPath,['dist/server.cjs'],{env:process.env,stdio:['ignore','ignore','pipe'],windowsHide:true});
 child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-8000);});
 child.on('error',()=>{});
 closed=new Promise(resolve=>child.once('close',resolve));
 let observed=false;
 for(let i=0;i<240;i++){
  if(child.exitCode!==null||child.signalCode!==null)throw Error('Native startup exited: '+stderr);
  const {rows:[r]}=await observer.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='relation' AND relation='public.purchase_order_items'::regclass AND NOT granted) AS waiting, EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=1642958133 AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) GROUP BY pid HAVING count(DISTINCT objid)=2) AS protected");
  if(r.waiting){assert.equal(r.protected,true,'Real POS must retain gate and writer while schema migration waits');observed=true;break;}
  await delay(125);
 }
 assert.equal(observed,true,'Blocked real schema initialization not observed');
 assert.equal(await lock(2),false,'Competing transition blocked');
 assert.equal(await lock(1),false,'Competing writer blocked');
 await blocker.query('ROLLBACK');transaction=false;
 const version=JSON.parse(await readFile('package.json','utf8')).version;
 await waitForInstalledRelease(version,child.pid,{port:30123,timeoutMs:90000,assertActive:async()=>{assert.equal(child.exitCode,null);assert.equal(child.signalCode,null);}});
 assert.equal(await lock(2),true,'Startup transition gate released at readiness');
 await observer.query('SELECT pg_advisory_unlock(1642958133,2)');
 assert.equal(await lock(1),false,'Running POS retains writer lease');
 console.log('Real native POS held transition gate throughout blocked schema initialization, then became ready with writer retained.');
}finally{
 if(transaction)await blocker.query('ROLLBACK').catch(()=>{});
 if(child&&child.exitCode===null&&child.signalCode===null)child.kill();
 if(closed)await closed;
 await Promise.allSettled([blocker.end(),observer.end()]);
}
