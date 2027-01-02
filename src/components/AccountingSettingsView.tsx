import {useTask,useListState,WorkflowContext} from './WorkflowLinks';
import {useResumeSection} from './WorkspaceResume';
import {PhoneFields} from './BusinessContacts';
import {businessPhones,businessEmail} from '../utils/billContacts';
import {useWorkCopy} from './WorkRecovery';
import { EditorDialogFrame } from './EditorDialogFrame';
import {AccountingReportHeader} from './AccountingReportLayout';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import {desktopCloseBridge,sameEditableDraft} from '../utils/desktopCloseBridge.mjs';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { createPortal } from 'react-dom';
import {activeFinanceNavigation} from '../utils/financeNavigation';
import LedgerReportsPanel from './LedgerReportsPanel';
import ReceivableAgingPanel from './ReceivableAgingPanel';
import SupplierPayablePanel from './SupplierPayablePanel';
import ChartOfAccountsPanel from './ChartOfAccountsPanel';
import OpeningBalancePanel from './OpeningBalancePanel';
import LedgerMappingPanel from './LedgerMappingPanel';
import PositionRegisterPanel from './PositionRegisterPanel';
import FinancialPositionPanel from './FinancialPositionPanel';
import ImportExpenseReviewPanel from './ImportExpenseReviewPanel';
import InventoryValuationPanel from './InventoryValuationPanel';
import HistoricalCostReviewPanel from './HistoricalCostReviewPanel';
import FinancialProfitPanel from './FinancialProfitPanel';
import FinancialCashFlowPanel from './FinancialCashFlowPanel';
import DisbursementVoucherActions from './DisbursementVoucherActions';
import CashHandoversPanel from './CashHandoversPanel';
import RepresentativeLoginsPanel from './RepresentativeLoginsPanel';
import RepresentativeAccountsPanel from './RepresentativeAccountsPanel';
import { arsDisplayName } from '../utils/arsPrintLogo';
import { reportDay } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import React, { useEffect, useState, useRef } from 'react';
import { notify } from '../utils/notifications';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Plus,
  Sliders,
  Settings,
  X,
  CreditCard,
  Building,
  CheckCircle,
  Percent,
  Receipt,
  FileSpreadsheet,
  LayoutDashboard, Wallet, Users, BookOpen, Boxes, ChartNoAxesCombined, ChevronRight,
} from 'lucide-react';
import { SalesTransaction, PurchaseOrder, Role, ManualExpense, StoreSettings } from '../types';
import BusinessLogoEditor from './BusinessLogoEditor';
import {prepareBusinessLogo} from '../utils/businessLogo';
import { sanitizeImageSrc } from '../utils/sanitizeImageSrc';
import SupportHealthPanel from './SupportHealthPanel';
import FinancialAccountsPanel from './FinancialAccountsPanel';
import ChequeManagementPanel from './ChequeManagementPanel';
import SupplierChequePanel from './SupplierChequePanel';
import FinancialReconciliationPanel from './FinancialReconciliationPanel';
import FinancialStatementPanel from './FinancialStatementPanel';
import type { Customer } from '../types';

type ExpenseRequest=Omit<ManualExpense,'id'|'date'> & {sourceAccountId?:string;requestId?:string;paymentMethod?:string};
type ExpenseAccount={id:string;name:string;kind:string;active:boolean;balance:number};
interface AccountingSettingsViewProps {
  onSwitchView?:(view:'accounting'|'settings')=>void;
  initialView?: 'accounting' | 'settings';
  transactions: SalesTransaction[];
  purchaseOrders: PurchaseOrder[];
  currentRole: Role;
  canManageGlobalSettings?: boolean;
  taxConfig: StoreSettings;
  manualExpenses: ManualExpense[];
  authToken: string;
  financialOwner?: string;
  financialCustomers?: Customer[];
  onFinancialRefresh?: () => Promise<void>;
  financialShopId?: string;
  onUpdateTaxConfig: (config: StoreSettings) => Promise<void>;
  onAddManualExpense: (expense: ExpenseRequest) => Promise<void>;
}

