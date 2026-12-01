// Independent transaction-local proof immediately before the writer check.
// PostgreSQL holds this shared transaction fence until COMMIT or ROLLBACK.
export async function verifyTransactionFenceOwnership(query) {
  if (typeof query !== 'function') throw Error('Transaction fence query unavailable.');
  const result = await query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ShareLock' AND granted AND pid=pg_backend_pid()) AS owned", [1642958133, 3]);
  if (result?.rows?.length !== 1 || result.rows[0]?.owned !== true) throw Error('Transaction fence ownership not verified; transaction must roll back.');
}
