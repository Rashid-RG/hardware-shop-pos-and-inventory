import test from 'node:test';
import assert from 'node:assert/strict';
import {isCustomerNotificationKind,customerNotificationRoute,customerNotificationEnabled,customerNotificationBodyLimit} from '../cloud/mail-relay/customer-notification-policy.mjs';
const policy=[
 ['invoice',null,true],['payment-receipt',null,false],['registration','REGISTRATION',false],['quotation','QUOTATION',true],['cheque-status','CHEQUE',false],['upcoming-reminder','REMINDER',false],['due-reminder','REMINDER',false],['overdue-reminder','REMINDER',false],['monthly-statement','STATEMENT',true],['settled-account','SETTLEMENT',false],['invoice-cancellation','RETURN',false],['partial-return','RETURN',false],['fifo-receipt','FIFO',false],['refund-payment','REFUND',false]
];
for(const [suffix,family,pdf] of policy)test('staging policy: '+suffix,()=>{
 const kind='customer-'+suffix,env={MAIL_RELAY_MODE:'staging',MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
 if(family)env['MAIL_CUSTOMER_'+family+'_ENABLED']='true';
 for(const [path,operation] of [['','submit'],['/status','inspect']]){
  const route=customerNotificationRoute('/v1/customer-notifications/'+kind+path);
  assert.deepEqual(route,{kind,operation});
  assert.equal(customerNotificationBodyLimit(route),operation==='inspect'?4096:pdf?7*1024*1024:128*1024);
  assert.equal(customerNotificationEnabled(env,route.kind),true);
  assert.equal(customerNotificationEnabled({...env,MAIL_RELAY_MODE:'production'},route.kind),false);
  assert.equal(customerNotificationEnabled({...env,MAIL_CUSTOMER_FINANCIAL_ENABLED:false},route.kind),false);
  assert.equal(customerNotificationEnabled({...env,MAIL_CUSTOMER_FINANCIAL_ENABLED:true},route.kind),false);
  if(family)assert.equal(customerNotificationEnabled({...env,['MAIL_CUSTOMER_'+family+'_ENABLED']:undefined},route.kind),false);
 }
});
test('unknown, inherited and malformed paths and operations fail closed',()=>{
 for(const value of ['constructor','toString','customer-unknown','customer-invoice/','customer-invoice/status/','customer-invoice?status','customer%2dinvoice','Customer-invoice','']){
  assert.equal(customerNotificationRoute('/v1/customer-notifications/'+value),null);
  assert.equal(isCustomerNotificationKind(value),false);
  assert.equal(customerNotificationEnabled({MAIL_RELAY_MODE:'staging',MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'},value),false);
 }
 assert.equal(customerNotificationBodyLimit({kind:'customer-invoice',operation:'other'}),0);
 assert.equal(customerNotificationBodyLimit(null),0);
 assert.equal(customerNotificationEnabled(null,'customer-invoice'),false);
});
