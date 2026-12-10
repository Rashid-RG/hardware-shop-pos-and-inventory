import test from 'node:test';
import assert from 'node:assert/strict';
import {businessEmailLogos,validNotificationEmail,invoiceEmail,customerRegistrationConfirmationEmail,customerQuotationEmail,customerPaymentReceiptEmail,customerFifoReceiptEmail,customerChequeStatusEmail,customerOutstandingReminderEmail,customerMonthlyStatementEmail,customerSettledAccountEmail,customerSalesReturnEmail,customerRefundPaymentEmail,customerMailboxVerificationEmail} from '../backend/services/businessEmail.mjs';
const customerName='CI <img src=x onerror=alert(1)> & Hardware',date='2026-12-10',shop='ARS Distributors',invoiceNumber='10010';
const common={customerName,date,invoiceNumber,reference:'CI-1',amount:40};
const cases=[
 ['registration',()=>customerRegistrationConfirmationEmail({customerName},shop),/not an application login or credit approval/],
 ['invoice',()=>invoiceEmail({invoice:{...common,total:100,paymentMethod:'Credit Account'},shopName:shop}),/invoice PDF attached/],
 ['quotation',()=>customerQuotationEmail({customerName,quoteNumber:'QTN-1',day:date,validUntil:null,total:100,attached:true},shop),/not a sales invoice/],
 ['payment receipt',()=>customerPaymentReceiptEmail({...common,method:'Cash',balanceAfter:60,balanceScope:'invoice'},shop),/Remaining invoice balance at payment/],
 ['FIFO receipt',()=>customerFifoReceiptEmail({...common,method:'Cash',balanceAfter:60,billCount:2,saleAmount:25,historicalAmount:15},shop),/Historical credit bills/],
 ['cheque status',()=>customerChequeStatusEmail({...common,status:'Deposited'},shop),/not a confirmed payment/],
 ...['upcoming-reminder','due-reminder','overdue-reminder'].map(kind=>[kind,()=>customerOutstandingReminderEmail({customerName,kind,day:date,accountBalance:100,reminderAmount:40,billCount:1},shop),/Total account outstanding/]),
 ['monthly statement',()=>customerMonthlyStatementEmail({customerName,from:'2026-11-01',to:'2026-11-30',opening:100,debit:40,credit:30,closing:110,attached:true},shop),/not necessarily the current amount due/],
 ['settled account',()=>customerSettledAccountEmail({customerName,day:date,collectedAmount:40},shop),/Outstanding at settlement: LKR 0.00/],
 ['invoice cancellation',()=>customerSalesReturnEmail({...common,kind:'invoice-cancellation'},shop),/not confirmation that cash has been refunded/],
 ['partial return',()=>customerSalesReturnEmail({...common,kind:'partial-return',receivableReduction:40},shop),/Receivable reduction/],
 ['refund payment',()=>customerRefundPaymentEmail({...common,eventId:'CI-1',invoiceTotal:100,refundAmount:40,debtCancelled:60,cashAmount:20,bankTransferAmount:10,clearedChequeAmount:10},shop),/Cancelled debt is not an additional refund payment/]
];
for(const [kind,render,meaning] of cases)test('customer email branding and financial wording: '+kind,()=>{
 const mail=render();
 assert.match(mail.subject,/ARS Distributors/);assert.doesNotMatch(mail.subject,/[\x00-\x1f\x7f]/);
 assert.deepEqual([...mail.html.matchAll(/<img src="([^"]+)"/g)].map(m=>m[1]),[businessEmailLogos.ars,businessEmailLogos.rsNextward]);
 assert.match(mail.html,/alt="ARS logo"/);assert.match(mail.html,/alt="RS Nextward"/);
 assert.match(mail.html,/name="viewport"/);assert.match(mail.html,/max-width:600px/);
 assert.match(mail.html,/&lt;img src=x onerror=alert\(1\)&gt; &amp; Hardware/);
 assert.doesNotMatch(mail.html,/<img src=x|<script|<iframe|<form|data:image|cid:/i);
 assert.match(mail.text,meaning);
 for(const body of [mail.html,mail.text]){
  assert.ok(body.includes('ARS Distributors'));
  assert.equal((body.match(/This is an automatically generated email\. Please do not reply to this message\./g)||[]).length,1);
  assert.ok(body.indexOf('Please do not reply')<body.indexOf('Powered by RS Nextward'));
  assert.match(body,/For assistance, please contact our authorized support team\./);
 }
 assert.ok(mail.html.length<100000);assert.ok(mail.text.length<30000);
});
test('mailbox verification has both logos, plain text, explicit expiry and no code in subject',()=>{
 const mail=customerMailboxVerificationEmail('012345');
 assert.deepEqual([...mail.html.matchAll(/<img src="([^"]+)"/g)].map(m=>m[1]),[businessEmailLogos.ars,businessEmailLogos.rsNextward]);
 assert.match(mail.text,/012345/);assert.match(mail.text,/10 minutes/);assert.doesNotMatch(mail.subject,/012345/);
 assert.match(mail.text,/Please do not reply/);assert.match(mail.html,/Powered by RS Nextward/);
});
test('single-mailbox validator rejects every ASCII control character',()=>{
 assert.equal(validNotificationEmail('owner+ars@example.com'),true);
 for(const n of [...Array.from({length:32},(_,i)=>i),127])assert.equal(validNotificationEmail('a'+String.fromCharCode(n)+'b@example.com'),false,'code '+n);
});
