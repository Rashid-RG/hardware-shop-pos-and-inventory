// Strict, fresh activity observations for desktop recovery review only.
// Other maintenance scopes keep their existing admission rules.
export async function assertDesktopReviewQuiet(client){
 // PostgreSQL may cache statistics within the surrounding transaction.
 await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
 const {rows}=await client.query("SELECT (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet");
 if(rows?.length!==1||rows[0]?.visible!==true||rows[0]?.quiet!==true)throw Error('Database session exclusion not verified.');
}
export async function withExclusiveDesktopReview(client,fence,work){
 if(typeof fence?.assertActive!=='function'||!fence.signal||typeof work!=='function')throw Error('Protected desktop review required.');
 const assertActive=async()=>{
  if(fence.signal.aborted)throw Error('Protected desktop review interrupted.');
  await fence.assertActive();
  await assertDesktopReviewQuiet(client);
  await fence.assertActive();
  if(fence.signal.aborted)throw Error('Protected desktop review interrupted.');
 };
 await assertActive();
 const result=await work(Object.freeze({...fence,assertActive}));
 await assertActive();
 return result;
}
