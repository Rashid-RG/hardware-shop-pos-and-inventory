// Read-only host-side identity probe. No secrets or connection diagnostics on stdout.
import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
const sql = "SELECT system_identifier::text || ':' || (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS identity FROM pg_control_system()";
async function main() {
  const config = dotenv.parse(readFileSync(process.argv[2]));
  const managed=resolveWindowsMaintenanceDatabase(config);
  if(managed.pilot&&(!/^[a-f0-9]{96}$/.test(config.ARS_WINDOWS_DB_PASSWORD)||managed.host!=='127.0.0.1'))throw new Error('Unsupported installed database configuration');
  const client = new pg.Client({...managed.connection,query_timeout:5000,options:'-c default_transaction_read_only=on'});
  try {
    await client.connect();
    const result = await client.query(sql);
    const identity = result.rows[0]?.identity;
    if (result.rowCount !== 1 || !/^[0-9]{1,20}:[0-9]{1,10}$/.test(identity ?? '')) throw new Error('Invalid identity');
    process.stdout.write(identity + '\n');
  } finally { await client.end(); }
}
main().catch(() => { process.stderr.write('PostgreSQL identity verification failed.\n'); process.exitCode = 1; });
