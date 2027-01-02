import {WorkflowContext} from './components/WorkflowLinks';
import {tasks,allowedTask,type Task,type TaskRequest,type TaskDetails} from './utils/workflowTasks';
import {FinderContext,ShopFinder} from './components/ShopFinder';
import {Search as ShopSearch} from 'lucide-react';
import type {Destination,FindMode} from './utils/shopFinder';
import {setDesktopWritesPaused} from './utils/pendingWrites.mjs';
import {readArsPdf} from './utils/verifiedPdf';
import {WorkspaceNavigation} from './components/WorkspaceNavigation';
import {advanceTrail,backDestination} from './utils/workspaceTrail.mjs';
import {DriveSummary} from './components/DriveSummary';
import {isWorkspaceRefresh} from './utils/workspaceResume.mjs';
import {WorkRecovery} from './components/WorkRecovery';
import { AccountServiceStatus, type AccountEmailStatus } from './components/AccountServiceStatus';
import { arsDisplayName } from './utils/arsPrintLogo';
import {installDesktopCloseBridge,desktopCloseBridge} from './utils/desktopCloseBridge.mjs';
import {UnsavedEditorDialog,type UnsavedEditorDecision} from './components/UnsavedEditorDialog';
import {notify} from './utils/notifications';
import {desktopConnectionStatus,createDesktopReadinessMonitor,completeShopSnapshot} from '../scripts/desktop-connection-presentation.mjs';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import Sidebar from './components/Sidebar';
import NotificationCenter from './components/NotificationCenter';
import BusinessEmailPanel,{beginRegistrationEmailVerification,type RegistrationVerificationResult} from './components/BusinessEmailPanel';
import {scheduleDeviceMaintenance} from './utils/deviceMaintenance.mjs';
import {canManageInstallation} from './utils/businessScope';
import {BusinessActivation,LicenseConfirmation,type Activation} from './components/BusinessActivation';
import BusinessLogoEditor from './components/BusinessLogoEditor';
import {prepareBusinessLogo} from './utils/businessLogo';
import {firstBusiness} from './utils/firstBusiness';
import {ProductBrand,productName} from './components/BusinessBrand';
import {PhoneFields} from './components/BusinessContacts';
import { Menu, PanelLeftClose, PanelLeftOpen, ShieldCheck, Store, ArrowUpRight, LockKeyhole, Bolt, Eye, EyeOff, Building2, CloudDownload, ArrowRight } from 'lucide-react';
const DashboardView = lazy(() => import('./components/DashboardView'));
const MyCollectionsView = lazy(() => import('./components/MyCollectionsView'));
const POSView = lazy(() => import('./components/POSView'));
const ProductManagementView = lazy(() => import('./components/ProductManagementView'));
const InventoryView = lazy(() => import('./components/InventoryView'));
const SupplierPurchaseView = lazy(() => import('./components/SupplierPurchaseView'));
const ImportCostPlanner = lazy(() => import('./components/ImportCostPlanner'));
const ImportShipmentView = lazy(() => import('./components/ImportShipmentView'));
const PartnerCapitalView = lazy(() => import('./components/PartnerCapitalView'));
const PayrollPreparationPanel = lazy(() => import('./components/PayrollPreparationPanel'));
const BackupRecoveryView = lazy(() => import('./components/BackupRecoveryView'));
const SoftwareUpdateView = lazy(() => import('./components/SoftwareUpdateView'));
const CustomerBalances = lazy(() => import('./components/CustomerBalances'));
const ShopRegister=lazy(()=>import('./components/ShopRegister'));
const OutstandingsView = lazy(() => import('./components/OutstandingWorkspace'));
const CustomerEmployeeView = lazy(() => import('./components/CustomerEmployeeView'));
const AccountingSettingsView = lazy(() => import('./components/AccountingSettingsView'));
const DBAdminView = lazy(() => import('./components/DBAdminView'));
const ReportsView = lazy(() => import('./components/ReportsView'));
const QuotationView = lazy(() => import('./components/QuotationView'));
const CashDrawerView = lazy(() => import('./components/CashDrawerView'));
import type { EstimateDraft } from './components/CalculatorsView';
const CalculatorsView = lazy(() => import('./components/CalculatorsView'));

import { Product, Supplier, Customer, Employee, SalesTransaction, PurchaseOrder, StockLog, ActivityLog, Role, StoreSettings, ManualExpense, AuthUser, SupplierPayment, Quotation, CashShift, CustomerCreditPayment } from './types';

type AppTab = 'dashboard' | 'pos' | 'products' | 'inventory' | 'purchases' | 'imports' | 'shipments' | 'warehouse-receiving' | 'partners' | 'customers' | 'staff' | 'payroll' | 'reports' | 'quotations' | 'shifts' | 'accounting' | 'company-profile' | 'backup-recovery' | 'software-update' | 'db-admin' | 'calculators' | 'my-collections' | 'register' | 'outstandings' | 'customer-outstandings';
const workspaceNames: Record<AppTab,string> = {
  dashboard: 'Home', pos: 'Billing & Invoices', products: 'Product Catalog',
  inventory: 'Stock Management', purchases: 'Suppliers & Purchasing', imports: 'Import Landed Costs', shipments: 'Import Shipments', 'warehouse-receiving': 'Warehouse Receiving', partners: 'Partner Capital',
  'my-collections': 'My Collections', register:'Manual Entry Center', outstandings:'Bills & Payments', 'customer-outstandings':'Customer Outstandings', customers: 'Customers', staff: 'Staff', payroll: 'Payroll', reports: 'Reports & Analytics',
  quotations: 'Quotations', shifts: 'Cash Shifts',
  accounting: 'Accounting', 'company-profile': 'Company Profile', 'backup-recovery': 'Backup & Recovery', 'software-update': 'Software Update', 'db-admin': 'System Administration', calculators: 'Calculators',
};
const SESSION_KEY = 'hardware_shop_session';
const SHOP_SESSION_KEY = 'hardware_shop_active_shop';
const ACTIVE_TAB_SESSION_KEY = 'ars_active_workspace';
const permittedTabs = (role: Role, user?:AuthUser): AppTab[] => {
  const tabs: AppTab[] = ['dashboard', 'calculators'];
  if (['Super Admin', 'Store Manager', 'Cashier'].includes(role)) tabs.push('pos', 'quotations', 'shifts', 'customers', 'reports');
  if (['Super Admin', 'Store Manager', 'Inventory Staff'].includes(role)) tabs.push('products', 'inventory', 'purchases', 'warehouse-receiving');
  if (['Super Admin', 'Store Manager'].includes(role)) tabs.push('imports', 'shipments', 'staff', 'accounting', 'company-profile', 'register', 'outstandings', 'customer-outstandings');
  if (role === 'Cashier') tabs.push('my-collections');
  if (role === 'Super Admin') tabs.push('partners', 'payroll', 'backup-recovery', 'software-update', 'db-admin');
  return canManageInstallation(user)?tabs:tabs.filter(tab=>tab!=='backup-recovery');
};

