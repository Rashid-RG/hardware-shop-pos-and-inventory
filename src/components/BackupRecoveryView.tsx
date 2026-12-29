import {desktopCloseBridge} from '../utils/desktopCloseBridge.mjs';
import { reportDay } from '../utils/reporting';
import React, { useState } from 'react';
import { ConfirmationDialog,useConfirmationDialog } from './ConfirmationDialog';
import {GoogleDriveSetupWizard} from './GoogleDriveSetupWizard';
import {driveLabel,dailyLabel as cloudDailyLabel,storageSummary} from '../utils/driveStatus.mjs';
import {activateDaily,DriveCapacityRefusal} from '../utils/driveActivation.mjs';
import {CloudRecoveryDownloadPanel} from './CloudRecoveryDownloadPanel';
import {RecoveryKitCheck} from './RecoveryKitCheck';
import {verifiedRecoveryReview,verifiedRecoveryComparison,verifiedTestSource,countComparison,recoveryRows} from '../utils/replacementRecovery.mjs';
import {RecoveryOverview} from './RecoveryOverview';
import {CloudAccountPanel} from './CloudAccountPanel';
import { Copy, DatabaseBackup, ShieldCheck, Cloud, HardDrive, RefreshCw, History, Settings, Search } from 'lucide-react';

const backupScript = 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup-local-postgres.ps1';

function Command({ command }: { command: string }) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback('Copied');
    } catch {
      setFeedback('Select the command and copy it manually.');
    }
  }
  return <div className="space-y-2">
    <pre className="select-all whitespace-pre-wrap break-all rounded-lg bg-slate-900 p-3 text-xs text-amber-100">{command}</pre>
    <div className="flex items-center gap-3">
      <button type="button" onClick={copy} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-xs font-semibold">
        <Copy size={14} /> Copy command
      </button>
      <span role="status" className="text-xs text-slate-600">{feedback}</span>
    </div>
  </div>;
}

