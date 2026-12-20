// Run the actual server owner lookup and POST handler without starting the POS or Google OAuth.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
import {EventEmitter} from 'node:events';
import {runDriveAuthorization} from '../scripts/drive-setup.mjs';
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
function excerpt(start,end){
 const i=source.indexOf(start),j=source.indexOf(end,i);
 assert.ok(i>=0&&j>i);
 return source.slice(i,j);
}
const code=ts.transpileModule(excerpt('async function verifiedCloudOwner','// Cloud identity')+
 excerpt("app.post('/api/backup/cloud-setup'",'function localCloudRecoveryAllowed'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
test('new Google Drive setup requires an enabled, current owner and saved keys, including after TEST verification',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`CREATE TABLE users(id TEXT,created_at TEXT,email TEXT,role TEXT);
 CREATE TABLE ars_business_email_owner(id TEXT,user_id TEXT,user_created_at TEXT,email TEXT,revision TEXT,enabled INTEGER);
 INSERT INTO users VALUES ('1','created','owner@example.com','Super Admin')`);
 const email='owner@example.com';
 let handler,calls=0,allowed=true;
 const activities=[];
 const deps={
  runDriveAuthorization,
  beginDesktopActivity:category=>{activities.push(category);return ok=>activities.push(ok);},
  app:{post:(_,role,fn)=>{handler=fn}},requireRole:roles=>assert.deepEqual(roles,['Super Admin']),
  pool:{query:async(sql,args)=>({rows:db.prepare(sql.replace('$1','?')).all(...args)})},
  cloudWizardAvailable:()=>allowed,validNotificationEmail:value=>value===email,backupRoot:'fixture',
  readInstalledCloudSchedule:async()=>null,
  configureFreshDrive:async opts=>{
   calls++;
   assert.equal(opts.signal.aborted,false);
   assert.equal(opts.expectedOwnerEmail,email);
   assert.equal(opts.recoveryOnly,false);
   assert.equal(await opts.verifyOwnerStillCurrent(),true);
   db.exec("UPDATE ars_business_email_owner SET revision='changed'");
   assert.equal(await opts.verifyOwnerStillCurrent(),false);
   allowed=false;
   assert.equal(opts.stillAllowed(),false);
  }
 };
 Function(...Object.keys(deps),'let manualBackupRunning=false,writerActivityEpoch=0;'+code)(...Object.values(deps));
 async function attempt(confirmation='SAVED RECOVERY KEYS'){
  let status=200;
  const res=Object.assign(new EventEmitter(),{set(){},status(n){status=n;return this},json(){return status}});
  return handler({authUser:{email},body:{confirmation,password:'a'.repeat(64),salt:'b'.repeat(64)}},res);
 }
 assert.equal(await attempt(),409);
 db.exec("INSERT INTO ars_business_email_owner VALUES ('owner','1','created','owner@example.com','original',0)");
 assert.equal(await attempt(),409);
 db.exec('UPDATE ars_business_email_owner SET enabled=1');
 assert.equal(await attempt('missing'),400);
 assert.equal(calls,0);
 assert.equal(await attempt(),200);
 assert.equal(calls,1);
 assert.deepEqual(activities,['background',true]);
 assert.equal(await attempt(),403);
});
