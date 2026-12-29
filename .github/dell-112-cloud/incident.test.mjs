// Disposable data only. No installed path, database, network or device access.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isReported} from './incident.mjs';
import {startOwner112Decision} from '../../scripts/dell-owner-decision.mjs';
import * as support from '../../scripts/writer-loss-support-approval.mjs';
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const text=n=>fs.readFileSync(new URL(n,import.meta.url),'utf8').replaceAll('\r\n','\n');
const owner=text('owner.mjs');
const part=(a,b)=>{const i=owner.indexOf(a),j=owner.indexOf(b,i);assert(i>0&&j>i);return owner.slice(i,j);};
const version='1.1.12',id='1'.repeat(32),pair={schema:1,pipe:'ars-pos-'+id,pid:112};
async function fixture(t,age=0){
 const state=fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(),'ars-case-')));
 t.after(()=>fs.rmSync(state,{recursive:true,force:true}));
 const runtime=join(state,'runtime'),control=join(state,'desktop-control'),project=join(state,'prepared-releases',version);
 const loc={state,runtime,control};
 for(const path of [runtime,control,project])fs.mkdirSync(path,{recursive:true});
 const marker=join(runtime,'.ars-writer-loss.json'),drain=join(runtime,'.ars-writer-drain.json');
 const instance=join(control,'instance.json'),selection=join(control,'installed-selected-release.json');
 const checkpoint=join(control,'session-checkpoint-'+id+'.json'),diag=join(control,'session-diagnostic-'+id+'-activity-failed.json');
 const put=(p,obj)=>{const b=JSON.stringify(obj)+'\n';fs.writeFileSync(p,b);return sha(b);};
 const change=(p,patch)=>put(p,{...JSON.parse(fs.readFileSync(p)),...patch});
 const at=new Date(Date.now()-age),recordedAt=at.toISOString();
 const incidentDigest=put(marker,{schema:1,pid:pair.pid,reason:'interrupted-write',recordedAt,reconciliationRequired:true});
 const incident={state:'reconciliation-required',pid:pair.pid,incidentDigest,recordedAt};
 assert.equal(isReported(incidentDigest),false);
 // Only the disposable in-memory copy recognizes this synthetic incident.
 const pin=sha('ARS Dell TEST cloud POST review v1|'+incidentDigest);
 const source=text('incident.mjs').replace(/const pin='[a-f0-9]{64}'/,"const pin='"+pin+"'");
 const api=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const blocked={startupAllowed:false,recoveryAllowed:false};
 put(drain,{schema:1,kind:'incident-session-drained',pid:pair.pid,incidentDigest,recordedAt,...blocked,
  poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,businessOperationsReconciled:false,otherSessionsAbsentVerified:false});
 put(instance,{...pair,project,startedUtc:'1234'});
 const release={version,project,digest:sha('release'),serverDigest:sha('server')};
 const selectionDigest=put(selection,{schema:1,kind:'installed-release-pointer',...release,activationAllowed:false});
 const cp={...pair,kind:'windows-desktop-session-checkpoint',sequence:4,phase:'busy',version,project,runtime,
  activationAllowed:false,selectionDigest,releaseDigest:release.digest,serverDigest:release.serverDigest,
  configurationDigest:put(join(runtime,'.env.local'),{}),databaseBindingDigest:put(join(control,'database-binding.json'),{}),
  operationalReceiptDigest:put(join(control,'installed-operational-release.json'),{})};
 const checkpointDigest=put(checkpoint,cp);put(checkpoint+'.reserve',cp);
 const request={method:'POST',route:'/api/admin/cloud-account/:action',finished:false,statusCode:200};
 put(diag,{...pair,kind:'windows-desktop-session-diagnostic',sequence:4,phase:'busy',reason:'activity-failed',category:'request',
  active:1,activeByCategory:{startup:0,database:0,request:1,background:0,unspecified:0},fault:true,request,
  checkpointDigest,backgroundStage:null,...blocked,automaticReplayAllowed:false});
 fs.utimesSync(diag,at,at);
 const read=(pre=false)=>api.readCloudEvidence(loc,incident,project,version,pre);
 const readDesktopEvidence=api.readCaseFile;
 const tools={...api,...support,createHash,isDeepStrictEqual,join,basename,readDesktopEvidence,
  parseDesktopEvidence:r=>JSON.parse(r.raw),checkpointName:()=>basename(checkpoint),hasRetainedDesktopCommitIntent:()=>false};
 for(const n of ['readdirSync','mkdirSync','openSync','writeFileSync','fsyncSync','closeSync','renameSync'])tools[n]=fs[n];
 // Exercise the private functions without exporting a live decision or archive interface.
 const routines=new Function(...Object.keys(tools),part('const compareOwner112=','const blocked = Object.freeze(')+
  part('function ownerArchive(', ' const ui=ownerChannel(')+'return {ownerArchive,compareOwner112};')(...Object.values(tools));
 const reference=sha('comparison'),archive='ars-fixture-with-uploads.dump';
 const inventory=Object.fromEntries([archive,'ars-fixture-with-uploads-uploads.zip'].flatMap(n=>[[n,sha(n)],[n+'.sha256',sha(n+'-sidecar')]]));
 const context={incident,release:{...release,provenance:'signed-source-and-local-build',activationAllowed:false},
  inventory,reference,prepared:{schema:1,kind:'held-account-review-reference',reference,route:'SUPPORT-REVIEW',
   ...blocked,approvalGranted:false,automaticReplayAllowed:false},
  database:{database:'hardware_pos_ars',databaseOid:'1',systemIdentifier:'2'},
  receipt:{incidentDigest,archive,archiveSha256:sha(archive),state:'fresh-incident-backup-verified',observationOnly:true,
   ...blocked,liveRestorePerformed:false,tableSetDigest:sha('tables'),recordedAt},
  auth:{state:'single-admin-credential-verified',credentialsVerified:true,distinctAccountsVerified:false,independenceVerified:false,
   ...blocked,operator:{id:'fixture',revisionDigest:sha('version')}}};
 const prepare=()=>routines.compareOwner112(context);
 const commit=proof=>routines.ownerArchive(loc,{evidence:read(),receipt:context.receipt},proof.requestDigest,reference);
 return {loc,marker,drain,diag,selection,instance,checkpoint,incident,read,change,put,request,prepare,context,commit,
  folder:join(runtime,'windows-owner-review-'+incidentDigest),compare:routines.compareOwner112};
}
test('all distributed modules parse and no live test entry point exists',()=>{
 for(const name of ['owner','start','verify','incident'])execFileSync(process.execPath,['--check',fileURLToPath(new URL(name+'.mjs',import.meta.url))]);
 assert.doesNotMatch(owner,/^export\b/m);
 assert.match(owner,/await ownerBroker\.checkOwner112/);
 assert.match(owner,/await verifyOwner112Login/);
 assert.match(owner,/await createOwner112Backup/);
 assert.match(owner,/await probeHeldWriter/);
 assert.match(owner,/return decide\(recheck,current=>archive\(current,guard\)\)/);
});
test('matching the request before drain gives no restart or recovery authority',async t=>{
 const f=await fixture(t);
 assert.equal(f.read().digests.length,7);
 fs.unlinkSync(f.drain);
 assert.deepEqual(f.read(true),{state:'request-matched-for-stop-only',startupAllowed:false,recoveryAllowed:false});
 assert.throws(()=>f.read());
});
for(const [name,mutate] of Object.entries({
 'different marker':f=>f.change(f.marker,{pid:999}),
 'different signed selection':f=>f.change(f.selection,{version:'1.1.10'}),
 'other process':f=>f.change(f.instance,{pid:2}),
 'wrong receipt':f=>f.change(f.drain,{incidentDigest:sha('other')}),
 'active database session':f=>f.change(f.drain,{writerSessionClosed:false}),
 'partial checkpoint':f=>f.change(f.checkpoint+'.reserve',{sequence:5}),
 'checkout':f=>{const checkpointDigest=f.change(f.checkpoint,{checkout:{}});fs.copyFileSync(f.checkpoint,f.checkpoint+'.reserve');f.change(f.diag,{checkpointDigest});},
 'retained intent':f=>f.put(join(f.loc.control,'commit-intent-X.json'),{}),
 'competing maintenance':f=>f.put(join(f.loc.control,'maintenance.json'),{}),
 'other activity':f=>f.change(f.diag,{active:2}),
 'concurrent background':f=>f.change(f.diag,{backgroundStage:'invoice-email'}),
 'payment':f=>f.change(f.diag,{request:{...f.request,route:'/api/payments'}}),
 'sale':f=>f.change(f.diag,{request:{...f.request,route:'/api/transactions'}}),
 'completed response':f=>f.change(f.diag,{request:{...f.request,finished:true}}),
 'unrelated diagnostic':f=>fs.utimesSync(f.diag,1,1),
 'shared diagnostic':f=>fs.linkSync(f.diag,join(f.loc.control,'copy')),
 'extra failure':f=>f.put(join(f.loc.control,'session-diagnostic-'+id+'-uncaught-exception.json'),{}),
 'expired review':()=>{}
}))test('rejects '+name,async t=>{
 const f=await fixture(t,name==='expired review'?604801000:0);mutate(f);
 assert.throws(()=>f.read());assert(fs.existsSync(f.marker));assert(!fs.existsSync(f.folder));
});
test('admin, signed build, verified archive, records and inventory bound to a single request',async t=>{
 const f=await fixture(t),r=f.prepare();
 assert.deepEqual(f.compare(f.context,r.request),r);
 for(const change of [x=>x.auth.credentialsVerified=false,x=>x.receipt.liveRestorePerformed=true,
  x=>x.inventory[x.receipt.archive]=sha('other'),x=>x.reference=x.prepared.reference=sha('changed'),
  x=>x.release.version='1.1.13',x=>x.database.databaseOid='2',x=>x.receipt.tableSetDigest=sha('changed')]){
  const x=structuredClone(f.context);change(x);assert.throws(()=>f.compare(x,r.request));
 }
});
for(const kind of ['cancel','google','phone','wrong decision','expired','changed','lost lock','success']){
 test('single-use owner challenge / '+kind,async t=>{
  const f=await fixture(t),{proof,request}=f.prepare(),{requestDigest}=proof,now=Math.floor(Date.now()/1000);
  const local={email:'owner@example.invalid',deviceId:'test',request,requestDigest,caseAt:now-60,incidentAt:now-120};
  const events=[];
  const ui={review:async()=>kind!=='cancel',signIn:async()=>{events.push('google');if(kind==='google')throw Error('rejected');},
   phone:async()=>{events.push('phone');return kind==='phone'?'':'123456';}};
  const broker={beginOwner112:async()=>({expiresAt:now+180,confirm:async()=>({action:'reconcile-windows-test-112',
   expiresAt:kind==='expired'?now-1:now+90,requestDigest:kind==='wrong decision'?sha('other'):requestDigest})})};
  const archive=f.commit(proof),check=async()=>kind!=='changed';
  let decide;
  const run=async()=>{
   decide=await startOwner112Decision(broker,local,{email:local.email},proof,{},ui);
   return decide(check,current=>archive(current,async moved=>{if(kind==='lost lock'&&moved)throw Error('lost lock');}));
  };
  if(kind!=='success'){
   await assert.rejects(run);assert(fs.existsSync(f.marker));
   if(kind!=='lost lock')assert(!fs.existsSync(f.folder));
   return;
  }
  const result=await run();
  assert.deepEqual(events,['google','phone']);assert.equal(result.operationalReady,false);
  assert.equal(result.automaticReplayAllowed,false);
  assert(!fs.existsSync(f.marker));assert(fs.existsSync(f.selection));assert(fs.existsSync(f.diag));
  for(let i=0;i<7;i++)assert(fs.existsSync(join(f.folder,'original-'+i+'.json')));
  assert.equal(sha(fs.readFileSync(join(f.folder,'.ars-writer-loss.json'))),f.incident.incidentDigest);
  await assert.rejects(()=>decide(check,()=>{}),{reviewCode:'SPENT'});
 });
}
