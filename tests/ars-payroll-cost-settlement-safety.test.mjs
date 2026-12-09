import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {calculatePayroll,earnedPayrollCost}=await tsImport('../backend/payrollCalculation.ts',import.meta.url);
const {planDetailedPayrollJournal}=await tsImport('../backend/payrollJournalPlan.ts',import.meta.url);
const {assertSalaryPaymentHistory}=await tsImport('../backend/salaryPayments.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const decimal=n=>(n/100).toFixed(2);
const input=(base,extra,leave,advance)=>{
 const gross=base+extra,earned=gross-leave;
 return {baseSalary:decimal(base),earnings:extra?[{id:'allow',kind:'Allowance',amount:decimal(extra),evidence:'CI'}]:[],deductions:[...(leave?[{id:'leave',kind:'UnpaidLeave',amount:decimal(leave),evidence:'CI'}]:[]),...(advance?[{id:'advance:a',kind:'AdvanceRecovery',amount:decimal(advance),evidence:'CI'}]:[])],contributions:[{id:'statutory-employee-epf',party:'Employee',basis:decimal(earned),rateBasisPoints:800,evidence:'CI synthetic policy'},{id:'statutory-employer-epf',party:'Employer',basis:decimal(earned),rateBasisPoints:1200,evidence:'CI synthetic policy'},{id:'statutory-employer-etf',party:'Employer',basis:decimal(earned),rateBasisPoints:300,evidence:'CI synthetic policy'}],policyReference:'statutory-policy:ci'};
};
test('earned payroll costs equal journal expense, with independent integer-cent reference',()=>{
 let cases=0;
 for(let base=100;base<=300;base+=5)for(let extra=0;extra<=20;extra+=5)for(let leave=0;leave<=20;leave+=2)for(let advance=0;advance<=10;advance+=5){
  const i=input(base,extra,leave,advance),earned=base+extra-leave;
  const rounded=rate=>Math.floor((earned*rate+5000)/10000);
  const expected=earned+rounded(1200)+rounded(300);
  const calc=calculatePayroll(i),cost=earnedPayrollCost(i),plan=planDetailedPayrollJournal(i);
  assert.equal(cost.earnedSalary,decimal(earned));
  assert.equal(cost.employerCost,decimal(expected));
  assert.equal(plan.employerCost,cost.employerCost);
  assert.equal(calc.employerCost,decimal(expected+leave));
  assert.equal(calc.netSalary,decimal(earned-advance-rounded(800)));
  assert.equal(plan.lines.reduce((sum,l)=>sum+Math.round(Number(l.debit)*100)-Math.round(Number(l.credit)*100),0),0);
  cases++;
 }
 assert.equal(cases,6765);
});
test('prior salary settlement evidence requires matching unreversed journal and one movement',async()=>{
 let count=0;const calls=[];
 const c={query:async(sql,args)=>{calls.push({sql,args});return {rowCount:count};}};
 await assertSalaryPaymentHistory(c,'shop','salary','2100');
 assert.deepEqual(calls[0].args,['shop','salary','2100']);
 assert.match(calls[0].sql,/j.source_kind='SalaryPayment'/);
 assert.match(calls[0].sql,/v.source_kind='Reversal'/);
 assert.match(calls[0].sql,/l.account_code=\$3\)=p.amount/);
 assert.match(calls[0].sql,/m.amount=-p.amount AND m.effective_date=p.posting_date/);
 assert.match(calls[0].sql,/COUNT\(\*\)/);
 count=1;
 await assert.rejects(assertSalaryPaymentHistory(c,'shop','salary','2100'),/evidence requires reconciliation/);
});
test('report retains saved snapshot verification but displays earned cost',()=>{
 const s=read('backend/monthlyPayrollReport.ts');
 assert.match(s,/employerCost:earnedPayrollCost\(input\).employerCost/);
 assert.match(s,/canonical\(calc\)!==canonical\(r.results\)/);
 assert.match(s,/\['employerCost','employer_cost'\]/);
});
test('salary and payroll recovery posting retain transaction guards',()=>{
 const s=read('backend/salaryPayments.ts'),p=read('backend/payrollPreparation.ts');
 assert.ok(s.indexOf('await assertSalaryPaymentHistory')<s.indexOf('await postJournal'));
 assert.match(s,/from_account_id=\$2 AND status='Pending'/);
 assert.match(p,/r.disbursement_id=\$2 AND r.journal_id=j.source_id/);
 assert.match(p,/disbursement_id=\$2 AND posting_date>\$3::date/);
 assert.match(s,/ROLLBACK/);assert.match(p,/ROLLBACK/);
});