export default function AccountingSettingsView({
  initialView = 'accounting',onSwitchView,
  transactions,
  purchaseOrders,
  currentRole,
  canManageGlobalSettings=false,
  taxConfig,
  manualExpenses,
  authToken,
  financialOwner,
  financialCustomers = [],
  onFinancialRefresh,
  financialShopId,
  onUpdateTaxConfig,
  onAddManualExpense,
}: AccountingSettingsViewProps) {
  const defaultInvoiceCompanyMeta = {
    companyLegalName: '',
    companyTagline: 'Imports & Wholesale Distribution',
    businessRegistrationNo: '',
    vatRegistrationNo: '',
    tinNo: '',
    supportPhone: '',
    supportEmail: '',
    websiteUrl: '',
    socialLinks: '',
  };

  const currencySymbol = 'Rs. ';
  const [costCorrectionRevision,setCostCorrectionRevision]=useState(0);
  const [activeTab, setActiveTab] = useState<'accounting' | 'settings'>(initialView);
  const [requestedFinanceWorkspace,setFinanceWorkspace] = useListState<string>('AccountingSettingsView/requestedFinanceWorkspace','overview');
  const {available:financeGroups,group:financeGroup,item:financeItem}=activeFinanceNavigation(currentRole,Boolean(financialOwner),requestedFinanceWorkspace);
  const financeWorkspace=financeItem.id;
  const links=React.useContext(WorkflowContext);
  const request=useTask();
  React.useEffect(()=>{
    if(request&&financeGroups.some(group=>group.items.some(item=>item.id===request.task)))setFinanceWorkspace(request.task);
  },[request]);
  const financeIcons={overview:LayoutDashboard,money:Wallet,credit:Receipt,team:Users,ledger:BookOpen,costs:Boxes,reports:ChartNoAxesCombined};
  const [settingsWorkspace,setSettingsWorkspace]=useListState<'profile'|'legal'|'support'>('AccountingSettingsView/settingsWorkspace','profile');

  // Expense Logger form states
  useResumeSection(financeWorkspace,financeGroups.flatMap(group=>group.items.map(item=>item.id)),setFinanceWorkspace);
  const [isExpOpen, setIsExpOpen] = useState(false);
  const [expDesc, setExpDesc] = useState('');
  const [expAmt, setExpAmt] = useState(0);
  const [expCat, setExpCat] = useState('Utilities');
  const expenseCategories = ['Utilities','Maintenance','Rent','Wages','Transport & distribution','Vehicle fuel','Freight','Customs & clearance','Warehouse handling','Packaging','Office supplies','Marketing','Bank charges','Professional fees','Other'];
  const [expenseAccounts,setExpenseAccounts]=useState<ExpenseAccount[]>([]);
  const [expenseSource,setExpenseSource]=useState('');
  const [expenseMethod,setExpenseMethod]=useState('Cash');
  const [expenseLoading,setExpenseLoading]=useState(false);
  const [expenseBusy,setExpenseBusy]=useState(false);
  const [expenseError,setExpenseError]=useState('');
  const [expensePending,setExpensePending]=useState<ExpenseRequest|null>(null);
  const [expenseReady,setExpenseReady]=useState(false);
  const expenseLock=useRef(false);
  useWorkspaceBlocker(()=>expenseLock.current||expenseBusy);
  const expenseDiscard=useConfirmationDialog();
  const expenseShop=financialShopId||taxConfig.activeShopId||'';
  const expenseKey='ars:pending-expense:'+JSON.stringify([financialOwner||'',expenseShop]);
  const matchingExpenseAccounts=expenseAccounts.filter(a=>a.active&&a.kind===(expenseMethod==='Cash'?'Office Cash':'Bank'));
  const chosenExpenseAccount=matchingExpenseAccounts.find(a=>a.id===expenseSource);
  useEffect(()=>{
    expenseDiscard.settle(false);
    setExpenseReady(false);setExpensePending(null);setIsExpOpen(false);setExpenseError('');
    setExpDesc('');setExpAmt(0);setExpCat('Utilities');setExpenseMethod('Cash');setExpenseSource('');
    if(!financialOwner||!expenseShop)return;
    try{setExpensePending(JSON.parse(localStorage.getItem(expenseKey)||'null'));setExpenseReady(true);}catch{setExpenseError('Cannot read saved expense. Check browser storage.');}
  },[expenseKey,financialOwner,expenseShop,authToken,currentRole]);
  useEffect(()=>{
    setExpenseAccounts([]);setExpenseSource('');
    setExpenseLoading(false);
    if(!isExpOpen||!expenseShop)return;
    const controller=new AbortController();setExpenseLoading(true);setExpenseError('');
    fetch('/api/financial-accounts',{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':expenseShop},cache:'no-store',signal:controller.signal})
      .then(async r=>{const data=await r.json();if(!r.ok||!Array.isArray(data))throw Error(data.error||'Unable to load financial accounts.');return data;})
      .then(data=>{if(!controller.signal.aborted)setExpenseAccounts(data);})
      .catch(e=>{if(!controller.signal.aborted)setExpenseError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setExpenseLoading(false);});
    return ()=>controller.abort();
  },[isExpOpen,expenseShop,authToken]);

  const toDefaultShopProfiles = (config: StoreSettings) => {
    if (Array.isArray(config.shopProfiles) && config.shopProfiles.length > 0) {
      return config.shopProfiles.map((shop) => ({
        ...shop,
        address: shop.address || '',
        phone: shop.phone || '',
        printFormat: shop.printFormat === 'thermal' ? 'thermal' : 'a4',
      }));
    }
    return [
      {
        id: 'shop-main',
        name: config.storeName || 'ARS Distributor',
        logoUrl: config.logoUrl || '',
        address: config.address || '',
        phone: config.phone || '',
        taxRate: config.taxRate ?? 0,
        invoicePrefix: config.invoicePrefix || 'SL-INV',
        printFormat: 'a4',
        invoiceCompanyMeta: {
          ...defaultInvoiceCompanyMeta,
        },
      },
    ];
  };

  // Settings forms
  const [storeName, setStoreName] = useState(taxConfig.storeName);
  const [taxRate, setTaxRate] = useState(taxConfig.taxRate);
  const [currency, setCurrency] = useState(taxConfig.currency);
  const [invoicePrefix, setInvoicePrefix] = useState(taxConfig.invoicePrefix);
  const [logoUrl, setLogoUrl] = useState(taxConfig.logoUrl || '');
  const [shopAddress, setShopAddress] = useState(toDefaultShopProfiles(taxConfig)[0].address || '');
  const [shopPhone, setShopPhone] = useState(toDefaultShopProfiles(taxConfig)[0].phone || '');
  const [printFormat, setPrintFormat] = useState<'a4' | 'thermal'>('a4');
  const [shopProfiles, setShopProfiles] = useState(toDefaultShopProfiles(taxConfig));
  const [activeShopId, setActiveShopId] = useState(taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id);
  const [companyLegalName, setCompanyLegalName] = useState(defaultInvoiceCompanyMeta.companyLegalName);
  const [companyTagline, setCompanyTagline] = useState(defaultInvoiceCompanyMeta.companyTagline);
  const [businessRegistrationNo, setBusinessRegistrationNo] = useState(defaultInvoiceCompanyMeta.businessRegistrationNo);
  const [vatRegistrationNo, setVatRegistrationNo] = useState(defaultInvoiceCompanyMeta.vatRegistrationNo);
  const [tinNo, setTinNo] = useState(defaultInvoiceCompanyMeta.tinNo);
  const [supportPhone, setSupportPhone] = useState(defaultInvoiceCompanyMeta.supportPhone);
  const [supportEmail, setSupportEmail] = useState(defaultInvoiceCompanyMeta.supportEmail);
  const [websiteUrl, setWebsiteUrl] = useState(defaultInvoiceCompanyMeta.websiteUrl);
  const [socialLinks, setSocialLinks] = useState(defaultInvoiceCompanyMeta.socialLinks);
  const [isSettingsSaved, setIsSettingsSaved] = useState(false);
  const [settingsBaseline,setSettingsBaseline]=useState<Record<string,unknown>|null>(null);
  const [settingsSource,setSettingsSource]=useState<{scope:string;signature:string}|null>(null);
  const [settingsBusy,setSettingsBusy]=useState(false);
  const [logoBusy,setLogoBusy]=useState(false);
  const finishExpenseDraft=useWorkCopy('Expense',isExpOpen,{expDesc,expAmt,expCat,expenseSource,expenseMethod},d=>{
    if(!expenseReady||expensePending)return false;
    setIsExpOpen(true);
    setExpDesc(d.expDesc);setExpAmt(d.expAmt);setExpCat(d.expCat);
    setExpenseSource(d.expenseSource);setExpenseMethod(d.expenseMethod);
  },!!expensePending);
  const settingsLock=useRef(false),logoLock=useRef(false);
  const settingsDiscard=useConfirmationDialog();
  const settingsScope=JSON.stringify([authToken,financialOwner,financialShopId,currentRole,canManageGlobalSettings]);
  const settingsScopeRef=useRef(settingsScope);
  React.useLayoutEffect(()=>{settingsScopeRef.current=settingsScope;},[settingsScope]);
  const settingsSignature=JSON.stringify([taxConfig.activeShopId,taxConfig.currency,taxConfig.storeName,taxConfig.taxRate,taxConfig.invoicePrefix,taxConfig.logoUrl,toDefaultShopProfiles(taxConfig)]);
  const settingsSignatureRef=useRef(settingsSignature);
  React.useLayoutEffect(()=>{settingsSignatureRef.current=settingsSignature;},[settingsSignature]);
  const settingsSnapshot={storeName,taxRate,currency,invoicePrefix,logoUrl,shopAddress,shopPhone,printFormat,shopProfiles,activeShopId,companyLegalName,companyTagline,businessRegistrationNo,vatRegistrationNo,tinNo,supportPhone,supportEmail,websiteUrl,socialLinks};
  const settingsDirty=!!settingsBaseline&&!sameEditableDraft(settingsSnapshot,settingsBaseline);
  const settingsConflict=!!settingsSource&&(settingsSource.scope!==settingsScope||settingsSource.signature!==settingsSignature);
  const finishCompanySettingsDraft=useWorkCopy('Company settings',!!settingsBaseline,{storeName,taxRate,currency,invoicePrefix,shopAddress,shopPhone,printFormat,companyLegalName,companyTagline,businessRegistrationNo,vatRegistrationNo,tinNo,supportPhone,supportEmail,websiteUrl,socialLinks,activeShopId,settingsWorkspace},d=>{
    if(!settingsBaseline||settingsConflict||d.activeShopId!==activeShopId)return false;
    setSettingsWorkspace(d.settingsWorkspace);
    setStoreName(d.storeName);setTaxRate(d.taxRate);setCurrency(d.currency);
    setInvoicePrefix(d.invoicePrefix);setShopAddress(d.shopAddress);setShopPhone(d.shopPhone);
    setPrintFormat(d.printFormat);setCompanyLegalName(d.companyLegalName);setCompanyTagline(d.companyTagline);
    setBusinessRegistrationNo(d.businessRegistrationNo);setVatRegistrationNo(d.vatRegistrationNo);setTinNo(d.tinNo);
    setSupportPhone(d.supportPhone);setSupportEmail(d.supportEmail);setWebsiteUrl(d.websiteUrl);
    setSocialLinks(d.socialLinks);
  },false,settingsDirty);

  useWorkspaceBlocker(()=>settingsDirty||settingsLock.current||logoLock.current||settingsBusy||logoBusy);
  const settingsCanSwitch=()=>{
    if(settingsLock.current||logoLock.current||settingsBusy||logoBusy)return false;
    if(settingsDirty){notify.warning('Save or discard the unsaved company settings before switching.');return false;}
    return true;
  };
  const financialNavigationReady=()=>{
    try{if(desktopCloseBridge().inspectNavigation()==='clean')return true;}catch{/* Fail closed. */}
    notify.warning('Finish the active editor or wait for the current financial operation before switching.');return false;
  };
  const switchFinanceTab=(tab:'accounting'|'settings')=>{
    if(tab===activeTab||!settingsCanSwitch()||!financialNavigationReady())return;
    if(document.querySelector('[aria-modal="true"],dialog[open]')){notify.warning('Close the current editor before switching.');return;}
    if(onSwitchView)onSwitchView(tab);else setActiveTab(tab);
  };
  const switchFinancialWorkspace=(id:string)=>{
    if(id===financeWorkspace||!financialNavigationReady())return;
    if(document.querySelector('[aria-modal="true"],dialog[open]')){notify.warning('Close the current editor before switching.');return;}
    if(id==='payables'&&links?.allowed.includes('outstandings')){links.open('suppliers');return;}
    // Route new cheque work to the shared queue. The original panels remain
    // available for resuming an older unfinished accounting entry.
    if(links?.allowed.includes('outstandings')&&(id==='cheques'||id==='suppliercheques')){
      links.open(id==='cheques'?'incoming':'outgoing');return;
    }
    setFinanceWorkspace(id);
  };

  const isWholesaleShopProfile = (shop: { id?: string; name?: string }) => {
    const normalizedName = String(shop.name || '').toLowerCase();
    return String(shop.id || '') === 'shop-2' || normalizedName.includes('wholesale') || normalizedName.includes('ars pvt');
  };


  const handleUploadShopLogo = async (file: File) => {
    if(logoLock.current||settingsLock.current||settingsConflict||!settingsBaseline)return;
    logoLock.current=true;setLogoBusy(true);const scope=settingsScope;
    try{
      const prepared=await prepareBusinessLogo(file);
      if(settingsScopeRef.current===scope)setLogoUrl(prepared);
    }finally{logoLock.current=false;setLogoBusy(false);}
  };

  const loadSettingsProfile=(config:StoreSettings,requestedShopId?:string)=>{
    const profiles=toDefaultShopProfiles(config);
    const selectedShopId=requestedShopId||config.activeShopId||profiles[0].id;
    const activeShop=profiles.find(shop=>shop.id===selectedShopId)||profiles[0];
    const meta={...defaultInvoiceCompanyMeta,...(activeShop.invoiceCompanyMeta||{})};
    const next={
      storeName:arsDisplayName(activeShop.name||config.storeName),taxRate:activeShop.taxRate??config.taxRate,
      currency:config.currency,invoicePrefix:activeShop.invoicePrefix??config.invoicePrefix,
      logoUrl:sanitizeImageSrc(activeShop.logoUrl||'')||'',shopAddress:activeShop.address||'',shopPhone:activeShop.phone||'',
      printFormat:(activeShop.printFormat==='thermal'?'thermal':'a4') as 'a4'|'thermal',
      shopProfiles:profiles,activeShopId:activeShop.id,
      companyLegalName:meta.companyLegalName||defaultInvoiceCompanyMeta.companyLegalName,companyTagline:meta.companyTagline||defaultInvoiceCompanyMeta.companyTagline,
      businessRegistrationNo:meta.businessRegistrationNo||'',vatRegistrationNo:meta.vatRegistrationNo||'',tinNo:meta.tinNo||'',
      supportPhone:meta.supportPhone||'',supportEmail:meta.supportEmail||'',websiteUrl:meta.websiteUrl||'',socialLinks:meta.socialLinks||''
    };
    setShopProfiles(next.shopProfiles);setActiveShopId(next.activeShopId);setStoreName(next.storeName);setTaxRate(next.taxRate);setCurrency(next.currency);
    setInvoicePrefix(next.invoicePrefix);setLogoUrl(next.logoUrl);setShopAddress(next.shopAddress);setShopPhone(next.shopPhone);setPrintFormat(next.printFormat);
    setCompanyLegalName(next.companyLegalName);setCompanyTagline(next.companyTagline);setBusinessRegistrationNo(next.businessRegistrationNo);setVatRegistrationNo(next.vatRegistrationNo);
    setTinNo(next.tinNo);setSupportPhone(next.supportPhone);setSupportEmail(next.supportEmail);setWebsiteUrl(next.websiteUrl);setSocialLinks(next.socialLinks);
    setSettingsBaseline(next);setSettingsSource({scope:settingsScope,signature:settingsSignature});
  };
  useEffect(()=>{
    if(settingsBusy||logoBusy)return;
    // An intentional switch is guarded. Forced authorization changes must
    // never carry settings from an earlier account into the new scope.
    if(!settingsSource||settingsSource.scope!==settingsScope||(!settingsDirty&&settingsSource.signature!==settingsSignature)){
      loadSettingsProfile(taxConfig);
    }
  },[settingsScope,settingsSignature,settingsBusy,logoBusy,settingsDirty]);
  const discardSettings=async()=>{
    if(settingsLock.current||logoLock.current||settingsBusy||logoBusy)return;
    const scope=settingsScope;
    if(!await settingsDiscard.ask({title:'Discard unsaved company settings?',message:'Reload the latest saved company profile. Unsaved configuration changes will be lost; no save will be submitted.',confirmLabel:'Discard changes',destructive:true}))return;
    if(settingsScopeRef.current!==scope||settingsLock.current||logoLock.current)return;
    if(settingsSignatureRef.current!==settingsSignature){notify.warning('Company settings changed during confirmation. Review and discard again.');return;}
    loadSettingsProfile(taxConfig);
  };

  const addShopProfile = () => {
    if(!canManageGlobalSettings||!settingsCanSwitch()||settingsConflict)return;
    const newShopId = `shop-${Date.now()}`;
    const newShop = {
      id: newShopId,
      name: `Branch ${shopProfiles.length + 1}`,
      logoUrl: '',
      address: '',
      phone: '',
      taxRate,
      invoicePrefix,
      printFormat: 'a4' as const,
      invoiceCompanyMeta: {
        ...defaultInvoiceCompanyMeta,
      },
    };
    const nextProfiles = [...shopProfiles, newShop];
    setShopProfiles(nextProfiles);
    setActiveShopId(newShopId);
    setStoreName(newShop.name);
    setInvoicePrefix(newShop.invoicePrefix || 'SL-INV');
    setTaxRate(Number(newShop.taxRate ?? 0));
    setLogoUrl('');
    setShopAddress(newShop.address || '');
    setShopPhone(newShop.phone || '');
    setPrintFormat('a4');
    setCompanyLegalName(defaultInvoiceCompanyMeta.companyLegalName);
    setCompanyTagline(defaultInvoiceCompanyMeta.companyTagline);
    setBusinessRegistrationNo('');
    setVatRegistrationNo('');
    setTinNo('');
    setSupportPhone('');
    setSupportEmail('');
    setWebsiteUrl('');
    setSocialLinks('');
  };

  const handleShopChange = (shopId: string) => {
    if(!settingsCanSwitch()||settingsConflict)return;
    if(!canManageGlobalSettings&&shopId!==financialShopId)return;
    const activeShop = shopProfiles.find((shop) => shop.id === shopId);
    if (!activeShop) {
      return;
    }
    loadSettingsProfile(taxConfig,shopId);

  };

  // Invoice value is not cash income; stock procurement is not cost of goods sold.
  const completedSales=transactions.filter(t=>t.status==='Completed');
  const totalIncome=completedSales.reduce((sum,t)=>sum+t.total,0);
  const purchaseExpenses=purchaseOrders.filter(po=>po.status==='Received').reduce((sum,po)=>sum+po.total,0);
  const totalExpensesAmt=manualExpenses.reduce((sum,e)=>sum+e.amount,0);
  const creditInvoiceValue=completedSales.filter(t=>t.paymentMethod==='Credit Account').reduce((sum,t)=>sum+t.total,0);

  const expenseDirty=!!(expDesc||expAmt!==0||expCat!=='Utilities'||expenseMethod!=='Cash'||expenseSource);
  const expenseAmountValid=Number.isFinite(expAmt)&&expAmt>0&&expAmt<=1_000_000_000&&Math.abs(expAmt*100-Math.round(expAmt*100))<=0.00001;
  const resetExpenseDraft=()=>{
    setIsExpOpen(false);setExpDesc('');setExpAmt(0);setExpCat('Utilities');setExpenseMethod('Cash');setExpenseSource('');setExpenseError('');
  };
  const openExpenseEditor=()=>{
    if(isExpOpen||expenseLock.current||expenseBusy||expensePending||!expenseReady||expenseDiscard.request||!isManager)return;
    resetExpenseDraft();setIsExpOpen(true);
  };
  const closeExpenseEditor=async()=>{
    if(!isExpOpen||expenseLock.current||expenseBusy||expensePending||expenseDiscard.request)return;
    if(expenseDirty&&!await expenseDiscard.ask({title:'Discard unrecorded expense?',message:'This expense has not been recorded. Keep editing to review and explicitly record it, or discard these unrecorded details. No financial transaction will be submitted by closing this form.',confirmLabel:'Discard draft',destructive:true}))return;
    if(expenseLock.current)return;
    resetExpenseDraft();
  };
  useEffect(()=>{
    if(!isExpOpen||expenseBusy||expensePending||expenseDiscard.request)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();void closeExpenseEditor();
    };
    document.addEventListener('keydown',keydown);return ()=>document.removeEventListener('keydown',keydown);
  });
  const sendExpense=async(request:ExpenseRequest)=>{
    if(expenseLock.current)return;
    expenseLock.current=true;setExpenseBusy(true);setExpenseError('');
    try{
      await onAddManualExpense(request);
      localStorage.removeItem(expenseKey);setExpensePending(null);resetExpenseDraft();
      finishExpenseDraft();notify.success('Expense recorded.');
    }catch(err){setExpenseError(err instanceof Error?err.message:'Unable to confirm expense. Retry the original request.');}
    finally{expenseLock.current=false;setExpenseBusy(false);}
  };
  const handleLogManualExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if(expenseLock.current||expensePending||!expenseReady||expenseDiscard.request||expenseLoading||!isManager)return;
    if(!expDesc.trim()||expDesc.trim().length>1000||!expenseAmountValid||!chosenExpenseAccount||chosenExpenseAccount.balance<expAmt){
      setExpenseError('Enter valid expense details and select an account with sufficient recorded funds.');return;
    }
    const request:ExpenseRequest={desc:expDesc.trim(),amount:expAmt,category:expCat,sourceAccountId:expenseSource,paymentMethod:expenseMethod,requestId:crypto.randomUUID()};
    try{localStorage.setItem(expenseKey,JSON.stringify(request));}catch{setExpenseError('Cannot safely preserve expense request.');return;}
    setExpensePending(request);await sendExpense(request);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if(settingsLock.current||logoLock.current||settingsBusy||logoBusy||!settingsBaseline)return;
    if(settingsConflict){notify.warning('Saved company settings changed. Discard this draft and review the latest settings before saving.');return;}

    if(!canManageGlobalSettings&&(!financialShopId||activeShopId!==financialShopId)){notify.warning('Select your authorized branch.');return;}
    const sourceProfiles=canManageGlobalSettings?shopProfiles:(taxConfig.shopProfiles||[]);
    const original=sourceProfiles.find(shop=>shop.id===activeShopId);
    let phones=shopPhone, email=supportEmail;
    try{
      if(phones!==original?.phone)phones=businessPhones(phones);
      if(email!==original?.invoiceCompanyMeta?.supportEmail)email=businessEmail(email);
    }catch(error){notify.warning((error as Error).message);return;}
    const nextProfiles = sourceProfiles.map((shop) => {
      if (shop.id !== activeShopId) {
        return shop;
      }
      const nextShop = {
        ...shop,
        name: storeName,
        taxRate,
        invoicePrefix,
        logoUrl,
        address: shopAddress,
        phone: phones,
        printFormat: 'a4' as const,
        invoiceCompanyMeta: {
          companyLegalName,
          companyTagline,
          businessRegistrationNo,
          vatRegistrationNo,
          tinNo,
          supportPhone,
          supportEmail:email,
          websiteUrl,
          socialLinks,
        },
      };
      return nextShop;
    });

    const activeShop = nextProfiles.find((shop) => shop.id === activeShopId) || nextProfiles[0];

    settingsLock.current=true;setSettingsBusy(true);
    const submittedScope=settingsScope;
    try {
      await onUpdateTaxConfig(canManageGlobalSettings?{
        storeName: activeShop?.name || storeName,
        taxRate: Number(activeShop?.taxRate ?? taxRate),
        currency,
        invoicePrefix: String(activeShop?.invoicePrefix ?? invoicePrefix),
        logoUrl: String(activeShop?.logoUrl || logoUrl || ''),
        address: String(activeShop?.address || shopAddress || ''),
        phone: String(activeShop?.phone || phones || ''),
        activeShopId: activeShop?.id,
        shopProfiles: nextProfiles,
      }:{...taxConfig,shopProfiles:nextProfiles});
      if(settingsScopeRef.current!==submittedScope)return;
      setSettingsBaseline(settingsSnapshot);
      finishCompanySettingsDraft();setIsSettingsSaved(true);
      setTimeout(() => setIsSettingsSaved(false), 3000);
    } catch (err: any) {
      notify.warning(err.message || 'Failed to save settings');
    }finally{settingsLock.current=false;setSettingsBusy(false);}
  };

  const isManager = ['Super Admin', 'Store Manager'].includes(currentRole);
  const selectedSettingsShop = shopProfiles.find((shop) => shop.id === activeShopId);
  const isWholesaleSettingsShop = true; // Preserve legacy internal format value; customer invoice renderer uses 240 × 270 mm.

  return (
    <div className="space-y-3 motion-safe:animate-fade-in font-sans selection:bg-amber-100">
      {settingsDiscard.request&&<ConfirmationDialog request={settingsDiscard.request} onDecision={settingsDiscard.settle}/>}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <span className="px-2 text-xs font-semibold text-slate-600">Finance &amp; company profile</span>
        <div className="flex bg-slate-100 p-1.5 rounded-lg border border-slate-200 shrink-0">
          <button
            onClick={()=>switchFinanceTab('accounting')}
            className={`px-4 py-1.5 rounded text-xs font-semibold tracking-tight transition-all ${
              activeTab === 'accounting' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Financial Ledger
          </button>
          <button
            onClick={()=>switchFinanceTab('settings')}
            className={`px-4 py-1.5 rounded text-xs font-semibold tracking-tight transition-all ${
              activeTab === 'settings' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Store settings
          </button>
        </div>
      </div>

      {isSettingsSaved && (
        <div id="settings-save-toast" className="bg-emerald-50 border border-emerald-250 text-emerald-800 p-4 rounded-xl flex items-center gap-2 text-xs">
          <CheckCircle className="w-4 h-4 text-emerald-500" />
          <span>General store configurations saved and applied to POS checkout registers.</span>
        </div>
      )}

      {/* RENDER TAB 1: FINANCIAL LEDGER */}
      {activeTab === 'accounting' && (
        <div className="space-y-3">
          <details open className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Accounting sections · {financeItem.label}</summary>
            <nav aria-label="Finance categories"  className="flex gap-1 overflow-x-auto p-2">
              {financeGroups.map(group=>{
                const Icon=financeIcons[group.id as keyof typeof financeIcons]||BookOpen;
                const selected=financeGroup.id===group.id;
                return <button key={group.id} type="button" aria-pressed={selected} title={group.description} onClick={()=>{if(!selected)switchFinancialWorkspace(group.items[0].id);}} className={'flex min-w-fit flex-1 items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-semibold transition-colors '+(selected?'bg-[#182a45] text-white':'text-slate-600 hover:bg-slate-100')}><Icon className="h-4 w-4 shrink-0" aria-hidden="true"/>{group.label}</button>;
              })}
            </nav>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-2">
              <div className="flex items-center gap-2 text-xs text-slate-500"><span>{financeGroup.label}</span>{financeGroup.items.length>1&&<><ChevronRight className="h-3 w-3" aria-hidden="true"/><strong className="text-slate-800">{financeItem.label}</strong></>}</div>
              {financeGroup.items.length>1&&<label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Section<select aria-label="Financial workspaces" value={financeWorkspace} onChange={e=>switchFinancialWorkspace(e.target.value)} className="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900">{financeGroup.items.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
            </div>
          </details>
          {financeWorkspace==='logins' && currentRole==='Super Admin' && <RepresentativeLoginsPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} />}
          {financeWorkspace==='handover' && isManager && financialOwner && <CashHandoversPanel manager authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} />}
          {financeWorkspace==='repaccounts' && isManager && <RepresentativeAccountsPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} />}
          {financeWorkspace==='accounts' && isManager && <FinancialAccountsPanel authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} />}
          {financeWorkspace==='cheques' && isManager && <ChequeManagementPanel authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} customers={financialCustomers} transactions={transactions} onRefresh={onFinancialRefresh} />}
          {financeWorkspace==='suppliercheques' && isManager && <SupplierChequePanel authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} purchaseOrders={purchaseOrders} settings={taxConfig} onRefresh={onFinancialRefresh} />}
          {financeWorkspace==='reconcile' && isManager && <FinancialReconciliationPanel authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} />}
          {financeWorkspace==='historical' && currentRole==='Super Admin' && financialOwner && <HistoricalCostReviewPanel authToken={authToken} owner={financialOwner} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} onChanged={()=>setCostCorrectionRevision(n=>n+1)} />}
          {financeWorkspace==='receivables' && isManager && <ReceivableAgingPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} owner={financialOwner} canApprove={currentRole==='Super Admin'} settings={taxConfig} />}
          {financeWorkspace==='payables' && isManager && <SupplierPayablePanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} owner={financialOwner} canApprove={currentRole==='Super Admin'} settings={taxConfig} />}
          {financeWorkspace==='coa' && isManager && <ChartOfAccountsPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} canManage={currentRole==='Super Admin'} />}
          {financeWorkspace==='opening' && isManager && <OpeningBalancePanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} canManage={currentRole==='Super Admin'} />}
          {financeWorkspace==='ledger' && isManager && <LedgerReportsPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='mapping' && isManager && <LedgerMappingPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} canManage={currentRole==='Super Admin'} />}
          {financeWorkspace==='register' && isManager && <PositionRegisterPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} owner={financialOwner} canApprove={currentRole==='Super Admin'} settings={taxConfig} />}
          {financeWorkspace==='position' && isManager && <FinancialPositionPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='valuation' && isManager && <InventoryValuationPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='importexpense' && isManager && <ImportExpenseReviewPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} owner={financialOwner} canApprove={currentRole==='Super Admin'} onChanged={()=>setCostCorrectionRevision(n=>n+1)} />}
          {financeWorkspace==='profit' && isManager && <FinancialProfitPanel correctionRevision={costCorrectionRevision} authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='cashflow' && isManager && <FinancialCashFlowPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='statements' && isManager && <FinancialStatementPanel authToken={authToken} shopId={financialShopId || taxConfig.activeShopId || toDefaultShopProfiles(taxConfig)[0].id} settings={taxConfig} />}
          {financeWorkspace==='overview' && <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4"><AccountingReportHeader title="Financial overview" description="Operational invoice, procurement and expense records. These figures are not audited accounts or a cash-flow statement."/></div>
          {isManager&&<ReportExportMenu settings={taxConfig} report={()=>({title:'Financial ledger overview',filename:'ars-financial-ledger',period:'All available records | operational figures, not audited accounts',headers:['Type','Date','Reference / description','Status','Amount (LKR)'],moneyColumns:[4],rows:[...transactions.map(t=>['Sale',reportDay(t.date),t.invoiceNumber,t.status||'Completed',t.total]),...purchaseOrders.map(p=>['Purchase order',reportDay(p.date),p.poNumber,p.status,p.total]),...manualExpenses.map(e=>['Manual expense',reportDay(e.date),e.desc,e.category,e.amount])],summary:[{label:'Non-refunded invoice totals (LKR)',value:transactions.filter(t=>t.status!=='Refunded').reduce((a,t)=>a+t.total,0)},{label:'Received purchase orders (LKR)',value:purchaseOrders.filter(p=>p.status==='Received').reduce((a,p)=>a+p.total,0)},{label:'Manual expenses (LKR)',value:manualExpenses.reduce((a,e)=>a+e.amount,0)}]})}/>}
          {/* KPI Analytics Block */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs uppercase tabular-nums font-bold text-slate-500 block tracking-wider">Completed invoice value (incl. tax)</span>
                <strong className="text-2xl tabular-nums text-slate-900 block mt-1">{currencySymbol}{totalIncome.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                <span className="text-xs text-emerald-600 font-bold flex items-center gap-1 mt-1 tabular-nums">
                  <TrendingUp className="w-3 h-3" /> FROM {completedSales.length} INVOICES
                </span>
              </div>
              <div className="p-3 bg-emerald-50 rounded-xl text-emerald-600 h-11 w-11 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5 font-bold" />
              </div>
            </div>

            <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs uppercase tabular-nums font-bold text-slate-500 block tracking-wider">Recorded manual expenses</span>
                <strong className="text-2xl tabular-nums text-slate-900 block mt-1">{currencySymbol}{totalExpensesAmt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                <span className="text-xs text-rose-600 font-bold flex items-center gap-1 mt-1 tabular-nums">
                  <TrendingDown className="w-3 h-3" /> Received PO value (separate): {currencySymbol}{purchaseExpenses.toFixed(2)}
                </span>
              </div>
              <div className="p-3 bg-rose-50 rounded-xl text-rose-600 h-11 w-11 flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-xs uppercase tabular-nums font-bold text-slate-500 block tracking-wider">Credit invoice value</span>
                <strong className={`text-2xl tabular-nums block mt-1 text-slate-900`}>
                  {currencySymbol}{creditInvoiceValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
                <span className="text-xs text-slate-500 block mt-1 tabular-nums">Original credit invoice totals, not outstanding debt</span>
              </div>
              <div className={`p-3 rounded-xl h-11 w-11 flex items-center justify-center shrink-0 bg-slate-100 text-slate-700`}>
                <FileSpreadsheet className="w-5 h-5" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Cash Flow Timeline logs (8 cols) */}
            <div className="lg:col-span-8 bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-heading font-medium text-slate-900 text-sm">Procurement and expense records</h4>
                  <p className="text-xs text-slate-500">Received purchase orders are inventory records, not evidence of payment.</p>
                </div>

                {isManager && (
                  <button
                    id="btn-trigger-expense"
                    disabled={!expenseReady||expenseBusy||!!expensePending}
                    onClick={openExpenseEditor}
                    className="bg-slate-900 hover:bg-slate-950 text-slate-100 text-xs font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 leading-none shadow-3xs transition"
                  >
                    <Plus className="w-4 h-4" /> Log Store Expense
                  </button>
                )}
              </div>

              <div className="max-h-[55dvh] overflow-auto text-[11px] font-sans">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr className="bg-slate-50/75 text-slate-500 font-medium font-sans border-b border-slate-100">
                      <th className="p-4">Record date</th>
                      <th className="p-4">Reference/Description</th>
                      <th className="p-4">Category</th>
                      <th className="p-4 text-right">Recorded value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!manualExpenses.length&&!purchaseOrders.some(po=>po.status==='Received')&&<tr><td colSpan={4} className="py-12 text-center text-sm text-slate-500">No procurement or expense records yet.</td></tr>}
                    {/* Map purchases first as capital expenses */}
                    {purchaseOrders
                      .filter((po) => po.status === 'Received')
                      .map((po) => (
                        <tr key={po.id} className="hover:bg-slate-50/50 transition">
                          <td className="p-4 text-slate-500 tabular-nums">{reportDay(po.date)}</td>
                          <td className="p-4">
                            <span className="font-semibold text-slate-900 block">Received purchase order (not payment)</span>
                            <span className="text-xs text-slate-500 block mt-0.5">Wholesaler PO: {po.poNumber} ({po.supplierName})</span>
                          </td>
                          <td className="p-4">
                            <span className="bg-blue-50 text-blue-800 text-xs tabular-nums font-bold px-2 py-0.5 rounded">Inventory</span>
                          </td>
                          <td className="p-4 text-right tabular-nums font-bold text-rose-600">
                            {currencySymbol}{po.total.toFixed(2)}
                          </td>
                        </tr>
                      ))}

                    {/* Map manual expenses */}
                    {manualExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50/50 transition">
                        <td className="p-4 text-slate-500 tabular-nums">{exp.date}</td>
                        <td className="p-4">
                          <span className="font-semibold text-slate-900 block">{exp.desc}</span>
                          {isManager&&expenseShop&&<DisbursementVoucherActions kind="expense" id={exp.id} authToken={authToken} shopId={expenseShop} />}
                        </td>
                        <td className="p-4">
                          <span className="bg-slate-100 text-slate-700 text-xs tabular-nums font-bold px-2 py-0.5 rounded">{exp.category}</span>
                        </td>
                        <td className="p-4 text-right tabular-nums font-bold text-rose-600">
                          -{currencySymbol}{exp.amount.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Income Streams POS Quick Ledger (4 cols) */}
            <div className="lg:col-span-4 bg-white p-3 rounded-xl border border-slate-100 shadow-xs flex flex-col justify-between">
              <div>
                <h4 className="font-heading font-medium text-slate-900 text-sm">Completed invoice register</h4>
                <p className="text-[11px] text-slate-500 mb-4">Invoice values, including credit sales; not cash collections.</p>

                <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                  {!completedSales.length&&<p className="py-6 text-center text-sm text-slate-500">No completed invoices yet.</p>}
                  {completedSales.map((t) => {
                    const grossText = t.total.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
                    return (
                      <div key={t.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200/55 flex justify-between tabular-nums text-[11px]">
                        <div>
                          <strong className="text-slate-800 font-sans block">{t.invoiceNumber}</strong>
                          <span className="text-slate-500 text-xs block mt-0.5">Ref: {t.paymentMethod}</span>
                        </div>
                        <span className="text-emerald-600 font-bold shrink-0 mt-0.5">{currencySymbol}{grossText}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 text-xs tabular-nums text-slate-500 leading-relaxed text-center">
                For actual cash movements, open Cash &amp; banking or Financial reports.
              </div>
            </div>
          </div>
          </div>}
        </div>
      )}

      {/* RENDER TAB 2: STORE SETTINGS PANEL */}
      {activeTab === 'settings' && <nav aria-label="Company settings workspaces" className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2">
        {([['profile','Company & billing'],['legal','Legal & contact details'],['support','System health']] as const).filter(([id])=>id!=='support'||['Super Admin','Store Manager'].includes(currentRole)).map(([id,label])=><button key={id} type="button" aria-pressed={settingsWorkspace===id} onClick={()=>{if(id==='support'&&!settingsCanSwitch())return;setSettingsWorkspace(id);}} className={settingsWorkspace===id?'rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white':'rounded-lg px-3 py-2 text-xs font-semibold text-slate-600'}>{label}</button>)}
      </nav>}
      {activeTab === 'settings' && (
        <div hidden={settingsWorkspace==='support'} className="bg-white p-3 rounded-xl border border-slate-150 shadow-xs max-w-6xl mx-auto">
          <h3 className="font-heading font-medium text-slate-900 text-sm mb-2 flex items-center gap-1.5">
            <Settings className="w-5 h-5 text-amber-500" /> Company Profile · Legal & Billing Details
          </h3>

          <p className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">{canManageGlobalSettings?'Global administrator · manage company branches':'Branch access · only your assigned company profile can be changed'}</p>
          <form onSubmit={handleSaveSettings} onInvalidCapture={event=>{const target=event.target as HTMLElement;if(target.closest('section[hidden]'))setSettingsWorkspace('legal');else setSettingsWorkspace('profile');}} className="space-y-3 text-xs font-sans">
            <fieldset disabled={settingsBusy||logoBusy||!settingsBaseline||settingsSource?.scope!==settingsScope} className="space-y-3">
            <div hidden={settingsWorkspace!=='profile'}><div className="grid gap-3 lg:grid-cols-2">
              <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-end">
              <div>
                <label htmlFor="settings-active-shop" className="block text-slate-500 font-semibold mb-1">Active Shop / Branch</label>
                <select
                  id="settings-active-shop"
                  value={activeShopId}
                  disabled={!canManageGlobalSettings}
                  onChange={(e) => handleShopChange(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none text-xs"
                >
                  {shopProfiles.filter(shop=>canManageGlobalSettings||shop.id===financialShopId).map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.name}
                    </option>
                  ))}
                </select>
              </div>
              {canManageGlobalSettings&&<button
                type="button"
                onClick={addShopProfile}
                className="h-10 px-3 bg-slate-900 hover:bg-slate-950 text-white rounded font-semibold"
              >
                + Add Branch
              </button>}
            </div>

            <div>
              <label htmlFor="settings-store-name" className="block text-slate-500 font-semibold mb-1">Company / Branch Name *</label>
              <input
                id="settings-store-name"
                type="text"
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500 font-bold"
              />
            </div>

            <BusinessLogoEditor id="settings-logo-upload" address={shopAddress} phone={shopPhone} email={supportEmail} name={companyLegalName||storeName} logo={logoUrl} busy={logoBusy}
              onRemove={()=>setLogoUrl('')} onFile={file=>void handleUploadShopLogo(file).catch(err=>notify.warning(err.message||'Unable to read logo'))}/>

              </div>
              <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="settings-shop-address" className="block text-slate-500 font-semibold mb-1">Registered / Trading Address</label>
                <textarea
                  id="settings-shop-address"
                  value={shopAddress}
                  onChange={(e) => setShopAddress(e.target.value)}
                  rows={3}
                  placeholder="Street, city, country"
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500 resize-y"
                />
              </div>

              <PhoneFields id="settings-shop-phone" value={shopPhone} onChange={setShopPhone}
                className="block w-full mt-1 bg-slate-50 border border-slate-200 p-2.5 rounded text-sm focus:border-amber-500"/>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="settings-tax-rate" className="text-slate-500 font-semibold mb-1 flex items-center gap-1">
                  <Percent className="w-4 h-4 text-slate-400" /> State VAT/GST Tax Rate (%)
                </label>
                <input
                  id="settings-tax-rate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="30"
                  required
                  value={taxRate}
                  onChange={(e) => setTaxRate(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500 font-mono"
                />
              </div>

              <div>
                <label htmlFor="settings-currency" className="block text-slate-500 font-semibold mb-1">POS Currency ISO</label>
                <select
                  id="settings-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none text-xs"
                >
                  <option value="LKR">LKR (Rs)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="settings-invoice-prefix" className="text-slate-500 font-semibold mb-1 flex items-center gap-1">
                <Receipt className="w-4 h-4 text-slate-400" /> Invoice Series Prefix
              </label>
              <input
                id="settings-invoice-prefix"
                type="text"
                required
                value={invoicePrefix}
                maxLength={shopProfiles.some(shop=>shop.profileInvoiceSeries)?16:30}
                onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500 font-mono uppercase"
              />
            </div>

            <div>
              <label htmlFor="settings-print-format" className="block text-slate-500 font-semibold mb-1">Bill Print Format (per shop)</label>
              <select
                id="settings-print-format"
                value={printFormat}
                onChange={(e) => setPrintFormat(e.target.value as 'a4' | 'thermal')}
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none text-xs"
              >
                <option value="a4">ARS wholesale invoice · 240 × 270 mm</option>
                <option value="thermal" disabled={isWholesaleSettingsShop}>Thermal 80mm</option>
              </select>
              {isWholesaleSettingsShop && (
                <p className="mt-1 text-[11px] text-amber-700">Customer invoices use the approved 240 × 270 mm format.</p>
              )}
            </div>

              </div>
            </div>

            </div>
            <section hidden={settingsWorkspace!=='legal'} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <h4 className="text-sm font-semibold text-slate-800">Legal registration, support contacts and additional invoice details</h4>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ars-company-company-legal-name" className="block text-slate-500 font-semibold mb-1">Company Legal Name</label>
                <input id="ars-company-company-legal-name"
                  type="text"
                  value={companyLegalName}
                  onChange={(e) => setCompanyLegalName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-company-tagline" className="block text-slate-500 font-semibold mb-1">Company Tagline</label>
                <input id="ars-company-company-tagline"
                  type="text"
                  value={companyTagline}
                  onChange={(e) => setCompanyTagline(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-business-registration-no" className="block text-slate-500 font-semibold mb-1">Business Registration No.</label>
                <input id="ars-company-business-registration-no"
                  type="text"
                  value={businessRegistrationNo}
                  onChange={(e) => setBusinessRegistrationNo(e.target.value)}
                  placeholder="e.g. PV123456"
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-vat-registration-no" className="block text-slate-500 font-semibold mb-1">VAT Registration No.</label>
                <input id="ars-company-vat-registration-no"
                  type="text"
                  value={vatRegistrationNo}
                  onChange={(e) => setVatRegistrationNo(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-tin-no" className="block text-slate-500 font-semibold mb-1">TIN No.</label>
                <input id="ars-company-tin-no"
                  type="text"
                  value={tinNo}
                  onChange={(e) => setTinNo(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-customer-support-contact" className="block text-slate-500 font-semibold mb-1">Customer Support Contact</label>
                <input id="ars-company-customer-support-contact"
                  type="text"
                  value={supportPhone}
                  onChange={(e) => setSupportPhone(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-support-email" className="block text-slate-500 font-semibold mb-1">Business email (printed on bills)</label>
                <input id="ars-company-support-email"
                  type="email"
                  value={supportEmail}
                  onChange={(e) => setSupportEmail(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label htmlFor="ars-company-website-url" className="block text-slate-500 font-semibold mb-1">Website URL</label>
                <input id="ars-company-website-url"
                  type="text"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ars-company-social-media-links" className="block text-slate-500 font-semibold mb-1">Social Media Links</label>
                <input id="ars-company-social-media-links"
                  type="text"
                  value={socialLinks}
                  onChange={(e) => setSocialLinks(e.target.value)}
                  placeholder="Facebook, Instagram, LinkedIn"
                  className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
            </section>

            <div className="bg-amber-50 border border-amber-200 p-2.5 rounded-lg text-slate-700 leading-snug">
              <strong>Caution:</strong> Changes configured in settings will propagate instantly into checkout receipts generated inside POS and reports summaries. Ensure tax ratios map actual legislative mandates.
            </div>

            </fieldset>
            <div className="sticky bottom-0 z-10 border-t border-slate-200 bg-white/95 py-3 backdrop-blur-sm space-y-2">
              {settingsConflict&&<p role="alert" className="text-amber-800">Saved company settings changed. Discard this draft and review the latest configuration before saving.</p>}
              <p role="status" className="text-slate-600">{settingsDirty?'Unsaved company settings':'No unsaved changes'}</p>
              {(settingsDirty||settingsConflict)&&<button type="button" disabled={settingsBusy||logoBusy} onClick={()=>void discardSettings()} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold">Discard changes</button>}
              <button
                id="btn-save-settings"
                type="submit"
                disabled={settingsBusy||logoBusy||!settingsBaseline||settingsConflict}
                className="w-full py-3 bg-slate-900 hover:bg-slate-950 text-slate-100 font-bold rounded-lg shadow-sm transition"
              >
                {settingsBusy?'Saving configurations…':'Save configurations'}
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'settings' && settingsWorkspace==='support' && ['Super Admin', 'Store Manager'].includes(currentRole) && (
        <details className="ars-sheet p-3">
          <summary className="cursor-pointer font-semibold">Advanced system diagnostics</summary>
          <SupportHealthPanel authToken={authToken} />
        </details>
      )}

      {expensePending&&isManager&&<div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm"><strong>Unconfirmed expense</strong><p>{expensePending.desc} · Rs. {expensePending.amount.toFixed(2)}</p><p>Retry the original request; do not enter another expense.</p>{expenseError&&<p role="alert">{expenseError}</p>}<button type="button" disabled={expenseBusy} className="rounded bg-slate-900 text-white px-3 py-2" onClick={()=>void sendExpense(expensePending)}>Retry exact expense</button></div>}
      {expenseError&&!expensePending&&!isExpOpen&&isManager&&<p role="alert" className="text-sm text-red-700">{expenseError}</p>}
      {expenseDiscard.request&&<ConfirmationDialog request={expenseDiscard.request} onDecision={expenseDiscard.settle}/>}
      {/* FIXED LOG OVERHEAD EXPENSE DRAWER MODAL */}
      {isExpOpen && isManager && !expensePending && createPortal(
        <div id="expense-modal-backdrop" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 z-[120] motion-safe:animate-fade-in">
          <EditorDialogFrame compact title="Record business expense" subtitle="Enter an actual payment and select the financial account it was paid from." section="Accounting" closeLabel="Close expense editor" busy={expenseBusy} onClose={()=>void closeExpenseEditor()}>
            <form id="ars-expense-editor" onSubmit={handleLogManualExpense} className="min-h-0 flex flex-1 flex-col text-sm font-sans">
              <fieldset disabled={expenseBusy||!!expensePending} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              <div>
                <label htmlFor="input-exp-desc" className="block text-slate-700 font-semibold mb-1">Expense description *</label>
                <input
                  id="input-exp-desc"
                  type="text"
                  required maxLength={1000}
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="e.g. Daily diesel for generator back-up"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="input-exp-amount" className="block text-slate-700 font-semibold mb-1">Amount (LKR) *</label>
                  <input
                    id="input-exp-amount"
                    type="number"
                    step="0.01"
                    min="0.01" max={1000000000}
                    required
                    value={expAmt}
                    onChange={(e) => setExpAmt(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="input-exp-category" className="block text-slate-700 font-semibold mb-1">Expense category</label>
                  <select
                    id="input-exp-category"
                    value={expCat}
                    onChange={(e) => setExpCat(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none text-xs"
                  >
                    {expenseCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="block">Payment method<select value={expenseMethod} onChange={e=>{setExpenseMethod(e.target.value);setExpenseSource('');}} className="block w-full rounded border p-2"><option>Cash</option><option>Bank Transfer</option></select></label>
              <label className="block">Paid from *<select required value={expenseSource} disabled={expenseLoading||expenseBusy} onChange={e=>setExpenseSource(e.target.value)} className="block w-full rounded border p-2"><option value="">{expenseLoading?'Loading accounts…':'Select financial account'}</option>{matchingExpenseAccounts.map(a=><option key={a.id} value={a.id}>{a.name} · Rs. {a.balance.toFixed(2)}</option>)}</select></label>
              {!expenseLoading&&!matchingExpenseAccounts.length&&<p className="text-amber-800">Create a matching financial account first.</p>}
              {chosenExpenseAccount&&<div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">Recorded account balance</p><strong className="block text-lg tabular-nums">Rs. {chosenExpenseAccount.balance.toFixed(2)}</strong></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-600">Estimated remaining balance</p><strong className="block text-lg tabular-nums">{expenseAmountValid&&chosenExpenseAccount.balance>=expAmt?'Rs. '+(chosenExpenseAccount.balance-expAmt).toFixed(2):'—'}</strong></div></div>}
              {expAmt!==0&&!expenseAmountValid&&<p role="alert" className="text-xs text-red-700">Enter a positive amount up to Rs. 1,000,000,000, with at most two decimal places.</p>}
              {chosenExpenseAccount&&expenseAmountValid&&chosenExpenseAccount.balance<expAmt&&<p role="alert" className="text-xs text-red-700">Insufficient recorded funds in this account.</p>}
              <p className="text-slate-500">Record only actual payments. Do not duplicate supplier payments or inventory costs as overhead expenses.</p>
              {expenseError&&<p role="alert" className="text-red-700">{expenseError}</p>}
              </fieldset>
              <div className="shrink-0 border-t border-slate-200 bg-white p-4 flex flex-wrap gap-3">
                <p role="status" className="w-full text-xs text-slate-600">{expenseDirty?'Unrecorded expense details':'No changes to draft'}</p>
                <button
                  type="button"
                  disabled={expenseBusy}
                  onClick={()=>void closeExpenseEditor()}
                  className="flex-1 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  id="btn-log-expense-submit"
                  type="submit"
                  disabled={expenseBusy||expenseLoading||!!expensePending||!expenseReady||!expenseSource}
                  className="flex-1 py-2.5 text-sm font-bold bg-[#182a45] hover:bg-slate-700 rounded-lg text-white disabled:opacity-40"
                >
                  {expenseBusy?'Recording…':'Record expense'}
                </button>
              </div>
            </form>
          </EditorDialogFrame>
        </div>,document.body
      )}
    </div>
  );
}
