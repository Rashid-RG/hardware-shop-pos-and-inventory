import type {Pool} from 'pg';
import {accrueDetailedPayroll} from './payrollPreparation';
import {payAccruedSalary} from './salaryPayments';
import {disburseEmployeeAdvance,repayEmployeeAdvance} from './employeeAdvances';
import {settleStatutoryRemittance} from './statutoryPayments';
import {reportDay} from '../src/utils/reporting';

export type PayrollOperation='accrue'|'salary'|'issue'|'repay'|'remit';
export class PayrollConflict extends Error {}

export async function payrollOptions(db:Pool,shopId:string){
 const day=reportDay(new Date());
 const active=await db.query('SELECT 1 FROM ars_gl_cutover WHERE shop_id=$1 AND posting_enabled AND cutover_date<=$2',[shopId,day]);
 if(!active.rowCount)return {enabled:false,day,accounts:[]};
 const accounts=await db.query(`SELECT f.id,f.name,f.kind FROM ars_financial_accounts f
   JOIN ars_gl_account_mappings m ON m.shop_id=f.shop_id AND m.source_id=f.id AND m.mapping_kind='financialAccount'
   JOIN ars_gl_accounts a ON a.shop_id=m.shop_id AND a.code=m.account_code AND a.active AND a.kind='Asset'
   WHERE f.active AND f.shop_id=$1 AND f.kind IN ('Bank','Office Cash') ORDER BY f.name,f.id`,[shopId]);
 return {enabled:true,day,accounts:accounts.rows};
}

// Only independently approved, policy-bound payroll can create a salary liability.
export async function postPayrollAction(db:Pool,shopId:string,actor:string,op:PayrollOperation,source:string,body:Record<string,unknown>){
 const currentBusinessDate=reportDay(new Date());
 if(body.confirm!==true)throw new PayrollConflict('Review and confirm the posting first.');
 if(op==='accrue')return accrueDetailedPayroll(db,shopId,source,actor,currentBusinessDate);
 const {requestId:id,accountId,evidence,postingDate,amount,expectedOutstanding}=body;
 if(typeof id!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))||
    typeof accountId!=='string'||typeof evidence!=='string'||typeof postingDate!=='string')throw new PayrollConflict('Check the account, date and evidence.');
 const common={id,accountId,evidence,postingDate,currentBusinessDate};
 if(op==='remit'){
   const {fund,period,receiptReference,allocations}=body;
   if((fund!=='EPF'&&fund!=='ETF')||typeof period!=='string'||typeof receiptReference!=='string'||!Array.isArray(allocations))throw new PayrollConflict('Check the remittance and receipt.');
   return settleStatutoryRemittance(db,shopId,actor,{...common,fund,period,receiptReference,allocations});
 }
 if(typeof expectedOutstanding!=='string'||typeof amount!=='string')throw new PayrollConflict('Check the amount and original balance.');
 if(op==='issue'){
   if(amount!==expectedOutstanding)throw new PayrollConflict('Issue the full approved amount.');
   return disburseEmployeeAdvance(db,shopId,actor,{...common,requestId:source,expectedAmount:amount});
 }
 if(op==='repay')return repayEmployeeAdvance(db,shopId,actor,{...common,disbursementId:source,amount,expectedOutstanding});
 if(op!=='salary'||typeof body.accrualId!=='string')throw new PayrollConflict('Choose an accrued salary.');
 return payAccruedSalary(db,shopId,actor,{...common,accrualId:body.accrualId,amount,expectedOutstanding});
}
