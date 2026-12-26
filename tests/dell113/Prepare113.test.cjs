// Synthetic data only. No database, installed app or user signing material.
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {join}=path,assert=require('node:assert/strict');
const {manifest,hash,tableDigest,release,incident,compare,build,checkFiles,checkPrepared,identity,quiet}=require('./Prepare113.cjs');
const write=(p,b)=>fs.writeFileSync(p,typeof b==='string'||Buffer.isBuffer(b)?b:JSON.stringify(b));
const mkdir=p=>fs.mkdirSync(p,{recursive:true});
const root=fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()),'lab113-')),state=join(root,'state'),rt=join(state,'runtime'),control=join(state,'desktop-control');
const backups=join(rt,'backups'),reports=join(rt,'recovery-backup-tests');
for(const d of [backups,reports,control])mkdir(d);
const loss=join(rt,'.ars-writer-loss.json'),drain=join(rt,'.ars-writer-drain.json');
const marker={schema:1,reason:'writer-lease-lost',reconciliationRequired:true,pid:123,recordedAt:'2026-01-01T00:00:00Z'};
write(loss,marker);
const id=hash(fs.readFileSync(loss));
write(drain,{schema:1,kind:'incident-session-drained',pid:123,incidentDigest:id,poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false});
const name='ars-fixture-v2-with-uploads',dump=join(backups,name+'.dump'),zip=join(backups,name+'-uploads.zip'),meta=join(backups,name+'.manifest.json');
const counts='customers sales_transactions sales_transaction_items ars_invoice_requests ars_invoice_due_dates ars_gl_sales_returns customer_credit_payments supplier_payments ars_financial_movements ars_customer_cheques ars_supplier_cheques ars_historical_receivable_payments ars_historical_payable_payments ars_gl_journals ars_gl_lines ars_gl_import_settlements ars_gl_salary_payments ars_partner_capital_entries ars_editable_invoice_drafts'.split(' ');
while(counts.length<125)counts.push('table'+counts.length);
const tables=Object.fromEntries(counts.map(n=>[n,{rows:n==='customers'?3:0,sha256:hash(n)}]));
write(dump,'disposable test bytes');write(zip,'simulated archive');
write(meta,{version:1,archive:path.basename(dump),dumpSha256:hash(fs.readFileSync(dump)),tables});
for(const p of [dump,zip,meta])write(p+'.sha256',hash(fs.readFileSync(p))+'  '+path.basename(p)+'\r\n');
const report=join(reports,'fixture.json');
const r={schema:1,state:'fresh-incident-backup-verified',incidentDigest:id,archive:path.basename(dump),archiveSha256:hash(fs.readFileSync(dump)),tableSetDigest:tableDigest(tables),tableCount:125,observationOnly:true,recordedAt:'2026-01-01T01:00:00Z',startupAllowed:false,recoveryAllowed:false,liveRestorePerformed:false,accountingVerified:false};
write(report,r);
const before=incident(state);
function rejectChange(p,b,pattern){
 const original=fs.readFileSync(p);write(p,b);assert.throws(()=>incident(state),pattern);write(p,original);
}
async function test(){
 rejectChange(dump,'damaged',/checksum/);
 rejectChange(zip,'damaged uploads',/checksum/);
 rejectChange(meta,'{}',/checksum/);
 rejectChange(drain,{},/Drain/);
 rejectChange(report,{...r,incidentDigest:hash('different')},/unavailable/);
 rejectChange(report,{...r,archive:'../bad-with-uploads.dump'},/report differs/);
 rejectChange(loss,{...marker,reason:'interrupted-write'},/incident differs/);
 const pending=join(control,'commit-intent-fixture.json');
 write(pending,'pending');assert.throws(()=>incident(state),/Pending transaction/);assert.equal(fs.readFileSync(pending,'utf8'),'pending');fs.unlinkSync(pending);
 const block=join(control,'maintenance.json');write(block,'{}');assert.throws(()=>quiet(state),/Maintenance/);fs.unlinkSync(block);
 const sql=[],db={query:async q=>{sql.push(q);return {rows:[{ok:true}]};}};
 const good=()=>({state:'no-activity-observed',identityMatched:true,otherSessions:0,preparedTransactions:0,applicationLocks:0});
 assert.equal(await compare(db,{},r,good,()=>tables),3);
 assert.equal(sql[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(sql.at(-1),'ROLLBACK');
 await assert.rejects(compare(db,{},r,()=>({...good(),preparedTransactions:1}),()=>tables),/pending transaction/);
 await assert.rejects(compare(db,{},r,good,()=>({...tables,customers:{rows:4}})),/differs/);
 assert.equal(sql.at(-1),'ROLLBACK');assert.deepEqual(incident(state),before);
 console.log('PASS: valid evidence, damaged backups, incident, transaction, maintenance and snapshot checks');
 const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const key=publicKey.export({type:'spki',format:'pem'}),pin=hash(publicKey.export({type:'spki',format:'der'}));
 const raw=Buffer.from(JSON.stringify(manifest)),sig=crypto.sign('sha256',raw,privateKey);
 const bundle=join(root,'input');mkdir(bundle);write(join(bundle,'manifest.json'),raw);write(join(bundle,'manifest.sig'),Buffer.alloc(256));
 assert.throws(()=>release(bundle,key,pin),/signature/);
 write(join(bundle,'manifest.sig'),sig);assert.throws(()=>release(bundle,key),/trust/);
 write(join(bundle,'release.zip'),'wrong archive');assert.throws(()=>release(bundle,key,pin),/Wrong release/);
 console.log('PASS: wrong key, signature and release archive rejected');
 if(process.argv[2]==='--windows-build'){
  assert.equal(process.platform,'win32');
  const project=join(process.env.RUNNER_TEMP,'app110');
  checkFiles(project);
  const source=join(process.env.RUNNER_TEMP,'input','release.zip');
  fs.copyFileSync(source,join(bundle,'release.zip'));
  const assets=release(bundle,key,pin);
  let checks=0;
  const recheck=async()=>{checks++;assert.deepEqual(incident(state),before);};
  const b=await build(project,root,assets,recheck);
  assert.equal(checks,3);
  assert.deepEqual(checkPrepared(b.target,assets),b.fp);
  assert.equal(fs.existsSync(join(state,'prepared-releases')),false);
  assert.deepEqual(incident(state),before);
  console.log('PASS: isolated Windows 1.1.0 tools prepared pinned 1.1.3; evidence retained, active state unchanged');
 }
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
