// Test fixture only. Either the held revision or the active draft can be
// the first read. Match the actual lock owner, relation and reader mode.
export async function blockedDraftReader(locker) {
  await locker.query('SELECT pg_stat_clear_snapshot()');
  const {rows}=await locker.query(`SELECT a.pid FROM pg_stat_activity a
    JOIN pg_locks l ON l.pid=a.pid AND l.database=a.datid
    WHERE a.datname=current_database() AND a.usename=current_user
      AND a.state='active' AND a.wait_event_type='Lock'
      AND l.locktype='relation' AND l.relation='public.ars_editable_invoice_drafts'::regclass
      AND l.mode='AccessShareLock' AND NOT l.granted
      AND pg_backend_pid()=ANY(pg_blocking_pids(a.pid))`);
  return rows.length===1 ? rows[0].pid : null;
}
