import test from 'node:test';
import assert from 'node:assert/strict';
import {reportColumnWidths,reportMetricColumns,reportGrandTotal} from '../src/utils/businessReportLayout.ts';
const report={title:'Customer outstandings — bill register',filename:'outstanding',period:'Current balance',headers:['Bill date','Bill no.','Customer','Due date','Bill amount (LKR)','Paid (LKR)','Outstanding (LKR)','Overdue days','Status','Last payment date','Recorded sales by'],rows:[['2026-12-01','ARS-INV-26-10010','North Road Hardware','2026-12-31',7000,0,7000,0,'Not overdue','—','Representative'],['2026-12-02','ARS-INV-26-10011','Central Builders Supply','Not set',3300,0,3300,'Unknown','No due date','—','Representative']],moneyColumns:[4,5,6]};
test('five summary metrics fit one row and measured bill references receive enough space',()=>{
 assert.equal(reportMetricColumns(5),5);
 const widths=reportColumnWidths(report,778,v=>v.length*4.2);
 assert.equal(widths.length,11);
 assert.ok(Math.abs(widths.reduce((a,b)=>a+b,0)-778)<1e-7);
 assert.ok(widths[1]>=report.rows[0][1].length*4.2+9);
});
test('grand total is restricted to explicit additive columns and does not invent values',()=>{
 const total=reportGrandTotal(report);
 assert.equal(total[0],'TOTAL');
 assert.deepEqual(total.slice(4,7),[10300,0,10300]);
 assert.equal(total[7],'');
 assert.equal(reportGrandTotal({...report,title:'Running account balance'}),null);
 assert.equal(reportGrandTotal({...report,rows:[]}),null);
 assert.equal(reportGrandTotal({...report,rows:[report.rows[0].map((v,i)=>i===4?'Unknown':v)]}),null);
});
