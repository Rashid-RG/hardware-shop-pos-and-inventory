// Read-only fresh activity observation on the caller's fenced session.
// Does not terminate sessions, grant recovery permission or remove evidence.
export async function assertRecoveryDatabaseIdle(client){
 await client.query('SELECT pg_stat_clear_snapshot()');
 const q=await client.query("SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AS others,(SELECT count(*)::int FROM pg_prepared_xacts WHERE database=current_database()) AS prepared,(SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible");
 const rows=q?.rows;
 if(!Array.isArray(rows)||rows.length!==1||rows[0].others!==0||rows[0].prepared!==0||rows[0].visible!==true)throw Error('Recovery database activity or visibility requires review.');
 return true;
}
