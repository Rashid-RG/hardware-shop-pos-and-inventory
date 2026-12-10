import type {PoolClient} from 'pg';

import {clearedCustomerChequeEvidence} from './services/clearedCustomerChequeEvidence.mjs';
export {clearedCustomerChequeEvidence};

export async function assertClearedCustomerChequeEvidence(c:PoolClient,shopId:string,chequeId:string){
 const row=(await c.query(`SELECT (${clearedCustomerChequeEvidence}) AS verified FROM ars_customer_cheques q WHERE q.shop_id=$1 AND q.id=$2`,[shopId,chequeId])).rows[0];
 if(row?.verified!==true)throw Error('Cleared cheque payment evidence requires reconciliation.');
}
