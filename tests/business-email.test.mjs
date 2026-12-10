import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {senderIdentity,validSenderPair} from '../backend/services/emailSenderRouting.mjs';
import {invoiceEmail,passwordRecoveryEmail,registrationEmail,validNotificationEmail,ownerVerificationEmail,businessEventEmail,dailyBusinessDigestEmail,businessEmailLogos,recoveryConnectionTestEmail} from '../backend/services/businessEmail.mjs';
test('invoice mail escapes user values, provides plain text and preserves branding',()=>{
 const mail=invoiceEmail({invoice:{invoiceNumber:'10010',customerName:'<img src=x onerror=alert(1)>',date:'2026-12-08T01:00:00Z',total:45750,paymentMethod:'Cash'},shopName:'ARS & Distributors',message:'<script>bad</script>',subject:'Invoice\r\nBcc: unexpected'});
 assert.match(mail.html,/ARS &amp; Distributors/);
 assert.match(mail.html,/&lt;img/);
 assert.doesNotMatch(mail.html,/<script>|<img src=x|<img[^>]*\sonerror\s*=/i);
 assert.deepEqual([...mail.html.matchAll(/<img src="([^"]+)"/g)].map(m=>m[1]),[businessEmailLogos.ars,businessEmailLogos.rsNextward]);
 assert.match(mail.text,/10010/);
 assert.match(mail.text,/LKR 45,750\.00/);
 assert.match(mail.html,/Powered by RS Nextward/);
 assert.doesNotMatch(mail.subject,/[\r\n]/);
});
test('registration template does not claim unverified email is verified',()=>{
 assert.match(registrationEmail({name:'Owner'}).text,/has not yet been verified/);
 assert.match(registrationEmail({name:'Owner',verified:true}).text,/has been verified/);
});
test('OTP remains six digits and recipients must be a single mailbox',()=>{
 assert.match(passwordRecoveryEmail('012345').text,/012345/);
 assert.throws(()=>passwordRecoveryEmail('123'));
 for(const value of ['a@example.com,b@example.com','a@example.com\r\nBcc: b@example.com','Name <a@example.com>','a@example.com; b@example.com'])assert.equal(validNotificationEmail(value),false);
 assert.equal(validNotificationEmail('owner+ars@example.com'),true);
});
test('invalid invoice amount or date is rejected',()=>{
 assert.throws(()=>invoiceEmail({invoice:{invoiceNumber:'1',total:NaN,date:'2026-12-08'}}));
 assert.throws(()=>invoiceEmail({invoice:{invoiceNumber:'1',total:10,date:'invalid'}}));
});

test('every automatic template retains both fixed approved PNG logos and text fallback',()=>{
 const invoice={invoiceNumber:'10010',customerName:'Customer',date:'2026-12-08T01:00:00Z',total:45750,paymentMethod:'Cash'};
 const event={reference:'PAY-1',customerName:'A & B',date:'2026-12-08',amount:500,method:'Cash',invoiceNumber:'10010'};
 const digest={salesDay:'2026-12-08',observedDay:'2026-12-09',invoices:1,cancelled:0,grossInvoiceValue:45750,lowStockCount:0,lowStock:[],cheques:[],backupHealth:'Not verified'};
 const mail=[invoiceEmail({invoice}),passwordRecoveryEmail('012345'),ownerVerificationEmail('012345'),registrationEmail({name:'Owner',verified:true}),registrationEmail({name:'Owner'}),businessEventEmail({...event,kind:'customer-payment'}),businessEventEmail({...event,kind:'invoice-refund'}),businessEventEmail({...event,kind:'partial-sales-return',receivableReduction:100}),dailyBusinessDigestEmail(digest),businessEventEmail({...event,kind:'supplier-payment',supplierName:'Supplier'}),businessEventEmail({...event,kind:'purchase-order-created',supplierName:'Supplier'}),recoveryConnectionTestEmail()];
 for(const m of mail){
  assert.deepEqual([...m.html.matchAll(/<img src="([^"]+)"/g)].map(x=>x[1]),[businessEmailLogos.ars,businessEmailLogos.rsNextward]);
  assert.match(m.html,/alt="ARS logo"/);
  assert.match(m.html,/alt="RS Nextward"/);
  assert.match(m.html,/Powered by RS Nextward/);
  assert.match(m.text,/Powered by RS Nextward/);
  for(const body of [m.html,m.text]){
   assert.equal((body.match(/This is an automatically generated email\. Please do not reply to this message\./g)||[]).length,1);
   assert.match(body,/For assistance, please contact our authorized support team\./);
   assert.ok(body.indexOf('Please do not reply')<body.indexOf('Powered by RS Nextward'));
  }
  assert.match(m.html,/name="viewport"/);
  assert.doesNotMatch(m.html,/<script>|<iframe|<form|data:image|cid:/i);
  assert.ok(m.html.length<100000);
  assert.ok(m.text.length<30000);
 }
 for(const url of Object.values(businessEmailLogos)){
  assert.match(url,/^https:\/\/raw\.githubusercontent\.com\/Rashid-RG\/hardware-shop-pos-and-inventory\/[a-f0-9]{40}\/public\/email\/[a-z-]+\.png$/);
 }
});

test('email logo assets are PNGs and the parent wordmark matches the existing print artwork',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url));
 const ars=read('public/email/ars-distributors.png'),rs=read('public/email/rs-nextward.png');
 const signature=Buffer.from([137,80,78,71,13,10,26,10]);
 for(const b of [ars,rs])assert.deepEqual(b.subarray(0,8),signature);
 assert.equal(ars.readUInt32BE(16),160);
 assert.equal(ars.readUInt32BE(20),160);
 assert.equal(rs.readUInt32BE(16),350);
 assert.equal(rs.readUInt32BE(20),72);
 const source=read('src/utils/rsNextwardPrintLogo.ts').toString();
 assert.equal(rs.toString('base64'),source.match(/rsNextwardLogoBase64='([^']+)'/)[1]);
});

