import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceEmail,passwordRecoveryEmail,registrationEmail,validNotificationEmail} from '../backend/services/businessEmail.mjs';
test('invoice mail escapes user values, provides plain text and preserves branding',()=>{
 const mail=invoiceEmail({invoice:{invoiceNumber:'10010',customerName:'<img src=x onerror=alert(1)>',date:'2026-12-08T01:00:00Z',total:45750,paymentMethod:'Cash'},shopName:'ARS & Distributors',message:'<script>bad</script>',subject:'Invoice\r\nBcc: unexpected'});
 assert.match(mail.html,/ARS &amp; Distributors/);
 assert.match(mail.html,/&lt;img/);
 assert.doesNotMatch(mail.html,/<img|<script>/);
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
