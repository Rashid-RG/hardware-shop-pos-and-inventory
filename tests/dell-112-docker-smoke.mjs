import assert from 'node:assert/strict';
import pg from 'pg';
import {disposableDatabase} from './dell-112-docker.mjs';
const temp=await disposableDatabase();
try {
 const client=new pg.Client({connectionString:temp.conn,connectionTimeoutMillis:5000});
 try{
  await client.connect();
  assert.equal((await client.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0].id,temp.systemIdentifier);
  assert.equal((await client.query("SELECT * FROM pg_tables WHERE schemaname='public'")).rowCount,0);
 }finally{await client.end();}
}finally{temp.cleanup();}