test('recovery connection test uses shared branded no-reply template',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(server,/sendMail\(\{from:senderIdentity\(config,'system'\),to:account\.email,\.\.\.recoveryConnectionTestEmail\(\)\}\)/);
 assert.match(server,/sendMail\(\{from:senderIdentity\(config,'business'\),to:account\.email,\.\.\.recoveryConnectionTestEmail\(\)\}\)/);
 assert.ok(server.indexOf('Business sender not accepted.')<server.indexOf('const iv=randomBytes(12);',server.indexOf('Business sender not accepted.')));
 assert.match(passwordRecoveryEmail('012345').text,/Never share this code/);
 assert.match(ownerVerificationEmail('012345').text,/Never share this code/);
});

test('dual sender selection is deterministic, validates addresses, and preserves legacy configurations',()=>{
 const config={from:'system@example.com',businessFrom:'billing@example.com'};
 assert.equal(senderIdentity(config,'system'),'RS Nextward <system@example.com>');
 assert.equal(senderIdentity(config,'business'),'ARS Distributors <billing@example.com>');
 for(const kind of ['system','business'])assert.equal(senderIdentity({from:'legacy@example.com'},kind),'legacy@example.com');
 for(const invalid of ['SYSTEM@example.com','bad','billing@example.com\r\nBcc:other@example.com','A <billing@example.com>',null]){
  assert.equal(validSenderPair(config.from,invalid),false);
  assert.throws(()=>senderIdentity({...config,businessFrom:invalid},'business'));
 }
 assert.throws(()=>senderIdentity(config,'customer-supplied'));
});
test('server selects system identity for account emails and business identity for invoice sharing and queued business events',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const template of ['passwordRecoveryEmail(code)','ownerVerificationEmail(code)','registrationEmail({name:account.name,verified:true})'])
  assert.ok(server.includes("from:senderIdentity(config,'system'),to:account.email,..."+template));
 assert.match(server,/const fromEmail = configured \? senderIdentity\(configured,'business'\)/);
 assert.match(server,/from:senderIdentity\(config,'business'\),systemFrom:senderIdentity\(config,'system'\)/);
 assert.match(server,/previous\?\.businessFrom&&req\.body\?\.businessSender===undefined/);
});
