import {AsyncLocalStorage} from 'node:async_hooks';
import {isCalculationRequest} from './preview-requests.mjs';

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
// Only the exact service-availability checks in these handlers can attest
// that the operation was refused before work. A generic 503 never suffices.
const serviceChecks=new Set([
 '/api/desktop-update/check','/api/desktop-update/download',
 '/api/desktop-update/prepare-one-click','/api/desktop-update/prepare',
 '/api/desktop-update/prepare-build','/api/desktop-update/preflight-backup',
 '/api/auth/recovery/request','/api/auth/recovery/complete',
 '/api/admin/business-email/request'
]);
export function createMutationAdmissionTracker(){
 const states=new WeakMap();
 const checkouts=new WeakMap();
 const commands=new WeakMap();
 return Object.freeze({
  // Keep the write queue and busy checkpoint until the original handler
  // finishes. Only a server-marked, revision-bound sale can opt in.
  trackCheckout(response,requestId,shopId){
   if(states.get(response)!=='admitted'||response.destroyed||response.writableEnded||
      response.req?.method!=='POST'||response.req?.route?.path!=='/api/transactions'||
      !shopId||!requestId||commands.has(response)||checkouts.has(response))throw Error('Checkout admission unavailable.');
   let resolve;
   const completion=new Promise(done=>{resolve=done;});
   checkouts.set(response,completion);
   // The caller supplies the row read back after the original COMMIT.
   return invoice=>resolve(states.get(response)==='admitted'&&invoice?.id==='tx-'+requestId&&
    invoice.shopId===shopId&&invoice.status==='Completed'&&
    typeof invoice.invoiceNumber==='string'&&!!invoice.invoiceNumber.trim());
  },
  trackDatabaseCommand(response,verify){
   if(states.get(response)!=='admitted'||response.destroyed||response.writableEnded||
      commands.has(response)||checkouts.has(response)||typeof verify!=='function')throw Error('Operation admission unavailable.');
   commands.set(response,verify);
  },
  onInterruptedResponse(response,settle){
   // The queue, request scope and checkpoint must join the SAME decision.
   if(commands.has(response)&&response.writableFinished)return settle(false);
   if(commands.has(response)&&!checkouts.has(response)){
    const verify=commands.get(response);
    checkouts.set(response,Promise.resolve().then(verify).catch(()=>false));
   }
   const pending=checkouts.get(response);
   if(!pending)return settle(false);
   void pending.then(ok=>settle(ok===true&&states.get(response)==='admitted'));
  },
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
  // Auth middleware has not forwarded to a business handler when its
  // session lookup fails. A finished explicit refusal cannot be a failed
  // mutation; independent database/commit evidence remains authoritative.
  // Do not apply this to arbitrary route-generated 503 responses.
  confirmAuthenticationLookupRefusal(response){
   const state=states.get(response);
   if((state!=='admitted'&&state!==undefined)||response.destroyed||response.writableEnded||response.statusCode!==503)return false;
   states.set(response,'auth-lookup-refused');
   return true;
  },
  confirmUnavailableBeforeWork(response){
   if(states.get(response)!=='admitted'||response.destroyed||response.writableEnded||
      response.statusCode!==503||response.req?.method!=='POST'||
      !serviceChecks.has(response.req?.route?.path))return false;
   states.set(response,'service-unavailable-before-work');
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
   if(state==='service-unavailable-before-work')return finished&&response.statusCode===503&&response.req?.method==='POST'&&serviceChecks.has(response.req?.route?.path);
   if(state==='auth-lookup-refused')return finished&&response.statusCode===503;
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
 response.once('close',()=>{
  if(!response.writableFinished)tracker.onInterruptedResponse(response,confirmed=>{
   if(confirmed)finish(true);else settle(false);
  });
 });
}

// The route inventory is explicit: only server-owned business lookups and
// reports whose handlers do not write business records or start deferred
// mutations. Dynamic segments match one conservative, unencoded path segment;
// no catch-all, prefix, client header or HTTP status grants read classification.
// Row-locking previews have separate rollback-only handlers and remain
// fenced until release. Unknown routes retain full response tracking.
export const desktopReadOnlyRoutes=Object.freeze([
 "/desktop-operation-result",
 "/item-returns/:invoice",
 "/shop-register",
 "/ars/payroll/posting-options",
 "/customers/:id/payment-destinations",
 "/customer-cheques/:id/history",
 "/receivable-activity",
 "/customer-invoice-badges",
 "/transactions/:id/invoice-delivery",
 "/ars/import-rate/:currency",
 "/invoice-print-audit/export.csv",
 "/invoice-print-audit/export-report",
 "/work-recovery/key",
 "/auth/setup-status",
 "/desktop-update/status",
 "/desktop-update/details",
 "/db",
 "/settings",
 "/auth/recovery-status",
 "/financial-accounts",
 "/admin/email-recovery",
 "/admin/offline-recovery",
 "/backup/daily-local-status",
 "/backup/drive-health",
 // These handlers inspect existing files, account state or SELECT results.
 // No Drive lock, remote download, package creation or repair is admitted.
 "/backup/drive-recovery-inspection",
 "/backup/business-changes",
 "/backup/downloaded-recovery-copies",
 "/backup/local-download",
 "/admin/test-subscription",
 "/admin/cloud-account",
 "/admin/cloud-account/maintenance-status",
 "/db-admin/tables",
 "/db-admin/table/:tableName",
 "/ledger/opening-proposals/:id/readiness",
 "/ledger/opening-proposals/:id/reconciliation",
 "/ars/import-shipments/:id/landed-cost",
 "/public/shops",
 "/admin/business-email",
 "/support/diagnostics",
 "/profile",
 "/users",
 "/backup/local-status",
 "/backup/local-history",
 "/backup/storage-health",
 "/backup/drive-status",
 "/backup/cloud-readiness",
 "/shop-qr",
 "/manual-expenses",
 "/manual-expenses/unassigned",
 "/manual-expenses/:id/pdf",
 "/products/:id/packaging-draft",
 "/products/:id/packaging-eligibility",
 "/products/:id/packaging-history",
 "/transactions/checkout-outcome",
 "/transactions/:id/print-logs",
 "/transactions/:id/pdf",
 "/invoice-print-audit",
 "/transactions/:id/refund-status",
 "/supplier-payments",
 "/supplier-payments/:id/pdf",
 "/customer-credit-payments",
 "/customer-credit-payments/:id/pdf",
 "/representative/me",
 "/customers/:id/email-preferences",
 "/customers/:id/email-delivery-history",
 "/whatsapp-reminders",
 "/outstanding-report-schedule",
 "/outstanding-report-schedule/:day",
 "/collection-assignments",
 "/representative/collection-tasks",
 "/representative/collections",
 "/cash-handovers",
 "/cash-handovers/:id/pdf",
 "/representative-logins",
 "/representative-accounts",
 "/invoice-cost-review",
 "/invoice-cost-review/:transactionId/:itemId/history",
 "/import-expense-reconciliation",
 "/import-obligations/:approvalId",
 "/import-obligations/:id/settlements",
 "/ledger/purchase-returns/:poId/candidates",
 "/ledger/purchase-returns/:poId",
 "/ledger/import-charge-recoveries/:returnId",
 "/ledger/import-charge-recovery-receipts/:id/pdf",
 "/ledger/supplier-refund-receipts/:id/pdf",
 "/ledger/supplier-refunds/:returnId",
 "/ledger/supplier-orders/:id/reconciliation",
 "/ledger/statements",
 "/ledger/activity",
 "/ledger/opening-proposals",
 "/ledger/opening-proposals/:id/documents",
 "/ledger/mappings",
 "/ledger/partner-mapping-sources",
 "/ledger/accounts",
 "/ledger/accounts/:code/audit",
 "/position-registers",
 "/financial-position",
 "/historical-payables",
 "/historical-payables/:id/payments",
 "/supplier-payable-aging",
 "/customer-return-history",
 "/historical-receivables",
 "/historical-receivables/:id/payments",
 "/outstanding-credit-policy",
 "/receivable-aging",
 "/inventory-valuation",
 "/inventory-valuation/:productId/history",
 "/financial-profit-report",
 "/financial-cash-flow",
 "/supplier-cheques",
 "/supplier-cheques/requests/:requestId",
 "/supplier-cheques/:id/history",
 "/customer-cheques",
 "/financial-reconciliations",
 "/financial-accounts/:id/statement",
 "/quotations",
 "/shifts",
 "/shifts/current",
 "/shifts/current/cash",
 "/reports/sales",
 "/ars/purchases/:id/receipts",
 "/ars/purchases/:id/receipts/:batchId/document",
 "/ars/import-shipments",
 "/ars/ownership-agreements",
 "/ars/partner-profits",
 "/ars/partners",
 "/ars/partner-ownership-audit",
 "/ars/payroll/policies",
 "/ars/payroll/policies/effective",
 "/ars/payroll/proposals",
 "/ars/payroll/statutory-settlements/reconciliation",
 "/ars/payroll/statutory-settlements/banks",
 "/ars/payroll/statutory-settlements/balances",
 "/ars/payroll/statutory-settlements",
 "/ars/payroll/advances/reconciliation",
 "/ars/payroll/statutory-settlements/controls",
 "/ars/payroll/salary-payable/reconciliation",
 "/ars/payroll/accounting-overview",
 "/ars/payroll/reconciliation",
 "/ars/payroll/monthly-report/pdf",
 "/ars/payroll/monthly-report",
 "/ars/payroll/payslips/:id/pdf",
 "/ars/payroll/salary-payments/balances",
 "/ars/payroll/salary-payments",
 "/ars/payroll/advances",
 "/ars/payroll/advances/balances",
 "/ars/payroll/eligibility",
 "/ars/payroll/eligibility/effective",
 "/ars/partners/:partnerId/capital-statement/export",
 "/ars/partners/:partnerId/capital-statement",
 "/ars/partner-capital/:entryId/reviews",
 "/ars/partner-capital/requests/:requestId",
]);
const readTemplates=desktopReadOnlyRoutes.map(route=>route.split('/').slice(1));
function routeMatches(route){
 if(typeof route!=='string'||!route.startsWith('/')||route.endsWith('/')||route.includes('//'))return false;
 const parts=route.slice(1).split('/');
 return readTemplates.some(template=>template.length===parts.length&&template.every((part,i)=>
  part.startsWith(':')?(/^[A-Za-z0-9_.:-]{1,200}$/.test(parts[i])&&parts[i]!=='.'&&parts[i]!=='..'):part===parts[i]));
}
// This existing draft lookup takes FOR SHARE locks inside a fenced
// transaction, so it remains separately audited; forcing READ ONLY would
// reject those locks. It has no durable writes.
export function isAuditedDesktopReadRequest(method,route){
 return method==='GET'&&(route==='/invoice-draft'||routeMatches(route));
}
const readScope=new AsyncLocalStorage();
// This operation may renew a local device receipt. It has no sales, payment,
// inventory, account setup or database write authority. A dedicated matcher
// keeps all POST routes out of the general read-only GET allowlist.
export function isDeviceMaintenanceRequest(method,route){
 return method==='POST'&&route==='/admin/cloud-account/maintain';
}
export function withDeviceMaintenanceScope(method,route,dispatch){
 if(!isDeviceMaintenanceRequest(method,route))throw Error('Device maintenance route required.');
 return readScope.run(true,dispatch);
}
export function withAuditedDesktopReadScope(method,route,dispatch){
 if(!(method==='GET'&&routeMatches(route))&&!isCalculationRequest(method,route))throw Error('Unaudited desktop read scope.');
 return readScope.run(true,dispatch);
}
export function desktopReadScopeActive(){return readScope.getStore()===true;}
