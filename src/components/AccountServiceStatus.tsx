import React from 'react';

export type AccountEmailStatus={invoiceSetupId?:string;notificationsAvailable?:boolean;managedSignup?:boolean;email:string;verified:boolean;enabled:boolean;transportConfigured:boolean;deliveryProtected?:boolean;managedStaging?:boolean;managedActivated?:boolean;managedDeliverySelected?:boolean;counts?:Record<string,number>};

export function AccountServiceStatus({kind,status,onOpenEmail}:{kind:'notifications'|'cloud';status:AccountEmailStatus|null;onOpenEmail:()=>void}){
 return <section className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm">
  {kind==='notifications'?<>
   {status?<><p className="break-all text-slate-700">Registered recipient: <strong>{status.email}</strong></p>
   <p role="status">{status.invoiceSetupId&&status.managedActivated?(status.notificationsAvailable?'Open Business email and check current enrollment for owner notifications. Earlier messages remain on hold.':'Owner notifications are off for this installation.'):status.managedActivated?(status.managedDeliverySelected?'Managed staging selected; delivery not confirmed':'Managed staging owner retained; delivery paused'):status.managedSignup?'Verify your business email to continue. Delivery is paused.':status.managedStaging?'Managed registration staging; delivery paused':!status.transportConfigured?'Mail connection not configured':!status.verified?'Email verification required':!status.deliveryProtected?'Delivery paused pending verification':status.enabled?'Automatic invoice queue enabled':'Automatic invoice queue not enabled'}</p>
   <div className="grid grid-cols-2 gap-2">{[['queued','Pending'],['accepted','Accepted by provider'],['uncertain','Needs review'],['blocked','Blocked']].map(([key,label])=><div key={key} className="rounded-lg bg-white p-3"><p className="text-xs text-slate-600">{label}</p><strong className="text-lg">{status.counts?.[key]??'—'}</strong></div>)}</div>
   <p className="text-xs text-slate-600">Last status loaded in Business email during this account session. Provider acceptance is not confirmation of inbox delivery.</p></>:<p role="status" className="text-amber-800">Email status has not been confirmed in this account session.</p>}
   <button type="button" onClick={onOpenEmail} className="rounded-lg border border-slate-500 px-3 py-2 text-xs font-semibold">Open Business email to check status</button>
  </>:<>
   <h5 className="font-semibold">Encrypted business backups</h5>
   <p className="text-slate-700">Backup verification is not performed in My account. Check the latest verified local and cloud copies in Backup &amp; Recovery.</p>
   <p className="text-xs text-slate-600">To configure Google Drive, schedules or protected recovery, close My account and open Backup &amp; Recovery when your current work is saved. This panel does not start a backup, restore or change devices.</p>
  </>}
 </section>;
}
