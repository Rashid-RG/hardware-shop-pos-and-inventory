import {workersOrigin} from '../cloud/production/boundary.mjs';

// The production service is selected by the build, never by a browser request.
// A configured TEST service may not target either reserved production role.
export function desktopRecoveryProfile(build,env){
 if(build&&Object.hasOwn(build,"arsWindowsServiceReview"))return null;
 const production=build?.arsWindowsRecoveryProtocol==='production-recovery-v1';
 const configured=env.ARS_ACCOUNT_BROKER_ORIGIN||'';
 let origin;
 try{
  if(production){
   if(build.arsWindowsTestMailProtocol)return null;
   origin=workersOrigin('account-recovery',build.arsProductionWorkersSubdomain);
   if(configured&&configured!==origin)return null;
  }else{
   if(!build?.arsWindowsTestMailProtocol||build.arsWindowsRecoveryProtocol)return null;
   const url=new URL(configured);
   if(url.origin!==configured||url.protocol!=='https:'||url.port||!/^[a-z0-9.-]+$/.test(url.hostname)||
      /(^|\.)ars-(account-recovery|customer-invoices)-production\./.test(url.hostname))return null;
   origin=configured;
  }
 }catch{return null;}
 const allowed=()=>env.ARS_ACCOUNT_BROKER_ENABLED==='true'&&env.ARS_LISTEN_HOST==='127.0.0.1'&&
  (env.ARS_ACCOUNT_BROKER_ORIGIN||'')===configured&&env.ARS_MANAGED_MAIL_ORIGIN!==origin&&
  (!production||env.ARS_MANAGED_MAIL_STAGING!=='true');
 // The managed TEST copy may only be entrusted to this dedicated staging service.
 // Recheck both switches and the configured origin before every sensitive step.
 const registeredTestAllowed=()=>!production&&build.arsWindowsTestMailProtocol==='staging-owner-v1'&&
  origin==='https://ars-account-broker-staging.e2145286.workers.dev'&&
  env.ARS_REGISTERED_RECOVERY_TEST==='true'&&allowed();
 const registeredProductionAllowed=()=>production&&build.arsWindowsPhoneProtocol==='recovery-only-v1'&&
  env.ARS_RECOVERY_PHONE_ENABLED==='true'&&!Object.hasOwn(env,'ARS_REGISTERED_RECOVERY_TEST')&&
  !Object.hasOwn(build,'arsWindowsTestMailProtocol')&&allowed();
 return allowed()?Object.freeze({origin,allowed,registeredTestAllowed,registeredProductionAllowed}):null;
}

// An existing protected device is the durable opt-in. No process-wide
// variables, URLs or credentials are written to a launch script. Keep the
// original explicit configuration authoritative, including an explicit off.
export function installedTestReconnect(build,env,{installed,hasRegistration}){
 const origin='https://ars-account-broker-staging.e2145286.workers.dev';
 const valid=()=>build?.arsWindowsTestMailProtocol==='staging-owner-v1'&&
  build.arsWindowsPreparedRuntime==='production-v1'&&
  !['arsWindowsInvoiceProtocol','arsWindowsRecoveryProtocol','arsWindowsServiceReview','arsProductionWorkersSubdomain'].some(k=>Object.hasOwn(build,k))&&
  !['ARS_ACCOUNT_BROKER_ORIGIN','ARS_ACCOUNT_BROKER_ENABLED','ARS_REGISTERED_RECOVERY_TEST'].some(k=>Object.hasOwn(env,k))&&
  env.ARS_LISTEN_HOST==='127.0.0.1'&&env.ARS_MANAGED_MAIL_ORIGIN!==origin;
 if(!valid())return null;
 // The server creates this profile before startup checks are finished.
 // Evaluate the live installation and credential inventory at request time.
 const allowed=()=>{
  try{return valid()&&installed()===true&&hasRegistration()===true;}
  catch{return false;}
 };
 return Object.freeze({origin,allowed,registeredTestAllowed:allowed,registeredProductionAllowed:()=>false});
}
