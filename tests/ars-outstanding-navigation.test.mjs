import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/components/OutstandingWorkspace.tsx',import.meta.url),'utf8');
test('outstanding navigation groups retain all original eight destinations',()=>{
 const definition=source.slice(source.indexOf('const groups:'),source.indexOf('type Bill='));
 const ids=Array.from(definition.matchAll(/sections:\[([^\]]+)\]/g),m=>Array.from(m[1].matchAll(/'([^']+)'/g),x=>x[1])).flat();
 assert.deepEqual(ids.sort(),['overview','customers','suppliers','historical','payments','cheques','sheets','reports'].sort());
 for(const id of ids)assert.ok(source.includes("tab==='"+id+"'"),'Missing section '+id);
 assert.match(source,/activeGroup.sections.includes\(id\)/);
});
test('payment history filters exact customer and branch and exports every matching record',()=>{
 // Scope before classifying so other branches cannot affect refunds or forecasts.
 assert.match(source,/const classified=payments\.filter\(p=>p\.shopId===shopId\)\.map\(/);
 assert.match(source,/const rows=classified\.filter\(x=>\(!reviewOnly\|\|x\.classification==='Review'\)&&\(!paymentCustomer\|\|x\.customerId===paymentCustomer\)&&inReportPeriod\(x\.date,paymentFrom,paymentTo\)/);
 assert.match(source,/const collectionTotals=summarizeCollections\(rows\)/);
 assert.match(source,/setReviewOnly\(!!request\.reviewOnly\)/);
 assert.match(source,/aria-label="Filter collections by customer"/);
 assert.match(source,/rows:rows.map/);
 assert.match(source,/rows.slice\(0,paymentLimit\).map/);
 assert.match(source,/setPaymentLimit\(50\)/);
 assert.match(source,/Show 50 more payments/);
});
test('payment history, reminders and planning are dedicated sections',()=>{
 assert.match(source,/paymentSection==='history'&&/);
 assert.match(source,/paymentSection==='reminders'&&<WhatsAppReminderPanel/);
 assert.match(source,/paymentSection==='planning'&&r&&<OutstandingPlanningPanel/);
 assert.match(source,/canManage=\{role==='Super Admin'\}/);
});
