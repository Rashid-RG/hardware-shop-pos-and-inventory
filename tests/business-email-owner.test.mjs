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

test('registration OTP starts only from matching successful unrestricted administrator login',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 const login=app.slice(app.indexOf('const handleLogin = async'),app.indexOf('const handleLogin = async')+4000);
 const approved=login.indexOf('const user: AuthUser = data.user');
 const match=login.indexOf('user.email.toLowerCase()===registrationEmailPending',approved);
 const request=login.indexOf('beginRegistrationEmailVerification(token,user.email,loginPassword)',match);
 assert.ok(approved>=0&&match>approved&&request>match);
 assert.match(login.slice(match,request),/user.role==='Super Admin'.*!user.scopedShopId.*!user.fixedShopId/);
 const helper=panel.slice(panel.indexOf('export async function beginRegistrationEmailVerification'),panel.indexOf('export default function BusinessEmailPanel'));
 assert.match(helper,/status\.verified!==false\|\|status\.transportConfigured!==true/);
 assert.match(helper,/status\.email\.toLowerCase\(\)!==email\.toLowerCase\(\)/);
 assert.match(helper,/currentPassword,reactivate:false/);
 assert.doesNotMatch(helper,/localStorage|sessionStorage|console\./);
 assert.match(panel,/const initial=registrationVerification\?\?/);
 assert.match(app,/Finish later/);
});
