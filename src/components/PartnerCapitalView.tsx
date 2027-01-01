import {useResumeSection} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import { EditorDialogFrame } from './EditorDialogFrame';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { createPortal } from 'react-dom';
import PartnerStatementPanel from './PartnerStatementPanel';
import { reportDay, reportTime } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import React,{useEffect,useState,useRef} from 'react';
import {Landmark,ShieldCheck,RefreshCcw,Plus,Users,Wallet,History,ChartNoAxesColumn,ArrowRight} from 'lucide-react';
type HistoricalReview={request_id:string;decision:string;evidence:string;opening_journal_id:string|null;reviewed_by:string;reviewed_at:string};
type ReviewRequest={entryId:string;requestId:string;decision:'Included in opening balances'|'Discrepancy identified';evidence:string;openingJournalId?:string};
type CapitalRequest={requestId:string;partnerId:string;accountId:string;entryType:'Contribution'|'Drawing';amountLkr:string;entryDate:string;reference:string;note:string};
type CapitalAccount={id:string;name:string;kind:string;active:boolean;balance:number;balanceAfterChequeCommitments?:number};
type Partner={id:string;name:string;ownership_percent:string|null;is_active:boolean;};
type OwnershipAudit={id:string;partner_id:string;partner_name:string;old_percent:string|null;new_percent:string|null;change_type:string;reference:string;changed_by:string;changed_at:string;};
type Capital={id:string;partner_id:string;entry_type:'Contribution'|'Drawing';amount_lkr:string;entry_date:string;reference:string;note:string;created_by:string;posting_status?:'Posted'|'Historical'|'Review required';financial_account_name?:string|null;financial_account_id?:string|null;movement_id?:string|null;journal_id?:string|null;};
type ProfitAllocation={id:string;period_key:string;approved_profit_lkr:string;approval_reference:string;allocated_at:string;approved_by:string;shares:Array<{partnerId:string;name:string;ownershipPercent:number;allocatedLkr:string}>};
type Agreement={id:string;effective_period:string;approval_reference:string;approved_by:string;approved_at:string;shares:Array<{partnerId:string;name:string;ownershipBasisPoints:number}>;};
import type {StoreSettings} from '../types';
type Props={taxConfig?:StoreSettings;authToken:string;shopId:string;owner?:string;key?:string;};
type PartnerWorkspace='overview'|'partners'|'agreements'|'capital'|'profits'|'history'|'statement';
const partnerGroups=[
 {id:'overview',label:'Overview',icon:Landmark,sections:[{id:'overview',label:'Overview'}]},
 {id:'ownership',label:'Ownership',icon:Users,sections:[{id:'partners',label:'Partner Profiles'},{id:'agreements',label:'Agreements'}]},
 {id:'finance',label:'Capital & profit',icon:Wallet,sections:[{id:'capital',label:'Capital Ledger'},{id:'statement',label:'Partner Statements'},{id:'profits',label:'Profit Allocations'}]},
 {id:'audit',label:'Audit & history',icon:History,sections:[{id:'history',label:'Audit & History'}]},
] satisfies {id:string;label:string;icon:typeof Users;sections:{id:PartnerWorkspace;label:string}[]}[];

