import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ownerVerificationEmail} from '../backend/services/businessEmail.mjs';
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
test('business email OTP is distinct from password reset',()=>{
 const mail=ownerVerificationEmail('012345');
 assert.match(mail.text,/012345/);assert.match(mail.text,/10 minutes/);assert.doesNotMatch(mail.text,/reset your password/);
 assert.throws(()=>ownerVerificationEmail('123'));
});
test('owner binding requires local unrestricted role, fresh password, and matching live account',()=>{
 const code=server.slice(server.indexOf('const requireBusinessEmailOwner:'),server.indexOf('// Safe, read-only support snapshot.'));
 assert.match(code,/auth\.scopedShopId\|\|auth\.fixedShopId/);
 assert.match(code,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(code,/user_created_at=\$2 AND email=\$3 AND auth_revision=\$4 AND challenge_id=\$5 AND expires_at>NOW\(\) AND attempts<5/);
 assert.match(code,/timingSafeEqual/);
 assert.match(code,/attempts=attempts\+1/);
 assert.match(code,/ON CONFLICT\(id\) DO NOTHING RETURNING id/);
 assert.match(code,/await client.query\('COMMIT'\);[\s\S]*registrationEmail\(\{name:account.name,verified:true\}\)/);
});
