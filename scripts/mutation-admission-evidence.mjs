// Only registered Express route templates are recorded; never use the URL,
// headers, query, route parameters, request body or error text.
export function normalizeDesktopRequestFailure(value){
 if(!value||typeof value.finished!=='boolean')return undefined;
 const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(value.method)?value.method:'other';
 const route=typeof value.route==='string'&&/^\/api\/[A-Za-z0-9_/:.-]{1,150}$/.test(value.route)?value.route:'unresolved-route';
 const statusCode=Number.isInteger(value.statusCode)&&value.statusCode>=100&&value.statusCode<=599?value.statusCode:null;
 return {method,route,finished:value.finished,statusCode};
}
export function desktopRequestFailureEvidence(response,finished){
 return normalizeDesktopRequestFailure({method:response.req?.method,route:response.req?.route?.path,finished,statusCode:response.statusCode});
}
// Server-owned request admission evidence. Never infer safety from HTTP
// status codes, client claims or a missing response after route admission.
export function createMutationAdmissionTracker(){
 const states=new WeakMap();
 return Object.freeze({
  queued(response){
   if(states.has(response))throw Error('Duplicate mutation admission.');
   states.set(response,'queued');
  },
  admitted(response){
   if(states.get(response)!=='queued')throw Error('Mutation queue identity unavailable.');
   states.set(response,'admitted');
  },
  refused(response){
   if(states.get(response)!=='queued')throw Error('Cannot refuse an admitted mutation.');
   states.set(response,'refused');
  },
  uncertain(response){states.set(response,'uncertain');},
  // An exact, server-observed owner OTP delivery failure occurs only after
  // the challenge transaction has been acknowledged and its client released.
  // It does not prove email delivery, and never settles a dropped response.
  confirmOwnerOtpDeliveryFailure(response){
   if(states.get(response)!=='admitted'||response.destroyed||response.writableEnded||
      response.req?.method!=='POST'||response.req?.route?.path!=='/api/admin/business-email/request'||
      response.statusCode!==502)return false;
   states.set(response,'owner-otp-delivery-failed');
   return true;
  },
  neverAdmitted(response){
   const state=states.get(response);
   return state==='queued'||state==='refused';
  },
  // The initial/rotated SMTP configuration is not persisted unless BOTH
  // sender tests succeed. This explicit handled test failure precedes any
  // settings write and must still have a fully completed response.
  confirmEmailSetupTestFailure(response){
   if(states.get(response)!=='admitted'||response.destroyed||response.writableEnded||
      response.req?.method!=='POST'||response.req?.route?.path!=='/api/admin/email-recovery'||
      response.statusCode!==502)return false;
   states.set(response,'email-setup-test-failed');
   return true;
  },
  // Only explicitly refused requests can settle a failed HTTP response.
  // A dropped queued request is safe because no handler has run.
  responseSettled(response,finished){
   const state=states.get(response);
   if(state==='uncertain')return false;
   if(state==='owner-otp-delivery-failed'||state==='email-setup-test-failed')return finished&&response.statusCode===502;
   if(finished)return state==='refused'||response.statusCode<500;
   return state==='queued'||state==='refused';
  }
 });
}

 // Attach only at the last gate before dispatching business handlers. The
 // callback synchronously persists busy before the route can run. A queued
 // request, rejected parser input or pre-admission refusal has no activity
 // to settle. Never use an HTTP status to excuse an abandoned admitted route.
export function bindAdmittedDesktopResponse(response,tracker,beginActivity){
 if(response.destroyed||response.writableEnded)throw Error('Response unavailable before business admission.');
 const finish=beginActivity('request');
 if(!finish)return;
 const settle=finished=>{
  const ok=tracker.responseSettled(response,finished);
  finish(ok,ok?undefined:desktopRequestFailureEvidence(response,finished));
 };
 response.once('finish',()=>settle(true));
 response.once('close',()=>{if(!response.writableFinished)settle(false);});
}

// Exact server-owned allowlist, relative to the /api admission middleware.
// These handlers and their authentication middleware have no business writes
// or deferred business side effects. The independent transaction fence is
// never bypassed. Re-audit this list if any handler gains side effects.
export function isAuditedDesktopReadRequest(method,route){
 return method==='GET'&&(route==='/auth/setup-status'||route==='/desktop-update/status'||route==='/desktop-update/details'||route==='/invoice-draft'||route==='/db'||route==='/settings'||route==='/auth/recovery-status'||route==='/financial-accounts'||route==='/admin/email-recovery'||route==='/admin/offline-recovery'||route==='/backup/daily-local-status'||route==='/backup/drive-health');
}
