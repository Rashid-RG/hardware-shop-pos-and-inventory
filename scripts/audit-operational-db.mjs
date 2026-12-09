// Explicit opt-in, read-only diagnostic. Never loads a default/demo database.
import pg from 'pg';
import {tsImport} from 'tsx/esm/api';
const shopId=process.argv[2];
if(!shopId||!process.env.DATABASE_URL||process.argv.length!==3){
 console.error('Usage: set DATABASE_URL to the intended database, then run node scripts/audit-operational-db.mjs <shop-id>');
 process.exitCode=2;
}else{
 const {auditOperationalRelationships,auditOperationalSchema}=await tsImport('../backend/operationalDatabaseAudit.ts',import.meta.url);
 const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
 let connected=false;
 try{
  await client.connect();connected=true;
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout='30s'");
  await client.query("SET LOCAL lock_timeout='3s'");
  const relationships=await auditOperationalRelationships(client,shopId);
  const schema=await auditOperationalSchema(client);
  const report={relationships,schema,requiresReview:relationships.requiresReview||schema.missingTables.length>0||schema.missingPrimaryKeys.length>0||schema.unvalidatedConstraints.length>0||schema.invalidIndexes.length>0,complete:false};
  await client.query('ROLLBACK');
  console.log(JSON.stringify(report,null,2));
  if(report.requiresReview)process.exitCode=1;
 }catch{
  // Avoid printing database credentials or connection strings in diagnostics.
  console.error('Relationship audit could not complete. Verify the database connection and schema; no repair attempted.');
  process.exitCode=2;
 }finally{
  if(connected){await client.query('ROLLBACK').catch(()=>{});await client.end().catch(()=>{});}
 }
}
