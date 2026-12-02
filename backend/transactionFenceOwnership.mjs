// Independent transaction-local proof immediately before the writer check.
// PostgreSQL holds this shared transaction fence until COMMIT or ROLLBACK.
export async function verifyTransactionFenceOwnership(query) {
  if (typeof query !== 'function') throw Error('Transaction fence query unavailable.');
  const result = await query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ShareLock' AND granted AND pid=pg_backend_pid()) AS owned", [1642958133, 3]);
  if (result?.rows?.length !== 1 || result.rows[0]?.owned !== true) throw Error('Transaction fence ownership not verified; transaction must roll back.');
}


// Only used by recovery schema stages. The main pool's installed transaction
// fence admits BEGIN and re-verifies the fence and writer before COMMIT.
// Never retry an ambiguous COMMIT; the write-ahead stage intent stays pending.
export async function runRecoverySchemaTransaction(pool,assertProtected,work){
 if(typeof pool?.connect!=='function'||typeof assertProtected!=='function'||typeof work!=='function')throw Error('Recovery schema transaction requires protected scope.');
 await assertProtected();
 const client=await pool.connect();
 let committed=false;
 try{
  await client.query('BEGIN');
  await assertProtected();
  await work(client);
  await assertProtected();
  const result=await client.query('COMMIT');
  if(result?.command!=='COMMIT')throw Error('Recovery schema commit not confirmed.');
  committed=true;
  await assertProtected();
 }catch(error){
  if(!committed)try{await client.query('ROLLBACK');}catch{/* discard uncertain session */}
  throw error;
 }finally{
  client.release(!committed);
 }
}