export default function PartnerCapitalView(props:Props){return <PartnerCapitalWorkspace key={JSON.stringify([props.shopId,props.owner,props.authToken])} {...props}/>;}
function PartnerCapitalWorkspace({taxConfig,authToken,shopId,owner}:Props){
 const [partners,setPartners]=useState<Partner[]>([]);
 const [workspace,setWorkspace]=useState<PartnerWorkspace>('overview');
 const [capitalFormOpen,setCapitalFormOpen]=useState(false);
 const [partnerFormOpen,setPartnerFormOpen]=useState(false);
 const [registrationUnconfirmed,setRegistrationUnconfirmed]=useState(false);
 const registrationLock=useRef(false);
 const discard=useConfirmationDialog();
 useResumeSection(workspace,partnerGroups.flatMap(group=>group.sections.map(item=>item.id)),setWorkspace);
 const group=partnerGroups.find(g=>g.sections.some(item=>item.id===workspace))||partnerGroups[0];
 const navigate=(id:PartnerWorkspace)=>{if(id===workspace)return;if(partnerOperationBlocked()){setError('Finish the active partner editor or discard the unrecorded form before switching.');return;}setWorkspace(id);setError('');setNotice('');};

 const [entries,setEntries]=useState<Capital[]>([]);
 const [capitalSearch,setCapitalSearch]=useState(''),[capitalStatus,setCapitalStatus]=useState('all'),[capitalPartner,setCapitalPartner]=useState('all'),[capitalDetail,setCapitalDetail]=useState<Capital|null>(null);
 const [reviewHistory,setReviewHistory]=useState<HistoricalReview[]|null>(null),[reviewError,setReviewError]=useState(''),[reviewDecision,setReviewDecision]=useState<ReviewRequest['decision']>('Discrepancy identified'),[reviewEvidence,setReviewEvidence]=useState(''),[openingJournal,setOpeningJournal]=useState(''),[reviewPending,setReviewPending]=useState<ReviewRequest|null>(null),[reviewReady,setReviewReady]=useState(false),[reviewBusy,setReviewBusy]=useState(false);
 const reviewLock=useRef(false);
 const reviewKey='ars:pending-capital-review:'+JSON.stringify([shopId,owner||'']);
 const [profits,setProfits]=useState<ProfitAllocation[]>([]);
 const [audits,setAudits]=useState<OwnershipAudit[]>([]);
 const [agreements,setAgreements]=useState<Agreement[]>([]);
 const [agreementMonth,setAgreementMonth]=useState(()=>reportDay(new Date()).slice(0,7));
 const [agreementReference,setAgreementReference]=useState('');
 const [agreementShares,setAgreementShares]=useState<Record<string,string>>({});
 const [profitPeriod,setProfitPeriod]=useState(()=>reportDay(new Date()).slice(0,7));
 const [approvedProfit,setApprovedProfit]=useState('');
 const [profitApproval,setProfitApproval]=useState('');
 const [profitNote,setProfitNote]=useState('');
 const [name,setName]=useState('');
 const [ownership,setOwnership]=useState('');
 const [partnerId,setPartnerId]=useState('');
 const [type,setType]=useState<'Contribution'|'Drawing'>('Contribution');
 const [amount,setAmount]=useState('');
 const [reference,setReference]=useState('');
 const [note,setNote]=useState('');
 const [date,setDate]=useState(()=>reportDay(new Date()));
 const [accounts,setAccounts]=useState<CapitalAccount[]>([]),[accountId,setAccountId]=useState(''),[pending,setPending]=useState<CapitalRequest|null>(null),[storageReady,setStorageReady]=useState(false);
 const capitalLock=useRef(false);
 const legacyStorageKey='ars:pending-partner-capital:'+shopId;
 const storageKey='ars:pending-partner-capital:v2:'+JSON.stringify([shopId,owner||'']);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const permanentLock=useRef(false);
 const [ownershipDrafts,setOwnershipDrafts]=useState<Record<string,{value:string;baseline:string|null}>>({});
 const ownershipBusy=useRef(false);
 const ownershipDirty=Object.keys(ownershipDrafts).length>0;
 const editOwnership=(partner:Partner,value:string)=>setOwnershipDrafts(previous=>{const next={...previous};const baseline=previous[partner.id]?previous[partner.id].baseline:partner.ownership_percent;if(value===String(baseline??''))delete next[partner.id];else next[partner.id]={value,baseline};return next;});
 const discardOwnership=(id:string)=>{if(ownershipBusy.current||busy||!window.confirm('Discard this unrecorded ownership percentage? No ownership will change.'))return;setOwnershipDrafts(previous=>{const next={...previous};delete next[id];return next;});};
 const [agreementEdited,setAgreementEdited]=useState(false),[profitEdited,setProfitEdited]=useState(false);
 const partnerOperationBlocked=()=>busy||permanentLock.current||registrationLock.current||capitalLock.current||reviewLock.current||reviewBusy||partnerFormOpen||(capitalFormOpen&&!pending)||!!capitalDetail||!!discard.request||agreementEdited||profitEdited||ownershipDirty||ownershipBusy.current;
 useWorkspaceBlocker(partnerOperationBlocked);
 const discardAgreement=()=>{if(busy||permanentLock.current||!window.confirm('Discard unrecorded ownership agreement details? No ownership will change.'))return;setAgreementMonth(reportDay(new Date()).slice(0,7));setAgreementReference('');setAgreementShares(Object.fromEntries(partners.filter(p=>p.is_active).map(p=>[p.id,String(p.ownership_percent??'')])));setAgreementEdited(false);};
 const discardProfit=()=>{if(busy||permanentLock.current||!window.confirm('Discard unrecorded profit allocation details? No allocation will be created.'))return;setProfitPeriod(reportDay(new Date()).slice(0,7));setApprovedProfit('');setProfitApproval('');setProfitNote('');setProfitEdited(false);};
 const call=async(url:string,options:RequestInit={})=>{
   const response=await fetch(url,{...options,headers:{Authorization:`Bearer ${authToken}`,'X-Shop-Id':shopId,'Content-Type':'application/json',...options.headers}});
   const data=await response.json();
   if(!response.ok)throw Error(data.error||'Unable to complete partner ledger request');
   return data;
 };
 useEffect(()=>{try{if(!owner)throw Error('Staff identity required.');const raw=localStorage.getItem(reviewKey);if(raw){const p=JSON.parse(raw);if(!p||typeof p.entryId!=='string'||typeof p.requestId!=='string'||typeof p.evidence!=='string'||!['Included in opening balances','Discrepancy identified'].includes(p.decision))throw Error('Invalid saved review.');setReviewPending(p);}setReviewReady(true);}catch{setReviewError('Saved review requires administrator assistance.');}},[reviewKey]);
 useEffect(()=>{setReviewHistory(null);setReviewEvidence('');setOpeningJournal('');setReviewDecision('Discrepancy identified');if(!capitalDetail)return;const c=new AbortController();call('/api/ars/partner-capital/'+encodeURIComponent(capitalDetail.id)+'/reviews',{cache:'no-store',signal:c.signal}).then(rows=>{if(!c.signal.aborted){if(!Array.isArray(rows))throw Error('Invalid review history.');setReviewHistory(rows);}}).catch(e=>{if(!c.signal.aborted)setReviewError(e.message);});return()=>c.abort();},[capitalDetail?.id]);
 const sendReview=async(p:ReviewRequest)=>{
   if(reviewLock.current||!reviewReady||!owner)return;reviewLock.current=true;setReviewBusy(true);setReviewError('');
   try{const result=await call('/api/ars/partner-capital/'+encodeURIComponent(p.entryId)+'/reviews',{method:'POST',body:JSON.stringify(p)});
    if(result.requestId!==p.requestId||typeof result.replayed!=='boolean')throw Error('Review not confirmed.');
    if(localStorage.getItem(reviewKey)!==JSON.stringify(p))throw Error('Saved review changed; administrator review required.');
    localStorage.removeItem(reviewKey);setReviewPending(null);setReviewEvidence('');setOpeningJournal('');
    const rows=await call('/api/ars/partner-capital/'+encodeURIComponent(p.entryId)+'/reviews',{cache:'no-store'});if(!Array.isArray(rows))throw Error('Review saved; history could not be loaded.');setReviewHistory(rows);
   }catch(e:any){setReviewError(e.message);}finally{reviewLock.current=false;setReviewBusy(false);}
 };
 const saveReview=async(e:React.FormEvent)=>{
  e.preventDefault();if(!capitalDetail||capitalDetail.posting_status!=='Historical'||!reviewHistory||reviewPending||reviewBusy||reviewLock.current||!reviewReady||!reviewEvidence.trim()||(reviewDecision==='Included in opening balances'&&!openingJournal.trim()))return;
  if(!window.confirm('Save permanent documentary review? This does not post money or alter the original capital entry.'))return;
  const p:ReviewRequest={entryId:capitalDetail.id,requestId:crypto.randomUUID(),decision:reviewDecision,evidence:reviewEvidence.trim(),...(reviewDecision==='Included in opening balances'?{openingJournalId:openingJournal.trim()}:{})};
  try{if(localStorage.getItem(reviewKey)!==null)throw Error('Another saved review requires recovery.');localStorage.setItem(reviewKey,JSON.stringify(p));}catch(e:any){setReviewError(e.message||'Cannot preserve review request.');return;}
  setReviewPending(p);await sendReview(p);
 };
 const refresh=async()=>{try{
   const [data,allocations,history,agreementHistory,financialAccounts]=await Promise.all([
     call('/api/ars/partners'),call('/api/ars/partner-profits'),
     call('/api/ars/partner-ownership-audit'),call('/api/ars/ownership-agreements'),call('/api/financial-accounts')]);
   setAccounts(financialAccounts.filter((a:CapitalAccount)=>a.active&&['Bank','Office Cash'].includes(a.kind)));
   setPartners(data.partners);setEntries(data.entries);setProfits(allocations);setAudits(history);setAgreements(agreementHistory);
   setAgreementShares(previous=>{
     const next:Record<string,string>={};
     for(const partner of data.partners as Partner[])if(partner.is_active)
       next[partner.id]=previous[partner.id]??String(partner.ownership_percent??'');
     return next;
   });
 }catch(e:any){setError(e.message)}};
 const approveAgreement=async(e:React.FormEvent)=>{
   e.preventDefault();if(busy||permanentLock.current)return;
   const shares=partners.filter(p=>p.is_active).map(p=>({partnerId:p.id,ownershipPercent:Number(agreementShares[p.id])}));
   if(shares.some(share=>!Number.isFinite(share.ownershipPercent))||
      shares.some(share=>(agreementShares[share.partnerId]??'').trim()==='')){
     setError('Enter each active partner ownership percentage.');return;
   }
   if(!window.confirm(`Approve ownership agreement effective ${agreementMonth}? The agreement is permanent and future profit allocations will use these shares until a newer agreement begins.`))return;
   permanentLock.current=true;setBusy(true);setError('');setNotice('');
   try{
     await call('/api/ars/ownership-agreements',{method:'POST',body:JSON.stringify({
       effectivePeriod:agreementMonth,approvalReference:agreementReference.trim(),shares
     })});
     finishPartnerAndCapitalDraft();setNotice('Effective-dated ownership agreement approved. Historical allocations remain unchanged.');
     setAgreementReference('');setAgreementEdited(false);await refresh();
   }catch(e:any){setError(e.message)}finally{permanentLock.current=false;setBusy(false);}
 };
 const recordProfit=async(e:React.FormEvent)=>{
   e.preventDefault();if(busy||permanentLock.current)return;
   const profit=Number(approvedProfit);
   if(!Number.isFinite(profit)||profit<=0||!profitApproval.trim())return;
   if(!window.confirm(`Record approved profit of Rs.${profit.toFixed(2)} for ${profitPeriod}? This creates permanent allocations but DOES NOT transfer money. Confirm the approved accounting statement and ownership percentages.`))return;
   permanentLock.current=true;setBusy(true);setError('');setNotice('');
   try{
     await call('/api/ars/partner-profits',{method:'POST',body:JSON.stringify({
       periodKey:profitPeriod,approvedProfitLkr:profit,
       approvalReference:profitApproval,note:profitNote
     })});
     setApprovedProfit('');setProfitApproval('');setProfitNote('');setProfitEdited(false);
     finishPartnerAndCapitalDraft();setNotice('Profit allocation recorded. Payout transfers must be reconciled separately.');
     await refresh();
   }catch(e:any){setError(e.message)}finally{permanentLock.current=false;setBusy(false);}
 };
 useEffect(()=>{setAccounts([]);setAccountId('');setPending(null);setStorageReady(false);try{if(!owner||localStorage.getItem(legacyStorageKey)!==null)throw Error('Unscoped saved request requires administrator review');const raw=localStorage.getItem(storageKey);if(raw){const p=JSON.parse(raw);if(!p||typeof p.requestId!=='string'||typeof p.accountId!=='string'||typeof p.amountLkr!=='string')throw Error('Invalid saved capital request');setPending(p);}setStorageReady(true);}catch{setError('Saved capital request cannot be read. Administrator review required.');}void refresh()},[authToken,shopId,owner]);
 const capitalInitialDate=useRef(date);
 const capitalDirty=!!(partnerId||accountId||amount||reference||note||type!=='Contribution'||(capitalFormOpen&&date!==capitalInitialDate.current));
 const partnerDirty=!!(name||ownership);
  const finishPartnerAndCapitalDraft=useWorkCopy('Partner and capital',true,{name,ownership,partnerId,type,amount,reference,note,date,accountId,agreementMonth,agreementReference,agreementShares,profitPeriod,profitNote,ownershipDrafts,workspace,capitalFormOpen,partnerFormOpen,agreementEdited,profitEdited},d=>{
    if(pending||!storageReady||reviewPending||workspace!==d.workspace)return false;
    setAgreementEdited(d.agreementEdited);setProfitEdited(d.profitEdited);
    setPartnerFormOpen(d.partnerFormOpen);setCapitalFormOpen(d.capitalFormOpen);
    setName(d.name);setOwnership(d.ownership);setPartnerId(d.partnerId);
    setType(d.type);setAmount(d.amount);setReference(d.reference);
    setNote(d.note);setDate(d.date);setAccountId(d.accountId);
    setAgreementMonth(d.agreementMonth);setAgreementReference(d.agreementReference);setAgreementShares(d.agreementShares);
    setProfitPeriod(d.profitPeriod);setProfitNote(d.profitNote);setOwnershipDrafts(d.ownershipDrafts);
  },!!pending,partnerDirty||capitalDirty||agreementEdited||profitEdited||ownershipDirty);


 const resetCapitalDraft=()=>{setCapitalFormOpen(false);setPartnerId('');setType('Contribution');setAccountId('');setAmount('');setReference('');setNote('');const day=reportDay(new Date());capitalInitialDate.current=day;setDate(day);};
 const openCapitalEditor=()=>{
   if(busy||capitalLock.current||pending||!storageReady||capitalFormOpen||partnerFormOpen||discard.request)return;
   resetCapitalDraft();setError('');setCapitalFormOpen(true);
 };
 const closeEditor=async(kind:'partner'|'capital')=>{
   if(busy||capitalLock.current||registrationLock.current||discard.request||(kind==='capital'&&pending))return;
   if(kind==='partner'&&registrationUnconfirmed){setPartnerFormOpen(false);setRegistrationUnconfirmed(false);setName('');setOwnership('');await refresh();return;}
   if((kind==='partner'?partnerDirty:capitalDirty)&&!await discard.ask({title:'Discard unrecorded partner details?',message:'Closing does not register a partner or post a capital transaction. Keep editing or discard the unrecorded details.',confirmLabel:'Discard draft',destructive:true}))return;
   if(capitalLock.current||registrationLock.current)return;
   if(kind==='partner'){setPartnerFormOpen(false);setName('');setOwnership('');}else resetCapitalDraft();
 };
 useEffect(()=>{
   if((!capitalFormOpen&&!partnerFormOpen)||busy||discard.request||pending||capitalDetail)return;
   const keydown=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented)return;if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;event.preventDefault();void closeEditor(partnerFormOpen?'partner':'capital');};
   document.addEventListener('keydown',keydown);return ()=>document.removeEventListener('keydown',keydown);
 });
 const register=async(e:React.FormEvent)=>{
   e.preventDefault();
   if(busy||registrationLock.current||registrationUnconfirmed||discard.request||!partnerFormOpen)return;
   if(name.trim().length<2||name.trim().length>120||(ownership!==''&&(!/^\d{1,3}(?:\.\d{1,2})?$/.test(ownership)||Number(ownership)>100||Math.round((ownershipTotal+Number(ownership))*100)>10000))){setError('Enter a valid name and an agreed share within the remaining ownership.');return;}
   registrationLock.current=true;setBusy(true);setError('');setNotice('');
   try{await call('/api/ars/partners',{method:'POST',body:JSON.stringify({name,ownershipPercent:ownership===''?null:Number(ownership)})});
     setName('');setOwnership('');setPartnerFormOpen(false);finishPartnerAndCapitalDraft();setNotice('Partner registered without any assumed ownership or capital.');await refresh();
   }catch(e:any){setRegistrationUnconfirmed(true);setError(e.message+' Registration not confirmed. Refresh and review the directory before registering again.');}finally{registrationLock.current=false;setBusy(false);}
 };
 const updateOwnership=async(partner:Partner,value:string)=>{
   const draft=ownershipDrafts[partner.id];
   if(busy||ownershipBusy.current||!draft||draft.value!==value||!partner.is_active)return;
   if(draft.baseline!==partner.ownership_percent){setError('Ownership changed since editing began. Discard this draft and review the current percentage before editing again.');return;}
   if(value!==''&&(!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)||Number(value)>100)){setError('Enter a percentage between 0 and 100 with up to two decimals, or leave blank.');return;}
   const reference=window.prompt(`Approval/reason for updating ${partner.name}'s ownership:`);
   if(reference===null)return;
   if(reference.trim().length<3||reference.trim().length>160){
     setError('Enter an ownership approval/reference between 3 and 160 characters.');return;
   }
   ownershipBusy.current=true;setBusy(true);setError('');setNotice('');
   try{const result=await call(`/api/ars/partners/${encodeURIComponent(partner.id)}/ownership`,{
     method:'PUT',body:JSON.stringify({ownershipPercent:value===''?null:Number(value),expectedOwnershipPercent:draft.baseline===null?null:Number(draft.baseline),reference:reference.trim()})});
     if(result.id!==partner.id||result.ownership_percent!==(value===''?null:Number(value)))throw Error('Ownership update not confirmed.');
     setOwnershipDrafts(previous=>{const next={...previous};delete next[partner.id];return next;});
     finishPartnerAndCapitalDraft();setNotice('Ownership updated; no profit distribution was posted.');await refresh();
   }catch(e:any){setError(e.message+' Review refreshed ownership and audit history before another update.');await refresh();}finally{ownershipBusy.current=false;setBusy(false);}
 };
 const changeStatus=async(partner:Partner)=>{
   if(busy||ownershipBusy.current||ownershipDirty){setError('Finish or discard the ownership draft before changing partner status.');return;}
   const next=!partner.is_active;
   const reference=window.prompt(`Reason/reference for ${next?'reactivating':'deactivating'} ${partner.name}:`);
   if(reference===null)return;
   if(reference.trim().length<3){setError('Enter a reason of at least 3 characters.');return;}
   if(!window.confirm(`Confirm ${next?'reactivation':'deactivation'} for ${partner.name}? Existing capital and approved allocations will remain permanently recorded.`))return;
   setBusy(true);setError('');setNotice('');
   try{await call(`/api/ars/partners/${encodeURIComponent(partner.id)}/status`,{
     method:'POST',body:JSON.stringify({isActive:next,reference:reference.trim()})});
     setNotice(next?'Partner reactivated. Reconfigure ownership before allocating profits.':'Partner deactivated. Historical entries remain available.');
     await refresh();
   }catch(e:any){setError(e.message)}finally{setBusy(false);}
 };
 const selectedAccount=accounts.find(a=>a.id===accountId);
 const capitalIssue=!partners.some(p=>p.id===partnerId&&p.is_active)?'Select an active partner.':!selectedAccount?'Select a financial account.':!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0?'Enter a positive amount with up to two decimals.':!date||date>reportDay(new Date())?'Select a valid effective date.':!reference.trim()?'Enter a payment reference.':type==='Drawing'&&(selectedAccount.balanceAfterChequeCommitments===undefined||Number(amount)>selectedAccount.balanceAfterChequeCommitments)?'Insufficient or unverified uncommitted funds.':'';
 const sendCapital=async(p:CapitalRequest)=>{
   if(capitalLock.current||!owner||!storageReady)return;capitalLock.current=true;setBusy(true);setError('');setNotice('');
   try{const result=await call('/api/ars/partner-capital/post',{method:'POST',body:JSON.stringify(p)});
     if(result.id!=='capital-'+p.requestId||typeof result.replayed!=='boolean')throw Error('Capital transaction not confirmed.');
     localStorage.removeItem(storageKey);setPending(null);finishPartnerAndCapitalDraft();resetCapitalDraft();setNotice('Capital transaction and financial journal confirmed.');await refresh();
   }catch(e:any){setError(e.message+' Original request retained for safe retry.');}finally{capitalLock.current=false;setBusy(false);}
 };
 const verifyCapital=async(p:CapitalRequest)=>{
   if(capitalLock.current||!owner||!storageReady)return;
   capitalLock.current=true;setBusy(true);setError('');setNotice('');
   try{
     const result=await call('/api/ars/partner-capital/requests/'+encodeURIComponent(p.requestId),{cache:'no-store'});
     if(result.status==='NotConfirmed'){setNotice('No committed transaction confirmed. Keep the original request; retry only with the same details.');return;}
     const cents=(v:unknown)=>typeof v==='string'&&/^\d{1,12}(?:\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
     if(result.status!=='Committed'||result.requestId!==p.requestId||result.id!=='capital-'+p.requestId||result.partnerId!==p.partnerId||result.accountId!==p.accountId||result.entryType!==p.entryType||cents(result.amountLkr)===null||cents(result.amountLkr)!==cents(p.amountLkr)||result.entryDate!==p.entryDate||result.reference!==p.reference||result.note!==p.note||result.consistent!==true||result.journalId!=='partner-capital:'+result.id||result.movementId!=='partner-capital:'+result.id)throw Error('Committed details do not match saved request. Accounting review required.');
     if(localStorage.getItem(storageKey)!==JSON.stringify(p))throw Error('Saved request changed. Review before clearing.');
     localStorage.removeItem(storageKey);setPending(null);finishPartnerAndCapitalDraft();resetCapitalDraft();setNotice('Original capital transaction verified. No additional payment was posted.');await refresh();
   }catch(e:any){setError(e.message+' Original request retained.');}finally{capitalLock.current=false;setBusy(false);}
 };
 const postCapital=async(e:React.FormEvent)=>{
   e.preventDefault();if(busy||pending||!storageReady||capitalIssue||capitalLock.current||discard.request)return;
   if(!window.confirm('Confirm this actual '+type.toLowerCase()+'? This permanently posts capital, financial movement and journal.'))return;
   const p:CapitalRequest={requestId:crypto.randomUUID(),partnerId,accountId,entryType:type,amountLkr:amount,entryDate:date,reference:reference.trim(),note:note.trim()};
   try{localStorage.setItem(storageKey,JSON.stringify(p));}catch{setError('Cannot safely preserve capital request.');return;}
   setPending(p);await sendCapital(p);
 };
 const n=(v:any)=>Number(v||0).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const activePartners=partners.filter(p=>p.is_active);
 const ownershipTotal=activePartners.reduce((sum,p)=>sum+Number(p.ownership_percent||0),0);
 const allocationReady=activePartners.length>0&&activePartners.every(p=>p.ownership_percent!==null)&&Math.abs(ownershipTotal-100)<0.00001;
 const statusOf=(e:Capital)=>e.posting_status||'Review required';
 const partnerName=(e:Capital)=>partners.find(p=>p.id===e.partner_id)?.name||e.partner_id;
 const capitalFiltered=entries.filter(e=>(capitalStatus==='all'||statusOf(e)===capitalStatus)&&(capitalPartner==='all'||e.partner_id===capitalPartner)&&[partnerName(e),e.reference,e.financial_account_name,e.journal_id,e.movement_id].some(v=>String(v||'').toLowerCase().includes(capitalSearch.trim().toLowerCase())));
 const sumCapital=(rows:Capital[],kind:'Contribution'|'Drawing')=>rows.filter(e=>e.entry_type===kind).reduce((total,e)=>total+Math.round(Number(e.amount_lkr)*100),0)/100;
 const partnerReport=():BusinessReport=>{
 const base={period:'All available records | Confidential'};
 if(workspace==='profits')return {...base,title:'Approved partner profit allocations',filename:'ars-partner-profits',headers:['Period','Approval reference','Partner','Ownership (%)','Allocated (LKR)','Approved by','Allocated at'],moneyColumns:[4],rows:profits.flatMap(p=>p.shares.map(s=>[p.period_key,p.approval_reference,s.name,s.ownershipPercent,Number(s.allocatedLkr),p.approved_by,reportTime(p.allocated_at)])),summary:[{label:'Approved allocations',value:profits.length},{label:'Approved profit (LKR)',value:profits.reduce((a,p)=>a+Number(p.approved_profit_lkr),0)}]};
 if(workspace==='capital')return {...base,period:'Filtered records · latest 500 maximum · not a full account statement',title:'Partner capital ledger',filename:'ars-partner-capital',headers:['Date','Partner','Type','Amount (LKR)','Posting status','Financial account','Movement reference','Journal reference','Reference','Note','Created by'],moneyColumns:[3],rows:capitalFiltered.map(e=>[reportDay(e.entry_date),partnerName(e),e.entry_type,Number(e.amount_lkr),statusOf(e),e.financial_account_name||'—',e.movement_id||'—',e.journal_id||'—',e.reference,e.note,e.created_by]),summary:[{label:'Filtered contributions (LKR)',value:sumCapital(capitalFiltered,'Contribution')},{label:'Filtered drawings (LKR)',value:sumCapital(capitalFiltered,'Drawing')},{label:'Posted records',value:capitalFiltered.filter(e=>statusOf(e)==='Posted').length},{label:'Historical / review records',value:capitalFiltered.filter(e=>statusOf(e)!=='Posted').length}]};
 return {...base,title:'Partner ownership register',filename:'ars-partner-ownership',headers:['Partner','Ownership (%)','Status'],rows:partners.map(p=>[p.name,p.ownership_percent===null?'Not assigned':Number(p.ownership_percent),p.is_active?'Active':'Inactive']),summary:[{label:'Active partners',value:activePartners.length},{label:'Assigned active ownership (%)',value:ownershipTotal}]};
 };
 const formField='mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 focus:border-amber-400 focus:outline-none';
 return <div className="space-y-3">
  <header className="rounded-xl bg-[#172a47] px-3 py-2 text-white sm:px-4"><p className="text-xs font-bold uppercase tracking-widest text-amber-300">Super Admin Only · Confidential</p>
    <h2 className="mt-1 flex items-center gap-2 font-heading text-base font-bold"><Landmark className="h-4 w-4"/>Partner Capital & Ownership Ledger</h2>
    <p className="mt-1 text-xs text-slate-300">Add or deactivate partners as the business evolves. Profit allocations require all active ownership shares to total 100%, and never transfer funds.</p></header>
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
  {discard.request&&<ConfirmationDialog request={discard.request} onDecision={discard.settle}/>}
  {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
   <nav aria-label="Partner management workspaces" className="flex gap-1 overflow-x-auto p-2">
    {partnerGroups.map(({id,label,icon:Icon,sections})=><button key={id} type="button" aria-pressed={group.id===id} onClick={()=>{if(group.id!==id)navigate(sections[0].id);}} className={'flex min-w-fit flex-1 items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-semibold '+(group.id===id?'bg-[#172a47] text-white':'text-slate-600 hover:bg-slate-100')}><Icon className="h-4 w-4 shrink-0" aria-hidden="true"/>{label}</button>)}
   </nav>
   <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2">
    <span className="text-xs font-semibold text-slate-600">{group.label}</span>
    {group.sections.length>1&&<label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Section<select aria-label="Partner section" value={workspace} onChange={e=>{const item=group.sections.find(item=>item.id===e.target.value);if(item)navigate(item.id);}} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">{group.sections.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
    {taxConfig&&['overview','partners','capital','profits'].includes(workspace)&&<ReportExportMenu report={partnerReport} settings={taxConfig}/>}
   </div>
  </div>
  {workspace==='overview'&&<section aria-label="Partner overview" className="space-y-3">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['Active partners',String(activePartners.length)],
        ['Registered partners',String(partners.length)],
        ['Assigned ownership',ownershipTotal.toFixed(2)+'%'],
        ['Approved allocations',String(profits.length)],
      ].map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-[11px] font-semibold text-slate-500">{label}</p>
        <p className="mt-2 text-xl font-bold text-[#172a47]">{value}</p>
      </div>)}
    </div>
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold text-slate-900">Partner management</h3>
      <p className="mt-1 text-sm text-slate-600">Choose a dedicated workspace above. Partner registration, capital entries, profit allocations and audit records no longer share one long scrolling page.</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {([
          ['partners','Manage partners and ownership'],
          ['agreements','Approve effective-month ownership shares'],
          ['capital','Record contributions or drawings'],
          ['profits','Review and approve profit allocation'],
          ['history','Review permanent audit and activity history'],
        ] as const).map(([id,label])=><button key={id} type="button" onClick={()=>navigate(id)}
          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-3 text-left text-xs font-semibold text-slate-700 hover:bg-amber-50">
          {label}<ArrowRight className="h-4 w-4 shrink-0"/>
        </button>)}
      </div>
      <p className="mt-3 text-xs font-medium text-slate-500">All financial records remain restricted to Super Admin. Profit allocations do not transfer funds.</p>
    </div>
  </section>}
  {workspace==='partners'&&<section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between"><h3 className="font-bold">Partners ({activePartners.length} active · {partners.length} total)</h3><button type="button" onClick={()=>void refresh()} className="rounded-lg p-2 text-slate-600" aria-label="Refresh partner records"><RefreshCcw className="h-4 w-4"/></button></div>
      <p className="mt-1 text-xs text-slate-500">Ownership shares are optional until agreed. Shares must not exceed 100% combined.</p>
      <div className="mt-3 space-y-3">{partners.map(p=><div key={p.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold">{p.name} {!p.is_active&&<span className="text-xs font-normal text-slate-500">(inactive)</span>}</p>
        <button type="button" disabled={busy} onClick={()=>void changeStatus(p)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-50">{p.is_active?'Deactivate':'Reactivate'}</button></div>
        {p.is_active&&<label className="mt-2 block text-xs font-semibold text-slate-600">Agreed ownership percentage
        <div className="mt-1 flex items-center gap-2"><input id={'partner-pct-'+p.id} type="number" min="0" max="100" step="0.01" disabled={busy} value={ownershipDrafts[p.id]?.value??String(p.ownership_percent??'')} onChange={e=>editOwnership(p,e.target.value)} placeholder="Not yet agreed" className={formField+' mt-0'}/>
        <button type="button" disabled={busy||!ownershipDrafts[p.id]||ownershipDrafts[p.id].baseline!==p.ownership_percent} onClick={()=>void updateOwnership(p,ownershipDrafts[p.id]?.value??'')} className="shrink-0 rounded-lg bg-[#172a47] px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50">Update</button></div></label>}
        {ownershipDrafts[p.id]&&<div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span role="status">{!p.is_active||ownershipDrafts[p.id].baseline!==p.ownership_percent?'Recorded ownership changed. Discard this draft and review.':'Unrecorded ownership change'}</span><button type="button" disabled={busy} onClick={()=>discardOwnership(p.id)} className="font-semibold underline">Discard change</button></div>}
      </div>)}</div>
      <p className="mt-3 text-xs font-bold text-slate-600">Allocated ownership: {ownershipTotal.toFixed(2)}% {ownershipTotal<100?'· Remainder unassigned':''}</p>
      <button type="button" disabled={busy||ownershipDirty||partnerFormOpen||capitalFormOpen} onClick={()=>{if(registrationLock.current||discard.request)return;setName('');setOwnership('');setRegistrationUnconfirmed(false);setError('');setPartnerFormOpen(true);}} className="mt-4 flex items-center gap-2 rounded-lg bg-[#172a47] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Plus className="h-4 w-4"/>Add partner</button>
      {partnerFormOpen&&createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
        <EditorDialogFrame compact title="Register business partner" subtitle="Register an ownership record without posting money." section="Ownership" busy={busy} closeLabel="Close partner registration" onClose={()=>void closeEditor('partner')}>
          <form id="ars-partner-registration-editor" onSubmit={register} className="min-h-0 flex flex-1 flex-col text-sm">
            <fieldset disabled={busy||registrationUnconfirmed} className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-3 p-4">
              <label className="block text-sm font-semibold">Partner full name<input aria-label="Partner name" required minLength={2} maxLength={120} placeholder="Partner full name" value={name} onChange={e=>setName(e.target.value)} className={formField}/></label>
              <label className="block text-sm font-semibold">Agreed ownership (%) — optional<input aria-label="Ownership percent optional" type="number" min="0" max="100" step="0.01" placeholder="Not yet agreed" value={ownership} onChange={e=>setOwnership(e.target.value)} className={formField}/></label>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><p>Assigned active ownership: {ownershipTotal.toFixed(2)}%</p><p>Remaining unassigned: {Math.max(0,100-ownershipTotal).toFixed(2)}%</p>{ownership!==''&&Number.isFinite(Number(ownership))&&<p>Proposed assigned total: {(ownershipTotal+Number(ownership)).toFixed(2)}%</p>}</div>
              <p className="text-xs text-slate-600">Leave the share blank if it has not been agreed. Registration does not contribute capital or approve a profit allocation.</p>
              {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
            </fieldset>
            <footer className="shrink-0 border-t border-slate-200 p-4 flex flex-wrap justify-end gap-2"><p role="status" className="w-full text-xs text-slate-600">{registrationUnconfirmed?'Review required':partnerDirty?'Unrecorded partner details':'No changes to draft'}</p><button type="button" disabled={busy} onClick={()=>void closeEditor('partner')} className="rounded-lg border px-3 py-2">{registrationUnconfirmed?'Refresh and review':'Cancel'}</button><button type="submit" disabled={busy||registrationUnconfirmed} className="rounded-lg bg-[#172a47] px-4 py-2 text-white disabled:opacity-50">Register partner</button></footer>
          </form>
        </EditorDialogFrame></div>,document.body)}

    </section>}
    {workspace==='agreements'&&<section aria-label="Effective-dated ownership agreements"
    className="space-y-3">
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="font-bold text-[#172a47]">Approve ownership agreement</h3>
      <p className="mt-1 text-xs text-slate-600">One complete agreement per effective accounting month. Previous distributions never change. You cannot backdate an agreement to an already-approved allocation month.</p>
      <form onSubmit={approveAgreement} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-700">Effective accounting month
          <input type="month" required value={agreementMonth} disabled={busy} onChange={e=>{setAgreementEdited(true);setAgreementMonth(e.target.value);}} className={formField}/>
        </label>
        <label className="text-xs font-semibold text-slate-700">Signed agreement / approval reference
          <input required minLength={3} maxLength={160} value={agreementReference} disabled={busy} onChange={e=>{setAgreementEdited(true);setAgreementReference(e.target.value);}} className={formField} placeholder="Agreement or board resolution number"/>
        </label>
        <div className="sm:col-span-2 space-y-2">
          <h4 className="text-xs font-bold text-slate-700">Shares of every active partner</h4>
          {activePartners.map(p=><label key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-xs">
            <span className="font-semibold text-slate-700">{p.name}</span>
            <span className="flex items-center gap-1"><input aria-label={`Agreement ownership for ${p.name}`} type="number"
              min="0" max="100" step="0.01" required value={agreementShares[p.id]??''}
              disabled={busy} onChange={e=>{setAgreementEdited(true);setAgreementShares(previous=>({...previous,[p.id]:e.target.value}));}}
              className="w-28 rounded-lg border border-slate-300 px-2 py-2 text-right text-sm"/>%</span>
          </label>)}
          <p className="text-xs font-semibold text-slate-600">Proposed total: {activePartners.reduce((sum,p)=>sum+(Number(agreementShares[p.id])||0),0).toFixed(2)}% / 100.00%</p>
        </div>
        {agreementEdited&&<button type="button" disabled={busy} onClick={discardAgreement} className="rounded-lg border px-3 py-2 text-xs font-semibold sm:col-span-2">Discard unrecorded agreement</button>}
        <button type="submit" disabled={busy||!activePartners.length||Math.round(activePartners.reduce((sum,p)=>sum+(Number(agreementShares[p.id])||0),0)*100)!==10000}
          className="rounded-xl bg-[#172a47] px-4 py-3 text-xs font-bold text-white disabled:opacity-50 sm:col-span-2">
          Approve permanent ownership agreement
        </button>
      </form>
    </div>
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="font-bold">Approved agreements ({agreements.length})</h3>
      {agreements.length===0&&<p className="mt-2 text-xs text-slate-500">No signed ownership agreements recorded. Older allocations continue to use the existing legacy shares until the first agreement.</p>}
      <div className="mt-3 space-y-2">{agreements.map(a=><div key={a.id} className="rounded-lg border border-slate-200 p-3">
        <p className="text-sm font-bold">Effective {a.effective_period}</p>
        <p className="text-xs text-slate-600">Reference: {a.approval_reference} · Approved by {a.approved_by}</p>
        <div className="mt-2 flex flex-wrap gap-2">{(a.shares||[]).map(share=><span key={share.partnerId}
          className="rounded-lg bg-slate-100 px-2 py-1 text-xs">{share.name}: {(share.ownershipBasisPoints/100).toFixed(2)}%</span>)}</div>
      </div>)}</div>
    </div>
  </section>}
  {workspace==='capital'&&<section aria-label="Record partner capital" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Record partner contribution or drawing</h3><button type="button" aria-expanded={capitalFormOpen} aria-controls="partner-capital-form" disabled={busy||!!pending||!storageReady} onClick={openCapitalEditor} className="flex items-center gap-2 rounded-lg bg-[#172a47] px-3 py-2 text-xs font-semibold text-white"><><Plus className="h-4 w-4"/>New capital entry</></button></div>
      <p className="mt-1 text-xs text-slate-500">Records are immutable. Verify payment evidence and reference before saving.</p>
      {pending&&<div role="status" className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm">Unconfirmed capital request. Request retained. Check committed status or retry the exact request. <p className="my-1 text-xs">{pending.entryType} · Rs. {n(pending.amountLkr)} · {pending.entryDate} · {pending.reference}</p><button type="button" disabled={busy} className="mr-2 rounded border px-2 py-1" onClick={()=>void verifyCapital(pending)}>Check committed status</button><button type="button" disabled={busy} className="rounded border px-2 py-1" onClick={()=>void sendCapital(pending)}>Retry exact request</button></div>}
      {capitalIssue&&<p className="text-xs text-amber-800">{capitalIssue}</p>}
      {capitalFormOpen&&!pending&&createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3"><EditorDialogFrame compact title="Record partner capital" subtitle="Confirm the actual contribution or drawing and financial account." section="Partner capital" closeLabel="Close capital editor" busy={busy} onClose={()=>void closeEditor('capital')}><form id="partner-capital-form" onSubmit={postCapital} className="min-h-0 flex flex-1 flex-col text-sm"><fieldset disabled={busy||!!pending} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 grid gap-3 sm:grid-cols-2"><p className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">{type==='Contribution'?'Contribution adds funds to the selected account.':'Drawing withdraws funds from the selected account. Verify uncommitted funds.'} Posting creates a permanent capital record, financial movement and journal.</p>
        <label className="text-xs font-semibold">Partner
          <select required value={partnerId} onChange={e=>setPartnerId(e.target.value)} className={formField}><option value="">Select partner</option>{activePartners.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-xs font-semibold">Transaction type
          <select value={type} onChange={e=>setType(e.target.value as 'Contribution'|'Drawing')} className={formField}><option value="Contribution">Capital contribution</option><option value="Drawing">Partner drawing</option></select></label>
        <label className="text-xs font-semibold sm:col-span-2">Financial account<select required value={accountId} onChange={e=>setAccountId(e.target.value)} className={formField}><option value="">Select bank or office cash</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.kind}</option>)}</select></label>
        {selectedAccount&&<div className="sm:col-span-2 grid grid-cols-1 gap-2 sm:grid-cols-2"><div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Recorded balance</p><strong>Rs. {n(selectedAccount.balance)}</strong></div><div className="rounded-lg border p-3"><p className="text-xs text-slate-500">After cheque commitments</p><strong>{selectedAccount.balanceAfterChequeCommitments===undefined?'Unavailable':'Rs. '+n(selectedAccount.balanceAfterChequeCommitments)}</strong></div>{!capitalIssue&&<p className="sm:col-span-2 text-xs text-slate-600">Estimated recorded balance after posting: Rs. {n(selectedAccount.balance+(type==='Contribution'?Number(amount):-Number(amount)))}</p>}</div>}
        <label className="text-xs font-semibold">Amount LKR<input required min="0.01" step="0.01" type="number" value={amount} onChange={e=>setAmount(e.target.value)} className={formField}/></label>
        <label className="text-xs font-semibold">Effective date<input required type="date" max={reportDay(new Date())} value={date} onChange={e=>setDate(e.target.value)} className={formField}/></label>
        <label className="text-xs font-semibold sm:col-span-2">Bank transfer / voucher reference<input required maxLength={120} value={reference} onChange={e=>setReference(e.target.value)} className={formField}/></label>
        <label className="text-xs font-semibold sm:col-span-2">Notes<textarea maxLength={1000} rows={2} value={note} onChange={e=>setNote(e.target.value)} className={formField}/></label>
        {capitalIssue&&<p role="status" className="sm:col-span-2 text-xs text-amber-800">{capitalIssue}</p>}{error&&<p role="alert" className="sm:col-span-2 text-xs text-rose-700">{error}</p>}</fieldset><footer className="shrink-0 border-t border-slate-200 p-4 flex flex-wrap justify-end gap-2"><p role="status" className="w-full text-xs text-slate-600">{capitalDirty?'Unrecorded capital details':'No changes to draft'}</p><button type="button" disabled={busy} onClick={()=>void closeEditor('capital')} className="rounded-lg border px-3 py-2 text-sm">Close</button><button type="submit" disabled={busy||!!pending||!storageReady||!!capitalIssue} className="rounded-xl bg-[#172a47] px-4 py-3 text-xs font-bold text-white disabled:opacity-50">{busy?'Saving…':'Post capital and accounting journal'}</button></footer>
      </form></EditorDialogFrame></div>,document.body)}
    </section>}
  {workspace==='capital'&&<section aria-label="Partner capital entries" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Partner capital activity</h3><span className="text-xs text-slate-500">{capitalFiltered.length} of {entries.length} loaded records · latest 500 maximum</span></div>
    <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">{[
      ['Filtered contributions','Rs. '+n(sumCapital(capitalFiltered,'Contribution'))],['Filtered drawings','Rs. '+n(sumCapital(capitalFiltered,'Drawing'))],['Posted',String(capitalFiltered.filter(e=>statusOf(e)==='Posted').length)],['Historical / review',String(capitalFiltered.filter(e=>statusOf(e)!=='Posted').length)]
    ].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-2"><p className="text-xs text-slate-500">{label}</p><p className="font-bold text-sm text-slate-900">{value}</p></div>)}</div>
    <div className="mt-2 grid gap-2 sm:grid-cols-3">
      <input aria-label="Search capital records" placeholder="Search partner, account or reference" className={formField} value={capitalSearch} onChange={e=>setCapitalSearch(e.target.value)}/>
      <select aria-label="Filter partner" className={formField} value={capitalPartner} onChange={e=>setCapitalPartner(e.target.value)}><option value="all">All partners</option>{partners.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select aria-label="Filter posting status" className={formField} value={capitalStatus} onChange={e=>setCapitalStatus(e.target.value)}><option value="all">All posting statuses</option>{['Posted','Historical','Review required'].map(v=><option key={v}>{v}</option>)}</select>
    </div>
    <div className="mt-3 max-h-[48dvh] overflow-auto"><table className="w-full min-w-[760px] text-left text-xs">
      <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr>{['Date','Partner','Type','Amount · LKR','Status','Financial account','Reference','Details'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{capitalFiltered.map(e=><tr key={e.id} className="border-b border-slate-100"><td className="p-2 whitespace-nowrap">{reportDay(e.entry_date)}</td><td>{partnerName(e)}</td><td>{e.entry_type}</td><td className="font-semibold whitespace-nowrap">{e.entry_type==='Drawing'?'-':'+'}{n(e.amount_lkr)}</td><td><span className={statusOf(e)==='Posted'?'text-emerald-700':statusOf(e)==='Historical'?'text-amber-800':'text-rose-700'}>{statusOf(e)}</span></td><td>{e.financial_account_name||'—'}</td><td>{e.reference}</td><td><button type="button" className="rounded border px-2 py-1" onClick={()=>setCapitalDetail(e)}>View</button></td></tr>)}</tbody>
    </table>{!capitalFiltered.length&&<p className="py-6 text-center text-xs text-slate-500">No matching capital records.</p>}</div>
    {capitalDetail&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"><section role="dialog" aria-modal="true" aria-label="Capital transaction details" className="w-full max-w-lg max-h-[85vh] overflow-auto rounded-xl bg-white p-4"><div className="flex items-center justify-between"><h3 className="font-bold">Capital transaction details</h3><button type="button" className="rounded border px-3 py-1" disabled={reviewBusy} onClick={()=>{if(reviewLock.current||reviewBusy)return;if(!reviewPending&&(reviewEvidence||openingJournal||reviewDecision!=='Discrepancy identified')&&!window.confirm('Discard unrecorded documentary review details?'))return;setCapitalDetail(null);}}>Close</button></div><dl className="mt-3 grid gap-2 text-sm">{[
    ['Partner',partnerName(capitalDetail)],['Status',statusOf(capitalDetail)],['Type',capitalDetail.entry_type],['Amount','Rs. '+n(capitalDetail.amount_lkr)],['Date',reportDay(capitalDetail.entry_date)],['Financial account',capitalDetail.financial_account_name||'—'],['Movement reference',capitalDetail.movement_id||'—'],['Journal reference',capitalDetail.journal_id||'—'],['Reference',capitalDetail.reference],['Note',capitalDetail.note||'—'],['Recorded by',capitalDetail.created_by]
    ].map(([label,value])=><div key={label} className="border-b pb-2 break-all"><dt className="text-xs text-slate-500">{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="mt-4 border-t pt-3 space-y-2"><h4 className="font-bold text-sm">Documentary reconciliation history</h4>
    {reviewError&&<p role="alert" className="text-xs text-rose-700">{reviewError}</p>}
    {!reviewHistory?<p className="text-xs text-slate-500">Review history not loaded.</p>:reviewHistory.length===0?<p className="text-xs text-slate-500">No reviews recorded.</p>:reviewHistory.map(v=><div key={v.request_id} className="rounded border p-2 text-xs"><p className="font-semibold">{v.decision}</p><p>{v.evidence}</p>{v.opening_journal_id&&<p>Opening journal: {v.opening_journal_id}</p>}<p className="text-slate-500">{v.reviewed_by} · {reportTime(v.reviewed_at)}</p></div>)}
    {reviewPending&&<div className="rounded bg-amber-50 p-2 text-xs">Saved review awaiting confirmation. {reviewPending.entryId===capitalDetail.id?<button type="button" disabled={reviewBusy} className="rounded border px-2 py-1" onClick={()=>void sendReview(reviewPending)}>Retry exact review</button>:<p>Open original entry {reviewPending.entryId} to recover.</p>}</div>}
    {capitalDetail.posting_status==='Historical'&&<form onSubmit={saveReview} className="space-y-2"><p className="text-xs text-slate-600">Documentary review only. No cash movement or journal is created. Verify evidence before confirming.</p><label className="block text-xs font-semibold">Decision<select className={formField} disabled={reviewBusy||!!reviewPending} value={reviewDecision} onChange={e=>setReviewDecision(e.target.value as ReviewRequest['decision'])}><option>Discrepancy identified</option><option>Included in opening balances</option></select></label>
    {reviewDecision==='Included in opening balances'&&<label className="block text-xs font-semibold">Approved opening journal reference<input className={formField} required maxLength={200} value={openingJournal} onChange={e=>setOpeningJournal(e.target.value)}/></label>}
    <label className="block text-xs font-semibold">Supporting evidence<textarea className={formField} required maxLength={500} rows={2} value={reviewEvidence} onChange={e=>setReviewEvidence(e.target.value)}/></label><button type="submit" disabled={!reviewReady||!reviewHistory||!!reviewPending||reviewBusy||!reviewEvidence.trim()||(reviewDecision==='Included in opening balances'&&!openingJournal.trim())} className="w-full rounded-lg bg-[#172a47] p-2 text-xs font-bold text-white disabled:opacity-50">Save permanent review</button></form>}
    </div></section></div>}
    <p className="mt-4 flex items-center gap-2 text-xs text-slate-500"><ShieldCheck className="h-4 w-4 text-emerald-600"/>New posted capital entries include cash or bank movements. Historical entries require separate reconciliation. Profit allocations remain separate.</p>
  </section>}
  {workspace==='statement'&&<PartnerStatementPanel settings={taxConfig} authToken={authToken} shopId={shopId} partners={partners}/>}
  {workspace==='history'&&<section aria-label="Partner ownership audit" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
    <h3 className="font-bold">Ownership and partner status history ({audits.length})</h3>
    <p className="mt-2 text-xs text-slate-500">Historical allocations keep the percentages used at approval time. Changes here affect future allocations only.</p>
    <div className="mt-3 max-h-[55dvh] overflow-auto">
      <table className="w-full min-w-[640px] text-left text-xs">
        <thead className="border-b border-slate-200 text-slate-500"><tr><th className="py-2">When</th><th>Partner</th><th>Change</th><th>Share</th><th>Reference</th><th>By</th></tr></thead>
        <tbody>{audits.map(a=><tr key={a.id} className="border-b border-slate-100">
          <td className="py-2">{reportTime(a.changed_at)}</td><td>{a.partner_name}</td>
          <td>{a.change_type}</td><td>{a.old_percent??'–'} → {a.new_percent??'–'}%</td>
          <td>{a.reference}</td><td>{a.changed_by}</td></tr>)}</tbody>
      </table>
      {audits.length===0&&<p className="py-4 text-center text-xs text-slate-500">No ownership history recorded yet.</p>}
    </div>
  </section>}
  {workspace==='profits'&&<section aria-label="Approved partner profit allocation" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
    <h3 className="font-bold">Approved partner profit allocation ({profits.length} periods)</h3>
    <p className="mt-1 text-xs text-slate-600">Enter a profit amount approved from reconciled accounts. This is an allocation ledger only, not a cash payment, and cannot calculate business profit automatically.</p>
    <form onSubmit={recordProfit} className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-semibold">Accounting month<input type="month" required value={profitPeriod} disabled={busy} onChange={e=>{setProfitEdited(true);setProfitPeriod(e.target.value);}} className={formField} /></label>
      <label className="text-xs font-semibold">Approved distributable profit (LKR)<input type="number" min="0.01" step="0.01" required value={approvedProfit} disabled={busy} onChange={e=>{setProfitEdited(true);setApprovedProfit(e.target.value);}} className={formField}/></label>
      <label className="text-xs font-semibold sm:col-span-2">Approved financial statement / board reference<input required maxLength={160} value={profitApproval} disabled={busy} onChange={e=>{setProfitEdited(true);setProfitApproval(e.target.value);}} className={formField} /></label>
      <label className="text-xs font-semibold sm:col-span-2">Allocation note<textarea value={profitNote} disabled={busy} onChange={e=>{setProfitEdited(true);setProfitNote(e.target.value);}} maxLength={1000} rows={2} className={formField}/></label>
      {profitEdited&&<button type="button" disabled={busy} onClick={discardProfit} className="rounded-lg border px-3 py-2 text-xs font-semibold sm:col-span-2">Discard unrecorded allocation</button>}
      <button type="submit" disabled={busy||!allocationReady}
        className="rounded-xl bg-[#172a47] px-4 py-3 text-xs font-bold text-white disabled:opacity-50 sm:col-span-2">
        Record approved allocation (no money transfer)
      </button>
    </form>
    {!allocationReady&&
      <p role="status" className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Configure at least one active partner and ensure every active partner has a percentage. Active ownership must total exactly 100% before allocating profits.</p>}
    <div className="mt-5 space-y-3">
      <h4 className="text-sm font-semibold">Past approved allocations</h4>
      {profits.length===0&&<p className="text-xs text-slate-500">No approved profit allocations recorded.</p>}
      {profits.map(p=><div key={p.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex flex-wrap justify-between gap-2 text-sm"><strong>{p.period_key} · Rs.{n(p.approved_profit_lkr)}</strong><span className="text-xs text-slate-500">Reference: {p.approval_reference}</span></div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{(p.shares||[]).map(share=><div key={share.partnerId} className="rounded-lg bg-white p-3 text-xs">
          <p className="font-semibold">{share.name}</p><p>{Number(share.ownershipPercent).toFixed(2)}% ownership</p>
          <p className="mt-1 text-sm font-bold">Rs.{n(share.allocatedLkr)}</p>
        </div>)}</div>
        <p className="mt-2 text-[11px] text-slate-500">Recorded by {p.approved_by} · {reportTime(p.allocated_at)} · Payment status: not tracked</p>
      </div>)}
    </div>
  </section>}
 </div>;
}
