import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {databaseCutoverNames,classifyDatabaseCutover,switchDisposableCloudDatabase} from '../scripts/cloud-recovery-database-switch.mjs';
const recoveryId='a'.repeat(32),names=databaseCutoverNames(recoveryId);
const pair={recoveryId,previousOid:'10001',candidateOid:'10002'};
const row=(name,oid,allowConnections=false)=>({name,oid,allowConnections});
test('classify only the exact original and candidate OIDs',()=>{
 assert.equal(classifyDatabaseCutover([row(names.active,pair.previousOid),row(names.candidate,pair.candidateOid)],pair),'previous');
 assert.equal(classifyDatabaseCutover([row(names.active,pair.candidateOid),row(names.previous,pair.previousOid)],pair),'candidate');
 assert.throws(()=>classifyDatabaseCutover([row(names.active,'10003'),row(names.candidate,pair.candidateOid)],pair));
 assert.throws(()=>classifyDatabaseCutover([row(names.active,pair.previousOid),row(names.active,pair.candidateOid)],pair));
 assert.throws(()=>databaseCutoverNames('invalid'));
});
test('reject non-CI database target before SQL execution',async()=>{
 await assert.rejects(switchDisposableCloudDatabase({connectionParameters:{database:'hardware_pos_ars'},query(){assert.fail('SQL must not execute');}},{...pair,direction:'candidate'}),/Disposable/);
});
test('real PostgreSQL cutover retains original records and reverses selection', {skip:process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'},async()=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 const password='ci-cloud-cutover-only';
 const options={host:'127.0.0.1',port:55439,user:'postgres',password,database:'postgres'};
 const admin=new pg.Client(options);await admin.connect();
 try{
  const recoveryId=randomBytes(16).toString('hex'),names=databaseCutoverNames(recoveryId);
  const cluster=(await admin.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0].id;
  await admin.query('CREATE DATABASE "'+names.candidate+'"');
  const put=async(database,value)=>{
   const c=new pg.Client({...options,database});await c.connect();
   try{await c.query('CREATE TABLE recovery_fixture (value text NOT NULL)');await c.query('INSERT INTO recovery_fixture VALUES ($1)',[value]);}finally{await c.end();}
  };
  const get=async database=>{
   const c=new pg.Client({...options,database});await c.connect();
   try{return (await c.query('SELECT value FROM recovery_fixture')).rows[0].value;}finally{await c.end();}
  };
  await put(names.active,'original');await put(names.candidate,'recovered');
  const oid=async name=>(await admin.query('SELECT oid::text AS oid FROM pg_database WHERE datname=$1',[name])).rows[0].oid;
  const previousOid=await oid(names.active),candidateOid=await oid(names.candidate);
  const allow=(name,value)=>admin.query('ALTER DATABASE "'+name+'" ALLOW_CONNECTIONS '+(value?'true':'false'));
  await allow(names.active,false);await allow(names.candidate,false);
  const args={recoveryId,previousOid,candidateOid,systemIdentifier:cluster,signal:new AbortController().signal,assertProtected:async()=>true};
  // Force an interruption between renames; the transaction must restore both names.
  let count=0;
  await assert.rejects(switchDisposableCloudDatabase(admin,{...args,direction:'candidate',assertProtected:async()=>++count<3}),/protection/);
  assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  const selected=await switchDisposableCloudDatabase(admin,{...args,direction:'candidate'});
  assert.equal(selected.startupAllowed,false);assert.equal(await oid(names.active),candidateOid);assert.equal(await oid(names.previous),previousOid);
  await allow(names.active,true);assert.equal(await get(names.active),'recovered');
  await assert.rejects(switchDisposableCloudDatabase(admin,{...args,direction:'previous'}),/reject connections/);
  await allow(names.active,false);
  assert.equal((await switchDisposableCloudDatabase(admin,{...args,direction:'previous'})).selection,'previous');
  assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  await allow(names.active,true);assert.equal(await get(names.active),'original');
 }finally{await admin.end();}
});