export default function BackupRecoveryView({ authToken,startRecovery=false,onStarted }: { authToken: string;startRecovery?:boolean;onStarted?:()=>void }) {
  // Never carry status, a selected copy or an authorization between local sessions.
  const sessionKey=React.useMemo(()=>crypto.randomUUID(),[authToken]);
  return <React.Fragment key={sessionKey}><RecoverySession authToken={authToken} startRecovery={startRecovery} onStarted={onStarted}/></React.Fragment>;
}
function RecoverySession({authToken,startRecovery,onStarted}:{authToken:string;startRecovery:boolean;onStarted?:()=>void}){
  const confirmation=useConfirmationDialog();
  const [dailyLocal,setDailyLocal]=useState<{enabled:boolean;phase:string;day:string;verifiedAt?:string;archive?:string;includesUploads?:boolean}|null>(null);
  React.useEffect(()=>{
    const controller=new AbortController();let loading=false;setDailyLocal(null);
    const load=async()=>{
      if(loading||controller.signal.aborted)return;
      loading=true;
      try{
        const r=await fetch('/api/backup/daily-local-status',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal});
        if(!r.ok)throw Error('Daily backup status unavailable.');
        const data=await r.json();
        if(typeof data?.enabled!=='boolean'||typeof data.phase!=='string'||typeof data.day!=='string')throw Error('Invalid backup status.');
        if(!controller.signal.aborted)setDailyLocal(data);
      }catch{if(!controller.signal.aborted)setDailyLocal(null);}
      finally{loading=false;}
    };
    void load();const timer=window.setInterval(load,15000);
    return()=>{controller.abort();window.clearInterval(timer);};
  },[authToken]);
  const [local, setLocal] = useState<{enabled: boolean; running: boolean; platform: string; mode?:string|null; scheduleAvailable?:boolean} | null>(null);
  const [storage,setStorage]=useState<{availableBytes:number;totalBytes:number;databaseArchiveBytes:number;archiveCount:number;warning:boolean;detail?:{totalSetBytes:number;incompleteCount:number;capacity:{allowed:boolean;requiredBytes:number|null};retention:{reviewCount:number;reviewBytes:number;protectedCount:number;held:boolean}}|null}|null>(null);
  React.useEffect(()=>{if(!local?.enabled)return;const c=new AbortController();const load=()=>fetch('/api/backup/storage-health',{headers:{Authorization:'Bearer '+authToken},signal:c.signal,cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Unavailable');const d=await r.json();if(!c.signal.aborted)setStorage(d);}).catch(()=>{if(!c.signal.aborted)setStorage(null);});void load();const timer=window.setInterval(load,60000);return()=>{c.abort();window.clearInterval(timer);};},[authToken,local?.enabled]);
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [cloudReady,setCloudReady] = useState<{ownerEmail?:string|null;setupAllowed?:boolean;ready:boolean;installed:boolean|null;configured:boolean;checked?:boolean;scheduleAvailable?:boolean;scheduled?:boolean|null;firstVerified?:boolean;recoveryOnly?:boolean;schedulePolicy?:'rolling-daily'|'legacy-fixed';frequentEnabled?:boolean}|null>(null);
  const [cloudMessage,setCloudMessage] = useState('');
  const [uploadError,setUploadError]=useState('');
  const [cloudBusy,setCloudBusy] = useState(false);
  const [driveWizard,setDriveWizard]=useState<'new'|'reconnect'|'recover'|null>(null);
  const [discover,setDiscover]=useState(false);
  const [workspace,setWorkspace]=useState<'overview'|'backup'|'history'|'recovery'|'advanced'|'account'>(startRecovery?'recovery':'overview');
  const [accountBusy,setAccountBusy]=useState(false);
  const top=React.useRef<HTMLDivElement>(null);
  const previous=React.useRef(workspace);
  React.useLayoutEffect(()=>{
    if(previous.current!==workspace){
      previous.current=workspace;
      top.current?.scrollIntoView({block:'start'});
    }
  },[workspace]);
  const reviewList=React.useRef<HTMLHeadingElement>(null);
  const [showOptions,setShowOptions]=useState(startRecovery);
  const recoveryStarted=React.useRef(false);
  React.useEffect(()=>{
    if(!startRecovery||recoveryStarted.current||!local?.enabled||local.running||!cloudReady?.checked||!cloudReady.installed||local.mode!=='windows-installed')return;
    recoveryStarted.current=true;onStarted?.();
    if(cloudReady.ready)setDiscover(true);

  },[startRecovery,local,cloudReady,onStarted]);
  const activating=React.useRef(false);
  async function protectDrive(){
    if(activating.current||cloudBusy||action||busy||local?.running)return;
    activating.current=true;
    try{
      if(!await confirmation.ask({title:'Set up automatic backup',message:'Upload an encrypted backup now. Enable daily backups only after verification. Keep both recovery keys outside this computer. This does not back up unfinished local drafts.',confirmLabel:'Back up and enable daily'}))return;
      setCloudBusy(true);setCloudMessage('Checking Drive and uploading an encrypted backup…');
      await activateDaily(authToken,fetch);
      setCloudMessage('Encrypted backup verified. Daily backup is enabled.');
    }catch(error){setCloudMessage(error instanceof DriveCapacityRefusal?error.message:'Setup not confirmed. Check the latest backup and schedule before retrying.');}
    finally{activating.current=false;setCloudBusy(false);void checkCloud();}
  }
  const [recoveryArchive,setRecoveryArchive] = useState('');
  const [downloadedCopy,setDownloadedCopy]=useState<{stem:string;id:string}|null>(null);
  const [trustedBackupConfirmed,setTrustedBackupConfirmed]=useState(false);
  const [recoveryConfirmation,setRecoveryConfirmation] = useState('');
  const [recoveryResult,setRecoveryResult] = useState<{target:string;counts:{products:string;customers:string;sales:string};packaging?:{status:string;invalidConfigurations?:number;invalidSaleSnapshots?:string;invalidPurchaseSnapshots?:string};includesUploads?:boolean;verifiedAt?:string;isolation?:string;uploadArchiveChecked?:boolean;recordCounts?:Record<string,string>;sourceEvidence?:{sourceComparison:string;tableCount:number};businessIntegrity?:{accounting:{status:string;journals?:string;unbalancedJournals?:string;orphanLines?:string};packaging:{status:string;negativeStock?:string;mixedStockModes?:string}};drillId?:string}|null>(null);
  const [recoveryError,setRecoveryError] = useState('');
  const [recoveryPreflight,setRecoveryPreflight]=useState<{existingCoreRecords:boolean;blockers:string[];currentCounts:Record<string,string>;restoredCounts?:Record<string,string>;operationalRecoveryAuthorized:false;handoffEvidenceReady?:boolean}|null>(null);
  const [rollbackCandidate,setRollbackCandidate]=useState<{archive:string;testedAt:string;counts:Record<string,number>}|null>(null);
  const [handoffPassword,setHandoffPassword]=useState(''),[maintenanceRequest,setMaintenanceRequest]=useState<{requestId:string;expiresAt:number;copyId:string;drillId:string}|null>(null);
  const handoffRunning=React.useRef(false);
  React.useEffect(()=>{setHandoffPassword('');setMaintenanceRequest(null);},[authToken,downloadedCopy?.id,recoveryResult?.drillId]);
  React.useEffect(()=>{
    if(!maintenanceRequest)return;
    const timer=window.setTimeout(()=>{
      setMaintenanceRequest(null);setHandoffPassword('');setRecoveryPreflight(null);setRollbackCandidate(null);
      setRecoveryError('The maintenance request expired. Review recovery readiness again.');
    },Math.max(0,maintenanceRequest.expiresAt-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[maintenanceRequest]);
  async function requestProtectedRecovery(){
    if(handoffRunning.current||action||!downloadedCopy||!recoveryResult?.drillId||!trustedBackupConfirmed||!recoveryPreflight?.handoffEvidenceReady||!handoffPassword||maintenanceRequest)return;
    handoffRunning.current=true;
    const copy=downloadedCopy,drillId=recoveryResult.drillId,password=handoffPassword;
    setHandoffPassword('');
    try{
      if(!await confirmation.ask({title:'Request protected recovery',message:'Save a recovery request for this verified backup. No shutdown or live restoration will occur now. Windows maintenance must independently verify the request, create a final rollback backup and prepare the candidate after safe shutdown.',confirmLabel:'Save recovery request'}))return;
      setAction(copy.id);setRecoveryError('');setMaintenanceRequest(null);
      const r=await fetch('/api/backup/cloud-recovery-handoff',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({downloadedCopy:copy,drillId,currentPassword:password,confirmation:'REQUEST PROTECTED RECOVERY'})});
      const data=await r.json();if(!r.ok||typeof data.requestId!=='string'||!Number.isSafeInteger(data.expiresAt)||data.shutdownAuthorized!==false||data.operationalRecoveryAuthorized!==false)throw Error(data.error||'Recovery request unavailable.');
      setMaintenanceRequest({requestId:data.requestId,expiresAt:data.expiresAt,copyId:copy.id,drillId});
    }catch(error){setRecoveryError(error instanceof Error?error.message:'Recovery request unavailable.');}
    finally{setHandoffPassword('');setAction('');handoffRunning.current=false;}
  }
  function selectRecoverySource(archive:string,copy:{stem:string;id:string}|null){
    setDownloadedCopy(copy);setRecoveryArchive(archive);setTrustedBackupConfirmed(false);
    setRecoveryConfirmation('');setRecoveryError('');setRecoveryResult(null);
    setRecoveryPreflight(null);setRollbackCandidate(null);setMaintenanceRequest(null);setHandoffPassword('');
  }
  const guidedRecoveryRunning=React.useRef(false);
  const session=React.useRef(0);
  React.useLayoutEffect(()=>{
    selectRecoverySource('',null);
    return ()=>{session.current++;};
  },[authToken]);
  async function prepareAccountBackup(stem:string,request:()=>Promise<unknown>){
    if(guidedRecoveryRunning.current||action||busy||cloudBusy||local?.running||local?.mode!=='windows-installed')
      throw Error('Wait until this Windows PC is ready for recovery.');
    guidedRecoveryRunning.current=true;
    const generation=session.current;
    setWorkspace('recovery');setAction('guided-recovery');setRecoveryError('');
    selectRecoverySource('',null);
    try{
      const data:any=await request();
      if(generation!==session.current)throw new DOMException('Session changed','AbortError');
      if(!verifiedRecoveryReview(stem,data)){
        const label:Record<string,string>={'download':'Download and checksum verification','isolated-test':'Isolated restore test','review':'Recovery readiness review'};
        const phase=data?.state==='incomplete'?label[data.failedStage]:null;
        throw Error((phase||'Recovery review')+' could not be confirmed. Use Find downloaded recovery copies to review retained files. Live data is unchanged.');
      }
      setDownloadedCopy({stem,id:data.copy.id});setTrustedBackupConfirmed(true);
      setRecoveryResult(data.drill);setRecoveryPreflight(data.review);
    }catch(error){
      if(generation===session.current)setRecoveryError(error instanceof Error?error.message:'Recovery preparation unavailable.');
      throw error;
    }finally{setAction('');guidedRecoveryRunning.current=false;}
  }
  async function prepareGuidedRecovery(stem:string){
    if(guidedRecoveryRunning.current||action||busy||cloudBusy||local?.running||local?.mode!=='windows-installed')return;
    const generation=session.current;
    if(!await confirmation.ask({title:'Test this trusted Google Drive backup?',message:'Only continue if this backup belongs to your business and you trust its origin. ARS will download the selected copy, verify its files, test restoration in a separate PostgreSQL instance and review this computer. No live data will be replaced. Backup: '+stem,confirmLabel:'Confirm and run isolated test'}))return;
    if(generation!==session.current)return;
    try{
      await prepareAccountBackup(stem,async()=>{
        const r=await fetch('/api/backup/cloud-recovery-prepare',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({stem,trustedBackupConfirmed:true,confirmation:'PREPARE TRUSTED RECOVERY COPY'})});
        const data=await r.json();
        if(!r.ok)throw Error(data.error||'Recovery preparation unavailable.');
        return data;
      });
    }catch{/* The shared preparation reports the stopped stage in Recovery test. */}
  }
  async function prepareRollbackCandidate(){
    if(!downloadedCopy||!recoveryResult?.drillId||!recoveryPreflight||action)return;
    if(!await confirmation.ask({title:'Prepare rollback candidate',message:'Create and test a separate local backup of this computer. Current billing data will not be replaced. A final backup after safe shutdown will still be required.',confirmLabel:'Prepare backup'}))return;
    setAction(downloadedCopy.id);setRecoveryError('');setRollbackCandidate(null);
    try{
      const r=await fetch('/api/backup/cloud-recovery-rollback-candidate',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify({downloadedCopy,drillId:recoveryResult.drillId,confirmation:'PREPARE ROLLBACK CANDIDATE'})});
      const data=await r.json();if(!r.ok||!data.success||data.finalRollbackBackupVerified!==false||data.operationalRecoveryAuthorized!==false)throw Error(data.error||'Rollback candidate unavailable.');
      setRollbackCandidate(data);
    }catch(error){setRecoveryError(error instanceof Error?error.message:'Rollback candidate unavailable.');}
    finally{setAction('');}
  }
  async function reviewRecoveryTarget(){
    if(!downloadedCopy||!recoveryResult?.drillId||action)return;
    const generation=session.current;
    setAction(downloadedCopy.id);setRecoveryError('');setRecoveryPreflight(null);setRollbackCandidate(null);
    try{
      const r=await fetch('/api/backup/cloud-recovery-preflight',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify({downloadedCopy,drillId:recoveryResult.drillId})});
      const data=await r.json();
      if(generation!==session.current)return;
      if(!r.ok||!verifiedRecoveryComparison(downloadedCopy,recoveryResult,data))throw Error('Could not confirm this copy and test. Repeat the recovery review.');
      setRecoveryPreflight(data);
    }catch(error){if(generation===session.current)setRecoveryError(error instanceof Error?error.message:'Recovery review unavailable.');}
    finally{setAction('');}
  }
  async function recoverTest() {
    if (recoveryConfirmation !== 'RESTORE TEST' || (!recoveryArchive&&!downloadedCopy) || (downloadedCopy&&!trustedBackupConfirmed) || action) return;
    const generation=session.current;
    setAction(downloadedCopy?.id||recoveryArchive);setRecoveryResult(null);setRecoveryError('');setRecoveryPreflight(null);setRollbackCandidate(null);
    try {
      const response = await fetch('/api/backup/recovery-test',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify({...(downloadedCopy?{downloadedCopy,trustedBackupConfirmed}:{archive:recoveryArchive}),confirmation:recoveryConfirmation})});
      const data=await response.json();
      if(generation!==session.current)return;
      if (!response.ok) throw new Error(data.error||'Recovery test failed.');
      if(!verifiedTestSource(recoveryArchive,downloadedCopy,data))throw Error('The result could not be matched to this backup. Review the selected copy.');
      setRecoveryResult(data);setRecoveryConfirmation('');
    } catch(err) {if(generation===session.current)setRecoveryError(err instanceof Error?err.message:'Recovery test failed.');}
    finally {setAction('');}
  }
  const [quota,setQuota]=useState<{totalBytes:number;freeBytes:number;checkedAt:string;capacity:{allowed:boolean;requiredBytes:number|null}}|null>(null);
  const [quotaBusy,setQuotaBusy]=useState(false),[quotaMessage,setQuotaMessage]=useState('');
  const [changeState,setChangeState]=useState(''),[changeBusy,setChangeBusy]=useState(false);
  async function changeFrequency(enabled:boolean){
    if(cloudBusy||busy||action||local?.running)return;
    if(!await confirmation.ask({title:enabled?'Enable additional change-based backups':'Disable additional backups',message:enabled?'Check core business data every 15 minutes. When changes are detected, extra full backups may run within the four-attempt rolling 24-hour limit and available storage. Daily backup remains enabled. Existing archives are never automatically deleted.':'Daily backup stays enabled.',confirmLabel:enabled?'Enable additional backups':'Disable additional backups'}))return;
    setCloudBusy(true);setCloudMessage('');
    try{
      const r=await fetch('/api/backup/frequent-schedule',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify({enabled,confirmation:enabled?'ENABLE BOUNDED FREQUENT BACKUPS':'DISABLE FREQUENT BACKUPS'})});
      const data=await r.json();if(!r.ok||!data.success)throw Error(data.error||'Backup frequency unavailable.');
      setCloudMessage(enabled?'Additional change-based backup checks enabled.':'Additional backup checks disabled.');await checkCloud();
    }catch(error){setCloudMessage(error instanceof Error?error.message:'Backup frequency unavailable.');}
    finally{setCloudBusy(false);}
  }
  async function checkBusinessChanges(){
    if(changeBusy||cloudBusy||local?.running)return;
    setChangeBusy(true);setChangeState('');
    try{const r=await fetch('/api/backup/business-changes',{headers:{Authorization:'Bearer '+authToken},cache:'no-store'});const data=await r.json();setChangeState(r.ok&&data.state==='tracked-change'?'Core business records have changed since the pre-backup observation.':r.ok&&data.state==='no-tracked-change'?'No change detected in tracked business tables. This is not a complete data comparison.':'Change observation unavailable. Daily backup remains active if enabled.');}catch{setChangeState('Change observation unavailable.');}finally{setChangeBusy(false);}
  }
  async function checkQuota(){
    if(quotaBusy||cloudBusy||busy||action||local?.running)return;
    setQuotaBusy(true);setQuota(null);setQuotaMessage('');
    try{
      const r=await fetch('/api/backup/cloud-quota',{headers:{Authorization:'Bearer '+authToken},cache:'no-store'});
      const result=await r.json();if(!r.ok)throw Error(result.error||'Cloud capacity unavailable.');
      setQuota(result);
    }catch(error){setQuotaMessage(error instanceof Error?error.message:'Cloud capacity unavailable.');}
    finally{setQuotaBusy(false);}
  }
  const latestCheck=React.useRef(0);
  async function checkCloud(){
    const id=++latestCheck.current;
    try{
      const response=await fetch('/api/backup/cloud-readiness',{cache:'no-store',headers:{Authorization:'Bearer '+authToken}});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(id===latestCheck.current)setCloudReady(data);
    }catch{if(id===latestCheck.current)setCloudReady(null);}
  }
  React.useEffect(()=>{
    const refresh=()=>{if(!document.hidden)void checkCloud();};
    void checkCloud();
    window.addEventListener('online',refresh);
    window.addEventListener('ars-recovery-connected',refresh);
    window.addEventListener('ars-device-renewed',refresh);
    document.addEventListener('visibilitychange',refresh);
    const timer=window.setInterval(refresh,300000);
    return ()=>{latestCheck.current++;clearInterval(timer);window.removeEventListener('online',refresh);window.removeEventListener('ars-recovery-connected',refresh);window.removeEventListener('ars-device-renewed',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[authToken]);
  async function cloudAction(schedule:boolean,disable=false) {
    if (cloudBusy||busy||action||inspectionBusy||!local?.enabled||local.running) return;
    if (schedule && !await confirmation.ask({title:disable?'Disable daily cloud backup':'Enable encrypted daily backup',message:disable?'Local backups remain enabled. Existing cloud copies are retained.':cloudReady?.schedulePolicy==='rolling-daily'?'Enable automatic encrypted backups when the latest data copy is 24 hours old? Missed backups run when the POS server is next available.':'Enable encrypted backup at 8 PM Sri Lanka time while the POS server is running?',confirmLabel:disable?'Disable schedule':'Enable schedule'})) return;
    setCloudBusy(true); setCloudMessage('');setUploadError('');
    try {
      const response = await fetch('/api/backup/'+(schedule?'cloud-schedule':'cloud-run'),{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(schedule?{confirmation:disable?'DISABLE DAILY BACKUP':'ENABLE DAILY BACKUP'}:{})});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Backup operation failed.');
      setCloudMessage(schedule?(disable?'Daily cloud backup disabled. Local backups remain enabled.':'Daily schedule enabled. Verify the first successful run.'):'Encrypted upload and remote verification completed.');
      void checkCloud();
      void refreshHistory();
    } catch(err) {
      const message=err instanceof Error?err.message:'Backup operation failed.';
      setCloudMessage(message);
      if(!schedule)setUploadError(message);
    }
    finally {setCloudBusy(false);}
  }
  // fetch resolves at headers. A package may still be streaming its body.
  React.useLayoutEffect(()=>{
    if(!action)return;
    return desktopCloseBridge().registerBlocker(()=>true);
  },[action]);
  async function downloadPackage(name:string) {
    setAction(name); setHistoryMessage('');
    try {
      const response = await fetch('/api/backup/local-package?'+new URLSearchParams({archive:name}),{headers:{Authorization:'Bearer '+authToken}});
      if (!response.ok) {const data=await response.json();throw new Error(data.error||'Package download failed.');}
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');link.href=url;link.download=name.slice(0,-5)+'.tar';document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
      setHistoryMessage('Complete backup package downloaded. Store it on encrypted external storage.');
    } catch(err) {setHistoryMessage(err instanceof Error?err.message:'Download failed.');}
    finally {setAction('');}
  }
  const [history, setHistory] = useState<Array<{name:string; bytes:number; createdAt:string; complete:boolean; includesUploads:boolean;members?:string[]}>>([]);
  const [historyError, setHistoryError] = useState('');
  const [verified, setVerified] = useState<Record<string,string>>({});
  const [historyMessage, setHistoryMessage] = useState('');
  const [historySearch,setHistorySearch]=useState('');
  const [historyFilter,setHistoryFilter]=useState('all');
  const [historyLimit,setHistoryLimit]=useState(12);
  const [historyLoading,setHistoryLoading]=useState(false);
  React.useEffect(()=>setHistoryLimit(12),[historySearch,historyFilter]);
  const filteredHistory=history.filter(row=>{
    const matches=historyFilter==='all'||(historyFilter==='complete'&&row.complete)||(historyFilter==='incomplete'&&!row.complete)||(historyFilter==='verified'&&row.complete&&!!verified[row.name]);
    return matches&&[row.name,new Date(row.createdAt).toLocaleString()].some(value=>value.toLowerCase().includes(historySearch.trim().toLowerCase()));
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.name.localeCompare(b.name));

  async function refreshHistory() {
    setHistoryLoading(true);
    try {
      const response = await fetch('/api/backup/local-history', {headers: {Authorization: 'Bearer ' + authToken}});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'History unavailable');
      if(!Array.isArray(data.backups))throw Error('Invalid backup history response.');
      setHistory(data.backups); setHistoryError('');
    } catch (err) { setHistoryError(err instanceof Error ? err.message : 'History unavailable'); }
    finally {setHistoryLoading(false);}
  }
  React.useEffect(() => { if (local?.enabled) void refreshHistory(); }, [local?.enabled, authToken]);
  async function verifySet(name: string) {
    setAction(name); setHistoryMessage('');
    try {
      const response = await fetch('/api/backup/local-verify', {method:'POST', headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'}, body:JSON.stringify({archive:name})});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Verification failed');
      setVerified(old => ({...old,[name]:data.verifiedAt}));
      setHistoryMessage('All backup checksums match. A recovery drill is still required.');
    } catch (err) { setHistoryMessage(err instanceof Error ? err.message : 'Verification failed'); }
    finally { setAction(''); }
  }
  async function downloadSetMember(name:string, member:string) {
    setAction(name); setHistoryMessage('');
    try {
      const response = await fetch('/api/backup/local-download?' + new URLSearchParams({archive:name,member}), {headers:{Authorization:'Bearer '+authToken}});
      if (!response.ok) { const data = await response.json(); throw new Error(data.error || 'Download failed'); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href=url; link.download=member; document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setHistoryMessage('Download requested. Keep every file in the set together on encrypted storage.');
    } catch(err) { setHistoryMessage(err instanceof Error ? err.message : 'Download failed'); }
    finally { setAction(''); }
  }
  const [result, setResult] = useState<{archive: string; verifiedAt: string} | null>(null);
  const [error, setError] = useState('');
  const headers = { Authorization: 'Bearer ' + authToken };
  React.useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/backup/local-status', { headers, signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setLocal(data);
      } catch { if (!controller.signal.aborted) setLocal(null); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [authToken]);
  async function runBackup() {
    if (busy || cloudBusy || inspectionBusy || action || !local?.enabled || local.running) return;
    setBusy(true); setError(''); setResult(null);
    try {
      const response = await fetch('/api/backup/local-run', { method: 'POST', headers });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Backup failed.');
      setResult({ archive: data.archive, verifiedAt: data.verifiedAt });
      setVerified(old => ({...old,[data.archive]:data.verifiedAt}));
      void refreshHistory();
    } catch (err) { setError(err instanceof Error ? err.message : 'Backup failed.'); }
    finally { setBusy(false); }
  }
  const [health,setHealth]=useState<{health:string;lastVerifiedAt:string|null;lockPresent:boolean;requiresReview:boolean;verificationOverdue:boolean}|null>(null);
  const [inspection,setInspection]=useState<{lockRecordValid:boolean;historyMatches:boolean;archiveState:string}|null>(null);
  const [inspectionBusy,setInspectionBusy]=useState(false);
  const [inspectionError,setInspectionError]=useState('');
  React.useEffect(()=>{
    const controller=new AbortController();
    setHealth(null);setInspection(null);setInspectionError('');
    if (!local?.enabled) return ()=>controller.abort();
    async function refresh(){
      try {
        const response=await fetch('/api/backup/drive-health',{headers:{Authorization:'Bearer '+authToken},signal:controller.signal});
        if(!response.ok) throw new Error();
        const data=await response.json();
        if(!controller.signal.aborted) setHealth(data);
      } catch {if(!controller.signal.aborted) setHealth(null);}
    }
    void refresh();
    const timer=window.setInterval(refresh,15000);
    return ()=>{controller.abort();window.clearInterval(timer);};
  },[authToken,local?.enabled,cloudBusy]);
  async function inspectRecovery(){
    if(inspectionBusy||!local?.enabled) return;
    setInspectionBusy(true);setInspection(null);setInspectionError('');
    try {
      const response=await fetch('/api/backup/drive-recovery-inspection',{headers:{Authorization:'Bearer '+authToken}});
      if(!response.ok) throw new Error();
      setInspection(await response.json());
    } catch {setInspectionError('Recovery inspection unavailable. No recovery action was requested.');}
    finally {setInspectionBusy(false);}
  }
  const healthLabels:Record<string,string>={
    verified:'Cloud backup verified', 'never-run':'No cloud backup recorded',
    'running-or-interrupted':'Backup running or interrupted', 'interrupted-or-unconfirmed':'Previous run unconfirmed',
    'verification-overdue':'Cloud verification overdue','status-unreadable':'Backup status unreadable',
    'local-failed':'Local archive creation failed','upload-failed':'Encrypted upload or verification failed',
    'recording-failed':'Backup status recording failed'
  };
  const [status, setStatus] = useState<{nextDailyAt?:string|null;phase: string; verifiedAt: string | null; attemptedAt: string | null} | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch('/api/backup/drive-status', { headers: { Authorization: 'Bearer ' + authToken }, signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setStatus(data);
      } catch {
        if (!controller.signal.aborted) setStatus({ phase: 'unavailable', verifiedAt: null, attemptedAt: null });
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [authToken,cloudBusy]);
  const labels: Record<string, string> = {
    never: 'No daily run recorded', verified: 'Upload verified', local: 'Creating local backup',
    upload: 'Uploading and checking files', 'local-failed': 'Local backup failed',
    'upload-failed': 'Upload or verification failed', unavailable: 'Status unavailable',
  };
  const overdue = health?.verificationOverdue;
  const [mint, setMint] = useState(() => /Linux/.test(navigator.platform) && !/Android/.test(navigator.userAgent));
  const [archive, setArchive] = useState('');
  // Accept names produced by both generations of the Windows archive script.
  const valid = /^[a-z0-9_-][a-z0-9_. -]*\.dump$/i.test(archive);
  const path = '"backups/' + archive + '"';
  const card = 'min-w-0 space-y-2 rounded-lg border border-slate-200 bg-white p-3';
  const dailyCurrent=!!dailyLocal&&dailyLocal.day===reportDay(new Date());
  const dailyVerified=!!dailyLocal?.enabled&&dailyCurrent&&dailyLocal.phase==='verified'&&!!dailyLocal.verifiedAt&&Number.isFinite(Date.parse(dailyLocal.verifiedAt))&&reportDay(dailyLocal.verifiedAt)===dailyLocal.day;
  const dailyLabel=!dailyLocal?'Status unavailable':!dailyLocal.enabled?'Automatic local backup unavailable':dailyVerified?(dailyLocal.includesUploads?'Database and uploads verified today':'Database verified today — uploads not included'):dailyLocal.phase==='verified'?'Today’s backup not confirmed':dailyLocal.phase==='running'?'Backup in progress':dailyCurrent&&dailyLocal.phase==='failed'?'Failed — check database and disk space; retry scheduled':'Awaiting today’s backup check';
  const cloudVerified=health?.health==='verified'&&!health.lockPresent&&!health.verificationOverdue&&!!health.lastVerifiedAt;
  const cloudLabel=cloudVerified?'Cloud backup verified':health&&health.health!=='verified'?healthLabels[health.health]||'Unknown backup health':'Cloud verification not confirmed';

  const installedDrive=cloudReady?.ready&&local?.mode?.endsWith('-installed');
  const canConnect=local?.enabled&&cloudReady?.setupAllowed===true&&!cloudReady.ready;
  const operationBusy=busy||cloudBusy||action||local?.running;
  const cloudSummary=health?.lockPresent?'Backup running or interrupted':health?.verificationOverdue?'Cloud verification overdue':cloudLabel;
  const primary='flex min-h-10 w-full items-center justify-center gap-2 rounded-lg px-3 py-2 font-bold disabled:cursor-not-allowed disabled:opacity-50 ';
  const secondary='rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40';
  const summary='cursor-pointer py-2 text-xs font-semibold text-slate-700 hover:text-blue-900';
  const panel='min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm';
  const overview=workspace==='overview';
  const testChecksPassed=recoveryResult?.packaging?.status==='structural-check-passed'&&
    (!downloadedCopy||recoveryResult?.businessIntegrity?.accounting.status==='structural-check-passed');
  const windows=!!local?.enabled&&local.mode==='windows-installed';
  const connected=cloudReady?.checked===true&&cloudReady.installed===true&&cloudReady.ready===true&&cloudReady.configured===true;
  const readOnly=cloudReady?.recoveryOnly===true;
  const writable=connected&&cloudReady?.recoveryOnly===false;
  const scheduled=writable&&cloudReady?.scheduled===true&&cloudReady.scheduleAvailable===true;
  const stamp=health?.lastVerifiedAt?Date.parse(health.lastVerifiedAt):NaN;
  const fresh=Number.isFinite(stamp)&&stamp<=Date.now()&&Date.now()-stamp<=36*3600*1000;
  const remoteVerified=!uploadError&&writable&&cloudVerified&&fresh&&health?.requiresReview!==true;
  const retry=health?.health==='upload-failed';
  const inProgress=!!operationBusy||inspectionBusy||!!driveWizard;
  const blocked=!!health?.lockPresent||!local?.enabled||inProgress;
  const canUpload=writable&&!!health&&health.lockPresent===false&&
    ['verified','never-run','verification-overdue','local-failed','upload-failed'].includes(health.health);
  const heroTitle=cloudBusy?'Backup operation in progress':local?.running?'Backup in progress':health?.lockPresent?'Backup needs review':
    readOnly?'Recovery only':uploadError?'Backup incomplete':!connected?(canConnect?'Connect Google Drive':'Check backup settings'):
    remoteVerified?'Backup verified':retry?'Upload failed':health?.verificationOverdue?'Verification overdue':'Backup not confirmed';
  const heroDetail=cloudBusy?'Keep ARS open while the backup runs.':health?.lockPresent?'Check the retained lock before continuing.':
    readOnly?'Uploads and new schedules are disabled.':uploadError||(!connected?(canConnect?'Set up encrypted backups or recover an existing business.':'Drive connection not confirmed.'):
    remoteVerified?'Encrypted Google Drive copy · '+new Date(stamp).toLocaleString('en-LK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Colombo'}):
    retry?'Retry sends the previous archive first.':!fresh&&cloudVerified?'Review the last verification time.':cloudSummary);
  const backupLabel=cloudBusy?'Working…':canConnect?'Connect Google Drive':readOnly?'View backups':
    !canUpload&&!health?.lockPresent?'Check settings':retry?'Retry upload':'Back up now';
  function overviewBackup(){
    if(blocked)return;
    if(canConnect)setDriveWizard('new');
    else if(readOnly){setWorkspace('recovery');setDiscover(true);}
    else if(canUpload){setResult(null);setError('');void cloudAction(false);}
    else setWorkspace('backup');
  }
  function openRecovery(replace:boolean){
    setShowOptions(replace);setWorkspace('recovery');
    setDiscover(connected&&!health?.lockPresent);
  }
  return <div ref={top} className="ars-backup space-y-2 text-sm text-slate-700">
    {overview?<RecoveryOverview token={authToken} windows={windows} title={heroTitle} detail={heroDetail} verified={remoteVerified&&!inProgress}
      drive={{label:readOnly?'Recovery only':writable?'Connected':canConnect?'Not connected':'Unconfirmed',ok:writable}}
      daily={{label:scheduled?'Enabled':readOnly?'Paused':cloudReady?.scheduled===false?'Off':'Unconfirmed',ok:scheduled}}
      local={{label:dailyVerified?(dailyLocal?.includesUploads?'Verified':'Database only'):dailyLocal?.enabled?'Check today':'Unconfirmed',ok:dailyVerified&&!!dailyLocal?.includesUploads}}
      lowSpace={!!storage?.warning} storage={storageSummary(storage)}
      notice={cloudMessage!==uploadError?cloudMessage:''} testStatus={recoveryError?'Review the last test':recoveryResult?
        (downloadedCopy?'Google Drive':'Local backup')+' · '+(testChecksPassed?'Isolated test passed':'Review test findings'):'No test confirmed this session'}
      working={inProgress} backupLabel={backupLabel} backupBlocked={blocked} onBackup={overviewBackup}
      onHistory={()=>setWorkspace('history')} onSettings={()=>setWorkspace('backup')} onAccount={()=>setWorkspace('account')}
      onTest={()=>openRecovery(false)} onRecover={()=>openRecovery(true)}/>:
    <div className="space-y-2">
    <button type="button" className={secondary} disabled={accountBusy||!!driveWizard||!!action} onClick={()=>{setShowOptions(false);setDiscover(false);setWorkspace('overview');}}>← Back to overview</button>
    <nav aria-label="Backup workspaces" className="ars-backup-nav grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1">
      {([['backup','Backup settings',DatabaseBackup],['history','Backup history',History],['recovery','Recovery test',ShieldCheck],['advanced','Advanced setup',Settings]] as const).map(([id,label,Icon])=>
        <button key={id} type="button" disabled={accountBusy||!!driveWizard} aria-pressed={workspace===id} onClick={()=>{setShowOptions(false);setWorkspace(id);}}
          className={'flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2 font-semibold '+(workspace===id?'bg-[#182a45] text-white':'text-slate-600 hover:bg-slate-100')}>
          <Icon className={'h-4 w-4 shrink-0 '+(workspace===id?'text-amber-300':'')} aria-hidden="true"/>{label}
        </button>)}
    </nav>
    </div>}
    {overview&&health&&['upload-failed','local-failed','recording-failed','status-unreadable','interrupted-or-unconfirmed'].includes(health.health)&&
      <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-950">{healthLabels[health.health]}. Open Advanced settings for details.</p>}
    {overview&&dailyVerified&&!dailyLocal?.includesUploads&&<p role="alert" className="rounded-lg bg-amber-50 p-2">{dailyLabel}</p>}
    {operationBusy&&<p role="status" className="flex items-center gap-2 text-xs font-semibold"><RefreshCw className="h-4 w-4 motion-safe:animate-spin"/>Operation in progress</p>}
    {confirmation.request&&<ConfirmationDialog request={confirmation.request} onDecision={confirmation.settle}/>}
    {!overview&&workspace!=='backup'&&workspace!=='advanced'&&!local?.enabled&&<p className="rounded border bg-white p-3 text-xs">Managed local backup is not available. Check the backup setup before using history or recovery.</p>}
    {workspace!=='backup'&&workspace!=='recovery'&&health?.lockPresent&&<p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">A retained lock may indicate a running or interrupted backup. Do not remove it or force a retry. Open Recovery test to inspect the evidence.</p>}
      {(workspace==='backup'||workspace==='recovery')&&health?.lockPresent&&<p role="alert" className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900">A retained lock may indicate a running or interrupted backup. Do not remove it or force a retry.</p>}
    {workspace!=='backup'&&error&&<p role="alert" className="rounded bg-rose-50 p-2 text-xs text-rose-700">{error}</p>}
    {!overview&&workspace!=='backup'&&cloudMessage&&<p role="status" className="rounded bg-slate-100 p-2 text-xs">{cloudMessage}</p>}
    {!overview&&workspace!=='backup'&&result&&<p role="status" className="break-all rounded bg-emerald-50 p-2 text-xs text-emerald-800">Backup verified: {result.archive}</p>}

    <section aria-label="Backup protection overview" hidden={workspace!=='backup'} className={workspace==='backup'?'ars-backup-grid grid gap-3':'hidden'}>
      <section className={panel}>
        <div className="flex items-center gap-2">
          <HardDrive size={32} className="shrink-0 rounded-lg bg-amber-100 p-1.5 text-amber-800" aria-hidden="true"/>
          <h3 className="font-bold text-slate-900">Local database backup</h3>
        </div>
        <div className="my-2 min-h-10">
          <p role="status" className={dailyVerified?'font-semibold text-emerald-800':'font-semibold text-slate-800'}>{dailyLabel}</p>
          <p className="text-xs text-slate-600">{dailyLocal?.verifiedAt?'Last verified '+new Date(dailyLocal.verifiedAt).toLocaleString():'No current verification time confirmed.'}</p>
        </div>
        <button type="button" disabled={busy || cloudBusy || inspectionBusy || !!action || !local?.enabled || local.running} onClick={runBackup} className={primary+'bg-amber-400 text-slate-900 hover:bg-amber-300'}>
          <DatabaseBackup size={18}/>{busy||local?.running?'Backup in progress…':'Back up now'}
        </button>
        <p className="mt-2 text-xs text-slate-600">Creates and verifies a copy of the database and available uploads.</p>
        {!local?.enabled && <p className="mt-2 text-xs text-slate-600">{local ? 'The installed database binding could not be verified, or backups are explicitly disabled. Review installation configuration; do not bypass the safety check.' : 'Checking backup service availability…'}</p>}
        {busy && <p role="status" className="mt-2 flex items-center gap-2 text-xs"><RefreshCw className="h-4 w-4 animate-spin"/> Creating and verifying the backup. Keep this page open.</p>}
        {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
        {result && <div role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900"><strong className="flex items-center gap-2"><ShieldCheck size={16}/> Backup created and checksums verified</strong><p className="mt-1 break-all">{result.archive}</p><p>{new Date(result.verifiedAt).toLocaleString()} · Saved on database computer</p><p className="mt-1">A separate recovery test is still recommended.</p></div>}

        {storage&&<div className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <strong>Backup storage</strong>
            <span className="tabular-nums">{(storage.availableBytes/1073741824).toFixed(1)} GB free · {storage.archiveCount} {storage.archiveCount===1?'archive':'archives'}</span>
          </div>
          {storage.totalBytes>0&&<div className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className={'h-full rounded-full '+(storage.warning?'bg-amber-500':'bg-slate-500')} style={{width:Math.max(0,Math.min(100,100*(1-storage.availableBytes/storage.totalBytes)))+'%'}}/>
          </div>}
          {storage.warning&&<p role="alert" className="rounded-md bg-amber-50 p-2 text-amber-950">{storageSummary(storage)}. No archive is automatically deleted.</p>}
          {storage.detail&&!storage.detail.capacity.allowed&&<p className="font-semibold text-amber-900">New automatic cloud archive creation is paused by the storage safety check.</p>}
          {!!storage.detail?.incompleteCount&&<p className="font-semibold text-amber-900">Incomplete sets: {storage.detail.incompleteCount}</p>}
          <details>
            <summary className={summary}>Storage and retention details</summary>
            <p>{(storage.databaseArchiveBytes/1073741824).toFixed(2)} GB database dumps (uploads additional)</p>
            {storage.detail&&<div className="mt-1 space-y-1">
              <p>Managed backup members: {(storage.detail.totalSetBytes/1073741824).toFixed(2)} GB</p>
              {storage.detail.capacity.allowed&&<p>Estimated space for another automatic cloud backup is available.</p>}
              {storage.detail.retention.held?<p>Retention preview paused while a backup or recovery lock exists.</p>:<p>Retention preview: {storage.detail.retention.protectedCount} protected sets · {storage.detail.retention.reviewCount} older sets for review ({(storage.detail.retention.reviewBytes/1073741824).toFixed(2)} GB). Historical upload evidence is not a fresh cloud verification. No files are deleted.</p>}
            </div>}
          </details>
        </div>}
        {dailyLocal?.enabled&&<p className="text-xs text-slate-600">Automatic local backup runs while the application server is available.</p>}
        {local?.enabled&&!storage&&<p role="status" className="mt-2 text-xs text-slate-600">Storage details unavailable or loading.</p>}
      </section>
      <section className={panel}>
        <div className="flex items-center gap-2">
          <Cloud size={32} className="shrink-0 rounded-lg bg-blue-50 p-1.5 text-blue-900" aria-hidden="true"/>
          <h3 className="font-bold text-slate-900">Google Drive backup</h3>
          <button type="button" className="ml-auto rounded-lg p-2 hover:bg-slate-100" title="Refresh connection status" aria-label="Refresh connection status" onClick={checkCloud}><RefreshCw size={16}/></button>
        </div>
        <div className="my-2 min-h-10">
          <p role="status" className={cloudVerified?'font-semibold text-emerald-800':'font-semibold text-amber-900'}>{cloudSummary}</p>
          <p className="text-xs text-slate-600">{health?.lastVerifiedAt?'Last verified '+new Date(health.lastVerifiedAt).toLocaleString():'No verified cloud copy recorded.'}</p>
        </div>
        {canConnect?<button type="button" disabled={cloudBusy||busy||!!action||local.running} onClick={()=>setDriveWizard('new')} className={primary+'bg-[#182a45] text-white'}>Connect Google Drive</button>:
          <button type="button" disabled={!local?.enabled||!cloudReady?.ready||cloudReady?.recoveryOnly||!health||health.lockPresent||cloudBusy||busy||!!action||local.running} onClick={()=>cloudAction(false)} className={primary+'bg-[#182a45] text-white hover:bg-slate-700'}>
            <Cloud size={18}/>{cloudBusy?'Working…':'Encrypted backup now'}
          </button>}
        {cloudMessage&&<p role="status" className="mt-2 rounded-lg bg-slate-100 p-2 text-xs">{cloudMessage}</p>}
        <div className="mt-2 space-y-1 text-xs">
        <p role="status" className="font-semibold">{driveLabel(cloudReady)}</p>
        {cloudReady?.ready&&cloudReady.ownerEmail&&!cloudReady.recoveryOnly&&<p className="break-all">{cloudReady.ownerEmail}</p>}
        {cloudReady?.ready&&!cloudReady.recoveryOnly&&<p>{cloudDailyLabel(cloudReady,status)}</p>}
        {cloudReady?.scheduled&&!cloudReady.recoveryOnly&&health&&health.health!=='verified'&&<div role="status" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">
          <strong>{healthLabels[health.health]||'Check cloud backup'}</strong>
          <p>{health.lockPresent?'A backup may still be running. Check Backup history before taking action.':
           health.health==='upload-failed'?'Check internet access and Drive space. Leave ERP running for an automatic retry after the 20-minute waiting period.':
           health.health==='local-failed'?'Check free disk space and Docker. Keep existing backups. ERP will retry when ready.':
           'Review Backup history and the last verified copy before relying on cloud recovery.'}</p>
        </div>}

          {!cloudReady?.scheduled&&!cloudReady?.ready&&<p>Daily schedule not confirmed</p>}
          {cloudReady?.scheduled&&<p className="font-medium">Daily cloud backup enabled{cloudReady.frequentEnabled?' · Additional checks enabled':''}</p>}
          {status&&['local','upload','local-failed','upload-failed','unavailable'].includes(status.phase)&&<p role="status">{labels[status.phase]}</p>}
          {health?.verificationOverdue&&<p className="text-amber-800">No recent verified cloud backup (36-hour threshold).</p>}
        </div>
        {local?.mode==='windows-installed'&&cloudReady?.setupAllowed===true&&!cloudReady.ready&&<button type="button" disabled={cloudBusy||busy||!!action||local.running} onClick={()=>{setWorkspace('recovery');setShowOptions(true);}} className={secondary+' mt-2'}>Recover my business</button>}
      {local?.enabled&&local.mode==='windows-installed'&&cloudReady?.ready&&cloudReady.scheduleAvailable&&cloudReady.scheduled===false&&cloudReady.recoveryOnly===false&&<button type="button" className="mt-2 rounded-lg border border-blue-800 px-3 py-2 text-xs font-semibold text-blue-900 disabled:opacity-40" disabled={busy||cloudBusy||!!action||local.running||inspectionBusy} onClick={()=>void protectDrive()}>Back up now and enable daily backups</button>}
        {cloudReady?.recoveryOnly&&<p role="status" className="mt-2 text-xs font-semibold text-amber-800">Recovery-only connection. Download and verify your backup under Recovery test. Cloud uploads and new daily schedules are disabled until a separately authorized recovery cutover.</p>}{cloudReady?.ready&&!cloudReady?.recoveryOnly&&!cloudReady?.firstVerified&&!cloudReady?.scheduled&&<p className="mt-2 text-xs text-amber-800">Complete the first verified encrypted backup to unlock the daily schedule.</p>}{cloudReady?.ready&&!cloudReady?.recoveryOnly&&cloudReady.scheduleAvailable===false&&<p className="mt-2 text-xs text-amber-800">Automatic cloud scheduling requires stable runtime launcher integration. Manual encrypted backup remains available.</p>}

        {installedDrive&&<div className="mt-2 space-y-1 text-xs">
          <button type="button" disabled={quotaBusy||cloudBusy||busy||!!action||local.running} onClick={()=>void checkQuota()} className={secondary}>{quotaBusy?'Checking…':'Check available space'}</button>
          {quota&&<><p>{(quota.freeBytes/1073741824).toFixed(2)} GB free of {(quota.totalBytes/1073741824).toFixed(2)} GB · shared Google account storage</p><p role="status" className={quota.capacity.allowed?'text-emerald-800':'text-amber-800'}>{quota.capacity.allowed?'Estimated capacity for another full backup is available.':'Insufficient estimated cloud storage for another full backup. Existing backups are retained.'}</p><p>Checked {new Date(quota.checkedAt).toLocaleString()}. Quota can change after this check.</p></>}{quotaMessage&&<p role="status">{quotaMessage}</p>}
        </div>}

        {cloudReady?.ready&&<details className="mt-2 border-t border-slate-100">
          <summary className={summary}>Schedule and connection settings</summary>
          <div className="space-y-2 text-xs">
            <p>{status?labels[status.phase]||'Unknown status':'Checking status…'}</p>
            {cloudReady?.scheduled&&<p className="mt-2 text-xs text-emerald-800">Daily cloud backup enabled · {cloudReady.schedulePolicy==='rolling-daily'?'when the latest data copy is 24 hours old, including missed backups':'8 PM Sri Lanka time'} · retries after failure while POS is running.</p>}
            <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!local?.enabled||(!cloudReady?.scheduled&&(!cloudReady?.ready||!cloudReady?.firstVerified))||!cloudReady?.scheduleAvailable||cloudBusy||busy||!!action||local.running} onClick={()=>cloudAction(true,cloudReady?.scheduled===true)} className="rounded border px-3 py-2 text-xs font-semibold disabled:opacity-40">{cloudReady?.scheduled?'Disable daily cloud backup':'Enable automatic daily backup'}</button>
            {local?.mode==='windows-installed'&&cloudReady?.ready&&!cloudReady.recoveryOnly&&<button type="button" disabled={cloudBusy||busy||!!action||local.running} onClick={()=>setDriveWizard('reconnect')} className="rounded border px-2 py-1.5 text-xs font-semibold">Reconnect Google account</button>}
            </div>
      {cloudReady?.ready&&local?.mode?.endsWith('-installed')&&<div className="space-y-2 text-xs"><strong>Business data changes</strong><p>{cloudReady.frequentEnabled?'Additional checks every 15 minutes · up to four cloud attempts in a rolling 24-hour window before optional uploads pause. Daily backups and failed-upload retries remain separate.':'Advisory check of tracked business tables. Optional additional uploads are disabled.'}</p>{local.mode==='windows-installed'&&cloudReady.scheduled&&!cloudReady.recoveryOnly&&<button type="button" disabled={cloudBusy||busy||!!action||local.running||!cloudReady.firstVerified} onClick={()=>void changeFrequency(!cloudReady.frequentEnabled)} className="rounded border px-2 py-1.5 font-semibold">{cloudReady.frequentEnabled?'Disable additional backups':'Enable additional backups'}</button>} <button type="button" disabled={changeBusy||cloudBusy||local.running} onClick={()=>void checkBusinessChanges()} className="rounded border px-2 py-1.5">{changeBusy?'Checking…':'Check business changes'}</button>{changeState&&<p role="status">{changeState}</p>}</div>}
          </div>
        </details>}
      </section>
    </section>
    {driveWizard&&<GoogleDriveSetupWizard authToken={authToken} reconnect={driveWizard==='reconnect'} recover={driveWizard==='recover'} onClose={()=>{setDriveWizard(null);setCloudMessage("Setup closed. Refresh connection status before trying again.");void checkCloud();}} onConnected={()=>{if(driveWizard==='recover'){setDiscover(true);setWorkspace('recovery');}void checkCloud();setDriveWizard(null);setCloudMessage(driveWizard==='recover'?'Recovery-only connection prepared. Select, download and verify an existing backup under Recovery test.':'Google Drive connection confirmed. Run an encrypted backup now and verify it before enabling the daily schedule.');}}/>}
    {workspace==='backup'&&local?.mode==='windows-installed'&&cloudReady?.ready&&cloudReady.firstVerified&&!cloudReady.recoveryOnly&&
      <section className="rounded-xl border border-slate-200 bg-white p-4">
       <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Before replacing this PC</h3>
        <button type="button" className={secondary} disabled={!!operationBusy||!!driveWizard} onClick={()=>{setWorkspace('recovery');setShowOptions(true);}}>Recover my business</button>
       </div>
       <p className="mt-1 text-sm">Keep both original keys outside this computer. Save the Google application registration separately. For a linked recovery code, open Business account &amp; device authorization.</p>
       <RecoveryKitCheck authToken={authToken} disabled={busy||cloudBusy||!!action||local.running}/>
      </section>}
    {workspace==='recovery'&&showOptions&&<section className="space-y-1 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs">
      <h3 className="text-base font-bold">Recover an existing business</h3>
      {!cloudReady?.ready&&<ol className="list-decimal space-y-1 pl-5 text-sm">
       <li>Sign in to the original Google Drive and use the same Google desktop application registration.</li>
       <li>If you enrolled a phone in TEST, use Business account &amp; device authorization below. You can also use both saved keys or a linked recovery code with separate device approval.</li>
       <li>Check the backup date and business, then run the isolated test. Compare the recovered records with this computer before requesting maintenance.</li>
      </ol>}
      <p className="font-semibold">Keep the original PC and backups. This build does not activate a recovered database for billing.</p>

      {cloudReady?.ready?<p>Review the dated copies below. Check that uploads are included before choosing a backup.</p>:local?.mode==='windows-installed'&&local.enabled&&cloudReady?.setupAllowed===true&&cloudReady.checked?<button type="button" className="mr-4 rounded bg-blue-900 p-2 text-white" disabled={local.running||cloudBusy||busy||!!action||!!driveWizard} onClick={()=>setDriveWizard('recover')}>Use two recovery keys</button>:<p>Drive recovery needs the installed Windows database host and backup tools.</p>}
      <button type="button" className="underline" onClick={()=>setShowOptions(false)}>Dismiss</button>
    </section>}
    {!overview&&workspace!=='history'&&<CloudAccountPanel authToken={authToken} autoOpen={workspace==='account'} onBusy={setAccountBusy} onRecoveryConnected={phone=>{
      setWorkspace('recovery');setShowOptions(false);if(phone)setDiscover(true);void checkCloud();
    }} onReviewBackups={local?.enabled&&local.mode==='windows-installed'&&cloudReady?.ready&&!operationBusy&&!driveWizard&&!health?.lockPresent?()=>{
      setWorkspace('recovery');setDiscover(true);setShowOptions(false);
      requestAnimationFrame(()=>reviewList.current?.scrollIntoView({block:'start'}));
    }:undefined} onPrepare={prepareAccountBackup}/>}
    {(workspace==='backup'||workspace==='recovery')&&<section className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="font-bold text-slate-900">Encrypted backup health</h3>
          <p className="text-xs text-slate-600">{workspace==='recovery'?cloudSummary:'A verified backup is not permission to replace live data.'}</p>
        </div>
        <button type="button" disabled={!local?.enabled||inspectionBusy||busy||cloudBusy||!!action||local.running} onClick={inspectRecovery} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40">{inspectionBusy?'Inspecting…':'Inspect recovery evidence'}</button>
      </div>
      {inspectionError&&<p role="alert" className="mt-2 text-xs text-rose-700">{inspectionError}</p>}
      {inspection&&<div className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-2 text-xs sm:grid-cols-3" role="status">
        <span>Lock record: {inspection.lockRecordValid?'Valid format':'Missing or invalid'}</span>
        <span>History: {inspection.historyMatches?'Matches':'Not confirmed'}</span>
        <span>Archive: {inspection.archiveState==='locally-verified'?'Locally verified':inspection.archiveState==='not-recorded'?'Not recorded':'Not verified'}</span>
        <p className="sm:col-span-3 text-slate-600">Inspection only. No lock removal, retry, upload or restoration authorized.</p>
      </div>}
    </section>}
    {local?.enabled && <section hidden={workspace!=='history'} className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
      <div className="flex items-center justify-between gap-2"><div><h3 className="font-bold text-slate-900">Local backup history</h3><p className="text-xs text-slate-500">Backup sets retained on this database computer.</p></div><button type="button" disabled={historyLoading} onClick={refreshHistory} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">{historyLoading?'Refreshing…':'Refresh'}</button></div>
      {historyError && <p role="alert" className="text-rose-700 text-xs">{historyError}</p>}
      {historyMessage && <p role="status" className="rounded-lg bg-slate-50 p-2 text-xs">{historyMessage}</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Retained sets',history.length],['Files present',history.filter(row=>row.complete).length],['Verified this session',history.filter(row=>row.complete&&verified[row.name]).length],['Incomplete sets',history.filter(row=>!row.complete).length]].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">{label}</p><strong className="text-xl tabular-nums text-slate-900">{value}</strong></div>)}</div>
      <div className="flex flex-wrap items-end gap-2"><label className="min-w-[180px] flex-1 text-xs font-semibold text-slate-600">Search archive<div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400"/><input type="search" aria-label="Search backup history" value={historySearch} onChange={e=>setHistorySearch(e.target.value)} className="block w-full rounded-lg border border-slate-200 py-2 pl-9 pr-2 text-sm" placeholder="Archive name or date"/></div></label><label className="text-xs font-semibold text-slate-600">Status<select aria-label="Filter backup history" value={historyFilter} onChange={e=>setHistoryFilter(e.target.value)} className="block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="all">All sets</option><option value="complete">Files present</option><option value="verified">Verified this session</option><option value="incomplete">Incomplete</option></select></label><button type="button" onClick={()=>{setHistorySearch('');setHistoryFilter('all');setHistoryLimit(12);}} className="rounded-lg border px-3 py-2 text-xs font-semibold">Clear filters</button></div>
      {!filteredHistory.length&&!historyError&&!historyLoading&&<p className="py-6 text-center text-xs text-slate-500">{history.length?'No matching backup sets.':'No managed local backup sets found.'}</p>}
      <div className="max-h-[48dvh] overflow-y-auto space-y-2">{filteredHistory.slice(0,historyLimit).map(row => <div key={row.name} className="rounded-lg border p-3">
        <div className="flex flex-wrap justify-between gap-2"><div className="min-w-0"><p className="font-semibold">{new Date(row.createdAt).toLocaleString()}</p><p className="break-all text-xs text-slate-500">{row.name}</p><p className="text-xs text-slate-600">{(row.bytes/1048576).toFixed(2)} MB database · {row.includesUploads?'Includes uploads':'Database only'}</p></div><span className="text-xs font-medium">{!row.complete?'Incomplete set':verified[row.name]?'Checksums verified this session':'Files present · not yet verified'}</span></div>
        <div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={!row.complete || busy || cloudBusy || !!action || local.running} onClick={()=>downloadPackage(row.name)} className="rounded bg-amber-400 px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Download complete package</button><button type="button" disabled={!row.complete || busy || cloudBusy || !!action || local.running} onClick={()=>verifySet(row.name)} className="rounded border px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Verify set</button>
        </div><details className="mt-2 rounded-lg border border-slate-100 bg-slate-50 p-2"><summary className="cursor-pointer text-xs font-semibold">Individual backup files</summary><div className="mt-2 flex flex-wrap gap-2">{(row.members??[row.name,row.name+'.sha256',...(row.includesUploads?[row.name.slice(0,-5)+'-uploads.zip',row.name.slice(0,-5)+'-uploads.zip.sha256']:[])]).map(member=><button key={member} type="button" disabled={!row.complete || busy || cloudBusy || !!action || local.running} onClick={()=>downloadSetMember(row.name,member)} className="rounded border px-3 py-1.5 text-xs disabled:opacity-40">{member===row.name?'Database':member===row.name+'.sha256'?'Database checksum':member.endsWith('.manifest.json.sha256')?'Manifest checksum':member.endsWith('.manifest.json')?'Integrity manifest':member.endsWith('-uploads.zip.sha256')?'Uploads checksum':member.endsWith('-uploads.zip')?'Uploads ZIP':member}</button>)}</div></details>
      </div>)}</div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><span className="text-xs text-slate-600">Showing {Math.min(historyLimit,filteredHistory.length)} of {filteredHistory.length} matching sets</span>{filteredHistory.length>historyLimit&&<button type="button" onClick={()=>setHistoryLimit(n=>n+12)} className="rounded-lg border px-3 py-2 text-xs font-semibold">Show 12 more backups</button>}</div>
    </section>}
    {local?.enabled && <section hidden={workspace!=='recovery'} className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
      <h3 ref={reviewList} className="font-bold text-slate-900">Recovery test wizard</h3>
      <CloudRecoveryDownloadPanel autoDiscover={discover&&workspace==='recovery'&&!health?.lockPresent} authToken={authToken} disabled={busy||cloudBusy||!!action||local.running||!!health?.lockPresent} connected={!!cloudReady?.ready} canRestore={local.mode==='windows-installed'} onGuidedPrepare={prepareGuidedRecovery} onSelectCopy={copy=>selectRecoverySource('',copy)}/>
      {action==='guided-recovery'&&<p role="status" className="rounded-lg bg-slate-100 p-3 text-xs">Preparing the selected backup: download, isolated restoration and recovery review. Keep the application open. Your working database is not being replaced.</p>}
      {!recoveryResult&&action!=='guided-recovery'&&<>
       {downloadedCopy?<div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs">
        <strong className="break-all">1. Google Drive download selected · {downloadedCopy.stem}</strong>
        <label className="mt-2 flex items-start gap-2"><input type="checkbox" checked={trustedBackupConfirmed} disabled={!!action||local.running} onChange={e=>setTrustedBackupConfirmed(e.target.checked)}/> I trust the origin of this backup and confirm it is an ARS backup from our business. Checksums alone do not establish that a database archive is safe to execute.</label>
        <button type="button" disabled={!!action} onClick={()=>selectRecoverySource('',null)} className="mt-2 underline">Clear selection</button>
       </div>:<label className="block text-xs font-semibold">1. Or choose a local backup on this PC
        <select className="mt-1 block w-full rounded border p-2" value={recoveryArchive} disabled={!!action||busy||cloudBusy} onChange={e=>selectRecoverySource(e.target.value,null)}>
         <option value="">Select a local backup</option>{history.filter(row=>row.complete).map(row=><option key={row.name} value={row.name}>{new Date(row.createdAt).toLocaleString()} · {row.name}</option>)}
        </select>
       </label>}
       <p className="text-xs text-slate-600">{downloadedCopy?'This test uses a temporary PostgreSQL instance with no network access or live data volumes.':'A local test keeps a separate test database for inspection. It does not test a Google Drive download.'} This does not replace the working database.</p>
       {(downloadedCopy||recoveryArchive)&&<>
        <label className="block text-xs font-semibold">2. Type RESTORE TEST to confirm<input className="mt-1 block w-full rounded border p-2" value={recoveryConfirmation} onChange={e=>setRecoveryConfirmation(e.target.value)} disabled={!!action||busy||cloudBusy} placeholder="RESTORE TEST"/></label>
        <button type="button" disabled={(!!downloadedCopy&&!trustedBackupConfirmed)||recoveryConfirmation!=='RESTORE TEST'||!!action||busy||cloudBusy||local.running} onClick={recoverTest} className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">3. Run isolated recovery test</button>
       </>}
      </>}
      {action&&(action===recoveryArchive||action===downloadedCopy?.id)&&<p role="status" className="text-xs">Backup operation in progress. Do not start another restore.</p>}
      {recoveryError&&<p role="alert" className="text-xs text-rose-700">{recoveryError}</p>}
      {recoveryResult&&<div role="status" className={'rounded-lg p-3 text-sm '+(testChecksPassed?'bg-emerald-50 text-emerald-900':'bg-amber-50 text-amber-900')}>
       <strong>{downloadedCopy?'Google Drive download':'Local backup on this PC'} · {testChecksPassed?'Isolated recovery test passed':'Isolated restore completed with findings to review'}</strong>
       <p className="break-all text-xs">{downloadedCopy?.stem||recoveryArchive}</p>
       <p className="text-xs">Working data unchanged · operational recovery not authorized</p>
       <button type="button" className="mt-2 underline" disabled={!!action} onClick={()=>selectRecoverySource('',null)}>Choose another backup</button>
      </div>}
      {recoveryResult&&recoveryPreflight?.restoredCounts&&downloadedCopy&&<section className="rounded-lg border border-slate-200 bg-white p-4">
       <h4 className="font-bold text-slate-900">Compare recovered records</h4>
       <p className="mt-1 text-sm">{countComparison(recoveryPreflight)}</p>
       <p className="my-2 text-sm">{recoveryPreflight.existingCoreRecords?'This PC already contains business records. Preserve them before any replacement.':'The checked tables on this PC contain no business records. Other local data may still exist.'}</p>
       <table className="w-full text-left text-sm tabular-nums">
        <caption className="sr-only">Record counts from the isolated test and this computer</caption>
        <thead><tr><th scope="col">Records</th><th scope="col" className="text-right">Backup</th><th scope="col" className="text-right">This PC</th></tr></thead>
        <tbody>{recoveryRows.map(([key,label])=><tr key={key} className={'border-t border-slate-200 '+(recoveryPreflight.restoredCounts?.[key]!==recoveryPreflight.currentCounts[key]?'bg-amber-50 text-amber-950':'')}>
         <th scope="row" className="py-1 font-normal">{label}</th>
         <td className="text-right">{recoveryPreflight.restoredCounts?.[key]}</td><td className="text-right">{recoveryPreflight.currentCounts[key]}</td>
        </tr>)}</tbody>
       </table>
       <p role="status" className="mt-3 text-sm font-semibold">{recoveryPreflight.handoffEvidenceReady?'Ready for maintenance review. Your working database remains unchanged.':'Further checks are required. Review the findings below.'}</p>
      </section>}
      {recoveryResult&&<div role="status" className={'rounded-lg p-3 text-xs space-y-2 '+(testChecksPassed?'bg-slate-50 text-slate-900':'bg-amber-50 text-amber-900')}><strong>Test details</strong>{recoveryResult.isolation==='separate-postgres-instance'&&<p>Separate temporary PostgreSQL instance · no live volume or published port. The test instance is removed after verification.</p>}<p className="break-all">{recoveryResult.target}</p><p>Products: {recoveryResult.counts.products} · Customers: {recoveryResult.counts.customers} · Sales: {recoveryResult.counts.sales}</p><p>Shared-stock integrity: {recoveryResult.packaging?.status==='structural-check-passed'?'Structural checks passed':recoveryResult.packaging?.status==='invalid'?'Invalid configurations or historical selling-unit snapshots detected':'Not fully verified'}</p>{recoveryResult.packaging?.status==='invalid'&&<p role="alert">Do not use this backup for operational recovery until the reported integrity issues have been reviewed.</p>}{recoveryResult.businessIntegrity&&<><p>Journal integrity: {recoveryResult.businessIntegrity.accounting.status==='structural-check-passed'?'Structural checks passed':recoveryResult.businessIntegrity.accounting.status==='invalid'?'Reconciliation required':'Schema incomplete'}</p>{recoveryResult.businessIntegrity.accounting.unbalancedJournals!==undefined&&<p>Unbalanced journals: {recoveryResult.businessIntegrity.accounting.unbalancedJournals} · orphan journal lines: {recoveryResult.businessIntegrity.accounting.orphanLines}</p>}{recoveryResult.businessIntegrity.packaging.negativeStock!==undefined&&<p>Negative stock records: {recoveryResult.businessIntegrity.packaging.negativeStock} · mixed stock modes: {recoveryResult.businessIntegrity.packaging.mixedStockModes}</p>}<p>Structural checks do not establish financial completeness or stock valuation.</p></>}{recoveryResult.sourceEvidence&&<p>Table fingerprints: {recoveryResult.sourceEvidence.tableCount} public tables scanned · {recoveryResult.sourceEvidence.sourceComparison==='all-public-tables-matched'?'All matched the source snapshot manifest':'Original source manifest unavailable; restored fingerprints recorded only'}.</p>}<p>Uploads: {recoveryResult.includesUploads?(recoveryResult.uploadArchiveChecked?'Archive checksum and decompression checked in isolation.':'Included in the selected backup; inspect recovered files separately.'):'Database-only archive; no uploaded-file coverage confirmed.'}</p>{recoveryResult.recordCounts&&<div className="grid grid-cols-2 gap-1">{Object.entries(recoveryResult.recordCounts).filter(([key])=>!['products','customers','sales_transactions'].includes(key)).map(([key,value])=><p key={key}>{key.replaceAll('_',' ')}: {value}</p>)}</div>}<p>Compare restored counts, inventory value and accounting balances with the original records. This is not a production restore.</p>{downloadedCopy&&recoveryResult.drillId&&<button type="button" disabled={!!action||busy||cloudBusy||local.running} onClick={()=>void reviewRecoveryTarget()} className="rounded border bg-white px-3 py-2 text-slate-900 font-semibold">Review recovery readiness</button>}{recoveryPreflight&&<div className="rounded border bg-white p-3 text-slate-900 space-y-2"><strong>{recoveryPreflight.existingCoreRecords?'Existing business records detected — protected':'No records detected in the eight checked tables'}</strong><p>This is an observation, not proof that the local installation is empty.</p><p>Current products: {recoveryPreflight.currentCounts.products} · customers: {recoveryPreflight.currentCounts.customers} · invoices: {recoveryPreflight.currentCounts.sales_transactions}</p>{recoveryPreflight.blockers.map(b=><p key={b}>{b}</p>)}{recoveryPreflight.handoffEvidenceReady&&<div className="rounded border p-3 space-y-2"><strong>Protected recovery request</strong><p>The isolated checks support a maintenance review. Your current data will be retained. This request does not authorize shutdown, switching or reopening.</p><label className="block">Current administrator password<input type="password" autoComplete="current-password" maxLength={128} className="block w-full rounded border p-2" disabled={!!action||busy||cloudBusy} value={handoffPassword} onChange={e=>setHandoffPassword(e.target.value)}/></label><button type="button" disabled={!!action||busy||cloudBusy||local.running||!trustedBackupConfirmed||!!maintenanceRequest||!handoffPassword} onClick={()=>void requestProtectedRecovery()} className="rounded border px-3 py-2 font-semibold disabled:opacity-40">Save protected recovery request</button>{maintenanceRequest&&maintenanceRequest.copyId===downloadedCopy?.id&&maintenanceRequest.drillId===recoveryResult.drillId&&<div role="status" className="rounded bg-slate-100 p-2"><p>Recovery request saved. No business data replaced.</p><p className="select-all break-all">Request ID: {maintenanceRequest.requestId}</p><p>Expires: {new Date(maintenanceRequest.expiresAt).toLocaleString()}</p><p>Native protected maintenance preparation is required. Operational restoration is not enabled from this screen.</p></div>}</div>}<button type="button" disabled={!!action||busy||cloudBusy||local.running} onClick={()=>void prepareRollbackCandidate()} className="rounded border px-3 py-2 font-semibold">Prepare and test local rollback backup</button>{rollbackCandidate&&<div className="rounded border p-2"><strong>Rollback candidate tested</strong><p className="break-all">{rollbackCandidate.archive}</p><p>Final shutdown-protected rollback backup and operational activation are still required.</p></div>}</div>}</div>}
    </section>}
    <section hidden={workspace!=='advanced'} className="rounded-xl border border-slate-200 bg-white p-3"><h3 className="text-sm font-bold text-slate-800">Advanced setup, verification and recovery tools</h3>
    <div className="mt-2 space-y-2">
    <label className="block text-sm font-semibold">Database computer
      <select value={mint ? 'mint' : 'windows'} onChange={event => setMint(event.target.value === 'mint')} className="ml-2 rounded border px-2 py-1">
        <option value="mint">Linux Mint</option><option value="windows">Windows</option>
      </select>
    </label>
    <section className={card}>
      <h3 className="text-base font-bold text-slate-900">Daily Google Drive backup</h3>
      <p role="status">{status ? labels[status.phase] : 'Loading status…'}{status?.verifiedAt && ' · Last verified ' + new Date(status.verifiedAt).toLocaleString()}</p>
      {overdue && <p className="font-semibold text-amber-800">No verified upload within the 36-hour threshold.</p>}
      <details><summary className="cursor-pointer font-semibold">Legacy connection setup (support only)</summary>
        <p className="my-2">For installed Windows, use Connect Google Drive in Backup settings. Managed credentials use a private application directory; these legacy commands do not select that configuration. Never create new keys for an existing encrypted backup.</p>
        <ol className="my-3 list-decimal space-y-1 pl-5">
          <li>Install rclone and run <code>rclone config</code>. Create a Google Drive remote named <code>ars-drive</code> using the ARS business account.</li>
          <li>Create a crypt remote named <code>ars-encrypted</code> pointing to <code>ars-drive:ARS-Backups</code>. Save the encryption password and salt offline for recovery.</li>
          <li>Return to Backup now, select Refresh connection status, run an encrypted backup, then enable the daily schedule. Keep the POS server and Docker available. Installed daily backups catch up when the latest data copy is 24 hours old; legacy schedules still run at 8 PM.</li>
        </ol>
        <Command command={mint ? 'bash scripts/mint/install-drive-backup.sh' : 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-drive-backup.ps1 -At 20:00'}/>
        <p className="my-2">Installed automated backups preserve local archives. Monitor available disk space and keep verified off-device copies. Drive keeps each uploaded set until the owner removes it.</p>
        <p className="my-2">Run the scheduled task once now and check the verified time above.</p>
        <Command command={mint ? 'systemctl --user start ars-drive-backup.service' : "Start-ScheduledTask -TaskName 'ARS Hardware - Daily Drive Backup'"}/>
      </details>
      <details><summary className="cursor-pointer font-semibold">Download a set for a recovery drill</summary>
        <p className="my-2">List the dated folders, then replace SET with one folder name. Download into the project backups folder and follow the restore steps below.</p>
        <Command command="rclone lsf ars-encrypted:daily --dirs-only"/>
        <Command command={'rclone copy "ars-encrypted:daily/SET" backups --immutable'}/>
      </details>
    </section>
    <details className="rounded-lg border px-3"><summary className={summary}>Manual backup and recovery commands</summary>
    <div className="grid items-start gap-2 lg:grid-cols-2">
      <section className={card}>
        <h3 className="text-base font-bold text-slate-900">1. Create a backup</h3>
        <p>Run the command below. Keep the dump, its checksum and any matching uploads ZIP and ZIP checksum together. Copy the set to encrypted external storage.</p>
        <Command command={mint ? 'python3 scripts/mint/backup.py' : backupScript}/>
      </section>
      <section className={card}>
        <h3 className="text-base font-bold text-slate-900">2. Check the backup files</h3>
        <p>Place the complete set in the project’s backups folder. Choose the dump there to prepare commands for that filename.</p>
        <label className="block font-semibold">Database archive
          <input type="file" accept=".dump" className="mt-2 block w-full text-xs" onChange={event => setArchive(event.target.files?.[0]?.name ?? '')}/>
        </label>
        {archive && !valid && <p role="alert">Choose an ARS .dump file with its original filename.</p>}
        {valid && <Command command={'node scripts/verify-backup.mjs ' + path}/>}
      </section>
    </div>
    <section className={card}>
      <h3 className="text-base font-bold text-slate-900">3. Test recovery in a separate database</h3>
      <p>The drill checks the files, asks you to type <strong>RESTORE TEST</strong>, and restores into a new database. Compare the reported product, customer and sales counts with your records. Inspect the recovered logos and product images in the temporary folder printed by the script.</p>
      {valid ? <Command command={(mint ? 'python3 scripts/mint/backup.py --restore ' : 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restore-local-postgres-test.ps1 -BackupFile ') + path}/> :
        <p className="text-xs font-semibold text-amber-800">Choose a database archive above to prepare the restore command.</p>}
    </section>
    {valid && <fieldset key={archive} className={card}>
      <legend className="px-1 font-bold">Manual checklist for this archive</legend>
      <label className="flex items-center gap-2"><input type="checkbox" /> Backup set copied to encrypted external storage.</label>
      <label className="flex items-center gap-2"><input type="checkbox" /> Restored records and available uploads inspected.</label>
      <p className="text-xs text-slate-500">These reminders apply to this screen session.</p>
    </fieldset>}
    </details>
    <aside className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
      <strong>Recovering after a failure?</strong> Stop entering transactions, preserve the original database, and review the isolated copy before switching the POS connection. The drill leaves the working database and uploads in place.
    </aside>
    </div></section>
  </div>;
}