export default function App() {
  const [estimateDraft, setEstimateDraft] = useState<EstimateDraft | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [priceTarget,setPriceTarget]=useState<{id:string;mode:string;scope:string;shop:string}>();
  useEffect(()=>{if(activeTab!=='products')setPriceTarget(undefined);},[activeTab]);
  const [invoiceBuyer,setInvoiceBuyer]=useState<{id:string;scope:string}>();
  useEffect(()=>{if(activeTab!=='pos')setInvoiceBuyer(undefined);},[activeTab]);
  const [outstandingCollection,setOutstandingCollection]=useState<{customerId:string;invoiceId:string;scope:string;source:AppTab}|undefined>();
  useEffect(()=>{if(activeTab!=='customers')setOutstandingCollection(undefined);},[activeTab]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const menuButton=React.useRef<HTMLButtonElement>(null);
  const closeMenu=()=>{
    setIsSidebarOpen(false);
    if(isSidebarOpen)menuButton.current?.focus();
  };
  useEffect(()=>{
    if(!isSidebarOpen)return;
    const desktop=window.matchMedia('(min-width: 768px)');
    const reset=()=>{if(desktop.matches)setIsSidebarOpen(false);};
    reset();
    desktop.addEventListener('change',reset);
    if(!desktop.matches)document.getElementById('ars-module-search')?.focus();
    return ()=>desktop.removeEventListener('change',reset);
  },[isSidebarOpen]);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => localStorage.getItem('ars_sidebar_collapsed') === 'true');
  const [sessionToken, setSessionToken] = useState<string>('');
  const [selectedShopId, setSelectedShopId] = useState<string>('');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginDatabaseStatus, setLoginDatabaseStatus] = useState<'checking'|'recovery-required'|'recovery-checking'|'ready'|'unavailable'|'protected'|null>(null);
  const [checkingLoginDatabase, setCheckingLoginDatabase] = useState(false);
  const [desktopUpdate, setDesktopUpdate] = useState<string | null>(null);
  const [desktopConnection,setDesktopConnection]=useState('unknown');
  const pauseGeneration=React.useRef(0);
  const [resumeGeneration,setResumeGeneration]=useState(0);
  const recoverShop=React.useRef<null|(()=>void)>(null);
  const reloadShop=React.useRef<null|((signal:AbortSignal)=>Promise<undefined|(()=>boolean)>)>(null);
  const billingPaused=['restoring','refresh-failed','checking','recovery-required','recovery-checking','protected','unavailable'].includes(desktopConnection);
  // Most open editors are rendered as portals alongside #root. Pause them
  // too, without remounting the draft or changing preexisting inert elements.
  React.useLayoutEffect(()=>{
    if(!billingPaused)return;
    const paused=new Set<HTMLElement>();
    const freeze=(node:Node)=>{
      if(node instanceof HTMLElement&&node.matches('body > div.fixed:not(#root)')&&!node.inert){
        node.inert=true;
        paused.add(node);
      }
    };
    document.body.childNodes.forEach(freeze);
    const observer=new MutationObserver(entries=>entries.forEach(e=>e.addedNodes.forEach(freeze)));
    observer.observe(document.body,{childList:true});
    return ()=>{observer.disconnect();paused.forEach(node=>{node.inert=false;});};
  },[billingPaused]);
  // Local reconnect only: preserve the open invoice/workspace and never
  // retry a mutation, sign the user out, or reset database protection.
  useEffect(()=>{
    setDesktopConnection('unknown');
    if(!sessionToken||!['localhost','127.0.0.1'].includes(window.location.hostname))return;
    const monitor=createDesktopReadinessMonitor({
      read:(signal:AbortSignal)=>fetch('/api/ready',{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])}),
      reloadShop:(signal:AbortSignal)=>reloadShop.current?.(signal),
      onPause:()=>{pauseGeneration.current++;liveHydration.current.sequence++;setDesktopWritesPaused(window,true);},
      show:(status:string)=>{
        setDesktopWritesPaused(window,status!=='ready');
        if(status==='ready')setResumeGeneration(pauseGeneration.current);
        setDesktopConnection(status);
      }
    });
    recoverShop.current=monitor.recover;
    const check=(force=false)=>{if(document.visibilityState!=='hidden')void monitor.tick(force);};
    const wake=()=>check(true);
    const suspend=()=>monitor.suspend();
    const resume=()=>{void monitor.resume();};
    const interrupted=()=>{if(!document.hidden)void monitor.resume();else monitor.suspend();};
    window.addEventListener('ars-write-interrupted',interrupted);
    window.addEventListener('ars-system-suspend',suspend);
    window.addEventListener('ars-system-resume',resume);
    wake();
    const timer=window.setInterval(()=>check(),2000);
    window.addEventListener('focus',wake);
    document.addEventListener('visibilitychange',wake);
    return ()=>{recoverShop.current=null;monitor.dispose();window.removeEventListener('ars-write-interrupted',interrupted);setDesktopWritesPaused(window,false);window.removeEventListener('ars-system-suspend',suspend);window.removeEventListener('ars-system-resume',resume);window.clearInterval(timer);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);};
  },[sessionToken]);
  // Keep a manual close from racing an idle writer recheck. An operating
  // system shutdown still uses the existing native shutdown and evidence path.
  useEffect(()=>{
    if(desktopConnection!=='checking'&&desktopConnection!=='restoring')return;
    try{return desktopCloseBridge().registerBlocker(()=>true);}catch{/* Native close still verifies unfinished work. */}
  },[desktopConnection]);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [activation,setActivation]=useState<Activation|null>(null);
  const [showLogin,setShowLogin]=useState(false);
  const [recoverOwner,setRecoverOwner]=useState(false);
  const [recoverySession,setRecoverySession]=useState('');
  useEffect(()=>{
    // A fresh readiness observation after wake starts a new check even
    // when React batches the paused and ready states into one render.
    if(!sessionToken||recoverySession===sessionToken||desktopConnection!=='ready'||!authUser||!canManageInstallation(authUser)||
       !['localhost','127.0.0.1'].includes(window.location.hostname))return;
    return scheduleDeviceMaintenance({token:sessionToken});
  },[sessionToken,recoverySession,desktopConnection,resumeGeneration,authUser?.id,authUser?.email,canManageInstallation(authUser)]);
  const [ownerStep,setOwnerStep]=useState(false);
  const [setupLogo,setSetupLogo]=useState('');
  const [logoPending,setLogoPending]=useState(false);
  const logoPendingRef=React.useRef(false);
  const chooseSetupLogo=async(file:File)=>{
    if(logoPendingRef.current)return;
    logoPendingRef.current=true;setLogoPending(true);setSetupError('');
    try{setSetupLogo(await prepareBusinessLogo(file));}
    catch(error){setSetupError((error as Error).message);}
    finally{logoPendingRef.current=false;setLogoPending(false);}
  };
  const [business,setBusiness]=useState<ReturnType<typeof firstBusiness>>({name:'',address:'',phone:'',invoicePrefix:'INV'});
  const [setupName, setSetupName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [showSetupConfirm, setShowSetupConfirm] = useState(false);
  const [setupCapsLock, setSetupCapsLock] = useState(false);
  const setupEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(setupEmail.trim());
  const setupPasswordBytes = new TextEncoder().encode(setupPassword).length;
  const setupPasswordValid = setupPassword.length >= 12 && setupPasswordBytes <= 72;
  const setupStrength = !setupPasswordValid ? 0 : setupPassword.length >= 16 && /[a-z]/.test(setupPassword) && /[A-Z]/.test(setupPassword) && /[^A-Za-z]/.test(setupPassword) ? 3 : setupPassword.length >= 14 ? 2 : 1;
  const setupMatches = setupConfirmPassword.length > 0 && setupPassword === setupConfirmPassword;
  const setupValid = setupName.trim().length >= 2 && setupName.trim().length <= 100 && setupEmailValid && setupPasswordValid && setupMatches;
  const [isCreatingAdmin, setIsCreatingAdmin] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [setupStatus, setSetupStatus] = useState('');
  const [registrationEmailPending,setRegistrationEmailPending]=useState('');
  const [registrationGuide,setRegistrationGuide]=useState(false);
  const [registrationVerification,setRegistrationVerification]=useState<Promise<RegistrationVerificationResult>|null>(null);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isForgotModalOpen, setIsForgotModalOpen] = useState(false);
  const [recoveryEmailEnabled, setRecoveryEmailEnabled] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryConfirm, setRecoveryConfirm] = useState('');
  const [recoveryRequested, setRecoveryRequested] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [offlineRecoveryEnabled,setOfflineRecoveryEnabled]=useState(false);
  const [offlineRecoveryMode,setOfflineRecoveryMode]=useState(false);
  const [offlineRecoveryInput,setOfflineRecoveryInput]=useState('');
  const [recoveryPasswordVisible,setRecoveryPasswordVisible]=useState(false);
  const [recoveryConfirmVisible,setRecoveryConfirmVisible]=useState(false);
  const clearOfflineRecovery=()=>{setOfflineRecoveryInput('');setRecoveryPassword('');setRecoveryConfirm('');setRecoveryCode('');setRecoveryPasswordVisible(false);setRecoveryConfirmVisible(false);};
  const closeForgotPassword=()=>{clearOfflineRecovery();setOfflineRecoveryMode(false);setIsForgotModalOpen(false);};
  const switchRecoveryMethod=(offline:boolean)=>{clearOfflineRecovery();setRecoveryRequested(false);setRecoveryMessage('');setOfflineRecoveryMode(offline);};
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const [recoveryDone, setRecoveryDone] = useState(false);
  const [recoveryRetryAt, setRecoveryRetryAt] = useState(0);
  const [recoveryNow, setRecoveryNow] = useState(Date.now());
  useEffect(() => {
    if ((authUser && authUser.role !== 'Super Admin') || !['localhost', '127.0.0.1'].includes(window.location.hostname)) {setDesktopUpdate(null);return;}
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/desktop-update/status', { signal: controller.signal });
        if (!response.ok) return;
        const update = await response.json();
        if (!controller.signal.aborted) {
          setDesktopUpdate(update.state === 'available' && typeof update.version === 'string' ? update.version : null);
        }
      } catch {
        // Update checks must not interfere with sign-in or offline billing.
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [authUser]);

  useEffect(() => {
    if (!isForgotModalOpen || !recoveryRequested || recoveryDone) return;
    const timer = window.setInterval(() => setRecoveryNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isForgotModalOpen, recoveryRequested, recoveryDone]);
  const resendRecovery = async () => {
    if (recoveryBusy || Date.now() < recoveryRetryAt) return;
    setRecoveryBusy(true); setRecoveryMessage('');
    try {
      const response = await fetch('/api/auth/recovery/request', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:recoveryEmail})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to request another code.');
      setRecoveryCode(''); setRecoveryPassword(''); setRecoveryConfirm(''); setRecoveryMessage(data.message); setRecoveryNow(Date.now()); setRecoveryRetryAt(Date.now()+301000);
    } catch (error) { setRecoveryMessage(error instanceof Error ? error.message : 'Recovery unavailable.'); } finally { setRecoveryBusy(false); }
  };
  const openForgotPassword = async () => {
    setOfflineRecoveryEnabled(false); setOfflineRecoveryMode(false); clearOfflineRecovery();
    setRecoveryEmailEnabled(false); setRecoveryEmail(''); setRecoveryCode(''); setRecoveryPassword(''); setRecoveryConfirm(''); setRecoveryRequested(false); setRecoveryMessage(''); setRecoveryDone(false); setRecoveryRetryAt(0); setRecoveryNow(Date.now()); setIsForgotModalOpen(true);
    try { const response = await fetch('/api/auth/recovery-status'); if (response.ok) {const status=await response.json();setRecoveryEmailEnabled(status.emailEnabled===true);setOfflineRecoveryEnabled(status.offlineEnabled===true);setOfflineRecoveryMode(status.offlineEnabled===true && status.emailEnabled!==true);} } catch {}
  };
  const submitRecovery = async (event: React.FormEvent) => {
    event.preventDefault(); if (recoveryBusy || recoveryDone) return;
    setRecoveryBusy(true); setRecoveryMessage('');
    try {
      const response = await fetch(offlineRecoveryMode?'/api/auth/offline-recovery/complete':'/api/auth/recovery/' + (recoveryRequested ? 'complete' : 'request'), {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(offlineRecoveryMode?{email:recoveryEmail,key:offlineRecoveryInput,password:recoveryPassword,confirmPassword:recoveryConfirm}:recoveryRequested ? {email:recoveryEmail,code:recoveryCode,password:recoveryPassword,confirmPassword:recoveryConfirm} : {email:recoveryEmail})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Recovery could not be completed.');
      setRecoveryMessage(data.message);
      if (recoveryRequested || offlineRecoveryMode) { setRecoveryDone(true); clearOfflineRecovery(); setLoginEmail(recoveryEmail.trim()); } else { setRecoveryRequested(true); setRecoveryNow(Date.now()); setRecoveryRetryAt(Date.now()+301000); }
    } catch (error) { setRecoveryMessage(error instanceof Error ? error.message : 'Recovery unavailable.'); } finally { setRecoveryBusy(false); }
  };
  const [resetEmail, setResetEmail] = useState('');
  const [resetCurrentPassword, setResetCurrentPassword] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetCurrentPassword, setShowResetCurrentPassword] = useState(false);
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetSuccess, setResetSuccess] = useState('');
  const [isResetSubmitting, setIsResetSubmitting] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileSection,setProfileSection]=useState<'profile'|'email'|'notifications'|'recovery'|'cloud'>('profile');
  const [profileDiscardTarget,setProfileDiscardTarget]=useState<'profile'|'email'|'notifications'|'recovery'|'cloud'|'close'|null>(null);
  const [emailPanelRevision,setEmailPanelRevision]=useState(0);
  const [profileEmailStatus,setProfileEmailStatus]=useState<AccountEmailStatus|null>(null);
  const [profileEmailBusy,setProfileEmailBusy]=useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileCurrentPassword, setProfileCurrentPassword] = useState('');
  const [profileNewPassword, setProfileNewPassword] = useState('');

  const [profileConfirmPassword, setProfileConfirmPassword] = useState('');
  const [showProfileCurrentPassword, setShowProfileCurrentPassword] = useState(false);
  const [showProfileNewPassword, setShowProfileNewPassword] = useState(false);
  const [showProfileConfirmPassword, setShowProfileConfirmPassword] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const profileSaveLock=React.useRef(false);

  // Core Data Hydration states
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [transactions, setTransactions] = useState<SalesTransaction[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [stockLogs, setStockLogs] = useState<StockLog[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [manualExpenses, setManualExpenses] = useState<ManualExpense[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [cashShifts, setCashShifts] = useState<CashShift[]>([]);
  const [customerCreditPayments, setCustomerCreditPayments] = useState<CustomerCreditPayment[]>([]);

  // Local Tax and Brand configuration parameters
  const [taxConfig, setTaxConfig] = useState<StoreSettings>({
    taxRate: 0,
    storeName: 'ARS Distributors',
    currency: 'LKR',
    invoicePrefix: 'SL-INV',
    logoUrl: '',
    activeShopId: 'shop-main',
    productCategories: [
      'Construction Materials',
      'Plumbing',
      'Electrical',
      'Tools',
      'Paints',
      'Safety Equipment',
    ],
    shopProfiles: [
      {
        id: 'shop-main',
        name: 'ARS Distributors',
        logoUrl: '',
        address: '',
        phone: '',
        taxRate: 0,
        invoicePrefix: 'SL-INV',
        printFormat: 'a4',
      },
    ],
  });

  const [navigationRequest,setNavigationRequest]=useState<{scope:string;action:()=>void}|null>(null);
  const navigationLock=React.useRef(false);
  const navigationScope=JSON.stringify([sessionToken,authUser?.email,authUser?.role,selectedShopId,taxConfig.activeShopId,activeTab]);
  const liveNavigationScope=React.useRef(navigationScope);
  React.useLayoutEffect(()=>{
    liveNavigationScope.current=navigationScope;
    if(navigationRequest&&navigationRequest.scope!==navigationScope){setNavigationRequest(null);navigationLock.current=false;}
  },[navigationScope,navigationRequest]);
  const navigationWarning=()=>notify.warning('Finish or close the current editor, or review the pending transaction, before leaving this workspace.');
  const requestNavigation=(action:()=>void)=>{
    if(navigationLock.current)return;
    try{
      const bridge=desktopCloseBridge();
      const state=bridge.inspectNavigation();
      if(state==='clean'){
        if(bridge.prepareNavigation())action();else navigationWarning();
        return;
      }
      if(state!=='dirty'){navigationWarning();return;}
      navigationLock.current=true;
      setNavigationRequest({scope:navigationScope,action});
    }catch{navigationWarning();}
  };
  const settleNavigation=(choice:UnsavedEditorDecision)=>{
    const request=navigationRequest;
    if(!request)return;
    setNavigationRequest(null);
    if(choice==='stay'){navigationLock.current=false;return;}
    // Let the native decision dialog close before inspecting the workspace.
    requestAnimationFrame(()=>{void (async()=>{
      try{
        if(liveNavigationScope.current!==request.scope)return;
        const bridge=desktopCloseBridge();
        if(!await bridge.resolveNavigation(choice)){navigationWarning();return;}
        // React must commit the saved/discarded state before leaving. If
        // anything changed during the save, do not silently leave new work.
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        if(liveNavigationScope.current!==request.scope)return;
        if(!bridge.prepareNavigation()){navigationWarning();return;}
        request.action();
      }catch{navigationWarning();}finally{navigationLock.current=false;}
    })();});
  };
  const navigateToTab=(tab:AppTab)=>{
    if(!authUser||tab===activeTab||!permittedTabs(authUser.role,authUser).includes(tab))return;
    requestNavigation(()=>setActiveTab(tab));
  };
  // Only a verified snapshot of the current authenticated shop may render a
  // business workspace. Same-scope refreshes must not unmount its editors.
  const hydrationScope = sessionToken && authUser ? JSON.stringify([sessionToken, authUser.email, authUser.role, authUser.scopedShopId || '', authUser.fixedShopId || '', [...(authUser.allowedShopIds || [])].sort(), selectedShopId]) : '';
  const liveHydration = React.useRef({ scope: hydrationScope, sequence: 0, token: sessionToken });
  const [hydratedScope, setHydratedScope] = useState('');
  const [refreshStatus, setRefreshStatus] = useState<{scope:string;pending:boolean;error:string}>({scope:'',pending:false,error:''});
  const workspaceReady = !!hydrationScope && hydratedScope === hydrationScope;
  // Only committed navigations affect Back. A cancelled save prompt leaves
  // the trail alone. Shop, account, session and permission changes reset it.
  const trailScope=JSON.stringify([hydrationScope,taxConfig.activeShopId]);
  const [trail,setTrail]=useState<{scope:string;tabs:AppTab[]}>({scope:'',tabs:[]});
  const allowed=authUser?permittedTabs(authUser.role,authUser):[];
  const [finder,setFinder]=useState<{scope:string;mode:FindMode;id?:string}>();
  const [stockJob,setStockJob]=useState<{scope:string;productId:string;kind:'Stock count'|'Damage'}>();
  useEffect(()=>{if(activeTab!=='register')setStockJob(undefined);},[activeTab,trailScope]);
  const [jump,setJump]=useState<Destination & {scope:string}>();
  const canFind=workspaceReady&&!billingPaused&&!registrationGuide&&!isSidebarOpen&&!!sessionToken;
  useEffect(()=>{setFinder(undefined);setJump(undefined);},[trailScope]);
  useEffect(()=>{setFinder(undefined);setJump(prev=>prev?.tab===activeTab?prev:undefined);},[activeTab]);
  useEffect(()=>{if(!canFind)setFinder(undefined);},[canFind]);
  const openFinder=(mode:FindMode,id?:string)=>{
    if(!canFind||finder||(!id&&document.querySelector('[aria-modal="true"],dialog[open]')))return;
    setFinder({scope:trailScope,mode,id});
  };
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'&&!e.isComposing&&!e.defaultPrevented&&canFind){
        e.preventDefault();
        if(!e.repeat)openFinder('all');
      }
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[canFind,trailScope,finder]);
  const filters=React.useMemo(()=>new Map<string,unknown>(),[trailScope]);
  const [taskRequest,setTaskRequest]=useState<TaskRequest&{scope:string}>();
  useEffect(()=>{setTaskRequest(old=>old&&old.scope===trailScope&&tasks[old.task][0]===activeTab?old:undefined);},[trailScope,activeTab]);
  const openTask=(task:Task,orderId?:string,details?:TaskDetails)=>{
    if(!canFind||!allowedTask(task,allowed))return;
    if(task==='receive'){openFinder('payment');return;}
    const tab=tasks[task][0];
    if(orderId&&!purchaseOrders.some(p=>p.id===orderId&&p.shopId===taxConfig.activeShopId))return;
    requestNavigation(()=>{
      setTaskRequest({...details,task,orderId,scope:trailScope});
      setActiveTab(tab);
    });
  };
  const [returnRequest,setReturnRequest]=useState<{scope:string;source:AppTab}>();
  useEffect(()=>{
    if(!returnRequest)return;
    if(activeTab!=='customers'||returnRequest.scope!==trailScope||!allowed.includes(returnRequest.source)){
      setReturnRequest(undefined);return;
    }
    // Allow the payment dialog and its recovery journal to finish closing.
    let attempts=0;
    const timer=setInterval(()=>{
      if(++attempts>15||navigationLock.current||document.querySelector('dialog[open],[aria-modal="true"]')){
        clearInterval(timer);setReturnRequest(undefined);return;
      }
      if(desktopCloseBridge().inspectNavigation()!=='clean')return;
      clearInterval(timer);setReturnRequest(undefined);
      navigateToTab(returnRequest.source);
    },80);
    return ()=>clearInterval(timer);
  },[returnRequest,activeTab,trailScope]);
  const collectFromList=(customerId:string,invoiceId:string)=>{
    if(!allowed.includes('customers')||!['customer-outstandings','outstandings'].includes(activeTab))return;
    requestNavigation(()=>{
      setOutstandingCollection({customerId,invoiceId,scope:trailScope,source:activeTab});
      setActiveTab('customers');
    });
  };
  const openStock=(id:string)=>{
    if(!canFind||!allowed.includes('inventory')||!products.some(p=>p.shopId===taxConfig.activeShopId&&p.id===id))return;
    requestNavigation(()=>{
      setJump({tab:'inventory',id,scope:trailScope});
      setActiveTab('inventory');
    });
  };
  const goFromFinder=(name:string,target?:Destination)=>{
    if(name.startsWith('task/')&&finder?.scope===trailScope){
      const task=name.slice(5);
      setFinder(undefined);
      if(allowedTask(task,allowed)){
        if(task==='receive')setFinder({scope:trailScope,mode:'payment'});
        else openTask(task);
      }
      return;
    }
    const tab=name as AppTab;
    if(!allowed.includes(tab)||!canFind||finder?.scope!==trailScope)return;
    setFinder(undefined);
    if(!target){if(tab!==activeTab)requestNavigation(()=>setActiveTab(tab));return;}
    if(target.tab!==tab)return;
    if(target.tab==='inventory'){openStock(target.id);return;}
    const records=customers;
    if(!records.some(r=>r.shopId===taxConfig.activeShopId&&r.id===target.id))return;
    requestNavigation(()=>{
      setOutstandingCollection(undefined);
      setJump({...target,scope:trailScope});
      setActiveTab(tab);
    });
  };
  const backTab=backDestination(trail.scope===trailScope?trail.tabs:[],activeTab,allowed) as AppTab|null;
  const workspaceScroll=React.useRef<HTMLElement|null>(null);
  const lastWorkspace=React.useRef(activeTab);
  React.useLayoutEffect(()=>{
    setTrail(old=>({scope:trailScope,tabs:advanceTrail(old.scope===trailScope?old.tabs:[],activeTab,authUser?permittedTabs(authUser.role,authUser):[])}));
    if(lastWorkspace.current!==activeTab){
      const main=workspaceScroll.current;
      if(main)main.scrollTop=0;
      if(!document.querySelector('[role="dialog"],dialog[open]'))document.getElementById('ars-workspace-title')?.focus({preventScroll:true});
    }
    lastWorkspace.current=activeTab;
  },[trailScope,activeTab]);

  const currentRefresh = refreshStatus.scope === hydrationScope ? refreshStatus : null;
  React.useLayoutEffect(() => {
    if (liveHydration.current.scope !== hydrationScope) {
      liveHydration.current = {scope:hydrationScope,sequence:liveHydration.current.sequence+1,token:sessionToken};
      setHydratedScope('');
    }
  }, [hydrationScope,sessionToken]);
  React.useLayoutEffect(()=>{try{return installDesktopCloseBridge(window);}catch{/* Native host keeps the window open if inspection is unavailable. */}},[]);

  useEffect(() => {
    // Status only enables setup when PostgreSQL has no accounts.
    // If the endpoint is unreachable or access is denied, show normal login.
    let cancelled = false;
    fetch('/api/auth/setup-status')
      .then(async (response) => {
        if (!response.ok) return { setupRequired: false };
        return response.json();
      })
      .then((result) => { if (!cancelled){setActivation(result.activation??null);setSetupRequired(result.setupRequired === true);} })
      .catch(() => { if (!cancelled) setSetupRequired(false); });
    return () => { cancelled = true; };
  }, []);

  const handleCreateAdmin = async (event: React.FormEvent) => {
    event.preventDefault();
    setSetupError('');
    if(isCreatingAdmin||logoPendingRef.current)return;
    if(!ownerStep){
      if(!recoverOwner){
        try{setBusiness(firstBusiness(business));}
        catch(e){setSetupError((e as Error).message);return;}
      }
      setOwnerStep(true);
      return;
    }
    if (!setupValid) {
      setSetupError('Enter a valid name, email and matching password of at least 12 characters.');
      return;
    }
    setIsCreatingAdmin(true);
    try {
      const response = await fetch('/api/auth/setup-admin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(!recoverOwner?{business:firstBusiness(business)}:{}),
          ...(!recoverOwner&&setupLogo?{businessLogo:setupLogo}:{}),
          name: setupName, email: setupEmail, password: setupPassword, confirmPassword: setupConfirmPassword,
        }),
      });
      const data = await response.json();
      if(!response.ok&&data.activation){
        setSetupPassword('');setSetupConfirmPassword('');setShowSetupPassword(false);setShowSetupConfirm(false);
        setActivation(data.activation);return;
      }
      if (!response.ok) throw new Error(data.error || 'Unable to create administrator');
      setSetupPassword('');
      setSetupConfirmPassword('');
      setShowSetupPassword(false);
      setShowSetupConfirm(false);
      setSetupCapsLock(false);
      setLoginEmail(setupEmail.trim().toLowerCase());
      setRegistrationEmailPending(setupEmail.trim().toLowerCase());
      setSetupStatus(recoverOwner?'Local administrator created. Sign in to open Drive recovery.':'Administrator account created. Sign in to verify your business email and set up cloud backup.');
      setSetupLogo('');
      setSetupRequired(false);
    } catch (error: any) {
      setSetupError(error.message || 'Setup failed.');
    } finally {
      setIsCreatingAdmin(false);
    }
  };

  useEffect(() => {
    const savedSession = sessionStorage.getItem(SESSION_KEY);
    if (!savedSession) {
      return;
    }

    try {
      const parsed = JSON.parse(savedSession) as { token: string; user: AuthUser };
      if (parsed?.token && parsed?.user) {
        setSessionToken(parsed.token);
        setAuthUser(parsed.user);
        try {
          const saved = JSON.parse(sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY) || 'null');
          if (saved?.owner === parsed.user.email && permittedTabs(parsed.user.role,parsed.user).includes(saved.tab)) setActiveTab(saved.tab);
        } catch { /* Invalid workspace preference falls back to dashboard. */ }
        setSelectedShopId(parsed.user.scopedShopId || parsed.user.allowedShopIds?.[0] || sessionStorage.getItem(SHOP_SESSION_KEY) || '');
      }
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }, []);

  useEffect(() => {
    // Reconnects have their own staged read before resuming writes.
    if (hydrationScope) void handleRefreshDb();
  }, [hydrationScope]);

  useEffect(() => {
    if (!authUser || !sessionToken) return;
    if (!permittedTabs(authUser.role,authUser).includes(activeTab)) {
      setActiveTab('dashboard');
      return;
    }
    try {
      sessionStorage.setItem(ACTIVE_TAB_SESSION_KEY, JSON.stringify({ owner: authUser.email, tab: activeTab }));
    } catch { /* Navigation still works when browser storage is unavailable. */ }
  }, [authUser, sessionToken, activeTab]);

  // Normal refresh must keep the editor mounted, including in WebView2.
  useEffect(()=>{
    if(!workspaceReady)return;
    const refresh=(event:KeyboardEvent)=>{
      if(!isWorkspaceRefresh(event))return;
      event.preventDefault();
      if(!billingPaused&&!event.repeat&&!currentRefresh?.pending)void handleRefreshDb();
    };
    window.addEventListener('keydown',refresh,true);
    return ()=>window.removeEventListener('keydown',refresh,true);
  });
  const handleLogout = () => {
    if (liveHydration.current.token !== sessionToken) return;
    liveHydration.current = {scope:'',sequence:liveHydration.current.sequence+1,token:''};
    setHydratedScope('');
    window.dispatchEvent(new Event('ars:logout'));
    // Revoke this exact session on the server before clearing its browser copy.
    // The server keeps the revocation in PostgreSQL across restarts.
    if (sessionToken) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {
        // Local sign-out still clears the token if the network is unavailable.
      });
    }
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SHOP_SESSION_KEY);
    sessionStorage.removeItem(ACTIVE_TAB_SESSION_KEY);
    // Never leave contact drafts for a later sign-in on a shared terminal.
    try{
      for(let i=sessionStorage.length-1;i>=0;i--){
        const k=sessionStorage.key(i);
        if(k?.startsWith('["ars-entry-v1",'))sessionStorage.removeItem(k);
      }
    }catch{/* Storage unavailable; do not obstruct sign-out. */}
    setSessionToken('');
    setSelectedShopId('');
    setAuthUser(null);
    setRecoverySession('');
    setRegistrationGuide(false);
    setRegistrationVerification(null);
    setRegistrationEmailPending('');
    setActiveTab('dashboard');
  };

  const apiRequest = async (url: string, init?: RequestInit) => {
    if (!sessionToken || liveHydration.current.scope !== hydrationScope) {
      throw new Error('No active session for this workspace');
    }

    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${sessionToken}`);
    if (selectedShopId) {
      headers.set('X-Shop-Id', selectedShopId);
    }
    if (!headers.has('Content-Type') && init?.body) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(url, {
      ...init,
      headers,
    });

    init?.signal?.throwIfAborted();
    if (response.status === 401) {
      // A late response from a revoked or replaced session must not sign
      // the newly authenticated user out.
      if (liveHydration.current.token === sessionToken) handleLogout();
      throw new Error('Session expired. Please log in again.');
    }

    return response;
  };

  const checkLoginDatabase = async () => {
    setCheckingLoginDatabase(true);
    try {
      const response=await fetch('/api/ready',{cache:'no-store',signal:AbortSignal.timeout(8000)});
      const data=await response.json();
      setLoginDatabaseStatus(current=>desktopConnectionStatus(response.ok,data,current||'unknown'));
    } catch {setLoginDatabaseStatus(current=>desktopConnectionStatus(false,null,current||'unknown'));}
    finally {setCheckingLoginDatabase(false);}
  };

  // Poll anonymously on the desktop, including before a failed sign-in.
  // Reuse the wake-aware monitor. A stale response cannot release a hold.
  const desktopSignIn=['localhost','127.0.0.1'].includes(window.location.hostname);
  const watchSignIn=!sessionToken&&!isLoggingIn&&!checkingLoginDatabase&&
    (desktopSignIn||!!loginDatabaseStatus&&loginDatabaseStatus!=='ready');
  useEffect(()=>{
    if(!watchSignIn)return;
    const monitor=createDesktopReadinessMonitor({
      read:(signal:AbortSignal)=>fetch('/api/ready',{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])}),
      show:(value:string)=>setLoginDatabaseStatus(current=>{
        if(value==='ready')return current===null?null:'ready';
        if(value==='recovery-checking'||value==='recovery-required')return value;
        if(current==='recovery-required'||current==='recovery-checking')return 'recovery-required';
        if(value==='checking'||value==='protected')return value;
        return 'unavailable';
      })
    });
    const tick=(force=false)=>{if(document.visibilityState!=='hidden')void monitor.tick(force);};
    const wake=()=>tick(true);
    const suspend=()=>monitor.suspend();
    const resume=()=>{void monitor.resume();};
    window.addEventListener('ars-system-suspend',suspend);
    window.addEventListener('ars-system-resume',resume);
    wake();
    const timer=window.setInterval(()=>tick(),2000);
    window.addEventListener('focus',wake);
    document.addEventListener('visibilitychange',wake);
    return ()=>{
      monitor.dispose();
      window.clearInterval(timer);
      window.removeEventListener('ars-system-suspend',suspend);
      window.removeEventListener('ars-system-resume',resume);
      window.removeEventListener('focus',wake);
      document.removeEventListener('visibilitychange',wake);
    };
  },[watchSignIn]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if(isLoggingIn||checkingLoginDatabase||['protected','recovery-required','recovery-checking','checking'].includes(loginDatabaseStatus||''))return;
    setIsLoggingIn(true);
    setLoginError('');
    setLoginDatabaseStatus(null);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });

      const data = await response.json();
      if (!response.ok) {
        if(response.status===503){
          setLoginPassword('');
          await checkLoginDatabase();
          return;
        }
        throw new Error(data.error || 'Login failed');
      }

      const user: AuthUser = data.user;
      const token: string = data.token;
      setAuthUser(user);
      setSessionToken(token);
      const recoveryLogin=recoverOwner&&user.role==='Super Admin'&&!user.scopedShopId&&!user.fixedShopId&&!user.allowedShopIds?.length&&(!registrationEmailPending||registrationEmailPending===user.email.toLowerCase());
      setRecoverOwner(false);setRecoverySession(recoveryLogin?token:'');
      if(recoveryLogin){setActiveTab('backup-recovery');}
      else if(registrationEmailPending && user.email.toLowerCase()===registrationEmailPending && user.role==='Super Admin' && !user.scopedShopId && !user.fixedShopId && !(user.allowedShopIds||[]).length){
        setRegistrationVerification(beginRegistrationEmailVerification(token,user.email,loginPassword));
        setRegistrationGuide(true);
      }
      setRegistrationEmailPending('');
      const scopedShop = user.scopedShopId || user.allowedShopIds?.[0] || sessionStorage.getItem(SHOP_SESSION_KEY) || '';
      setSelectedShopId(scopedShop);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
      if (scopedShop) {
        sessionStorage.setItem(SHOP_SESSION_KEY, scopedShop);
      }
      setLoginPassword('');
    } catch (err: any) {
      setLoginError(err.message || 'Login failed');
    } finally {
      setIsLoggingIn(false);
    }
  };

  React.useLayoutEffect(() => {
    reloadShop.current = signal => prepareShopSnapshot(AbortSignal.any([signal,AbortSignal.timeout(30000)]));
    return () => { reloadShop.current = null; };
  });
  const handleRefreshDb = async () => {
    const apply = await prepareShopSnapshot();
    apply?.();
  };
  const prepareShopSnapshot = async (signal?: AbortSignal) => {
    if (!hydrationScope || liveHydration.current.scope !== hydrationScope) return;
    const sequence = ++liveHydration.current.sequence;
    const isCurrent = () => !signal?.aborted && liveHydration.current.scope === hydrationScope && liveHydration.current.sequence === sequence;
    if (!signal) setRefreshStatus({scope:hydrationScope,pending:true,error:''});
    try {
      const res = await apiRequest('/api/db', {signal,cache:'no-store'});
      if (!isCurrent()) return;
      if (res.status === 403) setHydratedScope('');
      if (!res.ok) throw new Error('Database hydration failed');
      const data = await res.json();
      if (!isCurrent()) return;
      const settings = data.settings;
      const profiles = Array.isArray(settings?.shopProfiles) ? settings.shopProfiles : [];
      const effectiveShopId = data?._meta?.activeShopId;
      const scopedShopId = authUser?.scopedShopId || authUser?.fixedShopId || '';
      const allowedShopIds = authUser?.allowedShopIds || [];
      if (typeof effectiveShopId !== 'string' || !effectiveShopId || !profiles.some((shop: {id:string}) => shop.id === effectiveShopId)
        || (scopedShopId && scopedShopId !== effectiveShopId) || (allowedShopIds.length > 0 && !allowedShopIds.includes(effectiveShopId))) {
        setHydratedScope('');
        throw new Error('Database returned an unverified shop scope');
      }
      if (signal && selectedShopId && !completeShopSnapshot(data,selectedShopId)) return;
      if (effectiveShopId !== selectedShopId) {
        // A server-selected fallback is a scope transition, not an ordinary
        // refresh. Do not apply its records under the previous scope.
        setHydratedScope('');
        liveHydration.current = {...liveHydration.current,scope:'',sequence:sequence+1};
        setSelectedShopId(effectiveShopId);
        try { sessionStorage.setItem(SHOP_SESSION_KEY,effectiveShopId); } catch { /* preference only */ }
        if (selectedShopId) notify.warning('The selected shop changed. Review the active shop before continuing.');
        return;
      }

      if (signal && !selectedShopId) return;
      return () => {
        if (!isCurrent()) return false;
        setProducts(data.products || []);
        setSuppliers(data.suppliers || []);
        setCustomers(data.customers || []);
        setEmployees(data.employees || []);
        setTransactions(data.transactions || []);
        setPurchaseOrders(data.purchaseOrders || []);
        setStockLogs(data.stockLogs || []);
        setActivityLogs(data.activityLogs || []);
        setTaxConfig({ ...settings, storeName: typeof settings.storeName === 'string' ? arsDisplayName(settings.storeName) : settings.storeName, shopProfiles: profiles.map((shop: { id: string; name: string }) => ({ ...shop, name: typeof shop.name === 'string' ? arsDisplayName(shop.name) : shop.name })), activeShopId: effectiveShopId });
        setManualExpenses(data.manualExpenses || []);
        setSupplierPayments(data.supplierPayments || []);
        setQuotations(data.quotations || []);
        setCashShifts(data.cashShifts || []);
        setCustomerCreditPayments(data.customerCreditPayments || []);

        setHydratedScope(hydrationScope);
        setRefreshStatus({scope:hydrationScope,pending:false,error:''});
        return true;
      };
    } catch (err) {
      if (!isCurrent()) return;
      if (signal) return;
      console.error('Failed to sync state from backend database API:', err);
      setRefreshStatus({scope:hydrationScope,pending:false,error:'Unable to refresh records. Check the connection and retry. Do not repeat an unconfirmed transaction.'});
    }
  };

  // Product CRUD
  const handleAddProduct = async (payload: Omit<Product, 'id'>) => {
    const res = await apiRequest('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || err.message || 'Failed to add product');
    }
    const created: Product = await res.json();
    await handleRefreshDb();
    return created;
  };

  const handleEditProduct = async (id: string, payload: Partial<Product> & { reason?: string; user?: string; expectedStockQuantity?: number; expectedVariantStock?: {id:string;quantity:number}[]; }) => {
    const res = await apiRequest(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || err.message || 'Failed to modify product');
    }
    await handleRefreshDb();
  };

  const handleDeleteProduct = async (id: string) => {
    const res = await apiRequest(`/api/products/${id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to delete product');
    }
    await handleRefreshDb();
  };

  // Supplier Add
  const handleAddSupplier = async (payload: Omit<Supplier, 'id'>) => {
    const res = await apiRequest('/api/suppliers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to register supplier');
    }
    await handleRefreshDb();
  };

  const handleUpdateSupplier = async (id:string,update:import('./components/SupplierContactEditor').SupplierContactUpdate) => {
    const res=await apiRequest('/api/suppliers/'+encodeURIComponent(id)+'/profile',{
      method:'PUT',headers:{'X-Shop-Id':update.shopId},body:JSON.stringify(update)
    });
    if(!res.ok){
      const error=await res.json().catch(()=>({}));
      throw Error(error.error||'Supplier edit not confirmed. Reload before editing again.');
    }
    await handleRefreshDb();
  };

  // Purchase REST Integration
  const handleCreatePO = async (payload: { supplierId: string; supplierName: string; items: any[]; orderUser: string }) => {
    const res = await apiRequest('/api/purchases', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to issue purchase request');
    }
    await handleRefreshDb();
  };

  const handleReceivePO = async (poId: string, receiveUser: string) => {
    const res = await apiRequest(`/api/purchases/${poId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'Received', receiveUser }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to acknowledge stock receipt checkout');
    }
    await handleRefreshDb();
  };

  // Customer Add
  const handleAddCustomer = async (payload: Omit<Customer, 'id' | 'purchaseCount'>) => {
    const res = await apiRequest('/api/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to register customer');
    }
    await handleRefreshDb();
  };

  const handleUpdateCustomer = async (
    customerId: string,
    details: Pick<Customer, 'name' | 'phone' | 'email' | 'address'> & {billingMode?:string}
  ) => {
    const res = await apiRequest(`/api/customers/${encodeURIComponent(customerId)}/profile`, {
      method: 'PUT',
      body: JSON.stringify(details),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error || 'Could not update customer details');
    }
    await handleRefreshDb();
  };

  const handleUpdateStaffContact = async (id:string,update:import('./components/StaffContactEditor').StaffContactUpdate) => {
    const res=await apiRequest('/api/employees/'+encodeURIComponent(id)+'/profile',{
      method:'PUT',headers:{'X-Shop-Id':update.shopId},body:JSON.stringify(update)
    });
    if(!res.ok){
      const error=await res.json().catch(()=>({}));
      throw Error(error.error||'Staff edit not confirmed. Reload before editing again.');
    }
    await handleRefreshDb();
  };

  // Employee Add
  const handleAddEmployee = async (payload: Omit<Employee, 'id' | 'performanceScore'>) => {
    const res = await apiRequest('/api/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Failed to onboard employee');
    }
    await handleRefreshDb();
  };

  const handleAddSupplierPayment = async (payload: { supplierId: string; supplierName: string; purchaseOrderId?: string; amount: number; paymentMethod: string; date: string; note?: string; sourceAccountId?: string; requestId?: string }) => {
    const res = await apiRequest('/api/supplier-payments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      if(res.status===409&&payload.requestId&&err.rejectedPaymentId==='spay-'+payload.requestId){
        throw Object.assign(new Error(err.error||'Payment was rejected.'),{rejectedRequestId:payload.requestId});
      }
      throw new Error(err.error || 'Failed to record supplier payment');
    }
    try{await handleRefreshDb();}catch{/* confirmed payment must not be resubmitted after refresh failure */}
  };

  const handleSetCreditLimit = async (customerId: string, creditLimit: number) => {
    const res = await apiRequest(`/api/customers/${customerId}/credit`, {
      method: 'PUT',
      body: JSON.stringify({ creditLimit }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to update customer credit limit');
    }
    await handleRefreshDb();
  };

  const handleAddCreditPayment = async (payload: { requestId: string; customerId: string; invoiceId?: string; amount: number; paymentMethod: string; date: string; note?: string; destinationAccountId?: string }) => {
    const res = await apiRequest(`/api/customers/${payload.customerId}/credit-payment`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      if(res.status===409&&payload.requestId&&err.rejectedPaymentId==='cpay-'+payload.requestId){
        throw Object.assign(new Error(err.error||'Payment was rejected.'),{rejectedRequestId:payload.requestId});
      }
      throw new Error(err.error || 'Failed to record customer payment');
    }
    const {payment}=await res.json() as {payment:CustomerCreditPayment};
    try{await handleRefreshDb();}catch{/* committed payment must never be retried just because refresh failed */}
    return payment;
  };

  const fetchPaymentReceipt=async(paymentId:string)=>{
    const res=await apiRequest('/api/customer-credit-payments/'+encodeURIComponent(paymentId)+'/pdf');
    if(!res.ok)throw Error('Unable to open payment receipt.');
    return readArsPdf(res);
  };

  const handleOpenShift = async (openingFloat: number) => {
    const res = await apiRequest('/api/shifts/open', {
      method: 'POST',
      body: JSON.stringify({ openingFloat }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to open shift');
    }
    await handleRefreshDb();
  };

  const handleCloseShift = async (shiftId: string, closingCash: number, notes?: string) => {
    const res = await apiRequest(`/api/shifts/${shiftId}/close`, {
      method: 'POST',
      body: JSON.stringify({ closingCash, notes }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to close shift');
    }
    await handleRefreshDb();
  };

  const handleUpdateSettings = async (payload: StoreSettings) => {
    const res = await apiRequest('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(currentRole==='Super Admin'&&!authUser?.scopedShopId&&!authUser?.fixedShopId&&!(authUser?.allowedShopIds||[]).length?payload:{shopProfiles:payload.shopProfiles}),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || err.message || 'Failed to save settings');
    }
    const data = await res.json();
    if (liveHydration.current.scope !== hydrationScope) return;
    setTaxConfig({...data,activeShopId:selectedShopId});
    await handleRefreshDb();
  };

  const handleAddManualExpense = async (payload: Omit<ManualExpense, 'id' | 'date'> & {sourceAccountId?:string;requestId?:string;paymentMethod?:string}) => {
    const res = await apiRequest('/api/manual-expenses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || err.message || 'Failed to log expense');
    }
    try{await handleRefreshDb();}catch{console.warn('Expense committed; refresh failed.');}
  };

  const handleAddProductCategory = async (categoryName: string) => {
    if(!(currentRole==='Super Admin'&&!authUser?.scopedShopId&&!authUser?.fixedShopId&&!(authUser?.allowedShopIds||[]).length))throw Error('Shared categories require an unrestricted administrator session.');
    const normalized = categoryName.trim();
    if (!normalized) {
      throw new Error('Category name is required');
    }

    const nextSettings: StoreSettings = {
      ...taxConfig,
      productCategories: Array.from(
        new Set([...(taxConfig.productCategories || []), normalized])
      ).sort((left, right) => left.localeCompare(right)),
    };

    const res = await apiRequest('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({productCategories:nextSettings.productCategories}),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || err.error || 'Failed to add category');
    }
    const data = await res.json();
    if (liveHydration.current.scope !== hydrationScope) return;
    setTaxConfig({...data,activeShopId:selectedShopId});
    await handleRefreshDb();
  };

  const handleShopSwitch = (shopId: string) => {
    if (authUser?.scopedShopId) {
      return;
    }
    if (authUser?.allowedShopIds && authUser.allowedShopIds.length > 0 && !authUser.allowedShopIds.includes(shopId)) {
      return;
    }
    if(shopId===selectedShopId)return;
    requestNavigation(()=>{
      liveHydration.current = {...liveHydration.current,scope:'',sequence:liveHydration.current.sequence+1};
      setHydratedScope('');
      setSelectedShopId(shopId);
      try { sessionStorage.setItem(SHOP_SESSION_KEY,shopId); } catch { /* preference only */ }
    });
  };

  const openLoginResetModal = () => {
    setResetEmail(loginEmail);
    setResetCurrentPassword('');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setShowResetCurrentPassword(false);
    setShowResetNewPassword(false);
    setShowResetConfirmPassword(false);
    setResetError('');
    setResetSuccess('');
    setIsResetModalOpen(true);
  };

  const handleLoginPasswordReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setResetError('');
    setResetSuccess('');

    if (!resetEmail.trim()) {
      setResetError('Email is required');
      return;
    }

    if (!resetCurrentPassword || !resetNewPassword || !resetConfirmPassword) {
      setResetError('All password fields are required');
      return;
    }

    if (resetNewPassword.length < 12) {
      setResetError('New password must be at least 12 characters');
      return;
    }

    if (resetNewPassword !== resetConfirmPassword) {
      setResetError('New password and confirm password do not match');
      return;
    }

    setIsResetSubmitting(true);
    try {
      const loginResponse = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail, password: resetCurrentPassword }),
      });
      const loginData = await loginResponse.json();
      if (!loginResponse.ok) {
        throw new Error(loginData.error || 'Current password verification failed');
      }

      const updateResponse = await fetch('/api/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify({ currentPassword: resetCurrentPassword, newPassword: resetNewPassword }),
      });
      const updateData = await updateResponse.json();
      if (!updateResponse.ok) {
        throw new Error(updateData.error || 'Password reset failed');
      }

      setLoginEmail(resetEmail.trim());
      setLoginPassword('');
      setResetCurrentPassword('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setResetSuccess('Password updated. Please sign in with your new password.');
    } catch (error: any) {
      setResetError(error.message || 'Password reset failed');
    } finally {
      setIsResetSubmitting(false);
    }
  };

  const [ownerKeyPanel,setOwnerKeyPanel]=useState(false);
  const [ownerKeyActive,setOwnerKeyActive]=useState(false);
  const [ownerKeyPassword,setOwnerKeyPassword]=useState('');
  const [ownerKeyValue,setOwnerKeyValue]=useState('');
  const [ownerKeyBusy,setOwnerKeyBusy]=useState(false);
  const [ownerKeyMessage,setOwnerKeyMessage]=useState('');
  const [ownerKeyConfirmed,setOwnerKeyConfirmed]=useState(false);
  const clearOwnerKey=()=>{setOwnerKeyPanel(false);setOwnerKeyPassword('');setOwnerKeyValue('');setOwnerKeyMessage('');setOwnerKeyConfirmed(false);};
  const openOwnerKeyPanel=async()=>{
    clearOwnerKey();
    try{const response=await apiRequest('/api/admin/offline-recovery');const data=await response.json();if(!response.ok)throw new Error(data.error||'Offline recovery unavailable.');setOwnerKeyActive(data.active===true);setOwnerKeyPanel(true);}catch(error){setProfileError(error instanceof Error?error.message:'Offline recovery unavailable.');}
  };
  const issueOwnerKey=async()=>{
    if(ownerKeyBusy || !ownerKeyPassword || !ownerKeyConfirmed)return;
    setOwnerKeyBusy(true);setOwnerKeyMessage('');
    try{const response=await apiRequest('/api/admin/offline-recovery',{method:'POST',body:JSON.stringify({currentPassword:ownerKeyPassword})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Unable to generate recovery key.');setOwnerKeyValue(data.key);setOwnerKeyActive(true);setOwnerKeyMessage(data.message);setOwnerKeyConfirmed(false);}
    catch(error){setOwnerKeyMessage(error instanceof Error?error.message:'Unable to generate recovery key.');}
    finally{setOwnerKeyBusy(false);setOwnerKeyPassword('');}
  };
  const [recoveryForm, setRecoveryForm] = useState({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});
  const [recoveryPanel, setRecoveryPanel] = useState(false);
  const [smtpConfigBusy, setSmtpConfigBusy] = useState(false);
  const [smtpConfigMessage, setSmtpConfigMessage] = useState('');
  const [recoveryConfigured, setRecoveryConfigured] = useState(false);
  const [recoveryLocalConfigured, setRecoveryLocalConfigured] = useState(false);
  const [recoveryRotate, setRecoveryRotate] = useState(false);
  const [configuredBusinessSender,setConfiguredBusinessSender]=useState('');
  const recoveryRequiredMissing=()=>!recoveryForm.username||!recoveryForm.smtpKey||!recoveryForm.sender||!recoveryForm.currentPassword;
  const openRecoveryPanel = async () => {
    setRecoveryRotate(false);
    setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});
    setSmtpConfigMessage('');setProfileError('');
    try {
      const response=await apiRequest('/api/admin/email-recovery');
      const data=await response.json();
      if (!response.ok) throw new Error(data.error || 'Recovery configuration unavailable.');
      setRecoveryConfigured(data.configured === true);
      setRecoveryLocalConfigured(data.localConfigured === true);
      setConfiguredBusinessSender(typeof data.businessSender==='string'?data.businessSender:'');
      setRecoveryPanel(true);
    } catch (error:any) { setProfileError(error.message); }
  };
  const saveRecoveryConfig = async () => {
    if (smtpConfigBusy || recoveryRequiredMissing()) return;
    setSmtpConfigBusy(true); setSmtpConfigMessage('');
    try {
      const response=await apiRequest('/api/admin/email-recovery',{method:'POST',body:JSON.stringify({...recoveryForm,rotate:recoveryRotate})});
      const data=await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to configure recovery.');
      setRecoveryConfigured(true);
      setRecoveryLocalConfigured(true);
      setConfiguredBusinessSender(typeof data.businessSender==='string'?data.businessSender:'');
      setRecoveryRotate(false);
      setSmtpConfigMessage(data.message);
      setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});
      setEmailPanelRevision(value=>value+1);
    } catch(error:any) { setSmtpConfigMessage(error.message); }
    finally { setSmtpConfigBusy(false); }
  };
  const openProfileModal = (section:'profile'|'email'|'recovery'='profile') => {
    if (!authUser) {
      return;
    }
    clearOwnerKey();
    setRecoveryPanel(false);
    setRecoveryRotate(false);
    setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});
    setProfileName(authUser.name || '');
    setProfileCurrentPassword('');
    setProfileNewPassword('');
    setProfileConfirmPassword('');
    setShowProfileCurrentPassword(false);
    setShowProfileNewPassword(false);
    setShowProfileConfirmPassword(false);
    setProfileError('');
    setProfileSuccess('');
    setProfileDiscardTarget(null);setProfileEmailStatus(null);setProfileEmailBusy(false);
    setProfileSection(section);
    setIsProfileModalOpen(true);
  };

  const clearProfileEdits=()=>{
    setProfileName(authUser?.name||'');setProfileCurrentPassword('');setProfileNewPassword('');setProfileConfirmPassword('');
    setShowProfileCurrentPassword(false);setShowProfileNewPassword(false);setShowProfileConfirmPassword(false);
  };
  const navigateProfile=(target:typeof profileSection|'close',discard=false)=>{
    if(ownerKeyBusy||smtpConfigBusy||isSavingProfile||profileEmailBusy||!!ownerKeyValue)return;
    const dirty=profileName!==(authUser?.name||'')||!!(profileCurrentPassword||profileNewPassword||profileConfirmPassword)||Object.values(recoveryForm).some(Boolean)||!!ownerKeyPassword;
    if(!discard&&dirty){setProfileDiscardTarget(target);return;}
    clearProfileEdits();clearOwnerKey();setRecoveryPanel(false);setRecoveryRotate(false);setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});
    setProfileDiscardTarget(null);setProfileError('');setProfileSuccess('');
    if(target==='close'){setProfileEmailStatus(null);setIsProfileModalOpen(false);}else setProfileSection(target);
  };

  const handleProfileSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!authUser) {
      return;
    }

    setProfileError('');
    setProfileSuccess('');

    const wantsPasswordChange = profileSection==='recovery';
    if(profileSaveLock.current||isSavingProfile||smtpConfigBusy||ownerKeyBusy||ownerKeyPanel||!['profile','recovery'].includes(profileSection))return;
    if(wantsPasswordChange&&(!profileCurrentPassword||!profileNewPassword)){setProfileError('Enter your current and new password.');return;}
    if (wantsPasswordChange && profileNewPassword !== profileConfirmPassword) {
      setProfileError('New password and confirm password do not match');
      return;
    }

    profileSaveLock.current=true;setIsSavingProfile(true);
    try {
      const response = await apiRequest('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name: wantsPasswordChange?authUser.name:profileName,
          currentPassword: wantsPasswordChange?profileCurrentPassword:'',
          newPassword: wantsPasswordChange?profileNewPassword:'',
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update profile');
      }

      const updatedUser: AuthUser = data.user;
      const updatedToken: string = data.token;
      setAuthUser(updatedUser);
      setSessionToken(updatedToken);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: updatedToken, user: updatedUser }));
      setProfileCurrentPassword('');
      setProfileNewPassword('');
      setProfileConfirmPassword('');
      setProfileName(updatedUser.name||'');setProfileEmailStatus(null);
      setProfileSuccess(wantsPasswordChange?'Password updated successfully':'Profile updated successfully');
    } catch (error: any) {
      setProfileError(error.message || 'Failed to update profile');
    } finally {
      profileSaveLock.current=false;setIsSavingProfile(false);
    }
  };

  if (!authUser && setupRequired && !showLogin) {
    if(activation&&activation.state!=='verified')return <BusinessActivation initial={activation}
      onVerified={setActivation} onLogin={()=>{setShowLogin(true);setSetupPassword('');setSetupConfirmPassword('');}}/>;
    const setupInputClass = 'setup-input';
    return (
      <div className="ars-onboarding">
        <NotificationCenter />
        <form onSubmit={handleCreateAdmin} className="setup-sheet" aria-labelledby="setup-heading">
          <header className="setup-bar">
            <ProductBrand />
            <button type="button" disabled={isCreatingAdmin||logoPending} className="setup-login" onClick={()=>{setLoginEmail(setupEmail.trim());setSetupPassword('');setSetupConfirmPassword('');setLoginError('');setShowLogin(true);}}>Already have an account? <span>Log in</span></button>
          </header>
          <div className="setup-body">
            <div className="setup-title">
              <h1 id="setup-heading" className="font-heading">{ownerStep?'Create your administrator account':recoverOwner?'Recover your business':'Set up your business'}</h1>
              <ol aria-label="Setup progress">
                <li aria-current={!ownerStep?'step':undefined}><b>1</b>{recoverOwner?'Recovery':'Business details'}</li>
                <li aria-current={ownerStep?'step':undefined}><b>2</b>Owner account</li>
              </ol>
            </div>
            {activation?.state==='verified'&&<LicenseConfirmation expiresAt={activation.expiresAt}/>}
            {ownerStep&&<p className="setup-owner-name">{recoverOwner?'Use the email registered to your existing business.':business.name}</p>}
            {!ownerStep&&<fieldset disabled={isCreatingAdmin||logoPending} className="setup-options">
              <legend className="sr-only">Choose how to set up this computer</legend>
              <div>
                {[false,true].map(recover=>{
                  const Icon=recover?CloudDownload:Building2;
                  return <label key={String(recover)} data-selected={recoverOwner===recover}>
                    <Icon size={20} aria-hidden="true"/>
                    <span><strong>{recover?'Recover from Google Drive':'Start a new business'}</strong>
                      <small>{recover?'Review a saved backup after login.':'Create a new, empty workspace.'}</small>
                    </span>
                    <input type="radio" name="setup-mode" checked={recoverOwner===recover} onChange={()=>{setSetupError('');setRecoverOwner(recover);}}/>
                  </label>;
                })}
              </div>
              {recoverOwner&&<p role="status" className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Use your registered email to create a local administrator, then sign in. Have your linked recovery code or your original Google account and both recovery keys ready. No data will be replaced automatically.</p>}
            </fieldset>}
            {!ownerStep&&!recoverOwner&&<div className="setup-business">
              <div className="setup-fields">
                <label>Business name
                  <input required minLength={2} maxLength={150} autoComplete="organization" placeholder="Name shown on bills and reports" className={setupInputClass} value={business.name} onChange={e=>setBusiness({...business,name:e.target.value})}/>
                </label>
                <label>Invoice prefix
                  <input required maxLength={16} autoComplete="off" className={setupInputClass} value={business.invoicePrefix} onChange={e=>setBusiness({...business,invoicePrefix:e.target.value})}/>
                </label>
                <label className="col-span-full">Business email <span>(optional, printed on bills)</span>
                  <input type="email" maxLength={254} autoComplete="email" className={setupInputClass} value={business.email||''} onChange={e=>setBusiness({...business,email:e.target.value})}/>
                </label>
                <PhoneFields id="setup-phone" className={setupInputClass} value={business.phone} onChange={phone=>setBusiness({...business,phone})}/>
                <label className="col-span-full">Business address <span>(optional)</span>
                  <input maxLength={250} autoComplete="street-address" className={setupInputClass} value={business.address} onChange={e=>setBusiness({...business,address:e.target.value})}/>
                </label>
              </div>
              <BusinessLogoEditor setup id="setup-logo-upload" name={business.name} address={business.address} phone={business.phone} email={business.email}
                logo={setupLogo} busy={logoPending} onFile={chooseSetupLogo} onRemove={()=>{setSetupLogo('');setSetupError('');}}/>
            </div>}
            {ownerStep&&<div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <label htmlFor="ars-setup-name" className="block text-xs font-semibold text-slate-700">Full name
                <input id="ars-setup-name" value={setupName} onChange={(e) => setSetupName(e.target.value)} required minLength={2} maxLength={100} autoComplete="name" placeholder="Owner's full name" className={setupInputClass} />
              </label>
              <label htmlFor="ars-setup-email" className="block text-xs font-semibold text-slate-700">Email address
                <input id="ars-setup-email" type="email" value={setupEmail} onChange={(e) => setSetupEmail(e.target.value)} required autoComplete="username" placeholder="owner@company.com" className={setupInputClass} aria-invalid={setupEmail.length > 0 && !setupEmailValid} aria-describedby="ars-setup-email-status" />
                <span id="ars-setup-email-status" aria-live="polite" className="mt-1 block min-h-4 text-[11px] text-rose-700">{setupEmail && !setupEmailValid ? 'Enter a valid email address.' : ''}</span>
              </label>
              <div className="text-xs font-semibold text-slate-700">
                <label htmlFor="ars-setup-password">Password</label>
                <div className="relative">
                  <input id="ars-setup-password" type={showSetupPassword ? 'text' : 'password'} value={setupPassword} onChange={(e) => setSetupPassword(e.target.value)} onKeyDown={(e) => setSetupCapsLock(e.getModifierState('CapsLock'))} onKeyUp={(e) => setSetupCapsLock(e.getModifierState('CapsLock'))} onBlur={() => setSetupCapsLock(false)} minLength={12} maxLength={128} required autoComplete="new-password" placeholder="At least 12 characters" className={setupInputClass + ' setup-secret'} aria-describedby="ars-setup-password-status" />
                  <button type="button" aria-label={showSetupPassword ? 'Hide password' : 'Show password'} aria-pressed={showSetupPassword} onClick={() => setShowSetupPassword(v => !v)} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-900 focus-visible:outline focus-visible:outline-2">{showSetupPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                </div>
                <p id="ars-setup-password-status" aria-live="polite" className={'mt-1 min-h-4 text-[11px] ' + (setupPasswordValid ? 'text-emerald-700' : 'text-slate-500')}>{setupPasswordValid ? 'Password length is valid' : 'Use at least 12 characters (maximum 72 UTF-8 bytes).'}</p>
                {setupPassword && <div className="mt-1.5">
                  <div className="flex gap-1" aria-hidden="true">{[1,2,3].map(level => <span key={level} className={'h-1 flex-1 rounded-full ' + (level <= setupStrength ? (setupStrength === 3 ? 'bg-emerald-500' : 'bg-amber-500') : 'bg-slate-200')} />)}</div>
                  <p className="mt-1 text-[11px] text-slate-500" aria-live="polite">Password strength estimate: {['Too short or too long','Basic','Moderate','Strong'][setupStrength]}</p>
                </div>}
              </div>
              <div className="text-xs font-semibold text-slate-700">
                <label htmlFor="ars-setup-confirm">Confirm password</label>
                <div className="relative">
                  <input id="ars-setup-confirm" type={showSetupConfirm ? 'text' : 'password'} value={setupConfirmPassword} onChange={(e) => setSetupConfirmPassword(e.target.value)} onKeyDown={(e) => setSetupCapsLock(e.getModifierState('CapsLock'))} onKeyUp={(e) => setSetupCapsLock(e.getModifierState('CapsLock'))} onBlur={() => setSetupCapsLock(false)} minLength={12} maxLength={128} required autoComplete="new-password" placeholder="Repeat your password" className={setupInputClass + ' setup-secret'} aria-describedby="ars-setup-match-status" aria-invalid={setupConfirmPassword.length > 0 && !setupMatches} />
                  <button type="button" aria-label={showSetupConfirm ? 'Hide confirmation password' : 'Show confirmation password'} aria-pressed={showSetupConfirm} onClick={() => setShowSetupConfirm(v => !v)} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-900 focus-visible:outline focus-visible:outline-2">{showSetupConfirm ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                </div>
                <p id="ars-setup-match-status" aria-live="polite" className={'mt-1 min-h-4 text-[11px] ' + (setupMatches ? 'text-emerald-700' : setupConfirmPassword ? 'text-rose-700' : 'text-slate-500')}>{setupMatches ? 'Passwords match' : setupConfirmPassword ? 'Passwords do not match' : 'Repeat the same password.'}</p>
              </div>
            </div>}

            {ownerStep && setupCapsLock && <p role="status" className="mt-2 text-xs text-amber-800">Caps Lock is on.</p>}
            {setupError && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{setupError}</p>}
            <footer className="setup-actions">
              <p><LockKeyhole size={15} aria-hidden="true"/>Setup closes after your first administrator is created.</p>
              <div>
                {ownerStep&&<button type="button" disabled={isCreatingAdmin} className="setup-back" onClick={()=>{setSetupError('');setSetupPassword('');setSetupConfirmPassword('');setShowSetupPassword(false);setShowSetupConfirm(false);setOwnerStep(false);}}>Back</button>}
                <button disabled={logoPending || isCreatingAdmin || (ownerStep && !setupValid)} type="submit" className="setup-next">
                  {!ownerStep?'Continue to owner account':isCreatingAdmin?'Creating administrator...':'Create Administrator'}
                  <ArrowRight size={17} aria-hidden="true"/>
                </button>
              </div>
            </footer>
          </div>
        </form>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div
        className="ars-login-page relative min-h-[100dvh] w-full overflow-y-auto bg-slate-50 text-slate-900 flex items-center justify-center p-3 sm:p-4"
      >
        <NotificationCenter />
        <div className="relative z-10 w-full max-w-6xl overflow-hidden rounded-[30px] border border-slate-200 bg-white shadow-sm lg:grid lg:grid-cols-[1.12fr_0.88fr]">
          <section className="hidden lg:flex flex-col justify-between gap-6 border-r border-slate-200 p-7 xl:p-8 bg-white">
            <div>
              <div className="inline-flex items-center gap-3">
                <ProductBrand featured dark />
              </div>
              <div className="mt-7 max-w-xl">
                <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-300/25 bg-amber-400/10 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.19em] text-amber-700"><Store className="h-3.5 w-3.5" /> Built for import and distribution</p>
                <h1 className="font-heading text-4xl font-bold tracking-tight leading-[1.12] xl:text-[44px]">Your business.<br/><span className="text-amber-700">One powerful</span><br/>workspace.</h1>
                <p className="mt-4 max-w-md text-sm leading-6 text-slate-600">Manage international purchasing, warehouse inventory, wholesale distribution and financial reporting in one secure workspace.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 text-sm text-slate-600"><div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 shrink-0 text-amber-700" /><span>Secure staff access</span></div></div>
          </section>
          <div className="bg-white p-5 text-slate-900 sm:px-6 xl:px-8 flex flex-col justify-center">
            <div className="mb-3">
              <div className="mb-4 lg:hidden"><ProductBrand dark featured /></div>
              <h2 className="font-heading text-2xl font-bold tracking-tight">Sign in to your business</h2>
              <p className="mt-2 text-sm text-slate-500">Use your business email and password.</p>
              {desktopUpdate && <p role="status" className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
                Signed update {desktopUpdate} available. Open the desktop Update Center to review it.
              </p>}
            </div>
            <form onSubmit={handleLogin} className="space-y-2">

          {setupRequired&&<div className="rounded-lg bg-amber-50 p-3 text-sm text-slate-800">No local account was found at setup. Login works if your original database is available. For a new computer, start recovery instead.
            <div className="mt-2 flex gap-4">{[false,true].map(recover=><button key={String(recover)} type="button" disabled={isLoggingIn} className="font-semibold underline" onClick={()=>{setSetupEmail(loginEmail.trim());setLoginPassword('');setSetupError('');setRecoverOwner(recover);setOwnerStep(false);setShowLogin(false);}}>{recover?'Recover from Drive':'Back to signup'}</button>)}</div></div>}
          {!setupRequired&&<label className="flex gap-2 text-xs text-slate-700"><input type="checkbox" checked={recoverOwner} disabled={isLoggingIn} onChange={e=>setRecoverOwner(e.target.checked)}/>Open Backup &amp; Recovery after owner login</label>}
          {setupStatus && <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{setupStatus}</p>}

          <div className="space-y-2">
            <label htmlFor="ars-login-email" className="block text-xs font-semibold text-slate-700">Email address</label>
            <input
              id="ars-login-email"
              type="email"
              autoComplete="username"
              placeholder="name@yourcompany.com"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              className="w-full rounded-xl px-4 py-3 bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-500 transition"
              required
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="ars-login-password" className="block text-xs font-semibold text-slate-700">Password</label>
            <div className="relative">
              <input
                id="ars-login-password"
                type={showLoginPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full rounded-xl px-4 py-3 bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-500 pr-20 transition"
                required
              />
              <button
                type="button"
                onClick={() => setShowLoginPassword((current) => !current)}
                className="absolute inset-y-0 right-2 my-auto h-8 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-200"
              >
                {showLoginPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="text-xs font-semibold text-slate-800">Your branch is protected</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">Only branches assigned to your account are available.</p>
            </div>
          </div>

          {loginDatabaseStatus && !(loginError && (loginDatabaseStatus==='ready'||loginDatabaseStatus==='unavailable')) ? <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800 space-y-2">
            <p className="font-bold">{loginDatabaseStatus==='ready'?'Connection verified':loginDatabaseStatus==='checking'?'Reconnecting to your business data':loginDatabaseStatus==='recovery-checking'?'Checking recovery automatically':loginDatabaseStatus==='recovery-required'?'Billing paused for review':loginDatabaseStatus==='protected'?'Maintenance in progress':'Service temporarily unavailable'}</p>
            <p>{loginDatabaseStatus==='ready'?'You can sign in now.':loginDatabaseStatus==='checking'?'Keep ARS open. We’re checking automatically. Do not repeat an unconfirmed sale or payment.':loginDatabaseStatus==='recovery-checking'?'Keep ARS open. We’re checking the previous session automatically.':loginDatabaseStatus==='recovery-required'?'Open Maintenance Center for recovery details. No form is needed. Do not repeat an unconfirmed sale or payment.':'Keep ARS open. The connection is checked automatically.'}</p>
          </section> : loginError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{loginError}</p>}

          <button
            type="submit"
            disabled={isLoggingIn||checkingLoginDatabase||loginDatabaseStatus==='recovery-required'||loginDatabaseStatus==='recovery-checking'||loginDatabaseStatus==='checking'||loginDatabaseStatus==='protected'}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-3.5 bg-[#182a45] text-white text-sm font-bold hover:bg-[#243c60] transition shadow-lg shadow-slate-950/10 disabled:opacity-60"
          >
            {isLoggingIn ? 'Signing in...' : <>Secure Sign In <ArrowUpRight className="h-4 w-4" /></>}
          </button>

          <button
            type="button"
            onClick={openLoginResetModal}
            className="w-full rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition"
          >
            Change Password
          </button>
          <button type="button" onClick={openForgotPassword} className="w-full rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">Forgot Password?</button>
            </form>
            <div className="mt-3 border-t border-slate-100 pt-3 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5"><LockKeyhole className="h-3.5 w-3.5 text-emerald-600" /> Protected business access</span>
              <span>RS Nextward</span>
            </div>
          </div>
        </div>

        {isForgotModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm" onKeyDown={e => { if (e.key === 'Escape' && !recoveryBusy) closeForgotPassword(); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="forgot-password-title" className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white text-slate-800 shadow-2xl">
              <div className="bg-[#182a45] px-6 py-5 text-white sm:px-8">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-bold tracking-widest text-amber-300">{productName} · Security</span>
                  <button type="button" aria-label="Close recovery" disabled={recoveryBusy} onClick={closeForgotPassword} className="rounded-lg px-3 py-1 text-xl text-white hover:bg-white/10 disabled:opacity-50">×</button>
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <div className="rounded-xl bg-white/10 p-3"><ShieldCheck className="h-6 w-6 text-amber-300" /></div>
                  <div><h3 id="forgot-password-title" className="text-xl font-bold">{recoveryDone ? 'Password updated' : 'Recover your account'}</h3><p className="mt-1 text-xs text-slate-300">Secure business access · RS Nextward</p></div>
                </div>
              </div>
              <div className="space-y-5 px-6 py-5 sm:px-8">
                {!recoveryDone && offlineRecoveryEnabled && recoveryEmailEnabled && <div className="grid grid-cols-2 gap-2">{[{label:'Email verification',offline:false},{label:'Offline recovery key',offline:true}].map(method=><button key={method.label} type="button" disabled={recoveryBusy} aria-pressed={offlineRecoveryMode===method.offline} onClick={()=>switchRecoveryMethod(method.offline)} className={'rounded-xl border p-3 text-sm font-semibold '+(offlineRecoveryMode===method.offline?'border-amber-500 bg-amber-50 text-slate-900':'border-slate-200 text-slate-600')}>{method.label}</button>)}</div>}
                {offlineRecoveryMode && offlineRecoveryEnabled ? (recoveryDone ? <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{recoveryMessage}</div> : <form onSubmit={submitRecovery} className="space-y-3">
                  <div><h4 className="text-lg font-bold">Recover with your offline key</h4><p className="mt-1 text-sm text-slate-600">For the local business administrator. Use the single-use recovery key you saved when signed in. No internet connection is needed.</p></div>
                  <label className="block text-sm font-semibold">Registered email<input required type="email" autoComplete="email" maxLength={254} disabled={recoveryBusy} value={recoveryEmail} onChange={e=>setRecoveryEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-3 font-normal" /></label>
                  <label className="block text-sm font-semibold">Recovery key<input required type="password" autoComplete="off" spellCheck={false} pattern="[a-fA-F0-9]{64}" minLength={64} maxLength={64} disabled={recoveryBusy} value={offlineRecoveryInput} onChange={e=>setOfflineRecoveryInput(e.target.value.trim())} className="mt-1 w-full rounded-xl border border-slate-300 p-3 font-mono" /><span className="mt-1 block text-xs font-normal text-slate-500">Enter the saved 64-character key.</span></label>
                  {([{label:'New password',value:recoveryPassword,change:setRecoveryPassword,visible:recoveryPasswordVisible,toggle:setRecoveryPasswordVisible},{label:'Confirm password',value:recoveryConfirm,change:setRecoveryConfirm,visible:recoveryConfirmVisible,toggle:setRecoveryConfirmVisible}]).map(field=><div key={field.label}><label className="block text-sm font-semibold">{field.label}<span className="relative mt-1 block"><input required type={field.visible?'text':'password'} autoComplete="new-password" minLength={12} maxLength={72} disabled={recoveryBusy} value={field.value} onChange={e=>field.change(e.target.value)} className="w-full rounded-xl border border-slate-300 p-3 pr-12 font-normal" /><button type="button" aria-label={(field.visible?'Hide ':'Show ')+field.label.toLowerCase()} aria-pressed={field.visible} onClick={()=>field.toggle(!field.visible)} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center">{field.visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label></div>)}
                  <p aria-live="polite" className={'text-xs '+(recoveryConfirm && recoveryPassword===recoveryConfirm?'text-emerald-700':'text-slate-600')}>{recoveryConfirm ? recoveryPassword===recoveryConfirm?'Passwords match':'Passwords do not match':'Use at least 12 characters, up to 72 UTF-8 bytes.'}</p>
                  {recoveryMessage && <p role="status" className="rounded-xl bg-slate-100 p-3 text-sm">{recoveryMessage}</p>}
                  <button type="submit" disabled={recoveryBusy || !recoveryEmail || !/^[a-fA-F0-9]{64}$/.test(offlineRecoveryInput) || recoveryPassword.length<12 || new TextEncoder().encode(recoveryPassword).length>72 || recoveryPassword!==recoveryConfirm} className="w-full rounded-xl bg-[#182a45] p-3 text-sm font-bold text-white disabled:opacity-50">{recoveryBusy?'Resetting…':'Reset Password'}</button>
                </form>) : recoveryEmailEnabled ? (
                  <>
                    <div className="grid grid-cols-3 gap-2" aria-label="Recovery progress">
                      {['Email', 'Code & password', 'Complete'].map((step, i) => {
                        const current = recoveryDone ? 2 : recoveryRequested ? 1 : 0;
                        return <div key={step} aria-current={i === current ? 'step' : undefined} className="space-y-2"><div className={'h-1.5 rounded-full '+(i <= current ? 'bg-amber-500' : 'bg-slate-200')} /><p className={'text-[11px] font-semibold '+(i === current ? 'text-slate-900' : 'text-slate-500')}>{i+1}. {step}</p></div>;
                      })}
                    </div>
                    {recoveryDone ? (
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
                        <ShieldCheck className="mx-auto mb-3 h-10 w-10 text-emerald-700" />
                        <h4 className="font-bold text-emerald-900">Recovery complete</h4>
                        <p role="status" className="mt-2 text-sm text-emerald-800">{recoveryMessage || 'Sign in using your new password.'}</p>
                      </div>
                    ) : (
                      <form onSubmit={submitRecovery} className="space-y-4">
                        {!recoveryRequested ? (
                          <><div><h4 className="text-lg font-bold">Verify your email</h4><p className="mt-1 text-sm text-slate-600">Enter the email registered to your account to request a verification code.</p></div>
                          <label className="block text-sm font-semibold">Registered email<input autoFocus type="email" autoComplete="email" required maxLength={254} disabled={recoveryBusy} value={recoveryEmail} onChange={e=>setRecoveryEmail(e.target.value)} placeholder="you@company.com" className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30" /></label></>
                        ) : (
                          <>
                            <div><h4 className="text-lg font-bold">Set a new password</h4><p className="mt-1 text-sm text-slate-600">If the account is eligible, a code will be sent to your registered email. Check your spam folder if needed.</p><p className="mt-2 break-all rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold">{recoveryEmail}</p></div>
                            <label className="block text-sm font-semibold">Six-digit verification code<input autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={recoveryCode} onChange={e=>setRecoveryCode(e.target.value.replace(/[^0-9]/g,''))} placeholder="000000" className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-center text-xl tracking-[0.4em] focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30" /></label>
                            <label className="block text-sm font-semibold">New password<input required type="password" autoComplete="new-password" minLength={12} maxLength={72} value={recoveryPassword} onChange={e=>setRecoveryPassword(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30" /><span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span></label>
                            <label className="block text-sm font-semibold">Confirm password<input required type="password" autoComplete="new-password" minLength={12} maxLength={72} value={recoveryConfirm} onChange={e=>setRecoveryConfirm(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30" /></label>
                          </>
                        )}
                        {recoveryMessage && <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{recoveryMessage}</p>}
                        <button disabled={recoveryBusy} type="submit" className="w-full rounded-xl bg-[#182a45] px-4 py-3 text-sm font-bold text-white hover:bg-[#243c60] disabled:opacity-50">{recoveryBusy?'Processing…':recoveryRequested?'Reset Password':'Send Verification Code'}</button>
                        {recoveryRequested && <button type="button" disabled={recoveryBusy || recoveryNow < recoveryRetryAt} onClick={resendRecovery} className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50">{recoveryNow < recoveryRetryAt ? 'Resend in '+Math.ceil((recoveryRetryAt-recoveryNow)/1000)+'s' : 'Resend Verification Code'}</button>}
                      </form>
                    )}
                  </>
                ) : <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Email verification is not configured. Use the authorized recovery options below.</p>}
                {!recoveryDone && <details className="rounded-xl border border-slate-200 p-3 text-sm" open={!recoveryEmailEnabled ? true : undefined}>
                  <summary className="cursor-pointer font-semibold text-slate-700">Need another recovery method?</summary>
                  <div className="mt-3 space-y-3 text-xs leading-relaxed text-slate-600">
                    <div><h4 className="font-bold text-slate-800">Staff account</h4><p>Contact your authorized System Administrator. They can reset your password in System Administration → User Management.</p></div>
                    <div><h4 className="font-bold text-slate-800">Owner or System Administrator</h4><p>For a local installation, use the protected local administrator recovery procedure on the host computer after verifying a backup. For hosted installations, contact the authorized system operator.</p></div>
                  </div>
                </details>}
                <button type="button" disabled={recoveryBusy} onClick={closeForgotPassword} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Back to Sign In</button>
                <p className="flex items-center justify-center gap-2 text-center text-[11px] text-slate-500"><LockKeyhole className="h-3.5 w-3.5 shrink-0" /> Your business records remain intact. Never share verification codes.</p>
              </div>
            </section>
          </div>
        )}
        {isResetModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="ars-password-title" className="max-h-[92dvh] overflow-y-auto w-full max-w-md rounded-xl border border-slate-300 bg-white p-5 shadow-2xl">
              <div className="mb-4">
                <h3 id="ars-password-title" className="text-base font-semibold text-slate-900">Change Password</h3>
                <p className="text-xs text-slate-600">Verify current password and set a new one.</p>
              </div>

              <form className="space-y-3" onSubmit={handleLoginPasswordReset}>
                <div className="space-y-1">
                  <label htmlFor="ars-reset-email" className="text-xs text-slate-700">Email</label>
                  <input id="ars-reset-email"
                    type="email"
                    value={resetEmail}
                    onChange={(event) => setResetEmail(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="ars-reset-current" className="text-xs text-slate-700">Current Password</label>
                  <div className="relative">
                    <input id="ars-reset-current"
                      type={showResetCurrentPassword ? 'text' : 'password'}
                      value={resetCurrentPassword}
                      onChange={(event) => setResetCurrentPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetCurrentPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showResetCurrentPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="ars-reset-new" className="text-xs text-slate-700">New Password</label>
                  <div className="relative">
                    <input id="ars-reset-new"
                      type={showResetNewPassword ? 'text' : 'password'}
                      value={resetNewPassword}
                      onChange={(event) => setResetNewPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetNewPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showResetNewPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="ars-reset-confirm" className="text-xs text-slate-700">Confirm New Password</label>
                  <div className="relative">
                    <input id="ars-reset-confirm"
                      type={showResetConfirmPassword ? 'text' : 'password'}
                      value={resetConfirmPassword}
                      onChange={(event) => setResetConfirmPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetConfirmPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showResetConfirmPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {resetError && <p className="text-xs text-rose-800">{resetError}</p>}
                {resetSuccess && <p className="text-xs text-emerald-800">{resetSuccess}</p>}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsResetModalOpen(false)}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={isResetSubmitting}
                    className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-amber-400 disabled:opacity-60"
                  >
                    {isResetSubmitting ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  const currentRole: Role = authUser.role;
  const recoveryShop=authUser.scopedShopId||selectedShopId||taxConfig.activeShopId||'';
  const currentUser = authUser.name;
  const visibleShopProfiles = (workspaceReady ? taxConfig.shopProfiles || [] : []).filter((shop) => {
    if (!authUser.allowedShopIds || authUser.allowedShopIds.length === 0) {
      return true;
    }
    return authUser.allowedShopIds.includes(shop.id);
  });

  const businessName=visibleShopProfiles.find(shop=>shop.id===recoveryShop)?.name?.trim()||productName;

  return (
    <div className="ars-workspace-shell h-screen w-full flex flex-col md:flex-row bg-[#f3f6fb] text-slate-800 antialiased font-sans overflow-hidden relative">
      <NotificationCenter />
      {canFind&&finder?.scope===trailScope&&<ShopFinder shop={recoveryShop} shopName={businessName} token={sessionToken}
        allowed={allowed} names={workspaceNames} transactions={transactions} orders={purchaseOrders} quotes={quotations}
        openRecord={(task,id,reference)=>{setFinder(undefined);openTask(task,task==='purchase'?id:undefined,{reference});}} customers={customers} products={products}
        onReturnRefresh={allowed.includes('register')&&activeTab!=='pos'?handleRefreshDb:undefined}
        mode={finder.mode} initialId={finder.id} close={()=>setFinder(undefined)} go={goFromFinder}/>}
      {navigationRequest&&navigationRequest.scope===navigationScope&&<UnsavedEditorDialog title="Save your invoice draft?" description="Save the current work as an editable draft before leaving, discard only the unrecorded changes, or keep editing. Saving a draft does not issue an invoice or post stock or money." saveLabel="Save draft and continue" onDecision={settleNavigation}/>}
      {/* Mobile Header Bar */}
      <header className="md:hidden h-16 bg-[#101d32] text-white flex items-center justify-between px-4 border-b border-white/10 shrink-0 z-40 shadow-sm">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button" ref={menuButton} aria-controls="sidebar-container" aria-label="Open module navigation" aria-expanded={isSidebarOpen}
            onClick={() => setIsSidebarOpen(true)}
            className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-200 transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="truncate font-heading font-medium text-sm tracking-tight text-slate-100">
            {businessName}
          </span>
        </div>
        <div className="text-[9px] uppercase font-mono tracking-wider text-indigo-400 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
          {currentRole}
        </div>
      </header>

      {/* Mobile Sidebar Drawer Backdrop Overlay */}
      {isSidebarOpen && (
        <div
          onClick={closeMenu}
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-40 md:hidden"
        />
      )}

      {/* Dynamic Siderail Navigation bar container with mobile sliding drawer capability */}
      <div data-ars-navigation={isSidebarCollapsed?"closed":"open"} className={`fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 md:relative md:transform-none md:z-auto ${isSidebarOpen ? 'translate-x-0' : 'invisible md:visible -translate-x-full md:translate-x-0'} ${isSidebarCollapsed ? 'md:hidden' : ''}`}>
        <Sidebar
          activeTab={activeTab}
          setActiveTab={navigateToTab}
          currentRole={currentRole}
          currentUser={currentUser}
          activeShopId={authUser.scopedShopId || selectedShopId || (workspaceReady ? taxConfig.activeShopId : '') || ''}
          canBackup={canManageInstallation(authUser)}
          shopProfiles={visibleShopProfiles}
          isShopLocked={Boolean(authUser.scopedShopId)}
          onOpenProfile={()=>openProfileModal()}
          onSwitchShop={handleShopSwitch}
          onLogout={()=>requestNavigation(handleLogout)}
          onClose={closeMenu}
        />
      </div>

          {desktopConnection!=='unknown'&&desktopConnection!=='ready'&&<div role="status" className="fixed inset-x-3 top-3 z-[10000] mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900 shadow-xl">
            <div className="min-w-0 flex-1 basis-64"><strong className="block mb-1">{desktopConnection==='restoring'?'Recovering your shop':desktopConnection==='refresh-failed'?'Billing paused':desktopConnection==='recovery-checking'?'Automatic recovery checks in progress':desktopConnection==='recovery-required'?'Billing paused for review':desktopConnection==='checking'?'Reconnecting to your business data':desktopConnection==='protected'?'Maintenance in progress':'Connection temporarily unavailable'}</strong>
            <span className="ml-2">{desktopConnection==='restoring'?'Loading invoices, stock and balances and verifying the connection.':desktopConnection==='refresh-failed'?'We couldn’t verify the latest shop records. ARS will try again automatically.':desktopConnection==='recovery-checking'?'Keep ARS open. Billing will resume if the checks pass. No form is needed.':desktopConnection==='recovery-required'?'Open Maintenance Center for recovery details. No form is needed.':desktopConnection==='protected'?'Billing is paused until maintenance completes.':desktopConnection==='checking'?'Keep ARS open. We’re checking automatically.':'The system will check the connection again automatically.'} Your workspace remains open. Do not repeat an unconfirmed sale or payment.</span></div>
            {(desktopConnection==='unavailable'||desktopConnection==='refresh-failed')&&
              <button type="button" onClick={()=>recoverShop.current?.()} className="rounded-lg bg-slate-900 px-4 py-2 font-bold text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Recover my shop</button>}
          </div>}
      {/* Primary Inner Main Area Scroll view wrapper */}
      <main inert={isSidebarOpen} ref={workspaceScroll} aria-labelledby="ars-workspace-title" className="flex-1 min-w-0 overflow-y-auto bg-[#f3f6fb]">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur px-3 py-1.5 sm:px-4 lg:px-5">
          <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 basis-44 items-center gap-2">
              <button type="button" aria-label={isSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
                aria-expanded={!isSidebarCollapsed}
                title={isSidebarCollapsed ? 'Show navigation sidebar' : 'Hide navigation sidebar'}
                onClick={() => {
                  setIsSidebarCollapsed((value) => {
                    localStorage.setItem('ars_sidebar_collapsed', String(!value));
                    return !value;
                  });
                }}
                className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-amber-50 hover:border-amber-300 focus-visible:outline-2 focus-visible:outline-amber-400">
                {isSidebarCollapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
              </button>
              <WorkspaceNavigation title={workspaceNames[activeTab]}
                destination={backTab?workspaceNames[backTab]:undefined}
                onBack={()=>{if(backTab)navigateToTab(backTab);}}/>
            </div>
            <button type="button" disabled={!canFind} onClick={()=>openFinder('all')} className="ars-lookup" aria-label="Search shop" aria-keyshortcuts="Control+k Meta+k">
              <ShopSearch size={16}/><span>Search this shop</span><kbd>Ctrl K</kbd>
            </button>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              {['localhost','127.0.0.1'].includes(window.location.hostname)&&(
                <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700" title="Local database readiness; does not authorize a transaction">
                  <span aria-hidden="true" className={'h-2 w-2 rounded-full '+(desktopConnection==='ready'?'bg-emerald-500':desktopConnection==='recovery-required'?'bg-red-500':desktopConnection==='unknown'?'bg-slate-400':'bg-amber-500')}/>
                  <span>{desktopConnection==='ready'?'System ready':desktopConnection==='restoring'?'Loading shop':desktopConnection==='refresh-failed'?'Billing paused':desktopConnection==='recovery-checking'?'Checking recovery':desktopConnection==='recovery-required'?'Recovery needed':desktopConnection==='protected'?'Maintenance':desktopConnection==='checking'?'Reconnecting':desktopConnection==='unknown'?'Checking system':'Service unavailable'}</span>
                </span>
              )}
              {desktopUpdate&&currentRole==='Super Admin'&&<button type="button" onClick={()=>navigateToTab('software-update')} className="rounded-lg bg-blue-50 border border-blue-200 px-2 py-1.5 text-xs font-bold text-blue-900">Update {desktopUpdate} available</button>}
              {activeTab!=='pos'&&activeTab!=='dashboard'&&(['Super Admin', 'Store Manager', 'Cashier'] as Role[]).includes(currentRole) && (
                <button type="button" disabled={!workspaceReady||billingPaused} onClick={()=>navigateToTab('pos')} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-amber-300 transition shadow-sm disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600">
                  <Bolt className="h-4 w-4" /> {billingPaused ? 'Billing paused' : <><span className="hidden sm:inline">Open Billing</span><span className="sm:hidden">Invoice</span></>}
                </button>
              )}
            </div>
          </div>
        </header>
        <div className="p-2 sm:px-3">
        {!workspaceReady ? (
          <div className="flex flex-col items-center justify-center min-h-[18rem] space-y-4">
            {currentRefresh?.error ? <>
              <p role="alert" className="max-w-md text-center text-sm text-slate-700">{currentRefresh.error}</p>
              <button type="button" disabled={billingPaused} onClick={()=>void handleRefreshDb()} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-slate-900">Retry loading records</button>
            </> : <>
              <div className="h-9 w-9 border-4 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
              <p role="status" className="text-xs text-slate-500">Loading verified shop records...</p>
            </>}
          </div>
        ) : (
          <div className="max-w-[1800px] mx-auto">
            {currentRefresh?.pending && <p role="status" className="mb-2 text-xs text-slate-500">Refreshing records — your workspace stays open.</p>}
            {currentRefresh?.error && <div role="alert" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-slate-800"><span>{currentRefresh.error}</span><button type="button" disabled={billingPaused} onClick={()=>void handleRefreshDb()} className="font-semibold underline">Retry refresh</button></div>}
            <div className="contents" inert={billingPaused} aria-busy={billingPaused}>
            <WorkRecovery key={JSON.stringify([authUser.email,currentRole,recoveryShop])} shop={recoveryShop} token={sessionToken} billingPaused={billingPaused}
              navigation={{tab:activeTab,allowed,enabled:sessionToken!==recoverySession&&!registrationGuide,
                select:tab=>{if(allowed.includes(tab as AppTab))setActiveTab(tab as AppTab);}}}
              drive={currentRole==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!authUser.allowedShopIds?.length&&activeTab!=='backup-recovery'&&sessionToken&&<DriveSummary token={sessionToken} open={()=>navigateToTab('backup-recovery')}/>}>
            <WorkflowContext.Provider key={trailScope} value={{allowed,tab:activeTab,filters,openStock,open:openTask,request:taskRequest?.scope===trailScope?taskRequest:undefined}}>
            <FinderContext.Provider value={canFind?openFinder:null}>
            <Suspense
              fallback={
                <div className="flex min-h-[24rem] flex-col items-center justify-center space-y-4 rounded-3xl border border-slate-200 bg-white/70">
                  <div className="h-9 w-9 border-4 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
                  <p className="text-xs font-mono uppercase tracking-widest text-slate-400">Loading workspace...</p>
                </div>
              }
            >
              {activeTab === 'dashboard' && (
                <DashboardView key={trailScope} authToken={sessionToken}
                  shop={recoveryShop} orders={purchaseOrders} owner={authUser.email} role={currentRole}
                  customerCreditPayments={customerCreditPayments}
                  products={products}
                  transactions={transactions}
                  customers={customers}
                  suppliers={suppliers}
                  employees={employees}
                  activityLogs={activityLogs}
                  taxConfig={taxConfig}
                  allowedTabs={permittedTabs(currentRole,authUser)}
                  onNavigateToTab={(tab) => {if(permittedTabs(currentRole,authUser).includes(tab as AppTab))navigateToTab(tab as AppTab);}}
                />
              )}

              {activeTab === 'pos' && (
                <POSView
                  onSetPrice={!billingPaused&&allowed.includes('products')&&['Super Admin','Store Manager'].includes(currentRole)
                    ?(id,mode)=>requestNavigation(()=>{
                      const shop=taxConfig.activeShopId;
                      if(!shop||!products.some(p=>p.shopId===shop&&p.id===id))return;
                      setPriceTarget({id,mode,scope:hydrationScope,shop});setActiveTab('products');
                    }):undefined}
                  requestedBuyer={invoiceBuyer?.scope===hydrationScope?invoiceBuyer.id:undefined}
                  billingPaused={billingPaused}
                  pauseGeneration={pauseGeneration}
                  key={`${authUser.email}:${taxConfig.activeShopId || selectedShopId}`}
                  draftOwner={authUser.email}
                  products={products}
                  customers={customers}
                  employees={employees}
                  cashierName={currentUser}
                  currentRole={currentRole}
                  taxConfig={taxConfig}
                  onRefreshDb={handleRefreshDb}
                  authToken={sessionToken}
                />
              )}

              {activeTab === 'products' && (
                <ProductManagementView
                  priceTarget={priceTarget?.scope===hydrationScope&&priceTarget.shop===taxConfig.activeShopId?priceTarget:undefined}
                  products={products}
                  currentRole={currentRole}
                  taxConfig={taxConfig}
                  authToken={sessionToken}
                  onAddProduct={handleAddProduct}
                  onEditProduct={handleEditProduct}
                  onDeleteProduct={handleDeleteProduct}
                  canManageCategories={currentRole==='Super Admin'&&!authUser?.scopedShopId&&!authUser?.fixedShopId&&!(authUser?.allowedShopIds||[]).length}
                  onAddCategory={handleAddProductCategory}
                />
              )}

              {activeTab === 'inventory' && (
                <InventoryView
                  recordStock={allowed.includes('register')?(productId,kind)=>requestNavigation(()=>{
                    if(!products.some(item=>item.shopId===recoveryShop&&item.id===productId&&item.status!=='Inactive'))return;
                    setStockJob({scope:trailScope,productId,kind});setActiveTab('register');
                  }):undefined}
                  focusProduct={jump?.scope===trailScope&&jump.tab==='inventory'?jump:undefined}
                  taxConfig={taxConfig}
                  products={products}
                  stockLogs={stockLogs}
                  currentRole={currentRole}
                  currentUser={currentUser}
                  onEditProduct={handleEditProduct}
                />
              )}

              {activeTab === 'purchases' && (
                <SupplierPurchaseView key={JSON.stringify([authUser.email,currentRole,authUser.scopedShopId,selectedShopId,taxConfig.activeShopId])}
                  financialAuthToken={sessionToken}
                  financialShopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'}
                  financialOwner={authUser.email}
                  suppliers={suppliers}
                  purchaseOrders={purchaseOrders}
                  supplierPayments={supplierPayments}
                  products={products}
                  currentRole={currentRole}
                  currentUser={currentUser}
                  taxConfig={taxConfig}
                  onAddSupplier={handleAddSupplier}
                  onUpdateSupplier={handleUpdateSupplier}
                  onCreatePO={handleCreatePO}
                  onReceivePO={handleReceivePO}
                  onAddSupplierPayment={handleAddSupplierPayment}
                  onRefreshDb={handleRefreshDb}
                />
              )}

              {activeTab === 'imports' && ['Super Admin', 'Store Manager'].includes(currentRole) && (
                <ImportCostPlanner orders={purchaseOrders} authToken={sessionToken} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} />
              )}

              {(activeTab === 'shipments' || activeTab === 'warehouse-receiving') &&
                ['Super Admin','Store Manager','Inventory Staff'].includes(currentRole) && (
                  <ImportShipmentView key={activeTab}
                  taxConfig={taxConfig}
                    mode={activeTab === 'shipments' ? 'shipments' : 'receiving'}
                    authToken={sessionToken}
                    shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'}
                    currentRole={currentRole}
                    purchaseOrders={purchaseOrders}
                    onRefreshDb={handleRefreshDb}
                  />
              )}

              {activeTab === 'partners' && currentRole === 'Super Admin' && (
                <PartnerCapitalView taxConfig={taxConfig} authToken={sessionToken} owner={authUser.email}
                  shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} />
              )}

              {activeTab === 'my-collections' && currentRole === 'Cashier' && <MyCollectionsView owner={authUser.email} authToken={sessionToken} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} onOpenCustomers={()=>navigateToTab('customers')} />}
              {activeTab === 'payroll' && currentRole === 'Super Admin' && <PayrollPreparationPanel authToken={sessionToken} owner={authUser.email} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} employees={employees}/>}
              {activeTab==='register' && ['Super Admin','Store Manager'].includes(currentRole) && <ShopRegister stockJob={stockJob?.scope===trailScope?stockJob:undefined} key={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} authToken={sessionToken} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} settings={taxConfig} products={products} transactions={transactions} onRefresh={handleRefreshDb} navigate={navigateToTab}/>}
              {activeTab==='outstandings' && ['Super Admin','Store Manager'].includes(currentRole) && <OutstandingsView key={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} authToken={sessionToken} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} settings={taxConfig} role={currentRole} customers={customers} owner={authUser.email} transactions={transactions} purchaseOrders={purchaseOrders} payments={customerCreditPayments} onRefresh={handleRefreshDb} onCollect={collectFromList}/>}
              {activeTab==='customer-outstandings' && ['Super Admin','Store Manager'].includes(currentRole) && <CustomerBalances key={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} authToken={sessionToken} shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'} settings={taxConfig} role={currentRole} customers={customers} transactions={transactions} payments={customerCreditPayments} onRefresh={handleRefreshDb} onCollect={collectFromList}/>}
              {(activeTab === 'customers' || activeTab === 'staff') && (
                <CustomerEmployeeView
                  onInvoiceFor={activeTab==='customers'&&!billingPaused&&allowed.includes('pos')?id=>requestNavigation(()=>{setInvoiceBuyer({id,scope:hydrationScope});setActiveTab('pos');}):undefined}
                  taxConfig={taxConfig}
                  key={JSON.stringify([activeTab,authUser.email,currentRole,authUser.scopedShopId,selectedShopId,taxConfig.activeShopId])}
                  focusCustomer={jump?.scope===trailScope&&jump.tab==='customers'?jump:undefined}
                  initialCollection={activeTab==='customers'&&outstandingCollection?.scope===trailScope?outstandingCollection:undefined}
                  onCollectionFinished={outstandingCollection?.scope===trailScope?()=>{
                    setOutstandingCollection(undefined);
                    setReturnRequest({source:outstandingCollection.source,scope:trailScope});
                  }:undefined}
                  viewMode={activeTab === 'customers' ? 'customers' : 'employees'}
                  customers={customers}
                  employees={employees}
                  customerCreditPayments={customerCreditPayments}
                  transactions={transactions}
                  currentRole={currentRole}
                  onAddCustomer={handleAddCustomer}
                  onUpdateCustomer={handleUpdateCustomer}
                  onAddEmployee={handleAddEmployee}
                  onUpdateStaffContact={handleUpdateStaffContact}
                  onSetCreditLimit={handleSetCreditLimit}
                  paymentDraftOwner={authUser.email} paymentActorName={authUser.name}
                  collectionAuthToken={sessionToken}
                  collectionShopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'}
                  onAddCreditPayment={handleAddCreditPayment}
                  onFetchPaymentReceipt={fetchPaymentReceipt}
                  onRefreshAfterRefund={handleRefreshDb}
                />
              )}

              {activeTab === 'reports' && (
                <ReportsView financial={allowed.includes('accounting')}
                  customerCreditPayments={customerCreditPayments}
                  taxConfig={taxConfig}
                  transactions={transactions}
                  products={products}
                  manualExpenses={manualExpenses}
                  authToken={sessionToken}
                />
              )}

              {activeTab === 'quotations' && (
                <QuotationView
                  initialDraft={estimateDraft}
                  onDraftOpened={() => setEstimateDraft(null)}
                  products={products}
                  customers={customers}
                  employees={employees}
                  quotations={quotations}
                  taxConfig={taxConfig}
                  cashierName={currentUser}
                  canSelectPriceTier={['Super Admin','Store Manager'].includes(currentRole)}
                  authToken={sessionToken}
                  onRefreshDb={handleRefreshDb}
                />
              )}

              {activeTab === 'shifts' && (
                <CashDrawerView
                  taxConfig={taxConfig}
                  cashShifts={cashShifts}
                  transactions={transactions}
                  authToken={sessionToken}
                  onRefreshDb={handleRefreshDb}
                />
              )}

              {(activeTab === 'accounting' || activeTab === 'company-profile') && (
                <AccountingSettingsView
                  canManageGlobalSettings={currentRole==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!(authUser.allowedShopIds||[]).length}
                  financialOwner={authUser.email}
                  financialCustomers={customers}
                  onFinancialRefresh={handleRefreshDb}
                  financialShopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || 'shop-main'}
                  key={activeTab}
                  onSwitchView={view=>navigateToTab(view==='settings'?'company-profile':'accounting')}
                  initialView={activeTab === 'company-profile' ? 'settings' : 'accounting'}
                  transactions={transactions}
                  purchaseOrders={purchaseOrders}
                  currentRole={currentRole}
                  taxConfig={taxConfig}
                  manualExpenses={manualExpenses}
                  authToken={sessionToken}
                  onUpdateTaxConfig={handleUpdateSettings}
                  onAddManualExpense={handleAddManualExpense}
                />
              )}

              {activeTab === 'software-update' && currentRole === 'Super Admin' && <SoftwareUpdateView authToken={sessionToken}/>}
              {activeTab === 'backup-recovery' && canManageInstallation(authUser) && (
                <BackupRecoveryView authToken={sessionToken} startRecovery={!!sessionToken&&recoverySession===sessionToken} onStarted={()=>setRecoverySession('')} />
              )}

              {activeTab === 'calculators' && (
                <CalculatorsView
                  canSelectPriceTier={['Super Admin','Store Manager'].includes(currentRole)}
                  onQuote={['Super Admin', 'Store Manager', 'Cashier'].includes(currentRole) ? draft => {
                    requestNavigation(()=>{setEstimateDraft(draft);setActiveTab('quotations');});
                  } : undefined}
                  products={products.filter(p=>p.shopId===taxConfig.activeShopId)}
                  taxConfig={taxConfig}
                />
              )}

              {activeTab === 'db-admin' && (
                <DBAdminView key={JSON.stringify([authUser.email,selectedShopId,authUser.scopedShopId,taxConfig.activeShopId])} draftOwner={authUser.email}
                  shopId={authUser.scopedShopId || selectedShopId || taxConfig.activeShopId || ''}
                  shopName={arsDisplayName(taxConfig.shopProfiles?.find(shop => shop.id === (authUser.scopedShopId || selectedShopId || taxConfig.activeShopId))?.name || taxConfig.storeName)}
                  onSamplesAdded={handleRefreshDb}
                  authToken={sessionToken}
                />
              )}
            </Suspense>
            </FinderContext.Provider>
            </WorkflowContext.Provider>
            </WorkRecovery>
            </div>
          </div>
        )}
        </div>
      </main>

      {registrationGuide && authUser?.role==='Super Admin' && !authUser.scopedShopId && !authUser.fixedShopId && !(authUser.allowedShopIds||[]).length && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
          <section key={sessionToken} role="dialog" aria-modal="true" aria-label="Complete business account setup" className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl">
            <header className="shrink-0 border-b border-slate-300 bg-slate-50 px-5 py-4"><p className="text-xs font-bold uppercase tracking-wide text-amber-800">{productName} · Account setup</p><h3 className="mt-1 text-xl font-semibold text-slate-900">Complete your business account</h3></header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-3">
            <p className="mt-2 text-sm text-slate-700">Verify the registered email to receive business notifications and invoice emails. Then connect Google Drive for encrypted backups. You can finish later without interrupting offline billing.</p>
            <BusinessEmailPanel authToken={sessionToken} initiallyOpen registrationVerification={registrationVerification} onConfigureTransport={()=>{setRegistrationGuide(false);setRegistrationVerification(null);openProfileModal('email');}}/>
            </div>
            <div className="shrink-0 flex flex-wrap justify-end gap-2 border-t border-slate-300 p-4">
              <button type="button" className="rounded border border-slate-500 px-3 py-2 text-sm text-slate-800" onClick={()=>{setRegistrationGuide(false);setRegistrationVerification(null);}}>Finish later</button>
              <button type="button" className="rounded bg-amber-400 px-3 py-2 text-sm font-semibold text-slate-900" onClick={()=>{setRegistrationGuide(false);setRegistrationVerification(null);requestAnimationFrame(()=>navigateToTab('backup-recovery'));}}>Open backup setup</button>
            </div>
          </section>
        </div>
      )}
      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-2 sm:p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="account-settings-title" className="flex max-h-[calc(100dvh-1rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white text-slate-900 shadow-2xl sm:max-h-[calc(100dvh-2rem)]">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-300 bg-slate-50 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest text-amber-800">{productName} · Account</p>
                <h3 id="account-settings-title" className="text-lg font-bold">My account</h3>
                <p className="truncate text-xs text-slate-700">{authUser?.name} · {authUser?.role==='Cashier'?'Sales Representative':authUser?.role}</p>
              </div>
              <button type="button" disabled={ownerKeyBusy||smtpConfigBusy||isSavingProfile||profileEmailBusy||!!ownerKeyValue} onClick={()=>navigateProfile('close')} className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50">Close</button>
            </header>
            <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
              <nav aria-label="Account settings sections" className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-300 bg-slate-50 p-3 sm:w-56 sm:flex-col sm:overflow-x-hidden sm:border-b-0 sm:border-r">
                {([{id:'profile',name:'Personal profile',detail:'Display name and account details'},{id:'email',name:'Business email',detail:'Registered address and verification'},{id:'notifications',name:'Notifications',detail:'Automatic delivery status'},{id:'recovery',name:'Security',detail:'Password and offline recovery key'},{id:'cloud',name:'Cloud backup',detail:'Encrypted backup status'}] as const) .filter(item=>item.id==='profile'||item.id==='recovery'||(authUser?.role==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!(authUser.allowedShopIds||[]).length)).map(item=><button key={item.id} type="button" aria-current={profileSection===item.id?'page':undefined} disabled={ownerKeyBusy||smtpConfigBusy||isSavingProfile||profileEmailBusy||!!ownerKeyValue} onClick={()=>{if(profileSection!==item.id)navigateProfile(item.id);}} className={'min-w-max rounded-xl border px-3 py-3 text-left text-sm font-semibold transition sm:min-w-0 '+(profileSection===item.id?'border-amber-400/50 bg-amber-400/10 text-amber-800':'border-transparent text-slate-800 hover:bg-slate-100')}><span className="block">{item.name}</span><span className="mt-1 hidden text-xs font-normal text-slate-600 sm:block">{item.detail}</span></button>)}
              </nav>
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
                {profileDiscardTarget&&<div role="alert" className="mb-3 rounded-xl border border-amber-500/50 bg-amber-50 p-3 text-sm"><p>There are unsaved account changes. Keep editing or discard them before leaving this section.</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={()=>setProfileDiscardTarget(null)} className="rounded-lg border border-slate-500 px-3 py-2">Keep editing</button><button type="button" onClick={()=>navigateProfile(profileDiscardTarget,true)} className="rounded-lg bg-amber-400 px-3 py-2 font-semibold text-slate-900">Discard changes</button></div></div>}
                {(profileSection==='profile'||profileSection==='recovery') && <form className="space-y-4" onSubmit={handleProfileSave}>
                  {profileSection==='profile'?<>
                  <div><h4 className="text-base font-bold">Personal profile</h4><p className="mt-1 text-sm text-slate-600">Update your display name. Use Security to change your password.</p><p className="mt-3 break-all text-sm text-slate-700">{authUser?.email}</p></div>
              <div className="space-y-1">
                <label className="text-xs text-slate-700">Display Name</label>
                <input
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none"
                  required
                />
              </div>

                  </>:<>
              <div><h4 className="text-base font-bold">Change password</h4><p className="mt-1 text-sm text-slate-600">Confirm your current password before choosing a new one.</p></div>
              <div className="space-y-1">
                <label className="text-xs text-slate-700">Current Password</label>
                  <div className="relative">
                    <input
                      type={showProfileCurrentPassword ? 'text' : 'password'}
                      value={profileCurrentPassword}
                      onChange={(event) => setProfileCurrentPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                      placeholder="Enter current password" autoComplete="current-password" required
                    />
                    <button
                      type="button"
                      onClick={() => setShowProfileCurrentPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showProfileCurrentPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-slate-700">New Password</label>
                  <div className="relative">
                    <input
                      type={showProfileNewPassword ? 'text' : 'password'}
                      value={profileNewPassword}
                      onChange={(event) => setProfileNewPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                      placeholder="Minimum 12 characters" autoComplete="new-password" minLength={12} required
                    />
                    <button
                      type="button"
                      onClick={() => setShowProfileNewPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showProfileNewPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-slate-700">Confirm New Password</label>
                  <div className="relative">
                    <input
                      type={showProfileConfirmPassword ? 'text' : 'password'}
                      value={profileConfirmPassword} autoComplete="new-password" required
                      onChange={(event) => setProfileConfirmPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none pr-20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowProfileConfirmPassword((current) => !current)}
                      className="absolute inset-y-0 right-2 my-auto h-7 rounded-md border border-slate-300 bg-slate-100 px-2 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                    >
                      {showProfileConfirmPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
              </div>


                  </>}
                  <button type="submit" disabled={isSavingProfile||smtpConfigBusy||ownerKeyBusy||ownerKeyPanel} className="rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-900 hover:bg-amber-300 disabled:opacity-50">{isSavingProfile?'Saving…':profileSection==='recovery'?'Change password':'Save profile'}</button>
                </form>}
                {authUser?.role==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!(authUser.allowedShopIds||[]).length && profileSection==='email' && <div className="space-y-4">
                  <div><h4 className="text-base font-bold">Business email</h4><p className="mt-1 text-sm text-slate-600">Use your registered address for business notifications. Secure address changes are not available in this release.</p></div>
                  <div key={emailPanelRevision}><BusinessEmailPanel authToken={sessionToken} initiallyOpen onStatusChange={setProfileEmailStatus} onBusyChange={setProfileEmailBusy}/></div>
              {profileEmailStatus && !profileEmailStatus.managedSignup && !profileEmailStatus.managedStaging && !profileEmailStatus.managedActivated && <details className="border-t border-slate-300 pt-3">
                <summary className="cursor-pointer text-xs font-semibold text-slate-700">Advanced · Administrator settings</summary>
                <button type="button" disabled={profileEmailBusy||smtpConfigBusy} onClick={openRecoveryPanel} className="text-sm font-semibold text-amber-800">Manage manual SMTP connection</button>
                {recoveryPanel && <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3">
                  <p className="text-xs text-slate-700">Brevo SMTP · STARTTLS · Port 587</p>
                  {recoveryConfigured && !recoveryRotate ? <div className="space-y-2">
                    <p className="text-xs text-emerald-800">Email connection configured. Password recovery and business notifications share this protected connection.</p>
                    {recoveryLocalConfigured&&<p className="text-xs text-slate-700">{configuredBusinessSender?'Separate business sender: '+configuredBusinessSender:'Shared system and business sender'}</p>}
                    {recoveryLocalConfigured ? <button type="button" disabled={smtpConfigBusy} onClick={()=>{setRecoveryRotate(true);setSmtpConfigMessage('');setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:configuredBusinessSender,currentPassword:''});}} className="rounded-lg border border-slate-500 px-3 py-2 text-xs font-semibold text-slate-900">Manage sender identities / replace SMTP credentials</button> : <p className="text-xs text-slate-700">Email recovery is managed by your system administrator.</p>}
                  </div> : <>
                    {recoveryRotate && <p className="text-xs text-amber-800">Your previous settings remain active until the replacement passes the email test. Existing recovery codes will no longer work after replacement.</p>}
                    {([{key:'username',label:'SMTP username',type:'text'},{key:'smtpKey',label:'SMTP key',type:'password'},{key:'sender',label:'RS Nextward system sender email',type:'email'},{key:'businessSender',label:'Business sender email (optional)',type:'email'},{key:'currentPassword',label:'Current administrator password',type:'password'}] as const).map(field => <label key={field.key} className="block text-xs text-slate-700">{field.label}<input type={field.type} autoComplete="off" value={recoveryForm[field.key]} onChange={e=>setRecoveryForm(v=>({...v,[field.key]:e.target.value}))} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-slate-900" /></label>)}
                    <button type="button" disabled={smtpConfigBusy || recoveryRequiredMissing()} onClick={saveRecoveryConfig} className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-900 disabled:opacity-50">{smtpConfigBusy?'Testing connection…':recoveryRotate?'Test email and replace credentials':'Test email and enable recovery'}</button>
                    {recoveryRotate && <button type="button" disabled={smtpConfigBusy} onClick={()=>{setRecoveryRotate(false);setSmtpConfigMessage('');setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});}} className="block text-xs text-slate-700">Cancel replacement</button>}
                  </>}
                  <p className="text-xs text-slate-700">Use two Brevo-verified senders to separate security and business messages. Leaving the business sender empty uses the system sender for both. Both addresses are tested before saving. Direct customer automation remains separately gated.</p>
                  {smtpConfigMessage && <p role="status" className="text-xs text-slate-800">{smtpConfigMessage}</p>}
                  <button type="button" disabled={smtpConfigBusy} onClick={()=>{setRecoveryPanel(false);setRecoveryForm({username:'',smtpKey:'',sender:'',businessSender:'',currentPassword:''});}} className="block text-xs text-slate-700">Close recovery settings</button>
                </div>}
              </details>}

                </div>}
                {authUser?.role==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!(authUser.allowedShopIds||[]).length && (profileSection==='notifications'||profileSection==='cloud')&&<div className="space-y-3"><h4 className="text-base font-bold">{profileSection==='notifications'?'Notifications':'Cloud backup'}</h4><React.Fragment key={profileSection}><AccountServiceStatus kind={profileSection} status={profileEmailStatus} onOpenEmail={()=>navigateProfile('email')}/></React.Fragment></div>}
                {authUser?.role==='Super Admin'&&!authUser.scopedShopId&&!authUser.fixedShopId&&!(authUser.allowedShopIds||[]).length && profileSection==='recovery' && <div className="space-y-4">
                  <div><h4 className="text-base font-bold">Account recovery</h4><p className="mt-1 text-sm text-slate-600">Prepare a private offline recovery key. Keep it separate from your computer.</p></div>
              {authUser?.role==='Super Admin' && !authUser.scopedShopId && !authUser.fixedShopId && !(authUser.allowedShopIds||[]).length && <div className="border-t border-slate-300 pt-3">
                <button type="button" disabled={ownerKeyBusy} onClick={openOwnerKeyPanel} className="text-sm font-semibold text-amber-800">Offline owner recovery key</button>
                {ownerKeyPanel && <div className="mt-2 space-y-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-800">
                  <p>{ownerKeyActive?'A recovery key is active.':'No active recovery key. Generate one before you need it.'}</p>
                  {ownerKeyValue ? <><p className="font-semibold text-amber-800">Save this key in a secure offline location. It will not be displayed again.</p><output className="block select-all break-all rounded-lg border border-slate-300 bg-white p-3 font-mono text-sm">{ownerKeyValue}</output><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(ownerKeyValue);setOwnerKeyMessage('Copied. Save securely and clear your clipboard afterward.');}catch{setOwnerKeyMessage('Copy unavailable. Select the key manually.');}}} className="rounded-lg border border-slate-500 px-3 py-2">Copy recovery key</button><button type="button" onClick={clearOwnerKey} className="block rounded-lg bg-amber-400 px-3 py-2 font-bold text-slate-900">I saved my key — close</button></>:<>
                  <label className="block">Current administrator password<input type="password" autoComplete="current-password" value={ownerKeyPassword} onChange={e=>setOwnerKeyPassword(e.target.value)} disabled={ownerKeyBusy} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2" /></label>
                  <label className="flex items-start gap-2"><input type="checkbox" checked={ownerKeyConfirmed} onChange={e=>setOwnerKeyConfirmed(e.target.checked)} disabled={ownerKeyBusy}/><span>I will save the new key securely. Generating it invalidates any previous recovery key.</span></label>
                  <button type="button" disabled={ownerKeyBusy||!ownerKeyPassword||!ownerKeyConfirmed} onClick={issueOwnerKey} className="rounded-lg bg-amber-400 px-3 py-2 font-bold text-slate-900 disabled:opacity-50">{ownerKeyBusy?'Generating…':ownerKeyActive?'Replace recovery key':'Generate recovery key'}</button>
                  <button type="button" disabled={ownerKeyBusy} onClick={clearOwnerKey} className="block">Cancel</button></>}
                  {ownerKeyMessage && <p role="status">{ownerKeyMessage}</p>}
                </div>}
              </div>}

                </div>}
                {profileError && <p role="alert" className="mt-4 rounded-xl border border-rose-500/40 bg-rose-50 p-3 text-sm text-rose-800">{profileError}</p>}
                {profileSuccess && <p role="status" className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-50 p-3 text-sm text-emerald-800">{profileSuccess}</p>}
              </div>
            </div>
            <footer className="shrink-0 border-t border-slate-300 px-4 py-3 text-xs text-slate-600 sm:px-6">Your local billing remains available while email or cloud services are offline. · RS Nextward</footer>
          </section>
        </div>
      )}


    </div>
  );
}
