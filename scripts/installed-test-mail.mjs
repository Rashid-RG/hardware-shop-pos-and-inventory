// Optional TEST enrollment for an already installed desktop. No invitation,
// password or email is persisted here. The relay must still approve the device.
import {randomUUID,createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {lstatSync,writeFileSync} from 'node:fs';
import {readDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';

const approved='3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed';
// Public TEST service location only. Recheck the existing pin even for
// the packaged default. No provider or registration secrets ship with ERP.
const signupOrigin='https://ars-mail-relay-staging.e2145286.workers.dev';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
function check(value){if(!value)throw Error('Review the protected TEST mail profile.');}
function present(file){
 try{lstatSync(file);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}
}
function registration(root){
 const file=join(dirname(root),'runtime-registration.json');
 const {raw,digest}=readDesktopEvidence(file);
 const data=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
 check(data.schema===1&&data.kind==='windows-fresh-runtime-registration'&&data.runtime.toLowerCase()===root.toLowerCase()&&data.activationAllowed===false);
 check(readDesktopEvidence(join(dirname(root),'desktop-control','database-binding.json')).digest===data.databaseBindingDigest);
 return digest;
}
function reviewProfile(record,binding){
 check((record?.schema===1||record?.schema===2)&&typeof record.id==='string'&&uuid.test(record.id)&&record.binding===binding);
 check(typeof record.origin==='string'&&digest(record.origin)===approved&&new URL(record.origin).origin===record.origin&&record.origin.startsWith('https://'));
 return {ARS_MANAGED_MAIL_ORIGIN:record.origin,ARS_MANAGED_MAIL_BOOTSTRAP_ID:record.id,
  ARS_MANAGED_MAIL_STAGING:'true',ARS_MANAGED_MAIL_STAGING_ENROLLMENT:'true',
  ARS_MANAGED_MAIL_STAGING_ACTIVATION:'true',ARS_MANAGED_MAIL_STAGING_DELIVERY:'false',
  ARS_MANAGED_MAIL_STAGING_CUSTOMER_VERIFICATION:'false',ARS_MANAGED_MAIL_STAGING_RECOVERY:'false',
  ARS_MANAGED_MAIL_STAGING_RENEWAL:'false'};
}
export function installedTestMail(root,home,env){
 const file=join(root,'managed-test-mail-v1.json');
 const clean=()=>!Object.keys(env).some(k=>k.toUpperCase().startsWith('ARS_MANAGED_MAIL_'))&&
  !present(join(root,'ars-email-recovery.enc'))&&env.PASSWORD_RECOVERY_ENABLED!=='true';
 const read=()=>{
  check(clean());
  const record=JSON.parse(readDesktopEvidence(file,1024).raw.toString('utf8'));
  const settings=reviewProfile(record,registration(root));
  signup=record.schema===2;
  return settings;
 };
 const input=()=>{
  check(clean()&&!present(file));
  const {raw,digest}=readDesktopEvidence(join(home,'Downloads','ARS-Dell-TEST-Mail.txt'),51);
  check(digest===approved);
  return {schema:1,binding:registration(root),origin:raw.toString('ascii')};
 };
 const signupInput=()=>{
  check(clean()&&!present(file)&&digest(signupOrigin)===approved);
  return {schema:2,binding:registration(root),origin:signupOrigin};
 };
 let id,signup=false;
 function load(){
  if(!present(file))return;
  const settings=read();
  Object.assign(env,settings);
  id=settings.ARS_MANAGED_MAIL_BOOTSTRAP_ID;
 }
 return {
  load,
  id:()=>id,
  available(){try{input();return true;}catch{return false;}},
  signupAvailable(){try{signupInput();return true;}catch{return false;}},
  signup:()=>signup&&!!id,
  prepare(selfService=false){
   const data=selfService?signupInput():input(),record={...data,id:randomUUID()};
   reviewProfile(record,data.binding);
   writeFileSync(file,JSON.stringify(record),{flag:'wx',mode:0o600,flush:true});
   load();
   check(id===record.id);
  }
 };
}
