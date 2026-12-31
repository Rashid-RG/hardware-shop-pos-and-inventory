// PostgreSQL commits the receipt and the application changes together. No
// passwords, request bodies, customer details or response bodies are persisted.
import {createHash,randomUUID} from 'node:crypto';
import {operationId,transactionRoutes} from './desktop-transaction-routes.mjs';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validXid=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x)&&BigInt(x)<=18446744073709551615n;
export async function initTransactionReceipts(db){
 await db.query(`CREATE TABLE IF NOT EXISTS public.ars_desktop_write_receipts (
   operation_id UUID PRIMARY KEY, request_digest TEXT NOT NULL, checkpoint_digest TEXT NOT NULL,
   transaction_id TEXT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
   CHECK(length(request_digest)=64 AND length(checkpoint_digest)=64)
 )`);
}
export function operationProof({route,shop,actor,body,path}){
 if(!transactionRoutes.includes(route)||!shop||!actor||!path)throw Error('Missing operation scope.');
 const id=randomUUID();
 return Object.freeze({id,route,fingerprint:digest([id,route,shop,actor.toLowerCase(),path,body]),xid:null});
}
export function assertOperation(proof){
 if(!proof||!operationId(proof.id)||!transactionRoutes.includes(proof.route)||!hex(proof.fingerprint)||
    !(proof.xid===null||validXid(proof.xid))||Object.keys(proof).length!==4)throw Error('Invalid desktop operation.');
}
// Called through the same checked-out client, after all statements and before COMMIT.
export async function writeReceipt(query,proof,checkpoint){
 assertOperation(proof);
 if(!proof.xid||!hex(checkpoint))throw Error('Unbound desktop operation.');
 const saved=await query(`INSERT INTO public.ars_desktop_write_receipts
   (operation_id,request_digest,checkpoint_digest,transaction_id)
   SELECT $1,$2,$3,$4 WHERE pg_current_xact_id_if_assigned()::text=$4 RETURNING operation_id`,
   [proof.id,proof.fingerprint,checkpoint,proof.xid]);
 if(saved.rowCount!==1||saved.rows[0]?.operation_id!==proof.id)throw Error('Transaction receipt unavailable.');
}
export async function inspectOperation(client,proof,checkpoint){
 assertOperation(proof);
 if(!hex(checkpoint))throw Error('Missing operation binding.');
 // One snapshot, one exact operation. A bare xid or a missing row never
 // proves success. The row must originate in the original transaction.
 const result=await client.query(`SELECT CASE WHEN $2::text IS NULL THEN NULL ELSE pg_xact_status($2::xid8) END AS status,
   r.request_digest,r.checkpoint_digest,r.transaction_id,r.xmin::text AS origin
   FROM (SELECT 1) anchor LEFT JOIN public.ars_desktop_write_receipts r ON r.operation_id=$1`,[proof.id,proof.xid]);
 const row=result.rows[0];
 if(result.rows.length===1&&row){
  if(row.status==='committed'&&proof.xid&&row.transaction_id===proof.xid&&
     row.origin===String(BigInt(proof.xid)%4294967296n)&&row.request_digest===proof.fingerprint&&
     row.checkpoint_digest===checkpoint)return {state:'committed',xid:proof.xid};
  // A pre-commit checkpoint is superseded and flushed before a COMMIT can
  // be attempted. It is admissible only under stopped-process exclusion.
  if(row.transaction_id===null&&row.request_digest===null&&row.checkpoint_digest===null&&row.origin===null){
   if(proof.xid&&row.status==='aborted')return {state:'aborted',xid:proof.xid};
   if(proof.xid===null&&row.status===null)return {state:'before-commit',xid:null};
  }
 }
 throw Error('Transaction evidence unresolved.');
}
