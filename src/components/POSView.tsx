import {FinderContext} from './ShopFinder';
import {measures,measuredUnits,measuredLabel,lineDiscount,underMinimum,paperEntry} from '../utils/hardwareSales';
import {billingModes,isBillingMode,repriceInvoice,cashTender,catalogRate,checkBillRate,priceSource,type BillingMode} from '../utils/billingMode';
import {CreditWarning} from './CustomerCheques';
import {readDraftMutation,checkCheckoutOutcome,resolveInvoiceDraft,readCheckoutReply} from '../utils/checkoutOutcome.mjs';
import {useEpsonPaper,preferredReceipt} from './useEpsonPaper';
import {ResumeContext} from './WorkspaceResume';
import {canResumeInvoice} from '../utils/workspaceResume.mjs';
import {BusinessContacts} from './BusinessContacts';
import {contactHtml} from '../utils/billContacts';
import {readArsPdf} from '../utils/verifiedPdf';
import {printDeliveryNote} from '../utils/deliveryNote';
import { ReportExportMenu } from './ReportExportMenu';
import { reportDay, reportTime } from '../utils/reporting';
import type { BusinessReport } from '../utils/businessReport';
import {documentLogo} from '../utils/businessLogo';
import { isArsPrintBrand, arsDisplayName } from '../utils/arsPrintLogo';
import { invoiceFooter } from '../utils/invoiceFooter';
import { notify } from '../utils/notifications';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { billingLayoutPreference, billingShortcut } from '../utils/billingWorkspace';
import {desktopCloseBridge,sameEditableDraft} from '../utils/desktopCloseBridge.mjs';
import { initialInvoiceCustomer,invoiceDraftHasWork,snapshotInvoiceLines,restoreInvoiceLines,canCheckoutWithSavedDraft,validateSavedInvoiceDraft,restoreLocalInvoicePayment,type SavedInvoiceDraft,type EditableInvoiceDraft } from '../utils/invoiceDraftWorkspace';
import { sanitizeImageSrc } from '../utils/sanitizeImageSrc';
import { invoiceTotals, roundMoney, moneyPercent, appliedInvoiceDiscount, invoiceLinePricing, moneyTimesQuantity, sumMoney, savedInvoiceLinePricing } from '../utils/invoiceTotals';
import {normalizeImmediateCheckoutPayments,planMixedCheckout,readCheckoutPaymentSummary,type ImmediateCheckoutPayment} from '../utils/mixedCheckout';
import { checkoutChequeDraftError } from '../utils/checkoutCheque';
import { planSharedUnitAddition, sharedUnitSelectionLimit, initialSellingUnitQuantities, type SellingPriceTier } from '../utils/unitConversion';
import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Banknote, Landmark, FileCheck2, Split,
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Ticket,
  UserCheck,
  CreditCard,
  QrCode,
  DollarSign,
  Printer,
  X,
  BadgeAlert,
  ScanLine,
  BookUser,
  Eye,
  FileDown,
  Mail,
  MessageCircle,
  Filter,
  Package,
} from 'lucide-react';
import { Product, ProductVariant, Customer, Employee, CartItem, SalesTransaction, StoreSettings, InvoiceCopyType, InvoicePrintAuditRow, InvoicePrintAuditResponse } from '../types';
import { QRFeatureView } from './QRFeatureView';

function BillingProductPhoto({ product, compact = false }: { product: Product; compact?: boolean }) {
  const src = sanitizeImageSrc(product.imageUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return <div className={(compact ? 'h-10 w-10' : 'h-16 w-16 sm:h-[72px] sm:w-[72px]') + ' relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center'}>
    {src && failedSrc !== src ? <img src={src} alt={product.name} loading="lazy" decoding="async" onError={()=>setFailedSrc(src)} className="h-full w-full object-contain p-0.5"/> : <div className="flex flex-col items-center text-slate-400"><Package aria-hidden="true" className="h-5 w-5"/>{!compact && <span className="mt-0.5 text-[9px]">No photo</span>}</div>}
  </div>;
}

function A4InvoicePreview({ id, request, continuous }: {
  continuous:boolean;
  id: string;
  request: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    const load = async () => {
      try {
        const response = await request('/api/transactions/' + encodeURIComponent(id) + (continuous?'/pdf':'/pdf?paper=A4'), { signal: controller.signal });
        if (!response.ok || !response.headers.get('Content-Type')?.includes('application/pdf')) throw new Error();
        const blob = await readArsPdf(response);
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, request, continuous]);
  return url
    ? <iframe title={continuous?"240 × 270 mm customer invoice":"A4 customer invoice"} src={url + '#view=FitH'} className="w-full h-[65vh] rounded border border-slate-200" />
    : <p role="status">{failed ? 'Preview unavailable. Use Download PDF below to open this invoice.' : 'Loading invoice…'}</p>;
}

interface POSViewProps {
  onSetPrice?:(id:string,mode:BillingMode)=>void;
  requestedBuyer?:string;
  billingPaused?: boolean;
  pauseGeneration?: {readonly current:number};
  products: Product[];
  customers: Customer[];
  employees: Employee[];
  cashierName: string;
  draftOwner: string;
  currentRole: 'Super Admin' | 'Store Manager' | 'Cashier' | 'Inventory Staff';
  taxConfig?: StoreSettings;
  onRefreshDb: () => void;
  authToken: string;
}

export default function POSView({
  onSetPrice,
  requestedBuyer,
  billingPaused=false,
  pauseGeneration,
  products,
  customers,
  employees,
  cashierName,
  draftOwner,
  currentRole,
  taxConfig = { taxRate: 18, storeName: 'ARS Distributors', currency: 'LKR', invoicePrefix: 'SL-INV' },
  onRefreshDb,
  authToken,
}: POSViewProps) {
  const openFinder=React.useContext(FinderContext);
  const INVOICE_COPY_TYPE_OPTIONS: InvoiceCopyType[] = [
    'Duplicate Copy',
    'Office Copy',
    'Accounts Copy',
    'Delivery Copy',
    'Store Copy',
    'Reprinted Invoice',
  ];

  const escapeHtml = (input: string) =>
    String(input ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');


  const currencySymbol = 'Rs.';
  const formatMoney = (amount: number) => `${currencySymbol}${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const activeShopProfile = (taxConfig.shopProfiles || []).find((shop) => shop.id === taxConfig.activeShopId);
  const activeShopName = (activeShopProfile?.name || (taxConfig.shopProfiles?.length?'Business':taxConfig.storeName)).replace(/^ARS (?:Hardware|Distribution|Distributor)$/i, 'ARS Distributors');
  const shopAddress = (activeShopProfile ? activeShopProfile.address : taxConfig.address) || '';
  const shopPhone = (activeShopProfile ? activeShopProfile.phone : taxConfig.phone) || '';
  const invoiceCompanyMeta = {
    companyLegalName: arsDisplayName(activeShopProfile?.invoiceCompanyMeta?.companyLegalName || activeShopName),
    companyTagline: activeShopProfile?.invoiceCompanyMeta?.companyTagline || 'Imports & Wholesale Distribution',
    businessRegistrationNo: activeShopProfile?.invoiceCompanyMeta?.businessRegistrationNo || '',
    vatRegistrationNo: activeShopProfile?.invoiceCompanyMeta?.vatRegistrationNo || '',
    tinNo: activeShopProfile?.invoiceCompanyMeta?.tinNo || '',
    supportPhone: activeShopProfile?.invoiceCompanyMeta?.supportPhone || '',
    supportEmail: activeShopProfile?.invoiceCompanyMeta?.supportEmail || '',
    websiteUrl: activeShopProfile?.invoiceCompanyMeta?.websiteUrl || '',
    socialLinks: activeShopProfile?.invoiceCompanyMeta?.socialLinks || '',
  };
  const shopLogoUrl = documentLogo(activeShopName,taxConfig.shopProfiles?.length?activeShopProfile?.logoUrl:taxConfig.logoUrl);
  const isAdminSeller = currentRole === 'Super Admin' || currentRole === 'Store Manager';
  const printFormat = activeShopProfile?.printFormat || 'a4';
  const normalizedShopName = String(activeShopName || '').toLowerCase();
  const isWholesaleShop = String(activeShopProfile?.id || '') === 'shop-2'
    || normalizedShopName.includes('wholesale')
    || normalizedShopName.includes('ars pvt') || isArsPrintBrand(activeShopName);
  const defaultPrintFormat: 'a4' | 'thermal' = isWholesaleShop ? 'a4' : (printFormat === 'thermal' ? 'thermal' : 'a4');
  const printableShopLogoUrl = shopLogoUrl
    ? (() => {
        try {
          return new URL(shopLogoUrl, window.location.origin).href;
        } catch {
          return shopLogoUrl;
        }
      })()
    : '';
  const printableShopLogoMarkup = printableShopLogoUrl
    ? `<img src="${escapeHtml(printableShopLogoUrl)}" alt="Store logo" style="display:block;max-width:120px;max-height:56px;object-fit:contain;margin:0 0 8px;" />`
    : '';
  const thermalShopLogoMarkup = printableShopLogoUrl
    ? `<img src="${escapeHtml(printableShopLogoUrl)}" alt="Store logo" style="display:block;max-width:72px;max-height:36px;object-fit:contain;margin:0 auto 6px;" />`
    : '';
  const authFetch = useCallback((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${authToken}`);
    if (taxConfig.activeShopId) {
      headers.set('X-Shop-Id', taxConfig.activeShopId);
    }
    if (!headers.has('Content-Type') && init?.body) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...init, headers });
  }, [authToken, taxConfig.activeShopId]);
  // Search & Filter
  const [searchTerm, setSearchTerm] = useState('');
  const layoutKey=taxConfig.activeShopId&&draftOwner?'ars:billing-layout:v1:'+encodeURIComponent(draftOwner)+':'+encodeURIComponent(taxConfig.activeShopId):'';
  const [billingLayout,setBillingLayout]=useState<'wholesale'|'grid'|'quick'>(()=>{try{return billingLayoutPreference(layoutKey?localStorage.getItem(layoutKey):null);}catch{return 'wholesale';}});
  const expandedInvoice=billingLayout==='quick';
  const wholesaleLayout=billingLayout==='wholesale';
  const wideInvoice=expandedInvoice||wholesaleLayout;
  useEffect(()=>{try{if(layoutKey)localStorage.setItem(layoutKey,billingLayout);}catch{/* Preference is optional. */}},[layoutKey,billingLayout]);
  const [showInvoiceProducts, setShowInvoiceProducts] = useState(false);
  const [activeMobileView, setActiveMobileView] = useState<'catalog' | 'cart'>('cart');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedVariantByProduct, setSelectedVariantByProduct] = useState<Record<string, string>>({});
  const [unitPickerProductId, setUnitPickerProductId] = useState<string | null>(null);
  const unitPickerDialog=React.useRef<HTMLDialogElement>(null);
  const [pickerQuantities, setPickerQuantities] = useState<Record<string,string>>({});
  const [pickerRates, setPickerRates] = useState<Record<string,string>>({});
  const [pickerTiers,setPickerTiers]=useState<Record<string,SellingPriceTier>>({});
  const [cut,setCut]=useState<{id:string;value:string;editing:boolean}|null>(null);
  const measuredProduct=cut?products.find(p=>p.id===cut.id&&p.shopId===taxConfig.activeShopId):undefined;
  const [priceEditKey, setPriceEditKey] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [priceReason, setPriceReason] = useState('');
  const [pickerPriceReason, setPickerPriceReason] = useState('');

  // Drafts are tab-local and scoped to the authenticated operator and shop.
  const draftKey = taxConfig.activeShopId && draftOwner ? `ars:invoice-draft:v1:${encodeURIComponent(draftOwner)}:${encodeURIComponent(taxConfig.activeShopId)}` : '';
  const [restoredDraft] = useState(() => {
    try {
      const raw = draftKey && sessionStorage.getItem(draftKey);
      const value = raw ? JSON.parse(raw) : null;
      return value && Array.isArray(value.cart) ? value : null;
    } catch { return null; }
  });
  const [checkoutUncertain, setCheckoutUncertain] = useState<boolean>(Boolean(restoredDraft?.pending));
  const [pendingCheckoutBody,setPendingCheckoutBody]=useState<string|null>(typeof restoredDraft?.requestBody==='string'?restoredDraft.requestBody:null);
  const checkoutLock=React.useRef(false);
  const confirmation=useConfirmationDialog();
  const [pendingPrint,setPendingPrint]=useState<boolean>(restoredDraft?.printAfterSave!==false);
  const [draftSaved, setDraftSaved] = useState(false);
  // Customer & Cart states
  // Never silently assign an invoice to the first customer in the database.
  const [selectedCustomer, setSelectedCustomer] = useState<Customer>(() =>
    initialInvoiceCustomer(restoredDraft, requestedBuyer, taxConfig.activeShopId, customers) || {
    id: '', name: '', phone: '', email: '', address: '',
    loyaltyBalance: 0, purchaseCount: 0,
  });
  // The first receipt lookup must see the same customer details as later renders.
  const billingField = (value?: string) => {
    const text = String(value || '').trim();
    return text === '-' ? '' : text;
  };
  const [billingCustomerName, setBillingCustomerName] = useState<string>(()=>billingField(selectedCustomer.name));
  const [customerSearch, setCustomerSearch] = useState('');
  const [billingCustomerPhone, setBillingCustomerPhone] = useState<string>(()=>billingField(selectedCustomer.phone));
  const [billingCustomerAddress, setBillingCustomerAddress] = useState<string>(()=>billingField(selectedCustomer.address));
  const [selectedSalesRepId, setSelectedSalesRepId] = useState<string>(restoredDraft?.repId || '');
  const activeSalesReps = employees.filter(rep => rep.shopId === taxConfig.activeShopId && rep.name.trim());
  const [cart, setCart] = useState<CartItem[]>(restoredDraft?.cart || []);
  const [editingDescriptionKey, setEditingDescriptionKey] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>(restoredDraft?.discountMode === 'percent' ? 'percent' : 'amount');
  const [discountInput, setDiscountInput] = useState<string>(restoredDraft?.discountInput || '0');
  const managerFinancialPosting=['Super Admin','Store Manager'].includes(currentRole);
  const restoredPayment=restoreLocalInvoicePayment(restoredDraft,managerFinancialPosting);
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Credit Card' | 'Debit Card' | 'QR Code' | 'Bank Transfer' | 'Mobile Wallet' | 'Credit Account'>(!restoredDraft&&selectedCustomer.billingMode==='retail'?'Cash':restoredPayment.method);
  const [chequeSelected,setChequeSelected]=useState<boolean>(managerFinancialPosting&&restoredDraft?.chequeSelected===true);
  type ChequeDraft={chequeNumber:string;issuingBank:string;drawerName:string;dueDate:string;note:string;amount:string};
  const blankCheque=():ChequeDraft=>({chequeNumber:'',issuingBank:'',drawerName:'',dueDate:'',note:'',amount:''});
  const [chequeRows,setChequeRows]=useState<ChequeDraft[]>(()=>Array.isArray(restoredDraft?.chequeRows)&&restoredDraft.chequeRows.length>0&&restoredDraft.chequeRows.length<=20?restoredDraft.chequeRows:[{...blankCheque(),...restoredDraft?.chequeDetails}]);
  const [multipleChequeAmounts,setMultipleChequeAmounts]=useState<boolean>(restoredDraft?.multipleChequeAmounts===true);
  const [mixedSelected,setMixedSelected]=useState<boolean>(managerFinancialPosting&&restoredDraft?.mixedSelected===true);
  const [mixedCash,setMixedCash]=useState<string>(typeof restoredDraft?.mixedCash==='string'?restoredDraft.mixedCash:'');
  const [mixedBank,setMixedBank]=useState<string>(typeof restoredDraft?.mixedBank==='string'?restoredDraft.mixedBank:'');
  const [mixedCashAccount,setMixedCashAccount]=useState<string>(typeof restoredDraft?.mixedCashAccount==='string'?restoredDraft.mixedCashAccount:'');
  const [mixedBankAccount,setMixedBankAccount]=useState<string>(typeof restoredDraft?.mixedBankAccount==='string'?restoredDraft.mixedBankAccount:'');
  const mixedCheckout=managerFinancialPosting&&paymentMethod==='Credit Account'&&mixedSelected;
  const directCheque=managerFinancialPosting&&paymentMethod==='Credit Account'&&chequeSelected;
  const resetMixed=()=>{setMixedSelected(false);setMixedCash('');setMixedBank('');setMixedCashAccount('');setMixedBankAccount('');};
  const [creditDueDate,setCreditDueDate]=useState<string>(typeof restoredDraft?.creditDueDate==='string'?restoredDraft.creditDueDate:'');
  const [creditEvidence,setCreditEvidence]=useState<string>(typeof restoredDraft?.creditEvidence==='string'?restoredDraft.creditEvidence:'');
  const creditToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const activeCreditTerms=managerFinancialPosting&&paymentMethod==='Credit Account';

  const invalidCreditTerms=activeCreditTerms&&Boolean(creditDueDate||creditEvidence.trim())&&(!creditDueDate||creditDueDate<creditToday||!creditEvidence.trim()||creditEvidence.trim().length>500);
  const [invoiceAccounts,setInvoiceAccounts]=useState<{id:string;name:string;kind:string;active:boolean;balance:number}[]>([]);
  const [invoiceAccountId,setInvoiceAccountId]=useState(restoredPayment.accountId);
  const restoreAccount=React.useRef<{method:string;id:string}|null>(restoredPayment.accountId?{method:restoredPayment.method,id:restoredPayment.accountId}:null);
  const [invoiceAccountsLoading,setInvoiceAccountsLoading]=useState(false);
  const [invoiceAccountsError,setInvoiceAccountsError]=useState('');
  const needsInvoiceAccount=managerFinancialPosting&&['Cash','Bank Transfer'].includes(paymentMethod);
  const matchingInvoiceAccounts=invoiceAccounts.filter(a=>a.active&&a.kind===(paymentMethod==='Cash'?'Office Cash':'Bank'));
  const selectedInvoiceAccount=matchingInvoiceAccounts.find(a=>a.id===invoiceAccountId);
  useEffect(()=>{
    const recovered=restoreAccount.current;
    restoreAccount.current=null;
    setInvoiceAccountId(recovered?.method===paymentMethod?recovered.id:'');setInvoiceAccounts([]);setInvoiceAccountsError('');
    if(!needsInvoiceAccount&&!mixedCheckout){setInvoiceAccountsLoading(false);return;}
    const controller=new AbortController();setInvoiceAccountsLoading(true);
    authFetch('/api/financial-accounts',{signal:controller.signal,cache:'no-store'}).then(async r=>{
      const data=await r.json();if(!r.ok||!Array.isArray(data))throw Error(data.error||'Unable to load financial accounts.');
      if(!controller.signal.aborted)setInvoiceAccounts(data);
    }).catch(e=>{if(!controller.signal.aborted)setInvoiceAccountsError(e.message);}).finally(()=>{if(!controller.signal.aborted)setInvoiceAccountsLoading(false);});
    return ()=>controller.abort();
  },[needsInvoiceAccount,mixedCheckout,paymentMethod,authFetch]);
  const printerScope=taxConfig.activeShopId?encodeURIComponent(taxConfig.activeShopId)+':'+encodeURIComponent(draftOwner||'desktop'):'';
  const [wholesaleMetaDraft, setWholesaleMetaDraft] = useState<Record<string,string>>({
    transportCharges: '',
    deliveryCharges: '',
    warrantyInformation: '',
    dispatchMethod: '',
    vehicleNumber: '',
    deliveryNoteNumber: '',
    batchNumber: '',
    supplierReference: '',
    deliveryStatus: '',
    ...(!restoredDraft&&selectedCustomer.billingMode&&(isAdminSeller||selectedCustomer.billingMode==='retail')
       ?{billingMode:selectedCustomer.billingMode,receiptFormat:preferredReceipt(printerScope,selectedCustomer.billingMode)}:{}),
    ...restoredDraft?.wholesaleMeta,
  });
  const billingMode=isBillingMode(wholesaleMetaDraft.billingMode)?wholesaleMetaDraft.billingMode:undefined;
  const retail=billingMode==='retail';
  const walkIn=retail&&!selectedCustomer.id;
  const receiptFormat=wholesaleMetaDraft.receiptFormat==='thermal58'?'thermal58':wholesaleMetaDraft.receiptFormat==='thermal'?'thermal':
    wholesaleMetaDraft.receiptFormat==='a4'?'a4':retail?'thermal':defaultPrintFormat;
  const modeLabel=billingMode?billingMode[0].toUpperCase()+billingMode.slice(1):'Retail';
  const missingRate=(source:Parameters<typeof catalogRate>[0])=>{
    if(!billingMode)return false;
    try{catalogRate(source,billingMode);return false;}catch{return true;}
  };
  const priceShortcut=(product:Product,source:Parameters<typeof catalogRate>[0],picker=false)=>{
    if(!isAdminSeller||!onSetPrice||!billingMode||billingPaused)return null;
    if(!(product.sharedStockUnits?product.sharedStockUnits.units.some(missingRate):missingRate(source)))return null;
    return <button type="button" disabled={checkoutUncertain||isSubmitting||savedBusy}
      className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-950"
      aria-label={'Set '+modeLabel+' price for '+product.name}
      onClick={async e=>{
        e.stopPropagation();
        if(!picker){onSetPrice(product.id,billingMode);return;}
        if(Object.values(pickerQuantities).some(q=>Number(q)>0)){
          if(!await confirmation.ask({title:'Open product prices?',message:'Quantities entered here will be cleared. Items already on your invoice stay on the bill.',confirmLabel:'Open prices'}))return;
          await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        }
        if(!unitPickerDialog.current?.open)return;
        pendingPrice.current={id:product.id,mode:billingMode};
        setUnitPickerProductId(null);
      }}>Set price</button>;
  };
  const catalogLabel=(source:Parameters<typeof catalogRate>[0])=>{
    try{return formatMoney(billingMode?catalogRate(source,billingMode):source.sellingPrice);}
    catch{return modeLabel+' price not configured';}
  };
  const switchMode=async(mode:BillingMode)=>{
    if(billingPaused||checkoutLock.current||checkoutUncertain||isSubmitting||savedAction.current||savedBusy)return false;
    if(mode==='retail'&&!selectedCustomer.id&&(chequeSelected||mixedSelected||creditDueDate||creditEvidence)){
      notify.warning('Clear credit arrangements or select a registered customer before switching.');return false;
    }
    try{
      const next=repriceInvoice(cart,mode,isAdminSeller,products);
      if(cart.some(line=>!line.priceTier&&line.customUnitPrice!==undefined)&&
        !await confirmation.ask({title:'Replace agreed prices?',message:'Switching to '+mode+' replaces manually agreed prices on this bill. Quantities and discounts stay the same.',confirmLabel:'Replace prices'}))return false;
      if(checkoutLock.current||savedAction.current)return false;
      setCart(next);
      setWholesaleMetaDraft(old=>({...old,billingMode:mode,receiptFormat:preferredReceipt(printerScope,mode),cashTendered:''}));
      if(mode==='retail'&&paymentMethod==='Credit Account'&&!chequeSelected&&!mixedSelected&&!creditDueDate&&!creditEvidence)setPaymentMethod('Cash');
      return true;
    }catch(error){notify.warning((error as Error).message);return false;}
  };
  const persistDraft = (pending = checkoutUncertain, requestBody = pendingCheckoutBody, printAfterSave=pendingPrint) => {
    if (!draftKey) return false;
    try {
      if (!draftHasWork && !pending && !requestBody) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify({
        cart, customer: selectedCustomer, repId: selectedSalesRepId,
        discountMode, discountInput, paymentMethod, invoiceAccountId, creditDueDate, creditEvidence, chequeSelected,chequeRows,multipleChequeAmounts,mixedSelected,mixedCash,mixedBank,mixedCashAccount,mixedBankAccount, wholesaleMeta: wholesaleMetaDraft, pending, requestBody:pending?requestBody:null, printAfterSave,
      }));
      return true;
    } catch { return false; }
  };
  const [barcodeBuffer, setBarcodeBuffer] = useState('');
  const [barcodeNotification, setBarcodeNotification] = useState<{ msg: string; type: 'ok' | 'err' } | null>(null);
  const [lastScannedItem, setLastScannedItem] = useState<{ label: string; code: string } | null>(null);
  const [showQRFeature, setShowQRFeature] = useState(false);

  // Completed transaction receipt modal
  const [receiptModel, setReceiptModel] = useState<SalesTransaction | null>(null);
  const effectivePrintFormat=receiptModel?(receiptModel.wholesaleMeta?.receiptFormat??defaultPrintFormat):receiptFormat;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);

  // Durable saved copy is distinct from the tab-local exact checkout retry.
  const [savedInvoice,setSavedInvoice]=useState<SavedInvoiceDraft|null|undefined>(undefined);
  const [savedAttached,setSavedAttached]=useState(false);
  const [savedBusy,setSavedBusy]=useState(true);
  const [savedError,setSavedError]=useState('');
  const savedGeneration=React.useRef(0);
  const savedAction=React.useRef(false);
  const [held,setHeld]=useState('');
  const buyerDecision=React.useRef(false);
  const [movingDraft,setMovingDraft]=useState(false);
  const coldRecovery=React.useRef('');
  const recoverOpenEditor=React.useRef(false);
  const refreshSavedInvoice=useCallback(async()=>{
    const generation=++savedGeneration.current;
    setSavedBusy(true);setSavedError('');
    try{
      const r=await authFetch('/api/invoice-draft',{cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw Error('Unable to verify saved invoice drafts.');
      const value=await r.json();
      if(generation!==savedGeneration.current)return;
      setHeld(r.headers?.get?.('X-Held-Invoice')||'');
      let verified=value===null?null:validateSavedInvoiceDraft(value);
      // A cold start may have no tab-local checkout body. Only this owner's
      // durable prepared draft can qualify, never a different window's edits.
      if(verified?.checkoutRevision&&!restoredDraft?.pending&&(!restoredDraft||recoverOpenEditor.current)){
        if(verified.checkoutRevision===verified.revision){
          const result=await resolveInvoiceDraft(verified.revision,authFetch,AbortSignal.timeout(12000));
          if(generation!==savedGeneration.current)return;
          if(!result)throw Error('Checkout status unavailable.');
          verified=validateSavedInvoiceDraft(result);
        }
        coldRecovery.current=verified.revision;
      }
      if(recoverOpenEditor.current&&verified)coldRecovery.current=verified.revision;
      recoverOpenEditor.current=false;
      setSavedInvoice(verified);setSavedAttached(false);
    }catch{if(generation===savedGeneration.current){setSavedInvoice(undefined);setSavedAttached(false);setSavedError('Saved draft status unavailable. Reload before continuing.');}}
    finally{if(generation===savedGeneration.current)setSavedBusy(false);}
  },[authFetch]);
  useEffect(()=>{void refreshSavedInvoice();return()=>{savedGeneration.current++;};},[refreshSavedInvoice]);
  const pausedBefore=React.useRef(billingPaused);
  useEffect(()=>{
    if(pausedBefore.current&&!billingPaused&&!checkoutUncertain&&!isSubmitting&&!savedAction.current&&(savedError||savedBusy)){
      recoverOpenEditor.current=true;
      void refreshSavedInvoice();
    }
    pausedBefore.current=billingPaused;
  },[billingPaused,checkoutUncertain,isSubmitting,savedError,savedBusy,refreshSavedInvoice]);
  // Keep the cart mounted and locally saved. A confirmation that was open
  // when billing paused must never submit after the connection returns.
  const draftCanCheckout=canCheckoutWithSavedDraft(savedInvoice,savedAttached,savedBusy,savedError)&&!billingPaused;
  const makeEditableDraft=():EditableInvoiceDraft=>({
    schema:1,lines:snapshotInvoiceLines(cart),customerId:selectedCustomer.id,salesRepId:selectedSalesRepId,
    customerName:billingCustomerName,customerPhone:billingCustomerPhone,customerAddress:billingCustomerAddress,
    discountMode,discountInput,paymentMethod,invoiceAccountId,creditDueDate,creditEvidence,wholesaleMeta:wholesaleMetaDraft,
    chequeSelected,chequeRows,multipleChequeAmounts,mixedSelected,mixedCash,mixedBank,mixedCashAccount,mixedBankAccount
  });
  // Session storage is a temporary editing aid, not a confirmed database save.
  const durableDraftMatches=!!savedAttached&&!!savedInvoice&&sameEditableDraft(makeEditableDraft(),savedInvoice.draft);
  const draftHasWork=invoiceDraftHasWork(makeEditableDraft());
  React.useLayoutEffect(() => {
    setDraftSaved(persistDraft());
  }, [draftKey, cart, selectedCustomer, selectedSalesRepId, billingCustomerName,billingCustomerPhone,billingCustomerAddress,discountMode, discountInput, paymentMethod, invoiceAccountId, wholesaleMetaDraft, creditDueDate,creditEvidence,chequeSelected,chequeRows,multipleChequeAmounts,mixedSelected,mixedCash,mixedBank,mixedCashAccount,mixedBankAccount,checkoutUncertain,pendingCheckoutBody,pendingPrint]);
  const draftStatusText=checkoutUncertain?'Checkout needs review':savedBusy?'Checking draft…':savedError?'Save status needs review':savedInvoice&&!savedAttached?'Saved draft to restore':durableDraftMatches?'Saved to database':!draftHasWork?'No draft yet':draftSaved?'Session copy only · Save draft':'Unsaved changes';
  const saveEditableDraft=async(automatic=false)=>{
    if(!draftCanCheckout||checkoutUncertain||checkoutLock.current||isSubmitting||savedAction.current||!draftHasWork)return false;
    savedAction.current=true;autoSaving.current=automatic;setSavedBusy(true);
    const generation=++savedGeneration.current;
    try{
      const snapshot=makeEditableDraft();
      const r=await authFetch('/api/invoice-draft',{method:'PUT',body:JSON.stringify({draft:snapshot,expectedRevision:savedInvoice?.revision??null})});
      if(!r.ok)throw Error('Save could not be confirmed. Reload saved drafts before retrying.');
      const value=await r.json();
      if(value.state!=='saved')throw Error('Save could not be confirmed.');
      const verified=validateSavedInvoiceDraft(value);
      if(!sameEditableDraft(verified.draft,snapshot))throw Error('Saved draft differs. Reload the saved copy before continuing.');
      if(generation!==savedGeneration.current)return false;
      setSavedInvoice(verified);setSavedAttached(true);setSavedError('');if(!automatic)notify.success('Invoice draft saved. No sale or stock change was posted.');return true;
    }catch(e){if(generation===savedGeneration.current){setSavedError(e instanceof Error?e.message:'Unable to confirm draft save.');notify.warning('Your current work is still open. Check saved draft status before retrying.');}return false;}
    finally{autoSaving.current=false;savedAction.current=false;if(generation===savedGeneration.current)setSavedBusy(false);}
  };
  // Coalesce edits into a single revision-checked PUT. Never replace an
  // unattached saved draft, resend a checkout, or retry an uncertain save.
  const pausedSnapshot=React.useRef<string|null>(null);
  const autoSaving=React.useRef(false);
  const editableSnapshot=JSON.stringify(makeEditableDraft());
  React.useLayoutEffect(()=>{
    if(pausedSnapshot.current!==editableSnapshot)pausedSnapshot.current=null;
    if(!cart.length||!draftKey||!draftHasWork||durableDraftMatches||!draftCanCheckout||
       savedBusy||savedError||savedAction.current||checkoutUncertain||pendingCheckoutBody||
       checkoutLock.current||isSubmitting||pausedSnapshot.current===editableSnapshot)return;
    const timer=window.setTimeout(()=>{
      if(savedAction.current||checkoutLock.current||confirmation.request)return;
      void saveEditableDraft(true);
    },350);
    return ()=>window.clearTimeout(timer);
  },[draftKey,editableSnapshot,draftHasWork,durableDraftMatches,draftCanCheckout,savedBusy,savedError,
     checkoutUncertain,pendingCheckoutBody,isSubmitting,savedInvoice,savedAttached,confirmation.request]);
  // Native close checks the live editor, not only the asynchronously persisted cart.
  // Explicit discard clears the editable workspace, never the saved database copy.
  React.useLayoutEffect(()=>{
    if(!draftKey)return;
    try{return desktopCloseBridge().register({
      key:draftKey,
      inspect:()=>{
        if(checkoutUncertain||pendingCheckoutBody||checkoutLock.current||isSubmitting)return 'unconfirmed';
        if(savedAction.current)return 'busy';
        if(document.querySelector('[aria-modal="true"],dialog[open]'))return 'busy';
        if(!draftHasWork)return 'clean';
        if(savedAttached&&savedInvoice&&sameEditableDraft(makeEditableDraft(),savedInvoice.draft))return 'clean';
        return 'dirty';
      },
      leave:()=>{
        // Only retire this editor's temporary copy once the current draft is
        // confirmed in the database. Never remove another scope or pending sale.
        if(checkoutUncertain||pendingCheckoutBody||checkoutLock.current||isSubmitting||savedAction.current)return false;
        if(savedAttached&&savedInvoice&&sameEditableDraft(makeEditableDraft(),savedInvoice.draft)){
          try{sessionStorage.removeItem(draftKey);return sessionStorage.getItem(draftKey)===null;}catch{return false;}
        }
        return !draftHasWork;
      },
      resolve:async(choice:string)=>{
        if(checkoutUncertain||pendingCheckoutBody||checkoutLock.current||isSubmitting||savedAction.current)return false;
        if(choice==='save')return await saveEditableDraft();
        if(choice!=='discard')return false;
        try{sessionStorage.removeItem(draftKey);if(sessionStorage.getItem(draftKey)!==null)return false;}catch{return false;}
        setCart([]);setSelectedCustomer({id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
        setSelectedSalesRepId('');setBillingCustomerName('');setBillingCustomerPhone('');setBillingCustomerAddress('');
        setDiscountMode('amount');setDiscountInput('0');setPaymentMethod('Credit Account');setInvoiceAccountId('');
        setCreditDueDate('');setCreditEvidence('');setChequeSelected(false);setChequeRows([blankCheque()]);setMultipleChequeAmounts(false);resetMixed();
        setWholesaleMetaDraft({transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:''});
        setSavedAttached(false);setIsReviewOpen(false);setReceiptModel(null);setEditingDescriptionKey(null);setDescriptionDraft('');
        return true;
      }
    });}catch{/* Native host refuses an unverifiable close. */}
  });
  const restoreEditableDraft=async(automatic=false)=>{
    if(!savedInvoice||savedBusy||savedError||checkoutUncertain||checkoutLock.current||isSubmitting||savedAction.current)return;
    const generation=savedGeneration.current, draft=savedInvoice.draft;
    try{
      const restored=restoreInvoiceLines(draft,products,taxConfig.activeShopId||'',managerFinancialPosting);
      const customer=draft.customerId?customers.find(c=>c.id===draft.customerId&&c.id!=='cust-walkin'&&c.shopId===taxConfig.activeShopId):undefined;
      if(draft.customerId&&!customer)throw Error('Saved customer is unavailable in this shop. Draft retained.');
      if(draft.salesRepId&&!employees.some(e=>e.id===draft.salesRepId&&e.shopId===taxConfig.activeShopId))throw Error('Saved Sales Representative is unavailable. Draft retained.');
      if(!managerFinancialPosting&&(draft.chequeSelected||draft.mixedSelected||draft.creditDueDate||draft.creditEvidence||draft.invoiceAccountId))throw Error('Saved payment arrangement requires manager authorization. Draft retained.');
      const issue=stockIssue(restored.cart);
      const notes=[...restored.warnings,...(issue?[issue]:[])];
      if(automatic&&notes.length){notify.warning('Stock or prices changed. Review the saved invoice before continuing.');return;}
      if(!automatic&&!await confirmation.ask({title:'Recover saved invoice draft',message:'Open this saved copy for editing? Current editor values will be replaced. '+ 'No invoice will be posted. Review current stock, prices and payment details before checkout.'+(notes.length?' '+notes.slice(0,4).join(' '):''),confirmLabel:'Continue editing',facts:[{label:'Saved lines',value:String(restored.cart.length)}]}))return;
      if(generation!==savedGeneration.current||checkoutLock.current||savedAction.current)return;
      setBillingCustomerName(draft.customerName??customer?.name??'');setBillingCustomerPhone(draft.customerPhone??customer?.phone??'');setBillingCustomerAddress(draft.customerAddress??customer?.address??'');
      setCart(restored.cart);setSelectedCustomer(customer||{id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
      setSelectedSalesRepId(draft.salesRepId||'');setDiscountMode(draft.discountMode);setDiscountInput(draft.discountInput);
      setPaymentMethod(draft.paymentMethod);if(draft.paymentMethod!==paymentMethod)restoreAccount.current={method:draft.paymentMethod,id:draft.invoiceAccountId||''};
      setInvoiceAccountId(draft.invoiceAccountId||'');setCreditDueDate(draft.creditDueDate||'');setCreditEvidence(draft.creditEvidence||'');
      setChequeSelected(draft.chequeSelected===true);setChequeRows(draft.chequeRows?.length?draft.chequeRows.map(row=>({...blankCheque(),...row})):[blankCheque()]);
      setMultipleChequeAmounts(draft.multipleChequeAmounts===true);setMixedSelected(draft.mixedSelected===true);
      setMixedCash(draft.mixedCash||'');setMixedBank(draft.mixedBank||'');setMixedCashAccount(draft.mixedCashAccount||'');setMixedBankAccount(draft.mixedBankAccount||'');
      setWholesaleMetaDraft({transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:'',...draft.wholesaleMeta});
      setSavedAttached(true);setReceiptModel(null);setIsReviewOpen(false);setSetupDialog(null);
      if(notes.length)notify.warning('Draft restored. Review current catalog and stock before finalizing.');else notify.success('Saved invoice draft restored for editing.');
    }catch(e){notify.warning(e instanceof Error?e.message:'Unable to restore saved invoice draft.');}
  };
  const deleteEditableDraft=async()=>{
    if(billingPaused||!savedInvoice||savedBusy||savedError||checkoutUncertain||checkoutLock.current||isSubmitting||savedAction.current)return;
    const atConfirmation=pauseGeneration?.current;
    const generation=savedGeneration.current,revision=savedInvoice.revision;
    if(!await confirmation.ask({title:'Delete saved invoice copy',message:'Remove this saved unpaid draft from the database? The currently open editing workspace will not be cleared, and no invoice or stock transaction is affected.',confirmLabel:'Delete saved copy',destructive:true}))return;
    if(atConfirmation!==pauseGeneration?.current||generation!==savedGeneration.current||savedAction.current||checkoutLock.current)return;
    savedAction.current=true;setSavedBusy(true);const operation=++savedGeneration.current;
    try{
      const r=await authFetch('/api/invoice-draft',{method:'DELETE',body:JSON.stringify({expectedRevision:revision})});
      if(!r.ok||(await r.json()).state!=='discarded')throw Error('Deletion could not be confirmed. Reload saved drafts.');
      if(operation===savedGeneration.current){pausedSnapshot.current=editableSnapshot;setSavedInvoice(null);setSavedAttached(false);setSavedError('');notify.success('Saved copy deleted. Current editing work is unchanged.');}
    }catch(e){if(operation===savedGeneration.current)setSavedError(e instanceof Error?e.message:'Unable to confirm draft deletion.');}
    finally{savedAction.current=false;if(operation===savedGeneration.current)setSavedBusy(false);}
  };

  // A portal escapes the animated workspace's containing block and stacking context.
  useEffect(() => {
    if (!isReviewOpen) return;
    const body = document.body;
    const root = document.getElementById('root');
    const main = root?.querySelector('main');
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const bodyOverflow = body.style.overflow;
    const mainOverflow = main?.style.overflow;
    const previousInert = root?.inert;
    body.style.overflow = 'hidden';
    if (main) main.style.overflow = 'hidden';
    if (root) root.inert = true;
    document.getElementById('pos-review-dialog')?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || document.querySelector('dialog[open]')) return;
      const dialog = document.getElementById('pos-review-dialog');
      if (!dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]')).filter(el => el.getClientRects().length > 0);
      if (!controls.length) { event.preventDefault(); dialog.focus(); return; }
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => {
      document.removeEventListener('keydown', trapFocus);
      body.style.overflow = bodyOverflow;
      if (main) main.style.overflow = mainOverflow || '';
      if (root) root.inert = previousInert ?? false;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isReviewOpen]);
  useEffect(() => {
    if (!isReviewOpen || isSubmitting) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setIsReviewOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isReviewOpen, isSubmitting]);
  const [setupDialog, setSetupDialog] = useState<'customer' | 'representative' | null>(null);
  const [draftCustomerId, setDraftCustomerId] = useState('');
  const [draftRepId, setDraftRepId] = useState('');
  const resetEditor=(buyer?:Customer)=>{
      try{if(draftKey)sessionStorage.removeItem(draftKey);}catch{notify.error('Unable to clear the saved draft.');return false;}
      setSavedAttached(false);setCart([]);setSelectedCustomer(buyer||{id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
      setSelectedSalesRepId('');setBillingCustomerName(billingField(buyer?.name));setBillingCustomerPhone(billingField(buyer?.phone));setBillingCustomerAddress(billingField(buyer?.address));
      setDiscountMode('amount');setDiscountInput('0');setPaymentMethod('Credit Account');setInvoiceAccountId('');setCreditDueDate('');setCreditEvidence('');setChequeSelected(false);setChequeRows([blankCheque()]);setMultipleChequeAmounts(false);resetMixed();setPendingPrint(true);
      setWholesaleMetaDraft({transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:'',...(buyer?.billingMode&&(isAdminSeller||buyer.billingMode==='retail')?{billingMode:buyer.billingMode,receiptFormat:preferredReceipt(printerScope,buyer.billingMode)}:{})});
      setIsReviewOpen(false);setReceiptModel(null);setEditingDescriptionKey(null);setDescriptionDraft('');
      setDraftCustomerId('');setDraftRepId('');setCustomerSearch('');setSetupDialog(buyer?null:'customer');
      return true;
  };
  const moveDraft=async(move:'hold'|'resume',buyer?:Customer)=>{
    if(savedAction.current||checkoutLock.current||savedBusy||billingPaused||savedError||checkoutUncertain||pendingCheckoutBody||isSubmitting)return;
    if(move==='resume'&&(!held||savedInvoice||draftHasWork))return;
    if(move==='hold'&&(held||savedInvoice?.checkoutRevision))return;
    savedAction.current=true;setSavedBusy(true);setMovingDraft(true);
    const generation=++savedGeneration.current;
    try{
      const send=async(body:object)=>{
        const r=await authFetch('/api/invoice-draft',{method:'PUT',body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(generation!==savedGeneration.current||data.state!=='saved')throw Error();
        return validateSavedInvoiceDraft(data);
      };
      let revision=move==='resume'?held:savedInvoice?.revision;
      if(move==='hold'&&draftHasWork){
        const draft=makeEditableDraft();
        if(savedInvoice&&!savedAttached&&!sameEditableDraft(draft,savedInvoice.draft))throw Error();
        if(!savedInvoice||!sameEditableDraft(draft,savedInvoice.draft)){
          const saved=await send({draft,expectedRevision:revision??null});
          if(!sameEditableDraft(saved.draft,draft))throw Error();
          revision=saved.revision;
        }
      }
      if(!revision)throw Error();
      const moved=await send({move,expectedRevision:revision});
      if(move==='hold'){
        setHeld(moved.revision);setSavedInvoice(null);
        if(!resetEditor(buyer))throw Error();
        notify.success('Invoice held. Resume it after finishing the current bill.');
      }else{
        setHeld('');coldRecovery.current=moved.revision;userWorked.current=false;
        setSavedInvoice(moved);setSetupDialog(null);
      }
    }catch{if(generation===savedGeneration.current)setSavedError('Draft change unconfirmed. Reload saved drafts before continuing.');}
    finally{savedAction.current=false;if(generation===savedGeneration.current){setMovingDraft(false);setSavedBusy(false);}}
  };
  useEffect(()=>{
    if(!requestedBuyer||buyerDecision.current||savedBusy||savedError||billingPaused||checkoutUncertain||pendingCheckoutBody||confirmation.request||isSubmitting)return;
    const next=initialInvoiceCustomer(null,requestedBuyer,taxConfig.activeShopId,customers);
    if(!next)return;
    const local=!!restoredDraft&&draftHasWork;
    const currentId=local?selectedCustomer.id:savedInvoice?.draft.customerId;
    if((!local&&!savedInvoice)||currentId===next.id)return;
    buyerDecision.current=true;
    const current=local?selectedCustomer.name:customers.find(c=>c.id===currentId)?.name;
    const name=current||'walk-in customer';
    const canHold=!held&&!savedInvoice?.checkoutRevision&&(!local||!savedInvoice||savedAttached||sameEditableDraft(makeEditableDraft(),savedInvoice.draft));
    const previous=savedGeneration.current;
    void confirmation.ask({title:'Another invoice is unfinished',
      message:canHold?'Keep the bill for '+name+' separate from '+next.name+'? Only one invoice can be held at a time.':'Finish the existing bill for '+name+' before starting one for '+next.name+'. Your saved work is unchanged.',
      cancelLabel:canHold?'Resume '+name:'Back',confirmLabel:canHold?'Hold & start for '+next.name:'Review current bill',
      facts:[{label:'Current customer',value:name},{label:'Requested customer',value:next.name}]
    }).then(ok=>{
      if(previous!==savedGeneration.current)return;
      if(ok&&canHold)void moveDraft('hold',next);
      else if(!local&&savedInvoice)void restoreEditableDraft(true);
    });
  },[requestedBuyer,savedBusy,savedError,billingPaused,checkoutUncertain,pendingCheckoutBody,isSubmitting,confirmation.request,savedInvoice,held]);
  useEffect(() => {
    const startNewInvoice=async()=>{
      if(isSubmitting || checkoutUncertain || checkoutLock.current || savedBusy || savedAction.current){notify.warning('Resolve the current checkout or draft operation before starting a new invoice.');return;}
      if(document.querySelector('[aria-modal="true"],dialog[open]'))return;
      if(draftHasWork && !await confirmation.ask({title:'Start a new invoice',message:savedInvoice?'Clear the current editing workspace? Any saved database copy is retained. No sale will be posted.':'Discard the current unpaid invoice draft? No sale will be posted.',confirmLabel:'Discard draft',destructive:true,facts:[{label:'Draft lines',value:String(cart.length)}]}))return;
      if(!resetEditor())return;
      notify.success('New invoice started.');
    };
    window.addEventListener('ars:new-invoice',startNewInvoice);
    return ()=>window.removeEventListener('ars:new-invoice',startNewInvoice);
  },[isSubmitting,checkoutUncertain,cart.length,draftKey,savedBusy,savedInvoice,draftHasWork]);
  const [selectedCopyType, setSelectedCopyType] = useState<InvoiceCopyType>('Duplicate Copy');
  const [isLoggingPrint, setIsLoggingPrint] = useState(false);
  const [invoicePrintHistory, setInvoicePrintHistory] = useState<Array<{ copyType: InvoiceCopyType; printSequence: number; printedBy: string; printedAt: string }>>([]);
  const [isLoadingPrintHistory, setIsLoadingPrintHistory] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isLoadingPrintAudit, setIsLoadingPrintAudit] = useState(false);
  const [printAuditRows, setPrintAuditRows] = useState<InvoicePrintAuditRow[]>([]);
  const [printAuditSummary, setPrintAuditSummary] = useState<{ totalRows: number; uniqueInvoices: number; uniquePrintedByCount: number }>({
    totalRows: 0,
    uniqueInvoices: 0,
    uniquePrintedByCount: 0,
  });
  const [auditUserOptions, setAuditUserOptions] = useState<string[]>([]);
  const [emailMode,setEmailMode]=useState<{id:string;managed:boolean;automatic:boolean}|null>(null);
  const [deliveryRefresh,refreshDelivery]=React.useReducer((n:number)=>n+1,0);
  const [delivery,setDelivery]=useState<{id:string;shopId:string;state:string}|null>(null);
  const automaticReceiptId=emailMode?.automatic&&emailMode.id===receiptModel?.id?emailMode.id:null;
  const deliveryState=automaticReceiptId&&delivery?.id===automaticReceiptId&&delivery.shopId===receiptModel?.shopId?delivery.state:'checking';
  const showDelivery=!!automaticReceiptId&&deliveryState!=='none';
  useEffect(()=>{
    setDelivery(null);
    const shopId=receiptModel?.shopId;
    if(!automaticReceiptId||!shopId)return;
    if(taxConfig.activeShopId&&shopId!==taxConfig.activeShopId){
      setDelivery({id:automaticReceiptId,shopId,state:'unavailable'});
      return;
    }
    const controller=new AbortController();
    let active=true;
    const timer=setTimeout(()=>controller.abort(),8000);
    const display=(state:string)=>{if(active)setDelivery({id:automaticReceiptId,shopId,state});};
    void authFetch('/api/transactions/'+encodeURIComponent(automaticReceiptId)+'/invoice-delivery',{signal:controller.signal})
      .then(async response=>{
        const result=await response.json();
        const state=result?.state;
        display(response.ok&&typeof state==='string'&&(state==='none'||Object.hasOwn(invoiceDeliveryMessages,state))?state:'unavailable');
      }).catch(()=>display('unavailable')).finally(()=>clearTimeout(timer));
    return ()=>{active=false;clearTimeout(timer);controller.abort();};
  },[automaticReceiptId,receiptModel?.shopId,taxConfig.activeShopId,authFetch,deliveryRefresh]);
  const [shareEmailTo, setShareEmailTo] = useState('');
  const [shareWhatsAppTo, setShareWhatsAppTo] = useState('');
  const [isSharingEmail, setIsSharingEmail] = useState(false);
  const [isSharingWhatsApp, setIsSharingWhatsApp] = useState(false);
  const [printAuditFilters, setPrintAuditFilters] = useState({
    fromDate: '',
    toDate: '',
    copyType: '' as '' | InvoiceCopyType,
    status: '' as '' | 'Completed' | 'Refunded',
    printedBy: '',
    invoiceNumber: '',
  });

  useEffect(() => {
    setBillingCustomerName(billingField(selectedCustomer.name));
    setBillingCustomerPhone(billingField(selectedCustomer.phone));
    setBillingCustomerAddress(billingField(selectedCustomer.address));
  }, [selectedCustomer.id]);

  const availableWholesaleCustomers = customers.filter((c) => c.id !== 'cust-walkin' && c.shopId === taxConfig.activeShopId && [c.name, c.id, c.phone, c.email, c.address].some((value) => String(value || '').toLowerCase().includes(customerSearch.trim().toLowerCase())));

  const categories = [
    'All',
    ...Array.from(
      new Set(
        products
          .map((product) => product.category.trim())
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right)),
  ];

  // Filter products based on search or Category tab selection
  const filteredProducts = products.filter((product) => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const variantBlob = (product.variants || [])
      .map((variant) => {
        const attrs = Object.entries(variant.attributes || {}).map(([key, value]) => `${key}:${value}`).join(' ');
        return [variant.name, variant.sku, variant.barcode, attrs].join(' ');
      })
      .join(' ')
      .toLowerCase();
    const matchesSearch =
      product.name.toLowerCase().includes(normalizedSearch) ||
      product.sku.toLowerCase().includes(normalizedSearch) ||
      product.barcode.includes(searchTerm) ||
      (!!product.internalCode && isAdminSeller && product.internalCode.toLowerCase().includes(normalizedSearch)) ||
      variantBlob.includes(normalizedSearch);
    const matchesCategory = selectedCategory === 'All' || product.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  useEffect(() => {
    let lastKeyAt = 0;
    let buffer = '';

    const resetNotification = (msg: string, type: 'ok' | 'err') => {
      setBarcodeNotification({ msg, type });
      window.setTimeout(() => setBarcodeNotification(null), 1800);
    };

    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName;
      const isTypingField = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName==='SELECT' || target?.isContentEditable;
      if (isTypingField || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || isSubmitting || checkoutUncertain || document.querySelector('[aria-modal="true"],dialog[open]')) {
        return;
      }

      const now = Date.now();
      const gap = now - lastKeyAt;
      if (gap > 50) {
        buffer = '';
      }
      lastKeyAt = now;

      if (event.key === 'Enter') {
        if (buffer.length >= 4) {
          const scannedCode = buffer;
          setBarcodeBuffer(scannedCode);
          const match = resolveScanMatch(scannedCode);
          if (match) {
            if(!openUnitPicker(match.product, match.variant)){buffer='';return;}
            const label = match.variant ? `${match.product.name} (${match.variant.name})` : match.product.name;
            resetNotification(`Scanned: ${label}`, 'ok');
            setLastScannedItem({ label, code: scannedCode });
            window.setTimeout(() => {
              setLastScannedItem((current) => (current?.code === scannedCode ? null : current));
            }, 4500);
          } else {
            resetNotification(`Barcode not found: ${scannedCode}`, 'err');
          }
        }
        buffer = '';
        return;
      }

      if (event.key.length === 1) {
        buffer += event.key;
        setBarcodeBuffer(buffer);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [products, cart, selectedVariantByProduct,isSubmitting,checkoutUncertain,billingMode,isAdminSeller]);

  const getCartKey = (item: CartItem) => `${item.product.id}::${item.sellingUnitId ? 'unit:'+item.sellingUnitId : item.variantId || 'base'}`;

  const getDefaultSellingUnit = (product: Product) => product.sharedStockUnits?.units.find(unit => unit.baseUnits === 1);
  const fitsSharedStock = (product: Product, lines: CartItem[]) => {
    let required = 0;
    for (const line of lines.filter(entry=>entry.product.id===product.id)) {
      const unit = product.sharedStockUnits?.units.find(entry=>entry.id===line.sellingUnitId);
      if (!unit || !Number.isSafeInteger(line.quantity) || line.quantity<=0 || !Number.isSafeInteger(unit.baseUnits) || unit.baseUnits<=0) return false;
      required += line.quantity * unit.baseUnits;
      if (!Number.isSafeInteger(required) || required > product.quantity) return false;
    }
    return true;
  };

  // All quantities are checked against the latest catalog, including stock already in the draft.
  const availableToAdd = (product: Product, variant?: ProductVariant, lines: CartItem[] = cart, sellingUnitId?: string) => {
    if (product.sharedStockUnits) {
      const unit = sellingUnitId ? product.sharedStockUnits.units.find(u=>u.id===sellingUnitId) : getDefaultSellingUnit(product);
      if (!unit || product.variants?.length) return 0;
      let used = 0;
      for (const line of lines.filter(entry => entry.product.id === product.id)) {
        const selected = product.sharedStockUnits.units.find(u => u.id === line.sellingUnitId);
        if (!selected) return 0;
        used += line.quantity * selected.baseUnits;
      }
      return Math.max(0, Math.floor((product.quantity - used) / unit.baseUnits));
    }
    const stock = Number(variant?.quantity ?? product.quantity);
    const used = lines.filter(entry => entry.product.id === product.id && (entry.variantId || '') === (variant?.id || '')).reduce((sum, entry) => sum + entry.quantity, 0);
    return Math.max(0, Math.floor(stock - used));
  };

  const stockIssue = (lines: CartItem[]): string | undefined => {
    for (const line of lines) {
      const product = products.find(p => p.id === line.product.id);
      if (!product) return line.product.name + ': product is no longer available.';
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) return product.name + ': invalid quantity.';
      if (product.sharedStockUnits) {
        if (!fitsSharedStock(product, lines)) return product.name + ': insufficient shared stock (Box/Piece). Reduce the quantity.';
      } else {
        const variant = product.variants?.find(v => v.id === line.variantId);
        if ((line.variantId && !variant) || (product.variants?.length && !variant)) return product.name + ': selling unit is no longer available.';
        const stock = Number(variant?.quantity ?? product.quantity);
        const required = lines.filter(entry => entry.product.id === product.id && (entry.variantId || '') === (line.variantId || '')).reduce((sum, entry) => sum + entry.quantity, 0);
        if (!Number.isFinite(stock) || required > stock) return product.name + ': only ' + stock + ' available; ' + required + ' requested.';
      }
    }
  };
  // Remember only the server revision, never checkout payloads or payment
  // credentials. An unconfirmed checkout stays on its existing review path.
  const resume=React.useContext(ResumeContext);
  const bookmark=React.useRef(resume?.initial);
  const userWorked=React.useRef(false);
  React.useLayoutEffect(()=>{
    const pending=!!(checkoutUncertain||pendingCheckoutBody||checkoutLock.current||isSubmitting);
    const sameLocal=!!savedInvoice&&sameEditableDraft(makeEditableDraft(),savedInvoice.draft);
    if(pending||savedError||setupDialog||isReviewOpen||confirmation.request)bookmark.current=null;
    if(!restoredDraft&&draftHasWork&&!savedAttached)userWorked.current=true;
    if(savedBusy)return;
    if(billingPaused)return;
    if(!pending&&savedInvoice&&coldRecovery.current===savedInvoice.revision){
      coldRecovery.current='';bookmark.current=null;
      if(sameLocal){setSavedAttached(true);return;}
      if(!draftHasWork&&!customerSearch&&!descriptionDraft&&!setupDialog&&!confirmation.request&&!userWorked.current){
        void restoreEditableDraft(true);return;
      }
    }
    if(bookmark.current){
      const target=bookmark.current;
      bookmark.current=null;
      if(canResumeInvoice(target,savedInvoice,{
        pending,touched:userWorked.current||!!customerSearch||!!descriptionDraft,
        conflict:!!restoredDraft&&!sameLocal,busy:savedAction.current||!!savedError
      })){
        void restoreEditableDraft(true);
        return;
      }
    }
    if(resume?.journal)void resume.journal.save('pos',!pending&&durableDraftMatches&&savedInvoice?
      {revision:savedInvoice.revision}:null);
  },[billingPaused,savedInvoice,savedBusy,savedError,durableDraftMatches,savedAttached,checkoutUncertain,pendingCheckoutBody,
    isSubmitting,editableSnapshot,setupDialog,isReviewOpen,confirmation.request,customerSearch,descriptionDraft]);
  const currentStockIssue = stockIssue(cart);
  const maxLineQuantity = (line: CartItem) => {
    const product = products.find(p => p.id === line.product.id);
    if (!product) return 0;
    const others = cart.filter(entry => getCartKey(entry) !== getCartKey(line));
    if (product.sharedStockUnits) {
      const unit = product.sharedStockUnits.units.find(u => u.id === line.sellingUnitId);
      if (!unit) return 0;
      let used = 0;
      for (const other of others.filter(entry => entry.product.id === product.id)) {
        const selected = product.sharedStockUnits.units.find(u => u.id === other.sellingUnitId);
        if (!selected) return 0;
        used += other.quantity * selected.baseUnits;
      }
      return Math.max(0, Math.floor((product.quantity - used) / unit.baseUnits));
    }
    const variant = product.variants?.find(v => v.id === line.variantId);
    if ((line.variantId && !variant) || (product.variants?.length && !variant)) return 0;
    return availableToAdd(product, variant, others);
  };

  const getSelectedVariant = (product: Product): ProductVariant | undefined => {
    if (!Array.isArray(product.variants) || product.variants.length === 0) {
      return undefined;
    }
    const selectedId = selectedVariantByProduct[product.id];
    return product.variants.find((variant) => variant.id === selectedId) || product.variants[0];
  };

  const resolveScanMatch = (rawCode: string): { product: Product; variant?: ProductVariant } | null => {
    const scannedCode = String(rawCode || '').trim();
    if (!scannedCode) {
      return null;
    }
    const normalizedScannedCode = scannedCode.toLowerCase();

    for (const product of products) {
      if (
        product.barcode === scannedCode
        || product.sku.toLowerCase() === normalizedScannedCode
        || (!!product.internalCode && product.internalCode.toLowerCase() === normalizedScannedCode)
      ) {
        return { product, variant: getSelectedVariant(product) };
      }

      for (const variant of (product.variants || [])) {
        if (variant.barcode === scannedCode || variant.sku.toLowerCase() === normalizedScannedCode) {
          return { product, variant };
        }
      }
    }

    return null;
  };

  // Handle adding a product (or variant) to register cart
  const addToCart = (product: Product, variant?: ProductVariant, sellingUnitId?: string, requestedQty = 1, customPrice?: number, reason?: string) => {
    if (customPrice !== undefined && (!isAdminSeller || !Number.isFinite(customPrice) || customPrice <= 0 || customPrice > 1_000_000_000 || roundMoney(customPrice)!==customPrice || (reason?.trim().length ?? 0)>250)) { notify.warning('Enter a valid custom price. Optional reason must be at most 250 characters.'); return false; }
    const latest = products.find(p => p.id === product.id);
    if (!latest) { notify.warning(product.name + ': product unavailable.'); return; }
    product = latest;
    const requestedVariantId = variant?.id;
    variant = requestedVariantId ? product.variants?.find(v => v.id === requestedVariantId) : getSelectedVariant(product);
    if (requestedVariantId && !variant) { notify.warning(product.name + ': selected variant is no longer available.'); return false; }
    const configuredTier=billingMode&&billingMode!=='retail'?billingMode:undefined;
    if(billingMode){
      try{
        const rate=catalogRate(priceSource(product,variant?.id,sellingUnitId||getDefaultSellingUnit(product)?.id),billingMode);
        if(configuredTier&&!isAdminSeller)throw Error('Manager access is required.');
        if(configuredTier)customPrice=rate;
      }catch(error){notify.warning(product.name+': '+(error as Error).message);return false;}
    }
    const available = availableToAdd(product, variant, cart, sellingUnitId);
    if (!Number.isSafeInteger(requestedQty) || requestedQty < 1 || requestedQty > available) { notify.warning(product.name + ': only ' + available + ' available to add.'); return false; }
    if (product.sharedStockUnits) {
      const unit = sellingUnitId ? product.sharedStockUnits.units.find(u=>u.id===sellingUnitId) : getDefaultSellingUnit(product);
      if (!unit || product.variants?.length) { notify.warning('Invalid shared selling-unit configuration.'); return false; }
      const existing = cart.find(entry=>entry.product.id===product.id && entry.sellingUnitId===unit.id);
      if (existing && (existing.customUnitPrice ?? unit.sellingPrice)!==(customPrice ?? unit.sellingPrice)) { notify.warning('This unit is already on the invoice at another price. Use the same rate or edit its existing line price and quantity.'); return false; }
      const next: CartItem[] = existing ? cart.map(entry=>entry===existing?{...entry,quantity:entry.quantity+requestedQty}:entry) : [...cart,{
        product, quantity:requestedQty, discount:0, sellingUnitId:unit.id, variantUnit:unit.label,
        unitPrice:unit.sellingPrice, priceTier:configuredTier, customUnitPrice:customPrice, priceOverrideReason:customPrice!==undefined?reason?.trim():undefined, unitCostPrice:moneyTimesQuantity(product.costPrice,unit.baseUnits),
        invoiceDescription:String(product.description || product.longDescription || '').trim().slice(0,250)
      }];
      if (!fitsSharedStock(product,next)) { notify.warning('Insufficient shared stock.'); return; }
      setCart(next);
      return true;
    }
    const resolvedVariant = variant || getSelectedVariant(product);
    const productStock = Number(product.quantity || 0);
    const variantStock = resolvedVariant ? Number(resolvedVariant.quantity || 0) : productStock;
    if (variantStock <= 0) { notify.warning(product.name + ': out of stock.'); return; }

    const existing = cart.find((item) => item.product.id === product.id && (item.variantId || '') === (resolvedVariant?.id || ''));
    const key = `${product.id}::${resolvedVariant?.id || 'base'}`;
    if (existing) {
      const standardRate = resolvedVariant?.sellingPrice ?? product.sellingPrice;
      if ((existing.customUnitPrice ?? existing.unitPrice ?? existing.product.sellingPrice) !== (customPrice ?? standardRate)) {
        notify.warning('This item is already on the invoice at another price. Use the same rate or edit its existing line price and quantity.'); return false;
      }
      updateCartQty(key, existing.quantity + requestedQty);
      return true;
    }

    setCart([
      ...cart,
      {
        product,
        invoiceDescription: String(product.description || product.longDescription || '').trim().slice(0, 250),
        quantity: requestedQty,
        discount: 0,
        variantId: resolvedVariant?.id,
        variantName: resolvedVariant?.name,
        variantUnit: resolvedVariant?.unit,
        variantSku: resolvedVariant?.sku,
        variantBarcode: resolvedVariant?.barcode,
        unitPrice: resolvedVariant?.sellingPrice ?? product.sellingPrice,
        priceTier:configuredTier, customUnitPrice: customPrice,
        priceOverrideReason: customPrice !== undefined ? reason?.trim() : undefined,
        unitCostPrice: resolvedVariant?.costPrice,
      },
    ]);
    return true;
  };

  // Display each unit independently; a full box can be unavailable while pieces remain.
  const sellingUnitAvailability = (product: Product) => (product.sharedStockUnits?.units || []).map(unit=>({unit,remaining:availableToAdd(product,undefined,cart,unit.id)}));
  const openUnitPicker = (product: Product, variant?: ProductVariant) => {
    if(isSubmitting||checkoutUncertain||checkoutLock.current)return false;
    if(product.saleRules?.measure){setCut({id:product.id,value:'',editing:false});return true;}
    if (!product.sharedStockUnits) return addToCart(product, variant);
    const units = product.sharedStockUnits.units;
    const unit = units.find(u=>u.baseUnits===1 && availableToAdd(product, undefined, cart, u.id)>0) || units.find(u=>availableToAdd(product, undefined, cart, u.id)>0);
    if (!unit) { notify.warning(product.name + ': no more stock available to add.'); return false; }
    setUnitPickerProductId(product.id);
    setPickerQuantities(initialSellingUnitQuantities(product.sharedStockUnits,unit.id));
    setPickerRates({});setPickerTiers({}); setPickerPriceReason('');
    return true;
  };
  // The navigation guard still sees aria-modal until React unmounts the picker.
  const pendingPrice=React.useRef<{id:string;mode:BillingMode}|null>(null);
  useEffect(()=>{
    if(unitPickerProductId||!pendingPrice.current)return;
    const target=pendingPrice.current;pendingPrice.current=null;
    if(target.mode===billingMode&&!billingPaused&&!checkoutUncertain&&!isSubmitting)
      onSetPrice?.(target.id,target.mode);
  },[unitPickerProductId,billingMode,billingPaused,checkoutUncertain,isSubmitting,onSetPrice]);
  const pickerProduct = products.find(p=>p.id===unitPickerProductId);
  useEffect(()=>{
    const dialog=unitPickerDialog.current;
    if(!dialog)return;
    const previousFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
    dialog.showModal();
    return ()=>{if(dialog.open)dialog.close();if(previousFocus?.isConnected)previousFocus.focus();};
  },[pickerProduct?.id]);
  const pickerExisting=cart.filter(line=>line.product.id===pickerProduct?.id).map(line=>({unitId:line.sellingUnitId||'',quantity:line.quantity}));
  const makePickerPlan = () => {
    if (!pickerProduct?.sharedStockUnits || pickerProduct.variants?.length) throw Error('Invalid shared selling-unit configuration.');
    const existing = cart.filter(line=>line.product.id===pickerProduct.id);
    if(billingMode){
      for(const u of pickerProduct.sharedStockUnits.units){
        if(Number(pickerQuantities[u.id])>0&&missingRate(u))throw Error(u.label+' · '+modeLabel+' price not configured.');
      }
    }
    const plan=planSharedUnitAddition(pickerProduct.sharedStockUnits,pickerProduct.quantity,
      existing.map(line=>({unitId:line.sellingUnitId || '',quantity:line.quantity})),
      pickerProduct.sharedStockUnits.units.map(u=>({unitId:u.id,quantity:pickerQuantities[u.id] ?? '',rate:pickerRates[u.id] ?? '',tier:billingMode?(retail?'standard':billingMode):pickerTiers[u.id]??'standard'})),isAdminSeller);
    for(const line of plan.lines){
      const prior=existing.find(item=>item.sellingUnitId===line.unit.id);
      if(prior && ((prior.customUnitPrice ?? prior.unitPrice ?? line.unit.sellingPrice)!==line.rate || (prior.priceTier??'standard')!==line.tier))
        throw Error('This unit already has a different invoice rate. Edit the existing line first.');
    }
    return plan;
  };
  let pickerPlan: ReturnType<typeof makePickerPlan> | null=null;
  let pickerError='';
  if(pickerProduct)try{pickerPlan=makePickerPlan();}catch(error){pickerError=error instanceof Error?error.message:String(error);}
  const addSelectedUnits = () => {
    if(!pickerProduct||isSubmitting||checkoutUncertain||checkoutLock.current)return;
    try {
      const plan=makePickerPlan();
      let next:CartItem[]=[...cart];
      for(const line of plan.lines){
        const prior=next.find(item=>item.product.id===pickerProduct.id&&item.sellingUnitId===line.unit.id);
        next=prior?next.map(item=>item===prior?{...item,quantity:item.quantity+line.quantity}:item):[...next,{
          product:pickerProduct,quantity:line.quantity,discount:0,sellingUnitId:line.unit.id,variantUnit:line.unit.label,
          unitPrice:line.unit.sellingPrice,customUnitPrice:line.custom||line.tier!=='standard'?line.rate:undefined,
          priceTier:line.tier==='standard'?undefined:line.tier,
          priceOverrideReason:line.custom?pickerPriceReason.trim():undefined,
          unitCostPrice:moneyTimesQuantity(pickerProduct.costPrice,line.unit.baseUnits),
          invoiceDescription:String(pickerProduct.description || pickerProduct.longDescription || '').trim().slice(0,250)
        }];
      }
      if(!fitsSharedStock(pickerProduct,next))throw Error('Insufficient shared stock.');
      setCart(next);setUnitPickerProductId(null);
    }catch(error){notify.warning(error instanceof Error?error.message:String(error));}
  };

  const validCustomPrice = (value:string, reason:string) => value.trim()!=='' && Number.isFinite(Number(value)) && Number(value)>0 && Number(value)<=1_000_000_000 && roundMoney(Number(value))===Number(value) && reason.trim().length<=250;
  const priceLine = cart.find(item=>getCartKey(item)===priceEditKey);
  const openPriceEditor = (item:CartItem) => { if(!isAdminSeller) return; setPriceEditKey(getCartKey(item)); setPriceDraft(String(item.customUnitPrice ?? item.unitPrice ?? item.product.sellingPrice)); setPriceReason(item.priceOverrideReason || ''); };
  // A customer-specific description applies to this invoice line only.
  const saveInvoiceLineDescription = () => {
    if (!editingDescriptionKey) return;
    const clean = descriptionDraft.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 250);
    setCart(current => current.map(item =>
      getCartKey(item) === editingDescriptionKey ? { ...item, invoiceDescription: clean } : item));
    setEditingDescriptionKey(null);
    setDescriptionDraft('');
  };

  // Switch between existing independently stocked variants. Shared packaging conversion is a separate inventory migration.
  const changeCartVariant = (itemKey: string, variantId: string) => {
    const item = cart.find(entry => getCartKey(entry) === itemKey);
    const product = products.find(entry => entry.id === item?.product.id);
    const variant = product?.variants?.find(entry => entry.id === variantId);
    if (!item || !product || !variant || item.variantId === variant.id) return;
    const existing = cart.find(entry => entry.product.id === product.id && entry.variantId === variant.id);
    if (existing) { notify.warning('This selling unit is already on the invoice. Adjust its quantity separately.'); return; }
    if (Number(variant.quantity) < item.quantity) { notify.warning('Insufficient stock for the selected selling unit.'); return; }
    const next=cart.map(entry => getCartKey(entry) === itemKey ? {
      ...entry, product, variantId: variant.id, variantName: variant.name, variantUnit: variant.unit,
      variantSku: variant.sku, variantBarcode: variant.barcode, unitPrice: variant.sellingPrice, customUnitPrice:undefined, priceOverrideReason:undefined,
      unitCostPrice: variant.costPrice, discount: 0, discountAmount: 0,
    } : entry);
    try{setCart(next.map((line,i)=>billingMode&&cart[i]===item?repriceInvoice([line],billingMode,isAdminSeller,products)[0]:line));}
    catch(error){notify.warning((error as Error).message);}
  };

  const changeSharedSellingUnit = (itemKey: string, unitId: string) => {
    const item = cart.find(entry=>getCartKey(entry)===itemKey);
    const product = products.find(entry=>entry.id===item?.product.id);
    const unit = product?.sharedStockUnits?.units.find(entry=>entry.id===unitId);
    if (!item || !product || !unit || item.sellingUnitId===unit.id) return;
    if (cart.some(entry=>entry!==item && entry.product.id===product.id && entry.sellingUnitId===unit.id)) {
      notify.warning('This selling unit is already on the invoice. Adjust its quantity separately.'); return;
    }
    const next = cart.map(entry=>entry===item?{...entry,product,sellingUnitId:unit.id,variantUnit:unit.label,
      unitPrice:unit.sellingPrice,customUnitPrice:undefined,priceTier:undefined,priceOverrideReason:undefined,unitCostPrice:moneyTimesQuantity(product.costPrice,unit.baseUnits),discount:0,discountAmount:0}:entry);
    if (!fitsSharedStock(product,next)) { notify.warning('Insufficient shared stock for this unit.'); return; }
    try{setCart(next.map((line,i)=>billingMode&&cart[i]===item?repriceInvoice([line],billingMode,isAdminSeller,products)[0]:line));}
    catch(error){notify.warning((error as Error).message);}
  };

  // Modify cart item quantity
  const updateCartQty = (itemKey: string, numericNewQty: number) => {
    const nextQty = Math.floor(Number(numericNewQty) || 0);
    if (nextQty <= 0) {
      removeFromCart(itemKey);
      return;
    }
    const updated = cart.map((item) => {
      if (getCartKey(item) === itemKey) {
        return { ...item, quantity: nextQty };
      }
      return item;
    });
    const product = products.find(entry=>entry.id===cart.find(item=>getCartKey(item)===itemKey)?.product.id);
    const line = cart.find(item=>getCartKey(item)===itemKey);
    if (!line || !product) { notify.warning('Product stock unavailable.'); return; }
    if (nextQty > maxLineQuantity(line) && nextQty >= line.quantity) { notify.warning(product.name + ': maximum available quantity is ' + maxLineQuantity(line) + '.'); return; }
    setCart(updated);
  };

  // Modify individual item discount percentage
  const updateItemDiscount = (itemKey: string, discountPct: number) => {
    const parsed = roundMoney(Math.min(100, Math.max(0, discountPct)));
    const updated = cart.map((item) => {
      if (getCartKey(item) === itemKey) {
        return { ...item, discount: parsed };
      }
      return item;
    });
    setCart(updated);
  };

  const updateItemDiscountAmount = (itemKey: string, amount: number) => {
    const updated = cart.map((item) => {
      if (getCartKey(item) === itemKey) {
        return { ...item, discountAmount: roundMoney(Math.max(0, amount || 0)) };
      }
      return item;
    });
    setCart(updated);
  };

  // Remove a product from register cart
  const removeFromCart = (itemKey: string) => {
    setCart(cart.filter((item) => getCartKey(item) !== itemKey));
  };

  const baseCount=(item:CartItem)=>item.quantity*(item.product.sharedStockUnits?.units.find(u=>u.id===item.sellingUnitId)?.baseUnits??1);
  const getLinePricing = (item: CartItem) => {
    const unitPrice = Number(item.customUnitPrice ?? item.unitPrice ?? item.product.sellingPrice) || 0;
    return invoiceLinePricing(unitPrice,item.quantity,lineDiscount(item.product.saleRules,baseCount(item),item.discount),item.discountAmount);
  };

  const grossSubtotal = sumMoney(cart.map(item=>getLinePricing(item).gross));
  const itemDiscountTotal = sumMoney(cart.map(item=>getLinePricing(item).lineDiscountTotal));
  const subtotal = sumMoney(cart.map(item=>getLinePricing(item).lineTotal));

  // The API and A4 invoice always receive an actual rupee discount.
  // Percentage is applied to the already item-discounted subtotal, never compounded on tax.
  const requestedDiscount = Number(discountInput);
  const normalizedDiscountInput = Number.isFinite(requestedDiscount) ? Math.max(0, requestedDiscount) : 0;
  const cashDiscount = appliedInvoiceDiscount(subtotal,
    discountMode === 'percent'
      ? moneyPercent(subtotal, Math.min(100, normalizedDiscountInput))
      : normalizedDiscountInput);
  const { tax, total } = invoiceTotals(subtotal, taxConfig.taxRate, cashDiscount);
  let tender={paid:total,change:0},tenderError='';
  if(billingMode&&paymentMethod==='Cash'){
    try{tender=cashTender(wholesaleMetaDraft.cashTendered||'',total);}
    catch(error){tenderError=(error as Error).message;}
  }
  const minimumLines=cart.filter(item=>underMinimum(item.product.saleRules,baseCount(item),getLinePricing(item).lineTotal,subtotal,cashDiscount));
  const pricingIssue=()=>{
    if(!billingMode)return '';
    try{
      for(const line of cart){
        const current=products.find(p=>p.id===line.product.id&&p.shopId===taxConfig.activeShopId);
        if(!current)throw Error('Product is no longer available.');
        checkBillRate(priceSource(current,line.variantId,line.sellingUnitId),billingMode,line);
      }
      if(total<=0)return 'Check the invoice total before payment.';
    }catch(e){return (e as Error).message;}
    return '';
  };
  const chequeAllocations=chequeRows.map(({amount,...details})=>({...details,amount:multipleChequeAmounts?Number(amount):total}));
  const chequePendingCents=chequeAllocations.reduce((sum,row)=>sum+Math.round(row.amount*100),0);
  const immediateCandidates=[{method:'Cash' as const,accountId:mixedCashAccount,amount:Number(mixedCash||0)},{method:'Bank Transfer' as const,accountId:mixedBankAccount,amount:Number(mixedBank||0)}];
  let immediateAllocations:ImmediateCheckoutPayment[]=[];
  let mixedPlan:ReturnType<typeof planMixedCheckout>|undefined;
  let mixedError='';
  const immediatePreview=immediateCandidates.reduce((n,row)=>n+(Number.isFinite(row.amount)?Math.round(row.amount*100):0),0)/100;
  if(mixedCheckout){
    try{
      if(immediateCandidates.some(row=>!Number.isFinite(row.amount)||row.amount<0))throw Error('Enter nonnegative cash and bank amounts.');
      immediateAllocations=normalizeImmediateCheckoutPayments(immediateCandidates.filter(row=>row.amount>0));
      if(invoiceAccountsLoading||immediateAllocations.some(row=>!invoiceAccounts.some(a=>a.active&&a.id===row.accountId&&a.kind===(row.method==='Cash'?'Office Cash':'Bank'))))throw Error('Select active receiving accounts for each amount.');
      mixedPlan=planMixedCheckout(total,immediateAllocations,directCheque?chequeAllocations:[]);
    }catch(error){mixedError=error instanceof Error?error.message:'Invalid mixed payment.';}
  }
  const newOutstanding=mixedCheckout?(mixedPlan?mixedPlan.outstandingCents/100:Math.max(0,roundMoney(total-immediatePreview))):total;
  const chequeCreditRemainder=roundMoney(newOutstanding-chequePendingCents/100);
  const invalidMixed=mixedCheckout&&(!mixedPlan||!!mixedError);
  const chequeError=directCheque?checkoutChequeDraftError(chequeAllocations,creditToday,newOutstanding,multipleChequeAmounts):'';
  const invalidCheque=directCheque&&Boolean(chequeError);

  const creditLimit = Number(selectedCustomer.creditLimit || 0);
  const currentCreditBalance = Number(selectedCustomer.creditBalance || 0);
  const projectedCreditBalance = roundMoney(currentCreditBalance + newOutstanding);
  const creditExceeded = paymentMethod === 'Credit Account' && projectedCreditBalance > creditLimit;
  const creditAccountAllowed = selectedCustomer.id !== 'cust-walkin' && creditLimit > 0 && !creditExceeded;

  const extraPaymentFields=directCheque||mixedCheckout;
  const creditReview=isReviewOpen&&paymentMethod==='Credit Account'&&<>
    <div className="review-credit" role="status">
      <div><span>Current balance</span><strong>{formatMoney(currentCreditBalance)}</strong></div>
      <div><span>After this invoice</span>
        <strong className={creditAccountAllowed?'text-slate-900':'text-rose-800'}>{formatMoney(projectedCreditBalance)}</strong>
      </div>
      <div><span>Credit limit</span><strong>{formatMoney(creditLimit)}</strong></div>
      {creditAccountAllowed&&!extraPaymentFields&&
        <p>Pay later · <strong>{formatMoney(newOutstanding)}</strong> · No cash is collected at this step.</p>}
      {!creditAccountAllowed&&<p className="text-rose-800 font-semibold">
        {creditLimit<=0?'No new credit. Set a positive limit in Customers or choose a fully paid sale.':
          'Credit limit exceeded by '+formatMoney(roundMoney(projectedCreditBalance-creditLimit))+'. Choose a paid sale or review the limit.'}
      </p>}
    </div>
    {!walkIn&&managerFinancialPosting&&taxConfig.activeShopId&&selectedCustomer.id!=='cust-walkin'&&
      <CreditWarning token={authToken} shop={taxConfig.activeShopId} customer={selectedCustomer.id}/>}
  </>;

  const resolvePaymentStatus = (tx: SalesTransaction) => {
    if (tx.status === 'Refunded') return 'CANCELLED';
    if (tx.paymentMethod === 'Credit Account') return tx.paymentStatus==='PAID'||tx.paymentStatus==='PARTIALLY PAID'?tx.paymentStatus:'CREDIT SALE';
    const paidAmount = Number(tx.cashReceived ?? tx.total);
    if (paidAmount <= 0) return 'UNPAID';
    if (paidAmount < Number(tx.total || 0)) return 'PARTIALLY PAID';
    return 'PAID';
  };

  const receiptCustomerRecord = receiptModel ? customers.find((customer) => customer.id === receiptModel.customerId) : undefined;
  const receiptOutstandingBalance = Number(receiptCustomerRecord?.creditBalance || 0);
  const receiptCreditLimit = Number(receiptCustomerRecord?.creditLimit || 0);
  const receiptAvailableCredit = Math.max(0, receiptCreditLimit - receiptOutstandingBalance);
  const receiptPaymentArrangement=receiptModel?readCheckoutPaymentSummary(receiptModel.wholesaleMeta?.checkoutPaymentSummary,receiptModel.total):undefined;
  // A live customer balance already includes recorded activity. Do not add
  // this invoice again, or infer historical payments from the current balance.
  const receiptCurrentPayment = receiptPaymentArrangement
    ? sumMoney([receiptPaymentArrangement.cash,receiptPaymentArrangement.bankTransfer])
    : null;
  const receiptRemainingBalance = receiptPaymentArrangement?.outstandingAtIssue??null;
  const receiptPaymentStatus = receiptModel ? resolvePaymentStatus(receiptModel) : 'PAID';
  const receiptPaymentStatusClass = receiptPaymentStatus === 'PAID'
    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
    : receiptPaymentStatus === 'PARTIALLY PAID'
      ? 'bg-yellow-100 text-yellow-800 border-yellow-300'
      : receiptPaymentStatus === 'UNPAID'
        ? 'bg-rose-100 text-rose-800 border-rose-300'
        : receiptPaymentStatus === 'CREDIT SALE'
          ? 'bg-blue-100 text-blue-800 border-blue-300'
          : 'bg-slate-200 text-slate-700 border-slate-300';

  const inferUnitLabel = (productName: string) => {
    const name = String(productName || '').toLowerCase();
    const packaging = /(?:^|[·–-]\s*)(box|pack|pair|piece|carton|bundle|roll|set)(?:\s+of\s+\d+)?\s*$/.exec(name);
    if(packaging)return packaging[1][0].toUpperCase()+packaging[1].slice(1);
    if (name.includes('bag')) return 'Bag';
    if (name.includes('pipe') || name.includes('bulb') || name.includes('hammer')) return 'Piece';
    if (name.includes('kg')) return 'Kg';
    return 'Unit';
  };

  const epson=useEpsonPaper(printerScope,authFetch,isSubmitting||isLoggingPrint,
    receiptModel?receiptModel.wholesaleMeta?.billingMode:billingMode,effectivePrintFormat,
    isReviewOpen&&!receiptModel&&!billingPaused&&!checkoutUncertain,
    value=>{if(!receiptModel&&billingMode)setWholesaleMetaDraft(old=>({...old,receiptFormat:value}));});
  const logInvoicePrint = async (tx: SalesTransaction, copyType?: InvoiceCopyType, direct=false) => {
    const response = await authFetch(`/api/transactions/${tx.id}/print`, {
      method: 'POST',
      body: JSON.stringify({ copyType,epson:direct?epson.target:undefined }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to log invoice print');
    }
    if(direct){
      if(data.epsonResult?.sent===true)notify.success(data.epsonResult.message);
      else notify.warning(data.epsonResult?.message||'Check the print queue before trying again.');
    }
    return data as {
      printLog: { copyType: InvoiceCopyType; printSequence: number; printedBy: string; printedAt: string };
      printSummary: { watermarkText: string; secondaryWatermarkText?: string; totalPrints: number; isReprint: boolean };
    };
  };

  const loadInvoicePrintHistory = async (tx: SalesTransaction) => {
    setIsLoadingPrintHistory(true);
    try {
      const response = await authFetch(`/api/transactions/${tx.id}/print-logs`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load print history');
      }
      const logs = Array.isArray(data.logs) ? data.logs : [];
      setEmailMode({id:tx.id,managed:data.customerInvoiceTest===true,automatic:data.invoiceServiceBuild===true});
      setInvoicePrintHistory(logs);
    } catch {
      setInvoicePrintHistory([]);
    } finally {
      setIsLoadingPrintHistory(false);
    }
  };

  const downloadInvoicePdf = async (
    tx: SalesTransaction,
    printMeta?: {
      copyType: InvoiceCopyType;
      printSequence: number;
      watermarkText: string;
      secondaryWatermarkText?: string;
      printedBy?: string;
      printedAt?: string;
    }
  ) => {
    const query = new URLSearchParams({
      copyType: printMeta?.copyType || 'Original Copy',
      printSequence: String(printMeta?.printSequence || 1),
      watermark: printMeta?.watermarkText || 'ORIGINAL COPY',
      secondaryWatermark: printMeta?.secondaryWatermarkText || '',
      printedBy: printMeta?.printedBy || '',
      printedAt: printMeta?.printedAt || '',
    });
    if(epson.target?.paper!=='ARS-240x270')query.set('paper','A4');
    const response = await authFetch(`/api/transactions/${tx.id}/pdf?${query.toString()}`);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: 'Failed to generate PDF' }));
      throw new Error(payload.error || 'Failed to generate PDF');
    }

    const blob = await readArsPdf(response);
    const downloadUrl = URL.createObjectURL(blob);
    const fileName = tx.invoiceNumber + '.pdf';
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 60000);
  };

  const sendInvoiceEmail = async (tx: SalesTransaction, copyType: InvoiceCopyType, printSequence: number, customerInvoiceTest=false) => {
    const response = await authFetch(`/api/transactions/${encodeURIComponent(tx.id)}/share/email`, {
      method: 'POST',
      body: JSON.stringify({
        to: shareEmailTo,
        ...(customerInvoiceTest?{customerInvoiceTest:true}:{}),
        copyType,
        printSequence,
      }),
    });
    const data = await response.json().catch(() => ({ error: 'Failed to share via email' }));
    if (!response.ok) {
      throw new Error(data.error || 'Failed to share via email');
    }
    return data;
  };

  const sendInvoiceWhatsApp = async (tx: SalesTransaction, copyType: InvoiceCopyType, printSequence: number) => {
    const response = await authFetch(`/api/transactions/${tx.id}/share/whatsapp`, {
      method: 'POST',
      body: JSON.stringify({
        to: shareWhatsAppTo,
        copyType,
        printSequence,
      }),
    });
    const data = await response.json().catch(() => ({ error: 'Failed to share via WhatsApp' }));
    if (!response.ok) {
      throw new Error(data.error || 'Failed to share via WhatsApp');
    }
    return data;
  };

  const printAuditReport = async (filters?: typeof printAuditFilters): Promise<BusinessReport> => {
    const activeFilters = filters || printAuditFilters;
    const query = new URLSearchParams();
    if (activeFilters.fromDate) query.set('fromDate', activeFilters.fromDate);
    if (activeFilters.toDate) query.set('toDate', activeFilters.toDate);
    if (activeFilters.copyType) query.set('copyType', activeFilters.copyType);
    if (activeFilters.status) query.set('status', activeFilters.status);
    if (activeFilters.printedBy) query.set('printedBy', activeFilters.printedBy);
    if (activeFilters.invoiceNumber) query.set('invoiceNumber', activeFilters.invoiceNumber.trim());

    const response = await authFetch(`/api/invoice-print-audit/export-report?${query.toString()}`);
    if (!response.ok) throw new Error('Unable to export the invoice print audit.');
    return response.json();
  };

  const loadInvoicePrintAudit = async (filters?: typeof printAuditFilters) => {
    const activeFilters = filters || printAuditFilters;
    setIsLoadingPrintAudit(true);
    try {
      const query = new URLSearchParams();
      if (activeFilters.fromDate) query.set('fromDate', activeFilters.fromDate);
      if (activeFilters.toDate) query.set('toDate', activeFilters.toDate);
      if (activeFilters.copyType) query.set('copyType', activeFilters.copyType);
      if (activeFilters.status) query.set('status', activeFilters.status);
      if (activeFilters.printedBy) query.set('printedBy', activeFilters.printedBy);
      if (activeFilters.invoiceNumber) query.set('invoiceNumber', activeFilters.invoiceNumber.trim());
      query.set('page', '1');
      query.set('pageSize', '20');

      const response = await authFetch(`/api/invoice-print-audit?${query.toString()}`);
      const data = await response.json() as InvoicePrintAuditResponse;
      if (!response.ok) {
        throw new Error((data as any).error || 'Failed to load invoice print audit report');
      }
      setPrintAuditRows(Array.isArray(data.rows) ? data.rows : []);
      setPrintAuditSummary(data.summary || { totalRows: 0, uniqueInvoices: 0, uniquePrintedByCount: 0 });
      setAuditUserOptions(Array.isArray(data.uniquePrintedBy) ? data.uniquePrintedBy : []);
    } catch {
      setPrintAuditRows([]);
      setPrintAuditSummary({ totalRows: 0, uniqueInvoices: 0, uniquePrintedByCount: 0 });
      setAuditUserOptions([]);
    } finally {
      setIsLoadingPrintAudit(false);
    }
  };

  useEffect(() => {
    if (!receiptModel) {
      setInvoicePrintHistory([]);
      setPrintAuditRows([]);
      setShareEmailTo('');
      setShareWhatsAppTo('');
      return;
    }
    setEmailMode(null);
    const selectedCustomerRecord = customers.find((customer) => customer.id === receiptModel.customerId && (!customer.shopId||customer.shopId===receiptModel.shopId));
    setShareEmailTo(selectedCustomerRecord?.email && selectedCustomerRecord.email !== '-' ? selectedCustomerRecord.email : '');
    setShareWhatsAppTo((receiptModel.customerPhone && receiptModel.customerPhone !== '-') ? receiptModel.customerPhone : '');
    loadInvoicePrintHistory(receiptModel);
    loadInvoicePrintAudit();
  }, [receiptModel?.id]);

  const createPrintWindow = () => {
    const printWindow = window.open('', '_blank', 'width=900,height=900');
    if (!printWindow) {
      notify.warning('Popup blocked. Please allow popups and try printing again.');
      return null;
    }

    printWindow.document.open();
    printWindow.document.write(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Preparing Receipt</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; color: #0f172a; background: #f8fafc; }
            .status { text-align: center; }
            .status h1 { margin: 0 0 8px; font-size: 20px; }
            .status p { margin: 0; color: #64748b; }
          </style>
        </head>
        <body>
          <div class="status">
            <h1>Preparing receipt</h1>
            <p>Your invoice is being generated for printing.</p>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    return printWindow;
  };

  const printReceiptInvoice = async (
    tx: SalesTransaction,
    existingWindow?: Window | null,
    printMeta?: {
      copyType: InvoiceCopyType;
      watermarkText: string;
      secondaryWatermarkText?: string;
      printSequence: number;
      isReprint: boolean;
      printedBy?: string;
      printedAt?: string;
    }
  ) => {
    const printWindow = existingWindow || createPrintWindow();
    if (!printWindow) {
      return;
    }
    const invoiceQrData = tx.invoiceQrData || '';
    const copyLabel = printMeta?.copyType || 'Original Copy';
    const watermarkLabel = printMeta?.watermarkText || copyLabel.toUpperCase();

    const paper=tx.wholesaleMeta?.receiptFormat??defaultPrintFormat;
    if (paper==='thermal'||paper==='thermal58') {
      const paperWidth=paper==='thermal58'?58:80;
      const thermalRows = tx.items
        .map((itm) => {
          const discountPct = Number(itm.discount || 0);
          const lineUnit = Number(itm.sellingPrice || 0);
          const lineQty = Number(itm.quantity || 0);
          const {rupeeDiscount:lineDiscountAmount,lineTotal}=savedInvoiceLinePricing(itm,tx.wholesaleMeta?.lineMathVersion);
          return `
            <div class="item-row">
              <div class="item-name">${escapeHtml(itm.productName)}</div>
              ${itm.invoiceDescription ? `<div class="item-meta">${escapeHtml(itm.invoiceDescription)}</div>` : ''}
              <div class="item-meta">${lineQty} x ${escapeHtml(formatMoney(lineUnit))} ${discountPct > 0 ? `@-${discountPct.toFixed(0)}%` : ''} ${lineDiscountAmount > 0 ? `@-${escapeHtml(formatMoney(lineDiscountAmount))}` : ''}</div>
              <div class="item-line-total">${escapeHtml(formatMoney(lineTotal))}</div>
            </div>
          `;
        })
        .join('');

      const itemDiscountTotal = tx.items.reduce((acc, itm) => {
        return acc + savedInvoiceLinePricing(itm,tx.wholesaleMeta?.lineMathVersion).lineDiscountTotal;
      }, 0);

      const thermalHtml = `
        <!doctype html>
        <html>
          <head>
            <meta charset="utf-8" />
            <title>Receipt ${escapeHtml(tx.invoiceNumber)}</title>
            <style>
              @page { size: ${paperWidth}mm 220mm; margin: 2mm; }
              html, body { width: ${paperWidth-4}mm; margin: 0; padding: 0; }
              body {
                font-family: 'Courier New', monospace;
                color: #111;
                font-size: 11px;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
                background: #fff;
              }
              .receipt {
                width: ${paperWidth-4}mm;
                overflow-wrap: anywhere;
                margin: 0 auto;
                padding: 4mm 2mm 3mm;
                box-sizing: border-box;
              }
              .center { text-align: center; }
              .head {
                border-bottom: 1px dashed #444;
                padding-bottom: 8px;
                margin-bottom: 8px;
              }
              .shop {
                font-size: 15px;
                font-weight: 800;
                line-height: 1.1;
                letter-spacing: 0.3px;
              }
              .meta { margin: 2px 0; line-height: 1.35; }
              .meta-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 2px 8px;
                margin-top: 6px;
                font-size: 10px;
              }
              .meta-grid div { white-space: normal; overflow: hidden; text-overflow: ellipsis; line-height: 1.35; }
              .customer-line {
                margin-top: 5px;
                font-size: 10px;
                line-height: 1.35;
                word-break: break-word;
              }
              .line { border-bottom: 1px dashed #444; margin: 8px 0; }
              .item-row {
                padding: 6px 0;
                border-bottom: 1px dotted #777;
              }
              .item-row:last-child { border-bottom: none; }
              .item-name { font-weight: 700; line-height: 1.25; }
              .item-meta {
                color: #333;
                font-size: 10px;
                margin-top: 2px;
                display: flex;
                justify-content: space-between;
                gap: 8px;
              }
              .item-line-total { text-align: right; font-weight: 800; margin-top: 3px; }
              .sum-row {
                display: flex;
                justify-content: space-between;
                margin: 4px 0;
                gap: 10px;
              }
              .grand {
                font-size: 14px;
                font-weight: 900;
                border-top: 1px dashed #444;
                margin-top: 6px;
                padding-top: 6px;
              }
              .muted { color: #333; }
              .badge {
                display: inline-block;
                padding: 2px 6px;
                border: 1px solid #333;
                border-radius: 999px;
                font-size: 9px;
                margin-top: 4px;
              }
              .sign-wrap {
                margin-top: 8px;
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
                align-items: end;
              }
              .sig-box {
                border-top: 1px solid #666;
                padding-top: 5px;
                text-align: center;
                font-size: 9px;
                color: #334155;
              }
              .sig-line {
                font-size: 11px;
                letter-spacing: 0.06em;
                margin-bottom: 2px;
              }
              .stamp-box {
                border: 1.5px dashed #ef4444;
                border-radius: 8px;
                color: #ef4444;
                text-align: center;
                font-size: 8px;
                font-weight: 800;
                padding: 5px 4px;
                line-height: 1.2;
                transform: rotate(-4deg);
              }
              .wm {
                text-align: center;
                margin: 6px 0;
                font-size: 10px;
                font-weight: 800;
                letter-spacing: 0.08em;
                color: #1d4ed8;
              }
            </style>
          </head>
          <body>
            <section class="receipt">
              <div class="wm">${escapeHtml(watermarkLabel)}</div>
              ${thermalShopLogoMarkup}
              <div class="head center">
                <div class="shop">${escapeHtml(activeShopName)}</div>
                ${contactHtml(shopAddress,shopPhone,invoiceCompanyMeta.supportEmail,escapeHtml)}
                <div class="badge">${escapeHtml(tx.paymentMethod)} • ${escapeHtml(copyLabel)}</div>
              </div>

              <div class="meta-grid">
                <div><strong>Invoice:</strong> ${escapeHtml(tx.invoiceNumber)}</div>
                <div><strong>Date:</strong> ${escapeHtml(reportTime(tx.date))}</div>
                ${tx.salesRepName?`<div><strong>Sales Representative:</strong> ${escapeHtml(tx.salesRepName)}</div>`:''}
              </div>
              <div class="customer-line">
                <div><strong>Customer:</strong> ${escapeHtml(tx.customerName)}</div>
                ${tx.customerPhone ? `<div><strong>Phone:</strong> ${escapeHtml(tx.customerPhone)}</div>` : ''}
                ${tx.customerAddress ? `<div><strong>Address:</strong> ${escapeHtml(tx.customerAddress)}</div>` : ''}
              </div>
              <div class="line"></div>

              ${thermalRows}
              <div class="line"></div>

              ${itemDiscountTotal > 0 ? `<div class="sum-row"><span>Item Discounts</span><strong>-${escapeHtml(formatMoney(itemDiscountTotal))}</strong></div>` : ''}
              <div class="sum-row"><span>Subtotal</span><strong>${escapeHtml(formatMoney(tx.subtotal))}</strong></div>
              ${tx.discountAmount > 0 ? `<div class="sum-row"><span>Discount</span><strong>-${escapeHtml(formatMoney(tx.discountAmount))}</strong></div>` : ''}
              <div class="sum-row"><span>Tax</span><strong>${escapeHtml(formatMoney(tx.tax))}</strong></div>
              <div class="sum-row grand"><span>Total</span><strong>${escapeHtml(formatMoney(tx.total))}</strong></div>

              ${tx.paymentMethod==='Cash'&&tx.cashReceived!=null?`<div class="sum-row"><span>Cash received</span><strong>${escapeHtml(formatMoney(tx.cashReceived))}</strong></div><div class="sum-row"><span>Change</span><strong>${escapeHtml(formatMoney(tx.changeDue??0))}</strong></div>`:''}
              ${tx.wholesaleMeta?.billingMode==='retail'?'':`<div class="sign-wrap">
                <div class="sig-box">
                  <div class="sig-line">________________</div>
                  <div>Sales Representative</div>
                  <div>${escapeHtml(tx.salesRepName || 'Not recorded')}</div>
                </div>
                <div class="stamp-box">
                  <div>SHOP</div>
                  <div>RUBBER STAMP</div>
                  <div>${escapeHtml(activeShopName)}</div>
                </div>
              </div>`}
              <div class="center muted" style="margin-top: 8px;">${invoiceFooter.goods}<br>${invoiceFooter.thanks}<br><small>${invoiceFooter.credit}</small></div>
            </section>
            <script>
              setTimeout(() => {
                window.print();
                setTimeout(() => window.close(), 250);
              }, 180);
            <\/script>
          </body>
        </html>
      `;

      printWindow.document.open();
      printWindow.document.write(thermalHtml);
      printWindow.document.close();
      printWindow.focus();
      return;
    }
    // A4 uses the persisted invoice PDF only. Never fall back to dashboard HTML.
    const query=new URLSearchParams({
      copyType:printMeta?.copyType||'Original Copy',
      printSequence:String(printMeta?.printSequence||1),
      watermark:printMeta?.watermarkText||'ORIGINAL COPY',
      secondaryWatermark:printMeta?.secondaryWatermarkText||'',
      printedBy:printMeta?.printedBy||'',
      printedAt:printMeta?.printedAt||'',
    });
    try {
      query.set('paper','A4');
      const response=await authFetch(`/api/transactions/${tx.id}/pdf?${query.toString()}`);
      if(!response.ok || !response.headers.get('Content-Type')?.includes('application/pdf')) throw new Error('Unable to generate invoice PDF');
      const blob=await readArsPdf(response);
      const url=URL.createObjectURL(blob);
      if(printWindow.closed){URL.revokeObjectURL(url);notify.warning('Invoice saved. Open its PDF from invoice history.');return;}
      printWindow.location.replace(url);
      printWindow.focus();
      const release=window.setInterval(()=>{if(printWindow.closed){URL.revokeObjectURL(url);window.clearInterval(release);}},5000);
    } catch(error) {
      printWindow.close();
      notify.warning('Invoice saved, but PDF could not open. Use Download PDF from invoice history; do not create another sale.');
    }
  };

  const [outcome,setOutcome]=useState<{key:string;body:string;source:typeof authFetch;number:string|null}|null>(null);
  const [receiptCheck,setReceiptCheck]=useState(0);
  useEffect(()=>{
    setOutcome(null);
    if(!checkoutUncertain||isSubmitting||billingPaused||!pendingCheckoutBody||!draftKey)return;
    setIsReviewOpen(false);
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]);
    const epoch=pauseGeneration?.current;
    let retry:number|undefined;
    void checkCheckoutOutcome(pendingCheckoutBody,authFetch,signal).then(result=>{
      if(controller.signal.aborted||epoch!==pauseGeneration?.current)return;
      if(result&&typeof result==='object'){
        try{
          const verified=validateSavedInvoiceDraft(result);
          if(!sameEditableDraft(verified.draft,makeEditableDraft()))throw Error('Draft differs.');
          savedGeneration.current++;
          setSavedBusy(false);setSavedError('');setSavedAttached(true);setSavedInvoice(verified);
          setPendingCheckoutBody(null);setCheckoutUncertain(false);setPendingPrint(true);
          notify.success('Invoice was not saved. Your draft is ready to edit. Please check any payment before saving.');
          return;
        }catch{/* A different editor must not overwrite a protected copy. */}
      }
      const number=typeof result==='string'?result:null;
      setOutcome({key:draftKey,body:pendingCheckoutBody,source:authFetch,number});
      if(!number&&receiptCheck<3)retry=window.setTimeout(()=>setReceiptCheck(n=>n+1),4000);
    });
    return ()=>{controller.abort();window.clearTimeout(retry);};
  },[checkoutUncertain,isSubmitting,billingPaused,pendingCheckoutBody,draftKey,authFetch,receiptCheck]);
  const exactOutcome=outcome&&outcome.key===draftKey&&outcome.body===pendingCheckoutBody&&outcome.source===authFetch?outcome:null;
  const finishConfirmedInvoice=()=>{
    if(billingPaused||!exactOutcome?.number||checkoutLock.current||isSubmitting)return;
    try{sessionStorage.removeItem(draftKey);}catch{notify.warning('Unable to clear the local copy. Do not repeat this invoice.');return;}
        setPendingCheckoutBody(null);setCheckoutUncertain(false);setCart([]);
        setSelectedCustomer({id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
        setSelectedSalesRepId('');setBillingCustomerName('');setBillingCustomerPhone('');setBillingCustomerAddress('');
        setDiscountMode('amount');setDiscountInput('0');setPaymentMethod('Credit Account');setInvoiceAccountId('');
        setCreditDueDate('');setCreditEvidence('');setChequeSelected(false);setChequeRows([blankCheque()]);setMultipleChequeAmounts(false);resetMixed();
        setWholesaleMetaDraft({transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:''});
        setEditingDescriptionKey(null);setDescriptionDraft('');setSavedAttached(false);
        // A retry may have committed earlier and a newer saved copy may exist.
        // Read current storage instead of assuming all drafts were consumed.
        void refreshSavedInvoice();
    setPendingPrint(true);
    void Promise.resolve(onRefreshDb()).catch(()=>notify.warning('Invoice saved. Refresh stock before the next sale.'));
  };

  const latestEditable=React.useRef(editableSnapshot);
  React.useLayoutEffect(()=>{latestEditable.current=editableSnapshot;},[editableSnapshot]);
  const prepareCheckout=async()=>{
    const generation=++savedGeneration.current;
    const snapshot=makeEditableDraft();
    savedAction.current=true;setSavedBusy(true);
    try{
      const data=await readDraftMutation(authFetch('/api/invoice-draft',{method:'PUT',
        body:JSON.stringify({draft:snapshot,expectedRevision:savedInvoice?.revision??null,prepareCheckout:true})}),AbortSignal.timeout(15000));
      const verified=validateSavedInvoiceDraft(data);
      if(data.state!=='saved'||verified.checkoutRevision!==verified.revision||!sameEditableDraft(verified.draft,snapshot))throw Error('Draft changed.');
      if(generation!==savedGeneration.current)return null;
      setSavedInvoice(verified);setSavedAttached(true);setSavedError('');
      if(latestEditable.current!==editableSnapshot){notify.warning('Invoice changed. Review before saving.');return null;}
      return verified;
    }catch{
      if(generation===savedGeneration.current){
        notify.warning('Checkout paused before submission. Checking the saved draft.');
        recoverOpenEditor.current=true;
        void refreshSavedInvoice();
      }
      return null;
    }finally{savedAction.current=false;if(generation===savedGeneration.current)setSavedBusy(false);}
  };
  // Process core checkout
  const handleCheckout = async (printAfterSave=true) => {
    if(billingPaused)return;
    const atConfirmation=pauseGeneration?.current;
    if (cart.length === 0 || isSubmitting || checkoutUncertain || checkoutLock.current) return;
    if(!billingMode&&selectedCustomer.billingMode&&selectedCustomer.billingMode!=='retail'&&!isAdminSeller){
      notify.warning('This customer has trade pricing. Ask a manager or select Retail explicitly.');return;
    }
    if(!draftCanCheckout||savedAction.current){notify.warning('Resolve the saved invoice draft before checkout.');return;}
    const issue = stockIssue(cart);
    if (issue) { notify.warning(issue); setIsReviewOpen(false); return; }
    const billingIssue=pricingIssue()||tenderError;
    const exception=wholesaleMetaDraft.minimumReason?.trim();
    if(minimumLines.length&&(currentRole!=='Super Admin'||!exception)){notify.warning('Owner approval and a reason are required below minimum price.');return;}
    try{paperEntry(wholesaleMetaDraft.paperReference,wholesaleMetaDraft.paperDate,reportDay(new Date()));}
    catch(error){notify.warning(error instanceof Error?error.message:'Check paper bill.');return;}
    if(billingIssue){notify.warning(billingIssue);return;}
    if (!walkIn&&(!selectedCustomer.id || !customers.some((customer) => customer.id === selectedCustomer.id && customer.id !== 'cust-walkin' && customer.shopId === taxConfig.activeShopId))) {
      notify.warning('Select a registered wholesale customer shop before creating the invoice. Add new shops in Customers.');
      return;
    }
    if ((!retail||selectedSalesRepId)&&!activeSalesReps.some(rep => rep.id === selectedSalesRepId)) {
      notify.warning('Select the Sales Representative responsible for this invoice.');
      return;
    }
    if (paymentMethod === 'Credit Account' && !creditAccountAllowed) { notify.warning('Customer credit limit must cover this invoice.'); return; }
    if(invalidCreditTerms){notify.warning('Enter a valid agreed due date and payment agreement reference, or leave both blank.');return;}
    if(invalidMixed){notify.warning(mixedError||'Check mixed payment amounts and receiving accounts.');return;}
    if(directCheque&&(invalidCheque||total<=0)){notify.warning(chequeError||'Enter valid cheque details for the positive invoice total.');return;}
    if(mixedCheckout&&mixedPlan&&!await confirmation.ask({title:'Confirm mixed-payment invoice',message:'Confirm that the listed cash and bank funds have actually been received. Pending cheques remain outstanding until cleared. Invoice, receipts and cheques will be saved together.',confirmLabel:printAfterSave?'Save & print':'Save invoice',facts:[...immediateAllocations.map(row=>({label:row.method+' · '+(invoiceAccounts.find(a=>a.id===row.accountId)?.name||''),value:formatMoney(row.amount)})),{label:'Pending cheques',value:formatMoney(mixedPlan.pendingCents/100)},{label:'Other credit',value:formatMoney(mixedPlan.otherCreditCents/100)},{label:'Outstanding at issue',value:formatMoney(mixedPlan.outstandingCents/100)}]}))return;
    if(directCheque&&!mixedCheckout&&!await confirmation.ask({title:'Register pending cheques and invoice',message:'Pending cheques are not cleared funds. All cheques and the invoice are recorded together; the full invoice remains outstanding until payments clear.',confirmLabel:printAfterSave?'Save & print':'Save invoice',facts:[{label:'Number of cheques',value:String(chequeRows.length)},{label:'Pending cheque total',value:formatMoney(chequePendingCents/100)},{label:'Other credit',value:formatMoney(chequeCreditRemainder)},{label:'Total outstanding',value:formatMoney(total)}]}))return;
    if(needsInvoiceAccount&&(!selectedInvoiceAccount||invoiceAccountsLoading||total<=0)){notify.warning('Select an active receiving account for the paid invoice.');return;}
    if (paymentMethod !== 'Credit Account' && !await confirmation.ask({title:'Confirm payment received',message:'Confirm that full payment has already been received. Otherwise choose Pay later.',confirmLabel:printAfterSave?'Confirm & print':'Confirm & save',facts:[{label:'Invoice total',value:formatMoney(total)},...(tender.change?[{label:'Cash received',value:formatMoney(tender.paid)},{label:'Change due',value:formatMoney(tender.change)}]:[]),{label:'Payment method',value:paymentMethod},...(selectedInvoiceAccount?[{label:'Receiving account',value:selectedInvoiceAccount.name}]:[])]})) return;
    if(atConfirmation!==pauseGeneration?.current){
      notify.warning('The connection changed. Check any payment already received before confirming this invoice again.');
      return;
    }
    if(savedAction.current||!draftCanCheckout||checkoutLock.current)return;
    // Flush even the last keystroke before sending a sale. An interrupted
    // preparation can leave only an editable copy, never a transaction.
    const prepared=await prepareCheckout();
    if(!prepared||atConfirmation!==pauseGeneration?.current||checkoutLock.current)return;
    const requestBody=JSON.stringify({requestId:prepared.revision,draftRevision:prepared.revision,recoveryVersion:1,
          cartItems: cart,
          customerId: walkIn?'cust-walkin':selectedCustomer.id,
          reviewedTotal:total,
          customerName: (billingCustomerName || '').trim() || selectedCustomer.name,
          customerPhone: (billingCustomerPhone || '').trim() || undefined,
          customerAddress: (billingCustomerAddress || '').trim() || undefined,
          salesRepId: selectedSalesRepId,
          paymentMethod: paymentMethod,
          checkoutCheques:directCheque?chequeAllocations:undefined,
          immediatePayments:mixedCheckout?immediateAllocations:undefined,
          immediatePaymentConfirmed:mixedCheckout?true:undefined,
          destinationAccountId:needsInvoiceAccount?selectedInvoiceAccount?.id:undefined,
          creditTerms:activeCreditTerms&&creditDueDate?{dueDate:creditDueDate,evidence:creditEvidence.trim()}:undefined,
          paymentStatus: paymentMethod === 'Credit Account'
            ? 'CREDIT SALE'
            : 'PAID',
          wholesaleMeta: {
            ...(minimumLines.length?{minimumReason:exception}:{}),
            ...paperEntry(wholesaleMetaDraft.paperReference,wholesaleMetaDraft.paperDate,reportDay(new Date())),
            billingMode,receiptFormat:billingMode?receiptFormat:undefined,
            invoiceDiscountMode: discountMode,
            invoiceDiscountPercent: discountMode === 'percent' ? Math.min(100, normalizedDiscountInput) : undefined,
            ...(isWholesaleShop ? {
                transportCharges: Number(wholesaleMetaDraft.transportCharges || 0),
                deliveryCharges: Number(wholesaleMetaDraft.deliveryCharges || 0),
                warrantyInformation: wholesaleMetaDraft.warrantyInformation.trim() || undefined,
                dispatchMethod: wholesaleMetaDraft.dispatchMethod.trim() || undefined,
                vehicleNumber: wholesaleMetaDraft.vehicleNumber.trim() || undefined,
                deliveryNoteNumber: wholesaleMetaDraft.deliveryNoteNumber.trim() || undefined,
                batchNumber: wholesaleMetaDraft.batchNumber.trim() || undefined,
                supplierReference: wholesaleMetaDraft.supplierReference.trim() || undefined,
                deliveryStatus: wholesaleMetaDraft.deliveryStatus.trim() || undefined,
              } : {}),
          },
          discountAmount: cashDiscount,
          cashReceived: paymentMethod === 'Cash' ? tender.paid : undefined,

    });
    if (!persistDraft(true,requestBody,printAfterSave)) {
      notify.error('Unable to protect this invoice draft. Check browser storage before checkout.');
      return;
    }
    setReceiptCheck(0);setPendingPrint(printAfterSave);
    setPendingCheckoutBody(requestBody);
    await submitCheckout(requestBody,printAfterSave);
  };
  const submitCheckout=async(requestBody:string,printAfterSave=pendingPrint)=>{
    if(billingPaused)return;
    if(checkoutLock.current)return;
    checkoutLock.current=true;
    setCheckoutUncertain(true);
    const submittedAt=pauseGeneration?.current;
    const submittedFormat=JSON.parse(requestBody)?.wholesaleMeta?.receiptFormat??defaultPrintFormat;
    const direct=submittedFormat==='a4'&&!!epson.target&&printAfterSave;
    let printWindow:Window|null=null;
    let confirmedInvoice='';
    const closePreview=()=>{try{printWindow?.close();}catch{/* A closed preview cannot change checkout. */}};
    setIsSubmitting(true);

    try {
      // A popup can throw or be blocked. Neither case should strand the
      // checkout lock or require another submission of the same sale.
      if(!direct&&printAfterSave){
        try{printWindow=createPrintWindow();}catch{/* Show the saved receipt below. */}
      }
      const response = await readCheckoutReply(authFetch('/api/transactions', {
        method: 'POST',
        body: requestBody,
      }),requestBody);
      if(submittedAt!==pauseGeneration?.current){
        closePreview();
        notify.warning('Checking the saved invoice after reconnecting. Do not enter this sale again.');
        return; // Never print from a buffered reply.
      }

      if (response.ok) {
        // The sale is committed; never restore it as an unfinished invoice.
        const completedTx = response.data;
        confirmedInvoice=completedTx.invoiceNumber;
        try { sessionStorage.removeItem(draftKey); } catch { /* exact replay remains safe */ }
        // Retire every active editing field together after the committed sale.
        // Receipt display uses completedTx, not the now-empty next invoice.
        setPendingCheckoutBody(null);setCheckoutUncertain(false);setCart([]);
        setSelectedCustomer({id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
        setSelectedSalesRepId('');setBillingCustomerName('');setBillingCustomerPhone('');setBillingCustomerAddress('');
        setDiscountMode('amount');setDiscountInput('0');setPaymentMethod('Credit Account');setInvoiceAccountId('');
        setCreditDueDate('');setCreditEvidence('');setChequeSelected(false);setChequeRows([blankCheque()]);setMultipleChequeAmounts(false);resetMixed();
        setWholesaleMetaDraft({transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:''});
        setEditingDescriptionKey(null);setDescriptionDraft('');setSavedAttached(false);
        // A retry may have committed earlier and a newer saved copy may exist.
        // Read current storage instead of assuming all drafts were consumed.
        void refreshSavedInvoice();
        let invoiceQrData = '';
        try {
          const qrRes = await authFetch('/api/qr/generate-invoice', {
            method: 'POST',
            signal: AbortSignal.timeout(5000),
            body: JSON.stringify({
              invoiceNumber: completedTx.invoiceNumber,
              total: Number(completedTx.total || 0),
              shopName: activeShopName,
            }),
          });
          if (qrRes.ok) {
            const qrPayload = await qrRes.json();
            invoiceQrData = qrPayload.qrData || '';
          }
        } catch {
          // Keep checkout resilient even if QR generation fails.
        }

        const txWithQr: SalesTransaction = { ...completedTx, invoiceQrData };
        setIsReviewOpen(false);
        setReceiptModel(txWithQr);
        notify.success(`Invoice ${completedTx.invoiceNumber} saved for ${completedTx.customerName}.`);
        setSelectedCopyType(printAfterSave?'Duplicate Copy':'Original Copy');
        if(printAfterSave&&submittedAt===pauseGeneration?.current&&(direct||(printWindow&&!printWindow.closed))){
        try {
          const printAudit = await logInvoicePrint(txWithQr, 'Original Copy',direct);
          await loadInvoicePrintHistory(txWithQr);
          if(!direct)await printReceiptInvoice(txWithQr, printWindow, {
            copyType: printAudit.printLog.copyType,
            watermarkText: printAudit.printSummary.watermarkText,
            secondaryWatermarkText: printAudit.printSummary.secondaryWatermarkText,
            printSequence: printAudit.printLog.printSequence,
            isReprint: printAudit.printSummary.isReprint,
            printedBy: printAudit.printLog.printedBy,
            printedAt: printAudit.printLog.printedAt,
          });
        } catch {
          closePreview();
          if(direct)notify.warning('Invoice saved. Check the Epson queue before printing a copy. Do not repeat the sale.');
          else notify.warning('Invoice saved. Printing could not be confirmed. Check the printer before using Print Invoice Copy. Do not repeat the sale.');
        }
        }else{
          closePreview();
          if(printAfterSave)notify.warning('Invoice saved. The print window was unavailable. Use Print Invoice Copy. Do not repeat the sale.');
          void loadInvoicePrintHistory(txWithQr);
        }
        void Promise.resolve(onRefreshDb()).catch(()=>notify.warning('Invoice saved. Refresh stock before the next sale.'));
      } else {
        // Keep the exact request until confirmed or manually reconciled; a retry must never create a new ID.
        closePreview();
        notify.error('POS Checkout error: ' + response.data.error);
      }
    } catch (err) {
      closePreview();
      if(confirmedInvoice)notify.warning('Invoice '+confirmedInvoice+' saved. Check invoice history and refresh stock. Do not repeat the sale.');
      else notify.warning('Waiting for invoice confirmation. Do not enter this sale again.');
    } finally {
      checkoutLock.current=false;
      setIsSubmitting(false);
    }
  };

  // Shortcuts share the ordinary UI controls; no global keyboard event posts a sale.
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{
      const action=billingShortcut(event);
      if(!action||billingPaused||isSubmitting||checkoutUncertain||event.defaultPrevented)return;
      const modal=document.querySelector('[aria-modal="true"],dialog[open]');
      if(modal){
        if(action==='review'&&isReviewOpen&&!document.querySelector('dialog[open]')){event.preventDefault();document.getElementById('pos-pay-trigger')?.focus();}
        return;
      }
      const target=event.target as HTMLElement|null;
      if(target?.closest('select,textarea,[contenteditable="true"]'))return;
      if(action==='new'){event.preventDefault();window.dispatchEvent(new Event('ars:new-invoice'));return;}
      const id=action==='search'?(expandedInvoice?'pos-invoice-product-search':'pos-search-input'):action==='customer'?'pos-open-customer':action==='representative'?'pos-open-representative':'pos-review-trigger';
      const control=document.getElementById(id);
      if(!control||!control.getClientRects().length)return;
      event.preventDefault();
      if(action==='search')control.focus();
      else if(control instanceof HTMLButtonElement&&!control.disabled)control.click();
    };
    window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
  });
  const addSingleSearchResult=(event:React.KeyboardEvent<HTMLInputElement>)=>{
    if(event.key!=='Enter'||event.nativeEvent.isComposing||event.repeat||!searchTerm.trim()||filteredProducts.length!==1||isSubmitting||checkoutUncertain)return;
    const product=filteredProducts[0];
    if((product.variants?.length||0)>1)return;
    event.preventDefault();
    if(openUnitPicker(product,getSelectedVariant(product))){setSearchTerm('');setShowInvoiceProducts(false);}
  };
  return (
    <div className="flex flex-col gap-3 min-h-0 select-none motion-safe:animate-fade-in">
      {confirmation.request&&<ConfirmationDialog request={confirmation.request} onDecision={confirmation.settle}/>}
      {/* Mobile view selector (visible only on lg:hidden) */}
      <div className="lg:hidden flex border border-slate-200 bg-white rounded-xl p-1 shadow-2xs shrink-0">
        <button
          type="button"
          onClick={() => { if(expandedInvoice)setBillingLayout('wholesale'); setActiveMobileView('catalog'); }}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 ${
            activeMobileView === 'catalog'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Search className="w-4 h-4" />
          Products Catalog ({filteredProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveMobileView('cart')}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 ${
            activeMobileView === 'cart'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <ShoppingCart className="w-4 h-4" />
          Active Cart ({cart.reduce((sum, item) => sum + item.quantity, 0)})
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0 items-start">
        {/* Primary product workspace: 8 of 12 desktop columns */}
        <div className={`${wholesaleLayout?'lg:col-span-4':'lg:col-span-7'} min-w-0 flex-col space-y-3 ${expandedInvoice ? 'hidden' : activeMobileView === 'catalog' ? 'flex' : 'hidden lg:flex'}`}>
        {/* Search header bar */}
        <div className="bg-white px-3 py-2 rounded-xl border border-slate-100 flex flex-wrap gap-2 items-center justify-between">
          <div className="relative min-w-[190px] flex-1">
            <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
            <input
              id="pos-search-input"
              type="text"
              aria-label="Search products by name, SKU or barcode" placeholder="Product, SKU or barcode"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={addSingleSearchResult}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 text-slate-800 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-sans"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowQRFeature(true)}
            id="pos-qr-scanner-btn"
            className="px-3 py-2 bg-[#192f4c] text-white rounded-lg text-xs font-semibold hover:bg-slate-700 flex items-center gap-2 transition"
            title="Scan product QR code or internal code"
          >
            <QrCode className="w-4 h-4" />
            QR Scan
          </button>

          {barcodeNotification ? (
            <div className={`w-full sm:w-auto text-[11px] px-3 py-2 rounded-lg border flex items-center gap-2 ${barcodeNotification.type === 'ok' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
              <ScanLine className="w-3.5 h-3.5" />
              <span className="font-medium">{barcodeNotification.msg}</span>
              {barcodeBuffer ? <span className="font-mono opacity-70">[{barcodeBuffer}]</span> : null}
            </div>
          ) : null}

          <div className="text-xs font-mono text-slate-500">
            {filteredProducts.length} {filteredProducts.length===1?'product':'products'}
          </div>
        </div>

        {/* Categories Tabs */}
        <div id="category-filter-scroller" className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
          {categories.map((cat) => (
            <button
              key={cat}
              id={`cat-filter-${cat.replace(/\s+/g, '-').toLowerCase()}`}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-sans font-medium whitespace-nowrap transition ${
                selectedCategory === cat
                  ? 'bg-[#192f4c] text-white border border-slate-800 shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Dynamic Products Grid */}
        <div id="pos-product-grid" className={`grid gap-2 auto-rows-min overflow-y-auto max-h-[min(72dvh,850px)] pr-1 ${wholesaleLayout?'grid-cols-1':'grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4'}`}>
          {filteredProducts.map((p) => {
            const selectedVariant = getSelectedVariant(p);
            const unitAvailability = sellingUnitAvailability(p);
            const displayUnit = unitAvailability.find(row=>row.unit.id===getDefaultSellingUnit(p)?.id && row.remaining>0) || unitAvailability.find(row=>row.remaining>0) || unitAvailability[0];
            const activeStock = displayUnit ? displayUnit.remaining : availableToAdd(p, selectedVariant);
            const activeReorderLevel = Number(selectedVariant?.reorderLevel ?? p.reorderLevel);
            const activePrice = catalogLabel(displayUnit?.unit ?? selectedVariant ?? p);
            const isLowStock = (p.sharedStockUnits ? unitAvailability.reduce((max,row)=>Math.max(max,row.remaining*row.unit.baseUnits),0) : activeStock) <= activeReorderLevel;
            const isOut = activeStock <= 0;

            if(wholesaleLayout)return <div key={p.id} id={`pos-product-${p.id}`} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2 text-xs">
              {sanitizeImageSrc(p.imageUrl)&&<BillingProductPhoto product={p} compact/>}
              <div className="min-w-0 flex-1"><p className="font-semibold break-words text-slate-900">{p.name}</p><p className="break-all text-slate-500">{p.sku}</p>
              {p.sharedStockUnits?<div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">{unitAvailability.map(row=><span key={row.unit.id} className="text-slate-600">{row.unit.label}: <strong>{row.remaining}</strong> · {catalogLabel(row.unit)}</span>)}</div>:<p className="mt-1 text-slate-600">Available: {activeStock} · {activePrice}</p>}
              {!!p.variants?.length&&<select aria-label={'Variant for '+p.name} value={selectedVariant?.id||''} onChange={e=>setSelectedVariantByProduct(old=>({...old,[p.id]:e.target.value}))} className="mt-1 max-w-full rounded border p-1">{p.variants.map(v=><option key={v.id} value={v.id}>{v.name} ({v.unit})</option>)}</select>}
              {priceShortcut(p,selectedVariant??p)}
              </div><button type="button" disabled={isOut||isSubmitting||checkoutUncertain||(!p.sharedStockUnits&&missingRate(selectedVariant??p))} onClick={()=>openUnitPicker(p,selectedVariant)} className="shrink-0 rounded bg-[#182a45] px-3 py-2 font-semibold text-white disabled:opacity-40" aria-label={'Add '+p.name}>{isOut?'Out':'Add'}</button>
            </div>;
            return (
              <div
                key={p.id}
                id={`pos-product-${p.id}`}
                onClick={() => openUnitPicker(p, selectedVariant)}
                className={`bg-white rounded-xl border p-2.5 flex flex-col justify-between cursor-pointer group transition-colors duration-150 relative min-w-0 ${
                  isOut
                    ? 'border-slate-200 bg-slate-50 opacity-55 cursor-not-allowed'
                    : isLowStock
                    ? 'border-rose-100 hover:border-indigo-500 hover:shadow-md'
                    : 'border-slate-100 hover:border-indigo-500 hover:shadow-md'
                }`}
              >
                {/* Visual low stock warning tag */}
                {isLowStock ? (
                  <span className="absolute top-2 right-2 flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                  </span>
                ) : null}

                <div className="flex items-start gap-2 min-w-0">
                  <BillingProductPhoto product={p}/>
                  <div className="min-w-0 flex-1">
                  <span className="text-[10px] font-semibold text-slate-500 uppercase">
                    {p.category}
                  </span>
                  <h5 className="font-sans font-bold text-slate-900 text-xs mt-0.5 leading-snug group-hover:text-indigo-600 transition line-clamp-2">
                    {p.name}
                  </h5>
                  <p className="text-[10px] text-slate-500 mt-1 break-all line-clamp-2">
                    {p.sku}
                    {isAdminSeller && p.internalCode && (
                      <span className="ml-2 px-1.5 py-0.5 bg-indigo-50 text-indigo-600 rounded font-bold flex items-center gap-1 inline-flex">
                        <Eye className="w-3 h-3" />
                        {p.internalCode}
                      </span>
                    )}
                  </p>
                  {Array.isArray(p.variants) && p.variants.length > 0 && (
                    <div className="mt-2">
                      <select
                        value={selectedVariant?.id || p.variants[0]?.id || ''}
                        onChange={(event) => {
                          event.stopPropagation();
                          setSelectedVariantByProduct((current) => ({ ...current, [p.id]: event.target.value }));
                        }}
                        onClick={(event) => event.stopPropagation()}
                        className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] text-slate-700"
                      >
                        {p.variants.map((variant) => (
                          <option key={variant.id} value={variant.id}>
                            {variant.name} ({variant.unit})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {priceShortcut(p,selectedVariant??p)}
                  {p.sharedStockUnits && <span className="mt-1 block text-[10px] font-semibold text-indigo-600">{p.sharedStockUnits.units.map(u=>u.label).join(' / ')}</span>}
                  </div>
                </div>

                <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1 items-center justify-between">
                  <span className="text-sm font-bold text-slate-950 font-mono">
                    {activePrice}{displayUnit && <span className="ml-1 text-[10px] font-normal">/ {displayUnit.unit.label}</span>}
                  </span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                      isOut
                        ? 'bg-rose-100 text-rose-700'
                        : isLowStock
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isOut ? 'No stock left to add' : unitAvailability.length ? unitAvailability.map(row=>`${row.unit.label}: ${row.remaining}`).join(' · ') : `Available: ${activeStock}`}
                  </span>
                </div>
              </div>
            );
          })}

          {filteredProducts.length === 0 && (
            <div className="col-span-full py-16 text-center bg-white rounded-xl border border-dashed border-slate-200 text-slate-400">
              <BadgeAlert className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-sm font-semibold mt-2 text-slate-700">{products.length === 0 ? 'No products registered yet' : 'No matching products found'}</p>
              <p className="mt-1 text-xs text-slate-500">{products.length === 0
                ? 'Add the first product in Products before creating an invoice.'
                : 'Try clearing the search or selecting All categories.'}</p>
              {products.length > 0 && (searchTerm || selectedCategory !== 'All') && (
                <button type="button" onClick={() => {setSearchTerm('');setSelectedCategory('All');}}
                  className="mt-3 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">
                  Clear product filters
                </button>
              )}
            </div>
          )}
        </div>

      </div>

      {/* Compact order summary: 4 of 12 desktop columns */}
      <div className={`${expandedInvoice ? 'lg:col-span-12 ars-quick' : wholesaleLayout ? 'lg:col-span-8' : 'lg:col-span-5'} min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm p-3 flex-col min-h-[400px] lg:h-[calc(100dvh-115px)] lg:min-h-[440px] lg:overflow-hidden ${expandedInvoice || activeMobileView === 'cart' ? 'flex' : 'hidden lg:flex'}`}>
        <div className="bill-head shrink-0">
          <div className="bill-keys hidden lg:flex flex-wrap gap-x-3 gap-y-1 pb-2 text-[10px] text-slate-500" aria-label="Billing keyboard shortcuts"><span>F2 Search</span><span>F3 Customer</span><span>F4 Representative</span><span>F8 Review</span><span>Ctrl+N New draft</span></div>
          {/* Active Operator Banner */}
          <div className="bill-toolbar flex items-center justify-between pb-1.5 border-b border-slate-100 mb-2 text-xs font-sans">
            <div>
              <p className="text-sm font-bold text-slate-900">Current invoice</p>
              <p className="font-medium text-slate-800">Operator: <span className="text-slate-700 font-semibold">{cashierName}</span></p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {retail&&selectedCustomer.id&&<button type="button" className="rounded-lg border p-2 text-xs font-semibold" disabled={isSubmitting||checkoutUncertain||savedBusy}
                onClick={()=>{
                  if(chequeSelected||mixedSelected||creditDueDate||creditEvidence){notify.warning('Clear credit arrangements before switching to walk-in.');return;}
                  setSelectedCustomer({id:'',name:'',phone:'',email:'',address:'',loyaltyBalance:0,purchaseCount:0});
                  setPaymentMethod('Cash');
                  setWholesaleMetaDraft(old=>({...old,cashTendered:''}));
                }}>Use walk-in</button>}
              {epson.setup}
              <button type="button" id="pos-new-invoice" disabled={isSubmitting||checkoutUncertain||savedBusy} onClick={()=>window.dispatchEvent(new Event('ars:new-invoice'))} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true"/>New invoice</button>
              {openFinder&&<button type="button" className="ars-outline" disabled={isSubmitting||checkoutUncertain} onClick={()=>openFinder('invoices')}>Find invoice</button>}
              <label className="bill-layout hidden lg:flex items-center gap-2 text-xs font-semibold">View
                <select className="rounded-lg border bg-white p-2" aria-label="Billing layout" value={billingLayout}
                  onChange={e=>{setBillingLayout(billingLayoutPreference(e.target.value));setActiveMobileView('cart');setShowInvoiceProducts(false);}}>
                  <option value="wholesale">Item rows</option><option value="grid">Product grid</option><option value="quick">Quick billing</option>
                </select>
              </label>
            </div>
          </div>

          {lastScannedItem && (
            <div className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-[11px] text-indigo-800 flex items-center justify-between gap-2">
              <span className="font-semibold truncate">Scanned: {lastScannedItem.label}</span>
              <span className="font-mono text-indigo-600 shrink-0">[{lastScannedItem.code}]</span>
            </div>
          )}

          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Billing prices" className="flex flex-1 gap-1 rounded-xl bg-slate-100 p-1">
              {billingModes.map(mode=><button type="button" key={mode} aria-pressed={billingMode===mode}
                disabled={billingPaused||isSubmitting||checkoutUncertain||savedBusy||(!isAdminSeller&&mode!=='retail')}
                onClick={()=>void switchMode(mode)}
                className={'flex-1 rounded-lg px-2 py-2 text-sm font-semibold capitalize disabled:opacity-50 '+(billingMode===mode?'bg-[#182a45] text-white border-b-2 border-amber-400':'text-slate-700 hover:bg-white')}>
                {billingMode===mode?'✓ ':''}{mode}</button>)}
            </div>
            {billingMode?epson.selector(isSubmitting||checkoutUncertain||savedBusy):<span className="text-xs text-slate-600">Using item prices</span>}
          </div>
          {selectedCustomer.id&&selectedCustomer.billingMode&&billingMode&&<p className="mb-2 text-xs text-slate-700">
            {selectedCustomer.billingMode===billingMode?'Customer pricing · '+modeLabel:
              'Invoice override · '+modeLabel+' (customer default is '+selectedCustomer.billingMode+')'}
          </p>}
          {/* Required bill assignment is shown in summary, edited in focused dialogs. */}
          <div className="bill-assignment mb-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2" aria-label="Invoice assignment">
            <button type="button" id="pos-open-customer" onClick={() => {setCustomerSearch('');setDraftCustomerId(selectedCustomer.id === 'cust-walkin' ? '' : selectedCustomer.id);setSetupDialog('customer');}}
              className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
              <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">{retail?'1 · Customer (optional)':'1 · Customer shop *'}</span>
              <span className="mt-0.5 block break-words text-xs font-semibold text-slate-900">{selectedCustomer.id && selectedCustomer.id !== 'cust-walkin' ? selectedCustomer.name : walkIn?'Walk-in Customer':'Choose customer shop'}</span>
              <span className="mt-0.5 block text-xs text-slate-700">{selectedCustomer.id && selectedCustomer.id !== 'cust-walkin' ? 'Change shop' : 'Select customer'} →</span>
              {selectedCustomer.id&&selectedCustomer.id!=='cust-walkin'&&<span className="mt-1 block text-[10px] text-slate-600">Outstanding: {formatMoney(currentCreditBalance)} · Credit available: {formatMoney(Math.max(0,creditLimit-currentCreditBalance))}</span>}
            </button>
            <button type="button" id="pos-open-representative" onClick={() => {setDraftRepId(selectedSalesRepId);setSetupDialog('representative');}}
              className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
              <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">2 · Sales Representative {retail?'(optional)':'*'}</span>
              <span className="mt-0.5 block break-words text-xs font-semibold text-slate-900">{activeSalesReps.find(rep=>rep.id===selectedSalesRepId)?.name || 'Choose representative'}</span>
              <span className="mt-0.5 block text-xs text-slate-700">{selectedSalesRepId ? 'Change representative' : 'Select representative'} →</span>
            </button>
          </div>
          {expandedInvoice && (
            <div className="bill-search relative mb-2 flex gap-2">
              <input id="pos-invoice-product-search" aria-label="Find product for invoice" placeholder="Search product, SKU or barcode..." value={searchTerm}
                onFocus={() => { setSelectedCategory('All'); setShowInvoiceProducts(true); }}
                onChange={event => { setSearchTerm(event.target.value); setShowInvoiceProducts(true); }}
                onKeyDown={event => { if (event.key === 'Escape') setShowInvoiceProducts(false); else addSingleSearchResult(event); }}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-amber-500" />
              <button type="button" onClick={() => { setSelectedCategory('All'); setShowInvoiceProducts(v => !v); }} className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white">Browse</button>
              <button type="button" onClick={() => { setShowInvoiceProducts(false); setShowQRFeature(true); }} className="rounded-lg border border-slate-200 px-3 text-xs font-semibold"><QrCode className="inline h-4 w-4" /> Scan</button>
              {showInvoiceProducts && (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl">
                  <div className="flex justify-between items-center px-2 py-1 text-xs text-slate-500"><span>{filteredProducts.length} matching products</span><button type="button" onClick={() => setShowInvoiceProducts(false)} aria-label="Close product results"><X className="h-4 w-4" /></button></div>
                  {filteredProducts.slice(0, 30).map(product => {
                    const variant = getSelectedVariant(product);
                    const unitAvailability = sellingUnitAvailability(product);
                    const displayUnit = unitAvailability.find(row=>row.unit.id===getDefaultSellingUnit(product)?.id && row.remaining>0) || unitAvailability.find(row=>row.remaining>0) || unitAvailability[0];
                    const stock = displayUnit ? displayUnit.remaining : availableToAdd(product, variant);
                    return <div key={product.id} className="flex flex-wrap items-center gap-2 border-t border-slate-100 p-2 text-xs">
                      <BillingProductPhoto product={product} compact/><span className="flex-1 min-w-[120px] font-medium">{product.name}<span className="block text-slate-500">{product.sku} · {stock > 0 ? (unitAvailability.length ? unitAvailability.map(row=>`${row.unit.label}: ${row.remaining}`).join(' · ') : 'Available to add: '+stock) : 'No stock left to add'}</span></span>
                      {!!product.variants?.length && <select aria-label={`Variant for ${product.name}`} value={variant?.id || ''} onChange={event => setSelectedVariantByProduct(old => ({...old, [product.id]: event.target.value}))} className="max-w-[160px] rounded border px-1 py-1">{product.variants.map(v => <option key={v.id} value={v.id}>{v.name} ({v.unit})</option>)}</select>}
                      <span>{priceShortcut(product,variant??product)} {catalogLabel(displayUnit?.unit ?? variant ?? product)}{displayUnit && ` / ${displayUnit.unit.label}`}</span>
                      <button type="button" disabled={stock <= 0} onClick={() => { if(openUnitPicker(product, variant)) { setSearchTerm(''); setShowInvoiceProducts(false); } }} className="rounded bg-amber-400 px-3 py-1.5 font-semibold text-slate-900 disabled:opacity-40">{stock <= 0 ? "Unavailable" : "Add"}</button>
                    </div>;
                  })}
                  {filteredProducts.length === 0 && <p className="p-3 text-xs text-slate-500">No matching products.</p>}
                  {filteredProducts.length > 30 && <p className="p-2 text-xs text-slate-500">Refine search to see more results.</p>}
                </div>
              )}
            </div>
          )}
        </div>
          {checkoutUncertain && !isSubmitting && <div role="alert" className="mb-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
            {exactOutcome?.number?<div>Invoice <strong>{exactOutcome.number}</strong> was saved. Do not enter it again. Check Sales Reports for a copy.
              <button type="button" disabled={billingPaused} className="ml-2 underline font-semibold" onClick={finishConfirmedInvoice}>Continue to next invoice</button>
            </div>:pendingCheckoutBody&&!exactOutcome?<span>{billingPaused?'Waiting for the connection. Your invoice is protected.':'Checking whether this invoice was saved…'}</span>:<>
            Previous checkout outcome is uncertain. Check Sales Reports before retrying the original protected request.
            <div className="mt-1 flex flex-wrap gap-2">
              {pendingCheckoutBody&&<button type="button" className="underline font-semibold" disabled={billingPaused} onClick={()=>{setOutcome(null);setReceiptCheck(n=>n+1);}}>Check saved invoice again</button>}
              {pendingCheckoutBody?<button disabled={billingPaused} type="button" className="underline font-semibold" onClick={()=>void submitCheckout(pendingCheckoutBody)}>Retry exact invoice</button>:<button type="button" className="underline font-semibold" onClick={async() => { if (await confirmation.ask({title:'Resume unpaid draft',message:'Confirm you checked Sales Reports and this invoice was NOT saved.',confirmLabel:'Resume draft'})) setCheckoutUncertain(false); }}>Invoice not saved — resume</button>}
              <button type="button" className="underline font-semibold" onClick={async() => { if (await confirmation.ask({title:'Discard reconciled draft',message:'Confirm the sale was already saved before discarding this draft. No new sale is posted.',confirmLabel:'Discard draft',destructive:true})) { setPendingCheckoutBody(null); setCart([]); setCheckoutUncertain(false); } }}>Already saved — discard draft</button>
            </div></>}
          </div>}
          {movingDraft&&<div role="status" className="fixed inset-0 z-[110] grid place-items-center bg-white/90">Checking saved bill…</div>}
          <div className="bill-draft shrink-0 mb-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{savedBusy?(autoSaving.current?'Saving draft…':'Checking saved invoice…'):savedError?'Saved draft needs attention':savedInvoice?(savedAttached?(durableDraftMatches?'Database copy up to date':'Saved copy exists · current changes not saved'):'Saved draft available · '+savedInvoice.draft.lines.length+' lines'):cart.length?'No saved invoice copy':'Auto-save starts with the first item'}</span>
              <div className="flex flex-wrap gap-2">
                {held&&<button type="button" disabled={savedBusy||!!savedInvoice||draftHasWork||checkoutUncertain||isSubmitting||billingPaused||!!savedError} className="font-semibold text-indigo-800 underline disabled:text-slate-600 disabled:no-underline" onClick={()=>void moveDraft('resume')}>{savedInvoice||draftHasWork?'1 invoice held · finish current bill to resume':'Resume held invoice'}</button>}
                {savedError?<button type="button" className="underline font-semibold" disabled={savedBusy||isSubmitting||checkoutUncertain} onClick={()=>void refreshSavedInvoice()}>Reload saved drafts</button>:<>
                  {savedInvoice&&!savedAttached&&<button type="button" className="rounded border px-2 py-1 font-semibold" disabled={savedBusy||isSubmitting||checkoutUncertain} onClick={()=>void restoreEditableDraft()}>Continue saved draft</button>}
                  {savedInvoice&&<button type="button" className="underline text-slate-600" disabled={billingPaused||savedBusy||isSubmitting||checkoutUncertain} onClick={()=>void deleteEditableDraft()}>Delete saved copy</button>}
                  <button type="button" className="rounded border border-indigo-200 bg-white px-2 py-1 font-semibold text-indigo-800 disabled:opacity-40" disabled={!draftCanCheckout||isSubmitting||checkoutUncertain||!draftHasWork} onClick={()=>void saveEditableDraft()}>Save draft</button>
                </>}
              </div>
            </div>
            {savedError&&<p role="alert" className="mt-1 text-amber-800">{savedError}</p>}
            {savedInvoice&&!savedAttached&&!savedError&&<p className="mt-1 text-slate-600">Recover or explicitly delete the saved copy before posting another invoice.</p>}
            {!savedBusy&&!savedError&&cart.length>0&&draftHasWork&&!durableDraftMatches&&(!savedInvoice||savedAttached)&&<p className="mt-1 text-slate-600">{pausedSnapshot.current===editableSnapshot?'Automatic saving paused until your next edit.':'Saving draft automatically…'} Save draft stores the current invoice in the database without posting a sale or changing stock.</p>}
          </div>
          {/* Cart Header */}
          <div className={`bill-columns shrink-0 grid gap-2 text-xs font-semibold text-slate-600 border-b border-slate-200 pb-2 mb-2 ${wideInvoice ? (wholesaleLayout ? "2xl:grid-cols-[minmax(0,1fr)_75px_80px_75px_55px_65px_95px]" : "lg:grid-cols-[minmax(0,1fr)_110px_105px_100px_75px_90px_115px]") : "grid-cols-1"}`}>
            <span>Invoice items · {cart.length} lines</span>
            {wideInvoice && <><span className={wholesaleLayout?'hidden 2xl:block text-center':'hidden lg:block text-center'}>U/M</span><span className={wholesaleLayout?"hidden 2xl:block text-right":"hidden lg:block text-right"}>Unit price</span><span className={wholesaleLayout?"hidden 2xl:block text-center":"hidden lg:block text-center"}>Quantity</span><span className={wholesaleLayout?"hidden 2xl:block text-center":"hidden lg:block text-center"}>Disc %</span><span className={wholesaleLayout?"hidden 2xl:block text-center":"hidden lg:block text-center"}>Disc Rs.</span><span className={wholesaleLayout?"hidden 2xl:block text-right":"hidden lg:block text-right"}>Line total</span></>}
          </div>

          {/* Cart Scroll list */}
          <div id="pos-cart-scroller" className="min-h-0 flex-1 overflow-y-auto space-y-1 pr-1">
            {cart.map((item) => {
              const lineKey = getCartKey(item);
              const basePrice = Number(item.customUnitPrice ?? item.unitPrice ?? item.product.sellingPrice);
              const pricing = getLinePricing(item);
              const belowCost=isAdminSeller&&pricing.lineTotal<moneyTimesQuantity(item.unitCostPrice??item.product.costPrice,item.quantity);

              return (
                <div key={lineKey} className={`grid gap-2 items-center border-b border-slate-100 py-1 text-xs font-sans ${wideInvoice ? (wholesaleLayout ? "2xl:grid-cols-[minmax(0,1fr)_75px_80px_75px_55px_65px_95px]" : "lg:grid-cols-[minmax(0,1fr)_110px_105px_100px_75px_90px_115px]") : "grid-cols-1"}`}>
                  {/* description */}
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 break-words" title={item.product.name}>
                      {item.product.name}
                    </p>
                    {item.product.saleRules?.measure&&<button type="button" className="mt-1 rounded border px-2 py-1 font-semibold text-indigo-800" onClick={()=>setCut({id:item.product.id,value:String(item.quantity/measures[item.product.saleRules!.measure!].scale),editing:true})}>
                      {measuredLabel(item.product.saleRules.measure,item.quantity)} · Edit cut</button>}
                    {pricing.percentDiscount>item.discount&&<p className="text-xs font-semibold text-emerald-800">Bulk discount {pricing.percentDiscount}%</p>}
                    {minimumLines.includes(item)&&<p className="text-xs font-semibold text-red-700">Below minimum</p>}
                    {belowCost&&<p className="text-xs font-semibold text-red-700">Below cost after line discounts</p>}
                    {item.customUnitPrice!==undefined&&!item.priceTier&&<p className="text-xs font-semibold text-amber-800">Agreed rate</p>}
                    {item.variantName && (
                      <p className="text-[10px] text-indigo-600 font-semibold mt-0.5">
                        {item.variantName}{item.variantUnit ? ` (${item.variantUnit})` : ''}
                      </p>
                    )}
                    <button type="button"
                      aria-label={`Edit invoice description for ${item.product.name}`}
                      onClick={() => {setEditingDescriptionKey(lineKey);setDescriptionDraft(item.invoiceDescription || '');}}
                      className="mt-1 block max-w-full break-words whitespace-normal text-left text-xs font-medium text-indigo-600 hover:underline">
                      {item.invoiceDescription ? `Description: ${item.invoiceDescription}` : '+ Add invoice description'}
                    </button>
                    <div className={`flex items-center gap-1.5 text-xs text-slate-500 font-mono mt-0.5 ${wideInvoice ? (wholesaleLayout?"2xl:hidden":"lg:hidden") : ""}`}>
                      <button type="button" disabled={!isAdminSeller} onClick={()=>openPriceEditor(item)} className="font-semibold text-indigo-700 disabled:text-slate-500">{formatMoney(basePrice)} / unit {isAdminSeller && "· Edit rate"}</button>{item.customUnitPrice!==undefined && <span className="text-amber-700">Custom</span>}
                      {pricing.percentDiscount > 0 && <span className="text-emerald-600">(-{pricing.percentDiscount}%)</span>}
                      {pricing.rupeeDiscount > 0 && <span className="text-emerald-600">(-{formatMoney(pricing.rupeeDiscount)})</span>}
                    </div>

                  </div>

                  <div className="min-w-0"><label className="block text-[10px] text-slate-500 lg:sr-only">U/M</label>{item.product.sharedStockUnits ? <select aria-label={`Shared selling unit for ${item.product.name}`} value={item.sellingUnitId || ''} onChange={e=>changeSharedSellingUnit(lineKey,e.target.value)} className="w-full rounded-md border border-slate-200 bg-white px-1 py-1.5 text-xs">{item.product.sharedStockUnits.units.map(u=><option key={u.id} value={u.id}>{u.label} ({u.baseUnits})</option>)}</select> : item.product.variants?.length ? <select aria-label={`Selling unit for ${item.product.name}`} value={item.variantId || ''} onChange={e=>changeCartVariant(lineKey,e.target.value)} className="w-full rounded-md border border-slate-200 bg-white px-1 py-1.5 text-xs"><option value="" disabled>Select unit</option>{item.product.variants.map(v=><option key={v.id} value={v.id}>{v.unit || v.name} · {v.name}</option>)}</select> : <span className="text-xs text-slate-600">{item.variantUnit && item.variantUnit !== 'Unit' ? item.variantUnit : inferUnitLabel(item.product.name)} <span className="block text-[10px] text-slate-400" title="Configure shared selling units in Product Catalog to enable Box/Piece conversion">Fixed U/M</span></span>}</div>
                  {wideInvoice && <div className={wholesaleLayout?"hidden 2xl:block text-right font-mono pt-2":"hidden lg:block text-right font-mono pt-2"}><button type="button" disabled={!isAdminSeller} onClick={()=>openPriceEditor(item)} className="text-indigo-700 disabled:text-slate-700">{formatMoney(basePrice)}{isAdminSeller && <span className="block text-[10px]">Edit rate</span>}</button>{item.customUnitPrice!==undefined && <span className="block text-[10px] text-amber-700">Custom</span>}</div>}
                  {/* selectors and quantities */}
                  <div className={`flex flex-wrap items-center justify-between gap-2 min-w-0 ${wideInvoice ? (wholesaleLayout?"2xl:contents":"lg:contents") : ""}`}>
                    <div className={`flex items-center justify-center gap-1 bg-slate-50 border border-slate-200 rounded-md p-0.5 ${wideInvoice ? (wholesaleLayout?"2xl:bg-white 2xl:border-0":"lg:bg-white lg:border-0") : ""}`}>
                      <button
                        type="button"
                        aria-label={`Decrease quantity for ${item.product.name}`}
                        onClick={() => updateCartQty(lineKey, item.quantity - 1)}
                        className="p-0.5 text-slate-500 hover:text-slate-800"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        max={maxLineQuantity(item)}
                        aria-label={`Quantity for ${item.product.name}`}
                        value={item.quantity}
                        onChange={(e) => updateCartQty(lineKey, Number(e.target.value))}
                        onFocus={(e) => e.currentTarget.select()}
                        className="h-7 w-12 rounded border border-slate-200 bg-white px-1 text-center font-mono text-xs font-bold text-slate-800 focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label={`Increase quantity for ${item.product.name}`}
                        disabled={item.quantity >= maxLineQuantity(item)}
                        title={item.quantity >= maxLineQuantity(item) ? "Maximum available stock reached" : "Add one unit"}
                        onClick={() => updateCartQty(lineKey, item.quantity + 1)}
                        className="p-0.5 text-slate-500 hover:text-slate-800 disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <label className="flex flex-col gap-0.5 min-w-0"><span className={wideInvoice ? (wholesaleLayout?"2xl:sr-only":"lg:sr-only") : "text-[10px] text-slate-500"}>Disc %</span><input
                        type="number"
                        min="0"
                        max="100"
                        aria-label={`Percentage discount for ${item.product.name}`}
                        value={item.discount}
                        onChange={(e) => updateItemDiscount(lineKey, Number(e.target.value))}
                        className="w-full min-w-0 px-1 py-1 border border-slate-200 bg-white rounded text-xs text-slate-700 focus:outline-none"
                      /></label>
                    <label className="flex flex-col gap-0.5 min-w-0"><span className={wideInvoice ? (wholesaleLayout?"2xl:sr-only":"lg:sr-only") : "text-[10px] text-slate-500"}>Disc Rs.</span><input
                        type="number"
                        min="0"
                        step="0.01"
                        aria-label={`Fixed discount for ${item.product.name}`}
                        value={item.discountAmount || 0}
                        onChange={(e) => updateItemDiscountAmount(lineKey, Number(e.target.value))}
                        className="w-full min-w-0 px-1 py-1 border border-slate-200 bg-white rounded text-xs text-slate-700 focus:outline-none"
                      /></label>
                    <div className="text-right min-w-[76px] font-mono font-bold text-slate-900">
                      {formatMoney(pricing.lineTotal)}
                      <button
                        type="button"
                        aria-label={`Remove ${item.product.name} from invoice`}
                        onClick={() => removeFromCart(lineKey)}
                        className="block text-slate-400 hover:text-rose-500 mt-1 ml-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {cart.length === 0 && (
              <div className="py-8 text-center text-slate-600 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-xl">
                <ShoppingCart className="w-8 h-8 text-slate-200" />
                <p className="text-xs font-semibold mt-1">No invoice items yet</p>
                <p className="text-xs text-slate-600 mt-1">Choose a product to start this invoice.</p>
              </div>
            )}
          </div>

        {currentStockIssue && <div role="alert" className="shrink-0 mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"><strong>Stock correction required:</strong> {currentStockIssue}</div>}
        <div className="bill-total shrink-0 border-t border-slate-200 bg-white pt-2 lg:flex lg:items-center lg:gap-4">
          <div className="flex flex-1 items-center justify-between gap-3 pb-2 lg:pb-0">
            <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{cart.length?<>{'Draft invoice · '}{cart.length} {cart.length === 1 ? "line" : "lines"}</>:'Invoice total'}</p>
              <strong id="pos-total-price" className="text-xl font-bold text-slate-900">{formatMoney(total)}</strong></div>
            <span role="status" className={'rounded-lg px-3 py-1.5 text-[11px] font-semibold '+(durableDraftMatches&&!checkoutUncertain&&!savedBusy&&!savedError?'bg-emerald-50 text-emerald-800':'bg-slate-100 text-slate-700')}>{draftStatusText}</span>
          </div>
          <button type="button" id="pos-review-trigger" disabled={cart.length === 0 || isSubmitting || checkoutUncertain || !!currentStockIssue || !draftCanCheckout}
            onClick={() => {
              const problem=pricingIssue();if(problem){notify.warning(problem);return;}
              if (!walkIn&&(!selectedCustomer.id || selectedCustomer.id === 'cust-walkin' ||
                  !customers.some(c => c.id === selectedCustomer.id && c.shopId === taxConfig.activeShopId))) {
                notify.warning('Select a registered customer shop before reviewing this invoice.'); return;
              }
              if ((!retail||selectedSalesRepId)&&!activeSalesReps.some(rep => rep.id === selectedSalesRepId)) {
                notify.warning('Select the Sales Representative before reviewing this invoice.'); return;
              }
              const issue = stockIssue(cart);
              if (issue) { notify.warning(issue); return; }
              setIsReviewOpen(true);
            }}
            className="w-full lg:w-auto rounded-lg bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-900 hover:bg-amber-500 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500">
            Review invoice & payment →
          </button>
        </div>
      </div>

      {pickerProduct?.sharedStockUnits && createPortal(
        <dialog ref={unitPickerDialog} aria-modal="true" aria-label="Choose selling units" onCancel={event=>{event.preventDefault();setUnitPickerProductId(null);}} className="m-auto w-[min(92vw,42rem)] max-h-[90dvh] overflow-hidden rounded-2xl bg-white p-0 shadow-xl backdrop:bg-slate-950/60">
          <form noValidate onSubmit={event=>{event.preventDefault();if(pickerPlan)addSelectedUnits();}} className="flex max-h-[90dvh] flex-col overflow-hidden">
            <header className="shrink-0 flex items-start justify-between bg-[#182a45] p-4 text-white"><div><p className="text-xs font-semibold text-amber-300">{activeShopName} · SELLING UNITS</p><h3 className="mt-1 text-lg font-bold">{pickerProduct.name}</h3><p className="text-xs text-slate-300">{pickerProduct.sku} · Enter Box and Piece quantities together.</p></div><button type="button" aria-label="Close selling unit selection" onClick={()=>setUnitPickerProductId(null)}><X className="h-5 w-5"/></button></header>
            <div className="min-h-0 flex-1 overflow-y-auto space-y-3 p-4">
              <div className="rounded-lg bg-slate-100 p-3 text-sm"><strong>{billingMode?modeLabel+' prices':'Item prices'}</strong> · Enter one or more quantities. All units share the same stock.
                <div>{priceShortcut(pickerProduct,pickerProduct,true)}</div></div>
              <div className="grid gap-2 sm:grid-cols-2">{[...pickerProduct.sharedStockUnits.units].sort((a,b)=>b.baseUnits-a.baseUnits).map((u,index)=>{
                const available=sharedUnitSelectionLimit(pickerProduct.sharedStockUnits!,pickerProduct.quantity,pickerExisting,pickerQuantities,u.id);
                return <div key={u.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div><strong>{u.label}</strong><p className="text-xs text-slate-600">{u.baseUnits} {pickerProduct.sharedStockUnits?.baseUnit} per unit · {available} available for this selection</p><p className={missingRate(u)?'mt-1 text-sm font-semibold text-amber-900':'font-semibold'}>{catalogLabel(u)}</p></div>
                  <label className="block text-sm font-semibold">Quantity ({u.label})<input autoFocus={index===0} disabled={missingRate(u)} type="number" min="0" max={available} step="1" value={pickerQuantities[u.id] ?? ''} placeholder="0" onChange={e=>setPickerQuantities(old=>({...old,[u.id]:e.target.value}))} className="mt-1 w-full rounded-lg border p-2"/></label>
                  <div className="flex gap-1">{[1,2,5].filter(q=>q<=available).map(q=><button disabled={missingRate(u)} key={q} type="button" onClick={()=>setPickerQuantities(old=>({...old,[u.id]:String(q)}))} className="rounded border px-2 py-1 text-xs disabled:opacity-40">{q}</button>)}<button type="button" onClick={()=>setPickerQuantities(old=>({...old,[u.id]:'0'}))} className="rounded border px-2 py-1 text-xs">Clear</button></div>
                  {!billingMode&&isAdminSeller&&(u.wholesalePrice!==undefined||u.dealerPrice!==undefined)&&<label className="block text-xs font-semibold">Price tier<select value={pickerTiers[u.id]??'standard'} onChange={e=>{setPickerTiers(old=>({...old,[u.id]:e.target.value as SellingPriceTier}));setPickerRates(old=>({...old,[u.id]:''}));}} className="mt-1 w-full rounded-lg border p-2"><option value="standard">Standard · {catalogLabel(u)}</option>{u.wholesalePrice!==undefined&&<option value="wholesale">Wholesale · {formatMoney(u.wholesalePrice)}</option>}{u.dealerPrice!==undefined&&<option value="dealer">Dealer · {formatMoney(u.dealerPrice)}</option>}</select></label>}
                  {!billingMode&&isAdminSeller&&<label className="block text-xs font-semibold">Custom rate (optional)<input type="number" min="0.01" step="0.01" value={pickerRates[u.id] ?? ''} placeholder={String(u.sellingPrice)} onChange={e=>{setPickerRates(old=>({...old,[u.id]:e.target.value}));setPickerTiers(old=>({...old,[u.id]:'standard'}));}} className="mt-1 w-full rounded-lg border p-2"/></label>}
                  <p className="text-sm font-semibold text-right">{formatMoney(pickerPlan?.lines.find(line=>line.unit.id===u.id)?.amount ?? 0)}</p>
                </div>;
              })}</div>
              {isAdminSeller&&Object.values(pickerRates as Record<string,string>).some(rate=>typeof rate==='string'&&rate.trim()!=='')&&<label className="block text-xs font-semibold">Reason for custom rate (optional)<input maxLength={250} value={pickerPriceReason} onChange={e=>setPickerPriceReason(e.target.value)} className="mt-1 w-full rounded-lg border p-2" placeholder="Customer agreed price"/></label>}
              {pickerError&&pickerError!=='Enter at least one quantity.'&&<p role="alert" className="text-sm text-rose-700">{pickerError}</p>}
              {pickerPlan&&<div className="rounded-lg bg-slate-100 p-3 text-sm space-y-1"><p>Stock deduction: <strong>{pickerPlan.required} {pickerProduct.sharedStockUnits.baseUnit}</strong></p><p>Remaining after addition: <strong>{pickerPlan.remaining} {pickerProduct.sharedStockUnits.baseUnit}</strong></p></div>}
            </div>
            <footer className="shrink-0 border-t p-3 bg-white space-y-2"><div className="flex justify-between font-semibold"><span>Line subtotal before discounts</span><strong>{formatMoney(pickerPlan?.total ?? 0)}</strong></div><button type="submit" disabled={!pickerPlan||isSubmitting||checkoutUncertain} className="w-full rounded-lg bg-amber-400 p-3 font-bold disabled:opacity-40">Add to invoice{pickerPlan?' · '+pickerPlan.lines.length+' unit line(s)':''}</button><p className="text-xs text-slate-500">Each selling unit is recorded on a separate invoice line. Enter to add · Esc to cancel.</p></footer>
          </form>
        </dialog>, document.body
      )}

      {priceLine && isAdminSeller && createPortal(
        <div className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-label="Edit invoice rate" className="w-full max-w-md max-h-[90dvh] rounded-2xl bg-white shadow-xl overflow-y-auto">
            <header className="bg-[#182a45] p-4 text-white"><div className="flex justify-between"><p className="text-xs font-bold text-amber-300">{activeShopName} · INVOICE PRICING</p><button type="button" aria-label="Close" onClick={()=>setPriceEditKey(null)}><X className="h-5 w-5"/></button></div><h3 className="mt-2 text-lg font-bold">Edit selling rate</h3><p className="text-sm text-slate-300">{priceLine.product.name} · {priceLine.variantUnit || 'Unit'}</p></header>
            <div className="space-y-3 p-4"><p className="text-sm">Standard rate: <strong>{formatMoney(priceLine.unitPrice ?? priceLine.product.sellingPrice)}</strong></p><label className="block text-sm font-semibold">Agreed price per unit<input autoFocus type="number" min="0.01" step="0.01" value={priceDraft} onChange={e=>setPriceDraft(e.target.value)} className="mt-1 w-full rounded-lg border p-3"/></label><label className="block text-sm font-semibold">{billingMode?'Reason required':'Reason (optional)'}<input value={priceReason} maxLength={250} onChange={e=>setPriceReason(e.target.value)} className="mt-1 w-full rounded-lg border p-3" placeholder="Customer negotiated price"/></label><div className="rounded-xl bg-slate-100 p-3 text-sm flex justify-between"><span>Line subtotal before discounts</span><strong>{formatMoney((Number(priceDraft)||0)*priceLine.quantity)}</strong></div><p className="text-xs text-slate-500">Catalog price remains unchanged. Changes are recorded in the invoice audit.</p><button type="button" disabled={!validCustomPrice(priceDraft,priceReason)||!!billingMode&&!priceReason.trim()} onClick={()=>{setCart(old=>old.map(line=>getCartKey(line)===priceEditKey?{...line,customUnitPrice:Number(priceDraft),priceTier:undefined,priceOverrideReason:priceReason.trim()}:line));setPriceEditKey(null);}} className="w-full rounded-lg bg-amber-400 p-3 font-bold disabled:opacity-40">Apply custom rate</button><button type="button" onClick={()=>{try{setCart(cart.map(line=>getCartKey(line)!==priceEditKey?line:billingMode?repriceInvoice([line],billingMode,isAdminSeller,products)[0]:{...line,customUnitPrice:undefined,priceTier:undefined,priceOverrideReason:undefined}));setPriceEditKey(null);}catch(error){notify.warning((error as Error).message);}}} className="w-full rounded-lg border p-2 text-sm">Restore selected rate</button></div>
          </section>
        </div>,document.body
      )}
      {cut&&measuredProduct?.saleRules?.measure&&createPortal(
        <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-950/60 p-4">
          <form role="dialog" aria-modal="true" aria-label="Measured quantity" className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 text-sm"
            onSubmit={e=>{
              e.preventDefault();
              try{
                const units=measuredUnits(cut.value,measuredProduct.saleRules!.measure!);
                if(cut.editing){
                  const current=cart.find(l=>l.product.id===cut.id);
                  if(!current||units>maxLineQuantity(current))throw Error('Check current stock.');
                  updateCartQty(getCartKey(current),units);
                }else if(!addToCart(measuredProduct,undefined,undefined,units))return;
                setCut(null);
              }catch(error){notify.warning((error as Error).message);}
            }}>
            <h3 className="font-bold">{measuredProduct.name}</h3>
            <p>In stock · {measuredLabel(measuredProduct.saleRules.measure,measuredProduct.quantity)} · {catalogLabel(measuredProduct)} per {measures[measuredProduct.saleRules.measure].base}</p>
            <label className="block">{cut.editing?'Total quantity':'Add quantity'} ({measuredProduct.saleRules.measure})
              <input autoFocus inputMode="decimal" required className="mt-1 w-full rounded border p-3" value={cut.value} onChange={e=>setCut({...cut,value:e.target.value})}/></label>
            <div className="flex justify-between"><button type="button" onClick={()=>setCut(null)}>Cancel</button>
              <button disabled={billingPaused||checkoutUncertain||isSubmitting} className="rounded-lg bg-amber-400 px-4 py-2 font-semibold">{cut.editing?'Update quantity':'Add to bill'}</button></div>
          </form>
        </div>,document.body)}
      {editingDescriptionKey && (
        <div id="pos-description-backdrop" className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-description-title"
            className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600">This invoice only</p>
                <h2 id="pos-description-title" className="text-base font-bold text-slate-900">Edit product description</h2>
                <p className="mt-1 text-xs text-slate-500">{cart.find(item => getCartKey(item) === editingDescriptionKey)?.product.name || 'Product'}</p>
              </div>
              <button type="button" aria-label="Cancel description changes"
                onClick={() => setEditingDescriptionKey(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5"/>
              </button>
            </header>
            <div className="px-4 py-4">
              <label htmlFor="pos-description-input" className="mb-2 block text-xs font-semibold text-slate-700">
                Description shown below the item name on the printed invoice
              </label>
              <textarea id="pos-description-input" rows={3} maxLength={250} value={descriptionDraft}
                onChange={event => setDescriptionDraft(event.target.value)}
                placeholder="Example: 50mm, 4m length, heavy duty"
                className="w-full resize-none rounded-xl border border-slate-300 p-3 text-sm text-slate-900 outline-none focus:border-indigo-500"/>
              <p className="mt-2 text-[11px] text-slate-500">
                {descriptionDraft.length}/250 characters. Editing this invoice never changes the product catalog.
              </p>
            </div>
            <footer className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
              <button type="button" onClick={() => setEditingDescriptionKey(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
              <button type="button" id="pos-description-save" onClick={saveInvoiceLineDescription}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white">Apply to invoice</button>
            </footer>
          </section>
        </div>
      )}

      {setupDialog && (
        <div id="pos-setup-backdrop" className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-setup-title"
            className="flex max-h-[min(88dvh,700px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600">Invoice setup</p>
                <h2 id="pos-setup-title" className="text-base font-bold text-slate-900">
                  {setupDialog === 'customer' ? 'Select customer shop' : 'Select Sales Representative'}
                </h2>
              </div>
              <button type="button" aria-label="Close invoice setup" onClick={() => setSetupDialog(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5"/></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
              {setupDialog === 'customer' ? (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="pos-customer-search">
                    Search shop by name, customer ID, phone, email or address
                  </label>
                  <input id="pos-customer-search" type="search" autoComplete="off" value={customerSearch}
                    onChange={event => setCustomerSearch(event.target.value)}
                    placeholder="Search registered customer shops..."
                    className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm outline-none focus:border-indigo-500"/>
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="pos-customer-select">Registered customer shop *</label>
                  <select id="pos-customer-select" required value={draftCustomerId}
                    onChange={event => {
                      const customer=customers.find(c=>c.id===event.target.value && c.shopId===taxConfig.activeShopId && c.id!=='cust-walkin');
                      if(customer) setDraftCustomerId(customer.id);
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm outline-none focus:border-indigo-500">
                    <option value="">Choose a shop...</option>
                    {availableWholesaleCustomers.map(customer=>(
                      <option key={customer.id} value={customer.id}>{customer.name}{customer.phone && customer.phone !== '-' ? ` · ${customer.phone}` : ''}</option>
                    ))}
                    {draftCustomerId &&
                      !availableWholesaleCustomers.some(c=>c.id===draftCustomerId) && (
                        <option value={draftCustomerId}>{customers.find(c=>c.id===draftCustomerId)?.name || 'Selected shop'} · selected</option>
                      )}
                  </select>
                  {customers.filter(c=>c.id!=='cust-walkin'&&c.shopId===taxConfig.activeShopId).length===0 && (
                    <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                      No registered customer shops. Add a shop in Customers before creating an invoice.
                    </p>
                  )}
                  {draftCustomerId && customers.some(c => c.id === draftCustomerId && c.shopId === taxConfig.activeShopId) && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">{customers.find(c=>c.id===draftCustomerId)?.name}</p>
                      <p className="mt-1">{customers.find(c=>c.id===draftCustomerId)?.phone || 'No phone saved'} · {customers.find(c=>c.id===draftCustomerId)?.address || 'No address saved'}</p>
                      <p className="mt-2 text-slate-500">The invoice will use the registered customer details when you confirm.</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <label htmlFor="pos-sales-representative" className="block text-xs font-semibold text-slate-700">
                    Representative responsible for this invoice *
                  </label>
                  <select id="pos-sales-representative" required aria-label="Select Sales Representative"
                    value={draftRepId} onChange={event=>setDraftRepId(event.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm outline-none focus:border-indigo-500">
                    <option value="">Choose representative...</option>
                    {activeSalesReps.map(rep=><option key={rep.id} value={rep.id}>{rep.name}</option>)}
                  </select>
                  {activeSalesReps.length===0 && (
                    <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                      No representatives registered. Add one in Staff before billing.
                    </p>
                  )}
                </div>
              )}
            </div>
            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-5">
              <button type="button" onClick={()=>setSetupDialog(null)}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700">Close</button>
              <button type="button" id="pos-setup-confirm"
                disabled={setupDialog === 'customer'
                  ? !customers.some(c=>c.id===draftCustomerId && c.shopId===taxConfig.activeShopId && c.id!=='cust-walkin')
                  : !activeSalesReps.some(rep=>rep.id===draftRepId)}
                onClick={async()=>{
                  if(setupDialog === 'customer'){
                    const buyer=customers.find(c=>c.id===draftCustomerId && c.shopId===taxConfig.activeShopId && c.id!=='cust-walkin');
                    if(!buyer)return;
                    if(buyer.billingMode&&(buyer.id!==selectedCustomer.id||!billingMode)&&!await switchMode(buyer.billingMode))return;
                    if(buyer.id!==selectedCustomer.id){setCreditDueDate('');setCreditEvidence('');setChequeSelected(false);setChequeRows([blankCheque()]);setMultipleChequeAmounts(false);resetMixed();}
                    setSelectedCustomer(buyer);
                  } else {
                    if(!activeSalesReps.some(rep=>rep.id===draftRepId))return;
                    setSelectedSalesRepId(draftRepId);
                  }
                  setSetupDialog(null);
                }}
                className="rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500">
                Confirm selection
              </button>
            </footer>
          </section>
        </div>
      )}

      {isReviewOpen && createPortal(
        <div id="pos-review-backdrop" className="fixed inset-0 z-[1000] flex items-center justify-center overflow-hidden bg-slate-950/60 p-3 sm:p-5">
          <section id="pos-review-dialog" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pos-review-title"
            className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="review-header">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="pos-review-title">Review & issue invoice</h2>
                  <span className="review-badge"><span className="sr-only">Final review · no invoice saved yet</span>Unsaved</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{walkIn?'Walk-in Customer':selectedCustomer.name} · {billingMode?billingMode[0].toUpperCase()+billingMode.slice(1):'Item prices'} · {activeSalesReps.find(rep => rep.id === selectedSalesRepId)?.name || (retail?'Counter sale':'Representative not selected')}</p></div>
              <div className="review-total" aria-live="polite" aria-atomic="true">
                Invoice total<strong>{formatMoney(total)}</strong>
              </div>
              <button type="button" aria-label="Close payment review" disabled={isSubmitting} onClick={() => setIsReviewOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5"/></button>
            </header>
            <div className="review-body" data-detailed={extraPaymentFields}>
              <section className="review-bill" aria-label="Invoice details">
                <h3>Invoice items <span className="review-count">{cart.length}</span></h3>
                <div className="review-items" tabIndex={cart.length>1?0:undefined} role="region" aria-label="Invoice lines">
                <div className="review-line review-columns"><span>Product / description</span><span>U/M</span><span className="text-right">Qty</span><span className="text-right">Rate</span><span className="text-right">Amount</span></div>
                <div className="divide-y divide-slate-100">
                  {cart.map(item => {
                    const line = getLinePricing(item);
                    return <div key={getCartKey(item)} className="review-line review-product">
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold">{item.product.name}{item.product.saleRules?.measure?' · '+measuredLabel(item.product.saleRules.measure,item.quantity):''}</span>
                        {item.variantName&&<span className="block">{item.variantName}</span>}
                        {line.lineDiscountTotal>0&&<span className="text-emerald-800">−{formatMoney(line.lineDiscountTotal)} discount</span>}
                        {item.invoiceDescription && <span className="mt-0.5 block break-words text-[11px] text-slate-500">{item.invoiceDescription}</span>}
                      </span>
                      <span className="break-words">{item.product.saleRules?.measure?measures[item.product.saleRules.measure].base:item.product.sharedStockUnits?.units.find(u=>u.id===item.sellingUnitId)?.label || (item.variantUnit && item.variantUnit!=='Unit' ? item.variantUnit : inferUnitLabel(item.product.name))}</span><span className="text-right tabular-nums">{item.quantity}</span><span className="text-right tabular-nums">{formatMoney(Number(item.customUnitPrice ?? item.unitPrice ?? item.product.sellingPrice))}</span><strong className="text-right tabular-nums">{formatMoney(line.lineTotal)}</strong>
                    </div>;
                  })}
                </div>
                </div>
                <div className="review-breakdown">
                  <div><span>Items total</span><strong>{formatMoney(grossSubtotal)}</strong></div>
                  {itemDiscountTotal>0&&<>
                    <div className="text-emerald-800"><span>Item discounts</span><strong>−{formatMoney(itemDiscountTotal)}</strong></div>
                    <div><span>Subtotal</span><strong>{formatMoney(subtotal)}</strong></div>
                  </>}
                  {taxConfig.taxRate>0&&<div><span>Sales tax ({taxConfig.taxRate}%)</span><strong>{formatMoney(tax)}</strong></div>}
                </div>
            {/* One invoice-level discount: switch between fixed rupees and percentage. */}
            <div className="review-discount" id="pos-invoice-discount">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="pos-cart-discount-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Ticket className="h-4 w-4 text-indigo-600" /> Invoice discount
                </label>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Invoice discount type">
                  <button type="button" id="pos-discount-amount"
                    aria-pressed={discountMode === 'amount'} onClick={() => {if(discountMode!=='amount'){setDiscountMode('amount');setDiscountInput('0');}}}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${discountMode === 'amount' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {currencySymbol} Fixed
                  </button>
                  <button type="button" id="pos-discount-percent"
                    aria-pressed={discountMode === 'percent'} onClick={() => {if(discountMode!=='percent'){setDiscountMode('percent');setDiscountInput('0');}}}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${discountMode === 'percent' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    Percent %
                  </button>
                </div>
              </div>
              <div className="review-discount-field">
                <input id="pos-cart-discount-input" type="number" min="0" step="0.01"
                  max={discountMode === 'percent' ? 100 : subtotal}
                  value={discountInput}
                  onChange={e => setDiscountInput(e.target.value)}
                  className="min-w-0 w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold tabular-nums outline-none focus:border-indigo-500"
                  aria-label={discountMode === 'percent' ? 'Invoice discount percentage' : 'Invoice discount amount in rupees'}/>
                <span className="text-xs text-slate-600">
                  {discountMode === 'percent' ? `${Math.min(100,normalizedDiscountInput)}% = ` : 'Applied '}
                  <strong className="font-mono text-emerald-700">{formatMoney(cashDiscount)}</strong>
                </span>
              </div>
              {normalizedDiscountInput > (discountMode === 'percent' ? 100 : subtotal) && (
                <p role="status" className="text-xs text-amber-800">
                  Discount is limited to {discountMode === 'percent' ? '100%' : 'the item subtotal'}.
                </p>
              )}
            </div>

          {isAdminSeller&&subtotal-cashDiscount<sumMoney(cart.map(line=>moneyTimesQuantity(line.unitCostPrice??line.product.costPrice,line.quantity)))&&
            <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-800">Below cost after discounts. Check prices before confirming.</p>}
          {minimumLines.length>0&&<div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">
            Below minimum · {minimumLines.map(l=>l.product.name).join(', ')}
            {currentRole==='Super Admin'?<label className="block">Owner approval reason<input required maxLength={250} className="mt-1 w-full rounded border p-2"
              value={wholesaleMetaDraft.minimumReason||''} onChange={e=>setWholesaleMetaDraft({...wholesaleMetaDraft,minimumReason:e.target.value})}/></label>:<p>Raise the price or request owner approval.</p>}
          </div>}
                {extraPaymentFields&&creditReview}
                <div className="review-extras">
                  {isWholesaleShop && (
            <details className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
              <summary className="cursor-pointer text-[11px] font-semibold text-amber-800">
                Delivery, transport and warranty details (optional)
              </summary>
              <div className="mt-3 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Transport Charges</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={wholesaleMetaDraft.transportCharges}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, transportCharges: e.target.value }))}
                  aria-label="Transport Charges"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Delivery Charges</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={wholesaleMetaDraft.deliveryCharges}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, deliveryCharges: e.target.value }))}
                  aria-label="Delivery Charges"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Warranty Information</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.warrantyInformation}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, warrantyInformation: e.target.value }))}
                  aria-label="Warranty Information"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Dispatch Method</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.dispatchMethod}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, dispatchMethod: e.target.value }))}
                  aria-label="Dispatch Method"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Vehicle Number</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.vehicleNumber}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, vehicleNumber: e.target.value }))}
                  aria-label="Vehicle Number"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Delivery Note Number</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.deliveryNoteNumber}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, deliveryNoteNumber: e.target.value }))}
                  aria-label="Delivery Note Number"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Batch Number</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.batchNumber}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, batchNumber: e.target.value }))}
                  aria-label="Batch Number"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Supplier Reference</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.supplierReference}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, supplierReference: e.target.value }))}
                  aria-label="Supplier Reference"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
                <label className="sm:col-span-2 min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>Delivery Status</span>
                <input
                  type="text"
                  value={wholesaleMetaDraft.deliveryStatus}
                  onChange={(e) => setWholesaleMetaDraft((prev) => ({ ...prev, deliveryStatus: e.target.value }))}
                  aria-label="Delivery Status"
                  className="w-full rounded border border-amber-200 bg-white px-2 py-2 text-sm text-slate-900 font-normal"
                /></label>
              </div>
              </div>
            </details>
          )}

                  {isAdminSeller&&<details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer font-semibold">Enter a handwritten bill {wholesaleMetaDraft.paperReference||''}</summary>
            <p className="my-2 text-xs">For a sale missing from ARS. Stock and payment post today. The paper date is kept separately.</p>
            <label>Paper reference<input className="my-1 w-full rounded border p-2" maxLength={64} value={wholesaleMetaDraft.paperReference||''} onChange={e=>setWholesaleMetaDraft({...wholesaleMetaDraft,paperReference:e.target.value})}/></label>
            <label>Original date<input type="date" max={reportDay(new Date())} className="mt-1 w-full rounded border p-2" value={wholesaleMetaDraft.paperDate||''} onChange={e=>setWholesaleMetaDraft({...wholesaleMetaDraft,paperDate:e.target.value})}/></label>
          </details>}
                </div>
                {effectivePrintFormat==='a4'&&epson.control}
              </section>
              <section className="review-payment" aria-label="Invoice & payment arrangement">
                <h3>Payment method</h3>
                <div className="review-methods" role="group" aria-label="Choose payment method">
                  {[
              { id: 'Credit Account', label: 'Pay later', icon: BookUser },
              { id: 'Cash', label: 'Paid cash', icon: Banknote },
              { id: 'Credit Card', label: 'Card', icon: CreditCard },
              { id: 'QR Code', label: 'QR Pay', icon: QrCode },
              { id: 'Bank Transfer', label: 'Bank transfer', icon: Landmark },
              ...(managerFinancialPosting?[{id:'Cheque',label:'Cheque',icon:FileCheck2},{id:'Mixed',label:'Mixed payment',icon:Split}]:[]),
            ].filter(pm=>!walkIn||!['Credit Account','Cheque','Mixed'].includes(pm.id)).filter(pm=>!managerFinancialPosting||['Credit Account','Cash','Bank Transfer','Cheque','Mixed'].includes(pm.id)).map((pm) => {
              const Icon = pm.icon;
              const isSel = pm.id==='Mixed'?mixedCheckout:pm.id==='Cheque'?directCheque&&!mixedCheckout:paymentMethod===pm.id&&!directCheque&&!mixedCheckout;
              return (
                <button
                  key={pm.id}
                  id={`paymethod-${pm.id.replace(/\s+/g, '-').toLowerCase()}`}
                  aria-pressed={isSel}
                  disabled={isSubmitting||checkoutUncertain}
                  onClick={() => {
                    if(isSel)return; // Re-selecting the active arrangement must not erase entered cheque details.
                    setMixedSelected(pm.id==='Mixed');
                    setChequeSelected(pm.id==='Cheque');
                    if(pm.id==='Mixed'){setMultipleChequeAmounts(true);setChequeRows([blankCheque()]);}
                    setPaymentMethod(pm.id==='Cheque'||pm.id==='Mixed'?'Credit Account':pm.id as any);

                  }}
                  type="button" className="review-method"
                >
                  <Icon size={17} aria-hidden="true"/>
                  <span>{pm.label}</span>
                </button>
              );
            })}
                </div>
                {!extraPaymentFields&&creditReview}
                {paymentMethod!=='Credit Account'&&<p className="review-paid">Amount to collect · <strong>{formatMoney(total)}</strong>. Save only after receiving payment.</p>}
          {billingMode&&paymentMethod==='Cash'&&<div className="rounded-xl border bg-white p-3 text-sm">
            <label>Cash received (Rs.)<input type="number" min={total} step="0.01" inputMode="decimal"
              disabled={isSubmitting||checkoutUncertain} placeholder={total.toFixed(2)+' (exact)'} className="mt-1 w-full rounded border p-2"
              value={wholesaleMetaDraft.cashTendered||''} onChange={e=>setWholesaleMetaDraft({...wholesaleMetaDraft,cashTendered:e.target.value})}/></label>
            <p aria-live="polite" className="mt-2 font-semibold">{tenderError||'Change due · '+formatMoney(tender.change)}</p>
          </div>}
          {needsInvoiceAccount&&<div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"><label className="block font-semibold" htmlFor="invoice-financial-account">Received into *</label><select id="invoice-financial-account" required value={invoiceAccountId} disabled={invoiceAccountsLoading||isSubmitting||checkoutUncertain} onChange={e=>setInvoiceAccountId(e.target.value)} className="w-full rounded border border-slate-300 p-2"><option value="">{invoiceAccountsLoading?'Loading accounts…':'Select receiving account'}</option>{matchingInvoiceAccounts.map(a=><option key={a.id} value={a.id}>{a.name} · {formatMoney(a.balance)}</option>)}</select>{invoiceAccountsError&&<p role="alert" className="text-red-700">{invoiceAccountsError}</p>}{!invoiceAccountsLoading&&!invoiceAccountsError&&!matchingInvoiceAccounts.length&&<p className="text-amber-800">Create a matching account in Accounting first, or choose Pay later if payment has not been received.</p>}{selectedInvoiceAccount&&<p>Estimated balance after receipt: <strong>{formatMoney(selectedInvoiceAccount.balance+total)}</strong></p>}</div>}
          {mixedCheckout&&<fieldset disabled={isSubmitting||checkoutUncertain} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"><legend className="font-semibold px-1">Confirmed immediate payments</legend>
            <div className="grid grid-cols-2 gap-2"><label>Cash received (LKR)<input type="number" min="0" step="0.01" value={mixedCash} onChange={e=>setMixedCash(e.target.value)} className="w-full rounded border p-2"/></label><label>Bank transfer (LKR)<input type="number" min="0" step="0.01" value={mixedBank} onChange={e=>setMixedBank(e.target.value)} className="w-full rounded border p-2"/></label></div>
            <div className="review-accounts">
            {Number(mixedCash)>0&&<label className="block">Cash receiving account *<select value={mixedCashAccount} onChange={e=>setMixedCashAccount(e.target.value)} className="w-full rounded border p-2"><option value="">Select cash account</option>{invoiceAccounts.filter(a=>a.active&&a.kind==='Office Cash').map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
            {Number(mixedBank)>0&&<label className="block">Bank receiving account *<select value={mixedBankAccount} onChange={e=>setMixedBankAccount(e.target.value)} className="w-full rounded border p-2"><option value="">Select bank account</option>{invoiceAccounts.filter(a=>a.active&&a.kind==='Bank').map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
            </div>
            {invoiceAccountsLoading&&<p>Loading receiving accounts…</p>}{invoiceAccountsError&&<p role="alert" className="text-rose-700">{invoiceAccountsError}</p>}
            <label className="flex items-center gap-2"><input type="checkbox" checked={chequeSelected} onChange={e=>{setChequeSelected(e.target.checked);setMultipleChequeAmounts(true);}}/>Include pending cheques</label>
            <div className="review-split"><span>Received now <strong>{formatMoney(immediatePreview)}</strong></span><span>Outstanding at issue <strong>{formatMoney(newOutstanding)}</strong></span></div>{invalidMixed&&(!mixedCash&&!mixedBank
              ?<p className="text-slate-600">Enter the cash or bank amount received now.</p>
              :<p role="alert" className="text-rose-700">{mixedError}</p>)}
          </fieldset>}
          {directCheque&&<fieldset disabled={isSubmitting||checkoutUncertain} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"><legend className="font-semibold px-1">Pending cheque details <span className="ml-2 whitespace-nowrap font-normal text-slate-600">Received <time>{creditToday}</time></span></legend>
          <p>{mixedCheckout?'Pending cheques remain outstanding until cleared.':'The invoice remains fully outstanding until payments clear.'}</p>
          {!mixedCheckout&&<label className="flex items-center gap-2"><input type="checkbox" checked={multipleChequeAmounts} onChange={e=>{const enabled=e.target.checked;setMultipleChequeAmounts(enabled);if(!enabled)setChequeRows(old=>[{...old[0],amount:''}]);else setChequeRows(old=>old.map((row,i)=>({...row,amount:i===0&&!row.amount?total.toFixed(2):row.amount})));}}/>Split the amount or add more cheques</label>}
          {chequeRows.map((row,index)=><section key={index} className="review-cheque rounded-lg border p-2 space-y-2">{multipleChequeAmounts&&<div className="flex justify-between items-center"><strong>Cheque {index+1}</strong>{chequeRows.length>1&&<button type="button" className="text-rose-700" onClick={()=>setChequeRows(old=>old.filter((_,i)=>i!==index))}>Remove</button>}</div>}<div className="grid grid-cols-2 gap-2">{([{key:'chequeNumber',label:'Cheque number',max:80},{key:'issuingBank',label:'Issuing bank',max:120},{key:'drawerName',label:'Drawer name',max:160}] as const).map(field=><label key={field.key} className="block font-medium">{field.label} *<input required maxLength={field.max} value={row[field.key]} onChange={e=>setChequeRows(old=>old.map((r,i)=>i===index?{...r,[field.key]:e.target.value}:r))} className="w-full rounded border p-2"/></label>)}<label>Cheque date *<input required type="date" min={creditToday} max="9999-12-31" value={row.dueDate} onChange={e=>setChequeRows(old=>old.map((r,i)=>i===index?{...r,dueDate:e.target.value}:r))} className="w-full rounded border p-2"/></label>{multipleChequeAmounts?<label>Amount (LKR) *<input type="number" min="0.01" step="0.01" required value={row.amount} onChange={e=>setChequeRows(old=>old.map((r,i)=>i===index?{...r,amount:e.target.value}:r))} className="w-full rounded border p-2"/></label>:<p>Amount: <strong>{formatMoney(total)}</strong></p>}<label>Note<input maxLength={500} value={row.note} onChange={e=>setChequeRows(old=>old.map((r,i)=>i===index?{...r,note:e.target.value}:r))} className="w-full rounded border p-2"/></label></div></section>)}
          {multipleChequeAmounts&&<button type="button" disabled={chequeRows.length>=20} className="rounded border px-3 py-2" onClick={()=>setChequeRows(old=>[...old,blankCheque()])}>+ Add cheque</button>}
          {multipleChequeAmounts&&<div className="review-split"><span>Pending cheques <strong>{formatMoney(chequePendingCents/100)}</strong></span><span>Other credit <strong>{formatMoney(chequeCreditRemainder)}</strong></span></div>}{invalidCheque&&(chequeRows.some(row=>!row.chequeNumber.trim()||!row.issuingBank.trim()||!row.drawerName.trim()||!row.dueDate)
            ?<p className="text-slate-600">Complete the required cheque fields to continue.</p>
            :<p role="alert" className="text-rose-700">{chequeError}</p>)}</fieldset>}
          {activeCreditTerms&&<details className="review-terms-toggle" open={!extraPaymentFields||!!creditDueDate||!!creditEvidence.trim()}>
            <summary>Payment terms · {creditDueDate||'optional'}{invalidCreditTerms&&<span className="text-rose-800"> · Check date and reference</span>}</summary>
            <fieldset disabled={isSubmitting||checkoutUncertain} className="review-terms"><legend className="sr-only">Agreed payment terms</legend>
            <div><label className="block font-semibold" htmlFor="credit-due-date">Payment due date</label><input id="credit-due-date" type="date" min={creditToday} max="9999-12-31" value={creditDueDate} onChange={e=>{setCreditDueDate(e.target.value);if(!e.target.value)setCreditEvidence('');}} className="w-full rounded border border-slate-300 p-2"/></div>
            <div><label className="block font-semibold" htmlFor="credit-evidence">Agreement reference {creditDueDate?'*':''}</label><input id="credit-evidence" value={creditEvidence} maxLength={500} disabled={!creditDueDate||isSubmitting||checkoutUncertain} onChange={e=>setCreditEvidence(e.target.value)} placeholder={creditDueDate?'Order or agreement reference':'Choose a due date first'} className="w-full rounded border border-slate-300 p-2"/></div>
            {invalidCreditTerms&&<p role="alert" className="text-rose-700">Enter a valid due date and agreement reference.</p>}</fieldset>
          </details>}

              </section>
            </div>
            <footer className="review-footer">
              <button type="button" onClick={() => setIsReviewOpen(false)} disabled={isSubmitting}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Back to invoice</button>
              {billingPaused&&<span role="status" className="text-sm font-semibold text-amber-900">Billing paused. Keep your invoice open and check the connection status.</span>}
                        {/* Checkout Submit Trigger */}
          <div className="review-actions">
          <button type="button" disabled={!draftCanCheckout||isSubmitting||checkoutUncertain} onClick={()=>void saveEditableDraft()} className="rounded-lg border border-indigo-200 px-4 py-2.5 text-sm font-semibold text-indigo-800 disabled:opacity-40">Save draft</button>
          <button type="button" id="pos-save-only-trigger"
            disabled={!!tenderError||cart.length === 0 || isSubmitting || checkoutUncertain || !!currentStockIssue || !draftCanCheckout || invalidCreditTerms || invalidCheque || invalidMixed || (directCheque&&total<=0) || (paymentMethod === 'Credit Account' && !creditAccountAllowed) || (needsInvoiceAccount&&(!selectedInvoiceAccount||invoiceAccountsLoading||total<=0))}
            onClick={()=>void handleCheckout(false)}
            className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40">Save invoice</button>
          <button
            id="pos-pay-trigger" type="button"
            disabled={!!tenderError||epson.checking || cart.length === 0 || isSubmitting || checkoutUncertain || !!currentStockIssue || !draftCanCheckout || invalidCreditTerms || invalidCheque || invalidMixed || (directCheque&&total<=0) || (paymentMethod === 'Credit Account' && !creditAccountAllowed) || (needsInvoiceAccount&&(!selectedInvoiceAccount||invoiceAccountsLoading||total<=0))}
            onClick={()=>void handleCheckout(true)}
            className={`w-full sm:w-auto px-5 py-2.5 rounded-lg text-sm font-sans font-bold transition flex items-center justify-center gap-2 shadow-sm ${
              billingPaused || cart.length === 0 || isSubmitting || checkoutUncertain || (paymentMethod === 'Credit Account' && !creditAccountAllowed)
                ? 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
                : 'bg-amber-400 border border-amber-400 text-slate-900 hover:bg-amber-500'
            }`}
          >
            {isSubmitting ? (
              <>
                <div className="h-4 w-4 border-2 border-slate-400 border-t-white rounded-full animate-spin"></div>
                Issuing invoice…
              </>
            ) : (
              <>
                Save & print
              </>
            )}
          </button>
          </div>
            </footer>
          </section>
        </div>, document.body
      )}

      {/* RECEIPT DIALOG MODAL ON CHECKOUT SUCCESS */}
        {receiptModel && createPortal(
          <div id="receipt-modal-backdrop" role="dialog" aria-modal="true" aria-label="Saved invoice preview" className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-[80] overscroll-contain">
            <div className="flex w-full max-w-3xl max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-xl bg-white font-sans shadow-2xl">
              <header className="flex shrink-0 items-center justify-between gap-3 bg-[#182a45] px-4 py-2 text-white">
                <h2 className="min-w-0 truncate text-sm font-bold">Saved invoice · {receiptModel.invoiceNumber}</h2>
              {/* Dismiss button */}
              <button type="button" aria-label="Close receipt preview" autoFocus
                onClick={() => setReceiptModel(null)}
                className="shrink-0 rounded-lg p-2 text-white hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
              </header>
              <div className="min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-5">
              <div className="ars-receipt-preview py-2">
                {effectivePrintFormat === 'a4' && (
                  <div key={taxConfig.activeShopId + ':' + receiptModel.id + ':' + epson.target?.paper}><A4InvoicePreview continuous={epson.target?.paper==='ARS-240x270'} id={receiptModel.id} request={authFetch} /></div>
                )}
                <details key={receiptModel.id} open={effectivePrintFormat !== 'a4'}>
                  <summary className="my-2 cursor-pointer text-sm font-semibold text-slate-700">Transaction details</summary>
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 p-4 border-b border-slate-200">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        {shopLogoUrl && (
                          <img src={shopLogoUrl} alt="Store logo" className="h-12 w-auto max-w-[220px] object-contain mb-2" />
                        )}
                        <h3 className="font-heading font-black text-slate-900 text-sm uppercase tracking-wider">{invoiceCompanyMeta.companyLegalName}</h3>
                        <p className="text-[10px] text-slate-500">{invoiceCompanyMeta.companyTagline}</p>
                        <div className="mt-1 text-[10px]"><BusinessContacts address={shopAddress} phone={shopPhone} email={invoiceCompanyMeta.supportEmail}/></div>
                        <p className="text-[10px] text-slate-500">BR: {invoiceCompanyMeta.businessRegistrationNo || '-'} | VAT: {invoiceCompanyMeta.vatRegistrationNo || '-'} | TIN: {invoiceCompanyMeta.tinNo || '-'}</p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="text-[10px] font-mono grid grid-cols-2 gap-y-1 text-slate-600">
                          <span>INVOICE #</span>
                          <span className="text-right font-bold text-slate-900">{receiptModel.invoiceNumber}</span>
                          <span>DATE</span>
                          <span className="text-right">{reportTime(receiptModel.date)}</span>
                          <span>SALES REPRESENTATIVE</span>
                          <span className="text-right truncate">{receiptModel.salesRepName || 'Not recorded'}</span>
                          <span>PAYMENT</span>
                          <span className="text-right font-semibold text-indigo-600">{receiptModel.paymentMethod}</span>
                        </div>
                        <div className="mt-2">
                          <span className={`inline-flex px-2.5 py-1 rounded-full border text-[10px] font-semibold tracking-wide ${receiptPaymentStatusClass}`}>
                            {receiptPaymentStatus}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] pb-3 border-b border-dashed border-slate-200">
                      <div>
                        <p><span className="text-slate-500">Customer:</span> <strong className="text-slate-900">{receiptModel.customerName}</strong></p>
                        <p><span className="text-slate-500">Phone:</span> {receiptModel.customerPhone || '-'}</p>
                      </div>
                      <div>
                        <p><span className="text-slate-500">Address:</span> {receiptModel.customerAddress || '-'}</p>
                        <p><span className="text-slate-500">Customer ID:</span> {receiptModel.customerId || '-'}</p>
                      </div>
                    </div>

                    {isWholesaleShop && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-3 border-b border-dashed border-slate-200">
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px]">
                          <p className="font-semibold uppercase tracking-wide text-amber-700 mb-1">Customer Credit Information</p>
                          <p className="flex justify-between"><span>Current customer balance</span><strong>{receiptCustomerRecord?formatMoney(receiptOutstandingBalance):'Not available'}</strong></p>
                          <p className="flex justify-between"><span>Current Invoice Amount</span><strong>{formatMoney(receiptModel.total)}</strong></p>
                          <p className="flex justify-between"><span>Current available credit</span><strong>{receiptCustomerRecord?formatMoney(receiptAvailableCredit):'Not available'}</strong></p>
                          <p className="flex justify-between"><span>Current credit limit</span><strong>{receiptCustomerRecord?formatMoney(receiptCreditLimit):'Not available'}</strong></p>
                          <p className="flex justify-between"><span>Received at issue</span><strong>{receiptCurrentPayment===null?'Not recorded':formatMoney(receiptCurrentPayment)}</strong></p>
                          {receiptPaymentArrangement&&<><p className="flex justify-between"><span>Cash at issue</span><strong>{formatMoney(receiptPaymentArrangement.cash)}</strong></p><p className="flex justify-between"><span>Bank at issue</span><strong>{formatMoney(receiptPaymentArrangement.bankTransfer)}</strong></p><p className="flex justify-between"><span>Pending cheques at issue</span><strong>{formatMoney(receiptPaymentArrangement.pendingCheques)}</strong></p><p className="flex justify-between"><span>Other credit at issue</span><strong>{formatMoney(receiptPaymentArrangement.otherCredit)}</strong></p></>}
                          <p className="flex justify-between"><span>Invoice balance at issue</span><strong>{receiptRemainingBalance===null?'Not recorded':formatMoney(receiptRemainingBalance)}</strong></p>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px]">
                          <p className="font-semibold uppercase tracking-wide text-slate-700 mb-1">Business Information</p>
                          <p className="flex justify-between"><span>Transport Charges</span><strong>{formatMoney(Number(receiptModel.wholesaleMeta?.transportCharges || 0))}</strong></p>
                          <p className="flex justify-between"><span>Delivery Charges</span><strong>{formatMoney(Number(receiptModel.wholesaleMeta?.deliveryCharges || 0))}</strong></p>
                          <p className="flex justify-between"><span>Warranty Information</span><strong>{receiptModel.wholesaleMeta?.warrantyInformation || '-'}</strong></p>
                          <p className="flex justify-between"><span>Dispatch Method</span><strong>{receiptModel.wholesaleMeta?.dispatchMethod || '-'}</strong></p>
                          <p className="flex justify-between"><span>Vehicle Number</span><strong>{receiptModel.wholesaleMeta?.vehicleNumber || '-'}</strong></p>
                          <p className="flex justify-between"><span>Delivery Note Number</span><strong>{receiptModel.wholesaleMeta?.deliveryNoteNumber || '-'}</strong></p>
                          <p className="flex justify-between"><span>Batch Number</span><strong>{receiptModel.wholesaleMeta?.batchNumber || '-'}</strong></p>
                          <p className="flex justify-between"><span>Supplier Reference</span><strong>{receiptModel.wholesaleMeta?.supplierReference || '-'}</strong></p>
                          <p className="flex justify-between"><span>Delivery Status</span><strong>{receiptModel.wholesaleMeta?.deliveryStatus || '-'}</strong></p>
                        </div>
                      </div>
                    )}

                    <div className="py-3.5 text-xs text-slate-800 border-b border-dashed border-slate-200 space-y-2">
                      <div className={`grid ${isWholesaleShop ? 'grid-cols-9' : 'grid-cols-3'} font-semibold text-[10px] text-slate-500 uppercase`}>
                        {isWholesaleShop ? (
                          <>
                            <span>Item Code</span>
                            <span className="col-span-2">Product Name</span>
                            <span>Brand</span>
                            <span>Variant</span>
                            <span>Unit</span>
                            <span className="text-right">Qty</span>
                            <span className="text-right">Discount</span>
                            <span className="text-right">Amount</span>
                          </>
                        ) : (
                          <>
                            <span className="col-span-2">Item Description</span>
                            <span className="text-right">Total</span>
                          </>
                        )}
                      </div>

                      {receiptModel.items.map((itm, i) => {
                        const lineFinal=savedInvoiceLinePricing(itm,receiptModel.wholesaleMeta?.lineMathVersion).lineTotal;
                        const productRef = products.find((p) => p.id === itm.productId);
                        const variantRef = productRef?.variants?.find((variant) => variant.id === itm.variantId);
                        return isWholesaleShop ? (
                          <div key={i} className="grid grid-cols-9 text-[11px] leading-tight">
                            <span className="font-mono text-slate-600 truncate">{itm.variantSku || itm.productId || '-'}</span>
                            <span className="col-span-2 text-slate-900 truncate">{itm.productName}</span>
                            <span className="truncate">{productRef?.brand || '-'}</span>
                            <span className="truncate">{itm.variantName || variantRef?.name || '-'}</span>
                            <span>{itm.variantUnit || variantRef?.unit || inferUnitLabel(itm.productName)}</span>
                            <span className="text-right font-mono">{itm.quantity}</span>
                            <span className="text-right">{itm.discount > 0 ? `${itm.discount}%` : (itm.discountAmount ? `${currencySymbol}${itm.discountAmount.toFixed(2)}` : '-')}</span>
                            <span className="text-right font-mono font-medium">{currencySymbol}{lineFinal.toFixed(2)}</span>
                          </div>
                        ) : (
                          <div key={i} className="grid grid-cols-3 text-[11px] leading-tight">
                            <span className="col-span-2 text-slate-900">
                              {itm.productName} <br />
                              {itm.invoiceDescription && <span className="block text-[10px] text-slate-500">{itm.invoiceDescription}</span>}
                              <span className="text-[10px] text-slate-500 font-mono">
                                {itm.quantity} x {currencySymbol}{itm.sellingPrice.toFixed(2)}
                                {itm.discount > 0 && ` (Disc: -${itm.discount}%)`}
                                {itm.discountAmount && itm.discountAmount > 0 && ` (Disc Rs: -${itm.discountAmount.toFixed(2)})`}
                              </span>
                            </span>
                            <span className="text-right font-mono align-bottom font-medium">{currencySymbol}{lineFinal.toFixed(2)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Financial overview */}
                <div className="py-3.5 space-y-1.5 text-xs font-sans text-slate-800">
                  {receiptModel.items.reduce((acc, itm) => {
                    return acc + savedInvoiceLinePricing(itm,receiptModel.wholesaleMeta?.lineMathVersion).lineDiscountTotal;
                  }, 0) > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Item Discounts</span>
                      <span className="font-mono">-{currencySymbol}{receiptModel.items.reduce((acc, itm) => {
                        return acc + savedInvoiceLinePricing(itm,receiptModel.wholesaleMeta?.lineMathVersion).lineDiscountTotal;
                      }, 0).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Subtotal</span>
                    <span className="font-mono">{currencySymbol}{receiptModel.subtotal.toFixed(2)}</span>
                  </div>

                  {receiptModel.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Manual Order Discount</span>
                      <span className="font-mono">-{currencySymbol}{receiptModel.discountAmount.toFixed(2)}</span>
                    </div>
                  )}

                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>Tax (saved amount)</span>
                    <span className="font-mono">{currencySymbol}{receiptModel.tax.toFixed(2)}</span>
                  </div>

                  <div className="flex justify-between text-sm font-bold text-slate-950 border-t border-slate-100 pt-2">
                    <span>Total Amount</span>
                    <span className="font-mono text-indigo-600">{currencySymbol}{receiptModel.total.toFixed(2)}</span>
                  </div>


                </div>

                {/* Goods receipt proof is shown in preview and on the printed A4 invoice. */}
                <div className="mt-5 border-t border-slate-300 pt-3">
                  <h4 className="text-center text-[10px] font-extrabold tracking-wider text-slate-700">GOODS VERIFICATION &amp; RECEIPT</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 text-center">
                    {['Prepared By', 'Checked By', 'Authorized By', 'Received By'].map((label) => (
                      <div key={label} className="min-w-0">
                        <div className="border-b border-slate-400 h-5" />
                        <p className="text-[9px] text-slate-600 mt-1">{label} / Signature</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 text-[9px] text-slate-600 mt-4">
                    <span>Receiving Date / Time: __________________</span>
                    <span>Customer Stamp: __________________</span>
                  </div>
                  <p className="text-center text-[9px] text-slate-600 mt-3">{invoiceFooter.acknowledgement}</p>
                </div>
                {/* Footer notes */}
                <div className="text-center pt-4 border-t border-dashed border-slate-200 text-[10px] text-slate-500">
                  <p>{invoiceFooter.goods}</p>
                  <p className="font-semibold">{invoiceFooter.thanks}</p>
                  <p className="mt-1">{invoiceFooter.credit}</p>
                  {invoiceCompanyMeta.supportPhone&&<p className="mt-1">Support: {invoiceCompanyMeta.supportPhone}</p>}
                  <p>{invoiceCompanyMeta.websiteUrl || '-'}{invoiceCompanyMeta.socialLinks ? ` | ${invoiceCompanyMeta.socialLinks}` : ''}</p>
                </div>

                </details>
                <details key={'history-'+receiptModel.id} className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-700">Invoice Copy History</summary>
                  {isLoadingPrintHistory ? (
                    <p className="mt-2 text-[11px] text-slate-500">Loading print history...</p>
                  ) : invoicePrintHistory.length === 0 ? (
                    <p className="mt-2 text-[11px] text-slate-500">No print history available yet.</p>
                  ) : (
                    <div className="mt-2 space-y-1.5 text-[11px]">
                      {invoicePrintHistory.slice(0, 6).map((log) => (
                        <div key={`${log.printSequence}-${log.printedAt}`} className="grid grid-cols-[auto_1fr_auto] gap-2 rounded border border-slate-200 bg-white px-2 py-1.5 text-slate-600">
                          <span className="font-mono text-indigo-600">#{log.printSequence}</span>
                          <span className="truncate">{log.copyType} • {log.printedBy}</span>
                          <span className="font-mono">{reportTime(log.printedAt)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </details>

                <details key={'audit-'+receiptModel.id} className="mt-2 rounded-lg border border-indigo-100 bg-indigo-50/60 p-2">
                  <summary className="cursor-pointer text-xs font-semibold text-indigo-700">Invoice Print Audit Report</summary>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5" /> Report filters
                    </h4>
                    <button
                      type="button"
                      onClick={() => loadInvoicePrintAudit()}
                      className="text-[10px] px-2 py-1 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                    >
                      Refresh
                    </button>
                  </div>

                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                    <input
                      type="date"
                      value={printAuditFilters.fromDate}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, fromDate: event.target.value }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                      title="From date"
                    />
                    <input
                      type="date"
                      value={printAuditFilters.toDate}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, toDate: event.target.value }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                      title="To date"
                    />
                    <select
                      value={printAuditFilters.copyType}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, copyType: event.target.value as '' | InvoiceCopyType }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                    >
                      <option value="">All Copy Types</option>
                      <option value="Original Copy">Original Copy</option>
                      {INVOICE_COPY_TYPE_OPTIONS.map((copyType) => (
                        <option key={`audit-${copyType}`} value={copyType}>{copyType}</option>
                      ))}
                    </select>
                    <select
                      value={printAuditFilters.status}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, status: event.target.value as '' | 'Completed' | 'Refunded' }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                    >
                      <option value="">All Statuses</option>
                      <option value="Completed">Completed</option>
                      <option value="Refunded">Refunded</option>
                    </select>
                    <select
                      value={printAuditFilters.printedBy}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, printedBy: event.target.value }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                    >
                      <option value="">All Users</option>
                      {auditUserOptions.map((userName) => (
                        <option key={`audit-user-${userName}`} value={userName}>{userName}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Invoice no"
                      value={printAuditFilters.invoiceNumber}
                      onChange={(event) => setPrintAuditFilters((prev) => ({ ...prev, invoiceNumber: event.target.value }))}
                      className="rounded border border-indigo-100 bg-white px-2 py-1.5"
                    />
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => loadInvoicePrintAudit(printAuditFilters)}
                      className="text-[10px] px-2.5 py-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                    >
                      Apply Filters
                    </button>
                    <ReportExportMenu report={() => printAuditReport()} settings={taxConfig}/>
                    <button
                      type="button"
                      onClick={() => {
                        const resetFilters = {
                          fromDate: '',
                          toDate: '',
                          copyType: '' as '' | InvoiceCopyType,
                          status: '' as '' | 'Completed' | 'Refunded',
                          printedBy: '',
                          invoiceNumber: '',
                        };
                        setPrintAuditFilters(resetFilters);
                        loadInvoicePrintAudit(resetFilters);
                      }}
                      className="text-[10px] px-2.5 py-1.5 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                    >
                      Reset
                    </button>
                    <span className="text-[10px] text-indigo-700">Rows: {printAuditSummary.totalRows}</span>
                    <span className="text-[10px] text-indigo-700">Invoices: {printAuditSummary.uniqueInvoices}</span>
                    <span className="text-[10px] text-indigo-700">Users: {printAuditSummary.uniquePrintedByCount}</span>
                  </div>

                  <div className="mt-2 rounded border border-indigo-100 bg-white max-h-52 overflow-auto">
                    {isLoadingPrintAudit ? (
                      <p className="p-2 text-[11px] text-slate-500">Loading audit report...</p>
                    ) : printAuditRows.length === 0 ? (
                      <p className="p-2 text-[11px] text-slate-500">No audit entries match the selected filters.</p>
                    ) : (
                      <table className="w-full text-[10px]">
                        <thead className="bg-indigo-50 text-indigo-700 uppercase tracking-wide">
                          <tr>
                            <th className="text-left px-2 py-1">Time</th>
                            <th className="text-left px-2 py-1">Invoice</th>
                            <th className="text-left px-2 py-1">Copy</th>
                            <th className="text-left px-2 py-1">User</th>
                            <th className="text-left px-2 py-1">Status</th>
                            <th className="text-right px-2 py-1">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {printAuditRows.map((row) => (
                            <tr key={row.id} className="border-t border-indigo-50 text-slate-700">
                              <td className="px-2 py-1">{reportTime(row.printedAt)}</td>
                              <td className="px-2 py-1 font-mono">{row.invoiceNumber}</td>
                              <td className="px-2 py-1">{row.copyType} #{row.printSequence}</td>
                              <td className="px-2 py-1">{row.printedBy}</td>
                              <td className="px-2 py-1">{row.transactionStatus}</td>
                              <td className="px-2 py-1 text-right font-mono">{formatMoney(Number(row.totalAmount || 0))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </details>
              </div>
              <div className="ars-receipt-actions border-t border-slate-200 bg-white pb-3">
              {receiptModel.shopId===taxConfig.activeShopId&&receiptModel.status==='Completed'&&<button type="button" className="mt-2 w-full rounded-lg border border-slate-300 py-2 text-xs font-bold" onClick={()=>{try{printDeliveryNote(receiptModel,taxConfig);}catch(e){notify.warning(e instanceof Error?e.message:'Unable to print delivery note');}}}>Print delivery note (no prices)</button>}
              {effectivePrintFormat==='a4'&&epson.control}
              {/* Action options */}
              <div className="mt-2 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-center">
                  <label htmlFor="receipt-copy-type" className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Invoice Copy Type</label>
                  <select id="receipt-copy-type"
                    value={selectedCopyType}
                    onChange={(event) => setSelectedCopyType(event.target.value as InvoiceCopyType)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-500"
                  >
                    {INVOICE_COPY_TYPE_OPTIONS.map((copyType) => (
                      <option key={copyType} value={copyType}>{copyType}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="email"
                    value={showDelivery?'':shareEmailTo}
                    readOnly={emailMode?.managed===true||showDelivery}
                    aria-label="Invoice email recipient"
                    onChange={(event) => setShareEmailTo(event.target.value)}
                    placeholder={showDelivery?'See invoice email status below':'Recipient email'}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={shareWhatsAppTo}
                    onChange={(event) => setShareWhatsAppTo(event.target.value)}
                    placeholder="WhatsApp number (E.164)"
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    disabled={isSubmitting || epson.checking || isLoggingPrint || isDownloadingPdf || isSharingEmail || isSharingWhatsApp}
                    onClick={async () => {
                      try {
                        setIsLoggingPrint(true);
                        const direct=effectivePrintFormat==='a4'&&!!epson.target;
                        const invoiceWindow = direct?null:createPrintWindow();
                        if(!direct&&!invoiceWindow) return;
                        const printAudit = await logInvoicePrint(receiptModel, selectedCopyType,direct);
                        await loadInvoicePrintHistory(receiptModel);
                        await loadInvoicePrintAudit();
                        if(!direct)await printReceiptInvoice(receiptModel, invoiceWindow, {
                          copyType: printAudit.printLog.copyType,
                          watermarkText: printAudit.printSummary.watermarkText,
                          secondaryWatermarkText: printAudit.printSummary.secondaryWatermarkText,
                          printSequence: printAudit.printLog.printSequence,
                          isReprint: printAudit.printSummary.isReprint,
                          printedBy: printAudit.printLog.printedBy,
                          printedAt: printAudit.printLog.printedAt,
                        });
                      } catch (error: any) {
                        notify.warning(epson.target?'Check the Epson queue before printing another copy.':error?.message || 'Unable to print invoice copy');
                      } finally {
                        setIsLoggingPrint(false);
                      }
                    }}
                    className="py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center gap-1.5 border border-slate-200 disabled:opacity-60"
                  >
                    <Printer className="w-3.5 h-3.5" /> {isLoggingPrint ? 'Logging Print...' : 'Print Invoice Copy'}
                  </button>

                  <button
                    disabled={isLoggingPrint || isDownloadingPdf || isSharingEmail || isSharingWhatsApp}
                    onClick={async () => {
                      try {
                        setIsDownloadingPdf(true);
                        const printAudit = await logInvoicePrint(receiptModel, selectedCopyType);
                        await loadInvoicePrintHistory(receiptModel);
                        await loadInvoicePrintAudit();
                        await downloadInvoicePdf(receiptModel, {
                          copyType: printAudit.printLog.copyType,
                          printSequence: printAudit.printLog.printSequence,
                          watermarkText: printAudit.printSummary.watermarkText,
                          secondaryWatermarkText: printAudit.printSummary.secondaryWatermarkText,
                          printedBy: printAudit.printLog.printedBy,
                          printedAt: printAudit.printLog.printedAt,
                        });
                      } catch (error: any) {
                        notify.warning(error?.message || 'Unable to download invoice PDF');
                      } finally {
                        setIsDownloadingPdf(false);
                      }
                    }}
                    className="py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    <FileDown className="w-3.5 h-3.5" /> {isDownloadingPdf ? 'Generating PDF...' : 'Download PDF Copy'}
                  </button>

                  <button
                    disabled={isLoggingPrint || isDownloadingPdf || isSharingEmail || isSharingWhatsApp || !shareWhatsAppTo.trim()}
                    onClick={async () => {
                      try {
                        setIsSharingWhatsApp(true);
                        const printAudit = await logInvoicePrint(receiptModel, selectedCopyType);
                        await loadInvoicePrintHistory(receiptModel);
                        await loadInvoicePrintAudit();
                        await sendInvoiceWhatsApp(receiptModel, printAudit.printLog.copyType, printAudit.printLog.printSequence);
                        notify.warning('Invoice PDF shared successfully via WhatsApp API.');
                      } catch (error: any) {
                        notify.warning(error?.message || 'Unable to share invoice PDF via WhatsApp');
                      } finally {
                        setIsSharingWhatsApp(false);
                      }
                    }}
                    className="py-2 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg flex items-center justify-center gap-1.5 border border-emerald-200 disabled:opacity-60"
                  >
                    <MessageCircle className="w-3.5 h-3.5" /> {isSharingWhatsApp ? 'Sending PDF...' : 'Share PDF on WhatsApp'}
                  </button>

                  {showDelivery?<div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-slate-800">
                    <p role="status">{invoiceDeliveryMessages[deliveryState]||invoiceDeliveryMessages.unavailable}</p>
                    <button type="button" disabled={deliveryState==='checking'} className="mt-2 font-bold text-sky-800 underline" onClick={()=>refreshDelivery()}>Refresh email status</button>
                  </div>:<>
                  {emailMode?.managed&&<p className="text-xs text-slate-600">{shareEmailTo?'TEST sends one original to the verified customer. Print copy selection does not change email.':'Select a named customer with a saved email and verified Invoice PDF permission.'}</p>}
                  <button
                    disabled={isLoggingPrint || isDownloadingPdf || isSharingEmail || isSharingWhatsApp || emailMode?.id!==receiptModel.id || !shareEmailTo.trim()}
                    onClick={async () => {
                      try {
                        if(emailMode?.id!==receiptModel.id)return;
                        setIsSharingEmail(true);
                        if(emailMode.managed){
                          const result=await sendInvoiceEmail(receiptModel,'Original Copy',1,true);
                          notify.warning(result.state==='accepted'?'Provider already accepted this invoice. No second copy sent.':result.state==='pending'?'Already queued. Check customer email history.':'Original invoice queued for permission checks. Delivery is pending.');
                          return;
                        }
                        const printAudit = await logInvoicePrint(receiptModel, selectedCopyType);
                        await loadInvoicePrintHistory(receiptModel);
                        await loadInvoicePrintAudit();
                        await sendInvoiceEmail(receiptModel, printAudit.printLog.copyType, printAudit.printLog.printSequence);
                        notify.warning('Invoice emailed successfully.');
                      } catch (error: any) {
                        notify.warning(error?.message || 'Unable to email invoice');
                      } finally {
                        setIsSharingEmail(false);
                      }
                    }}
                    className="py-2 text-xs font-bold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg flex items-center justify-center gap-1.5 border border-sky-200 disabled:opacity-60"
                  >
                    <Mail className="w-3.5 h-3.5" /> {isSharingEmail ? 'Checking email…' : emailMode?.managed?'Send by Email · Original Copy':'Share by Email'}
                  </button>
                  </>}

                  <button
                    onClick={() => setReceiptModel(null)}
                    className="sm:col-span-2 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-black rounded-lg transition"
                  >
                    Close Receipt
                  </button>
                </div>
              </div>
              </div>
              </div>
            </div>
          </div>, document.body
        )}

        {/* QR Feature Modal */}
        {showQRFeature && (
          <QRFeatureView
            onClose={() => setShowQRFeature(false)}
            onProductFound={(product) => openUnitPicker(product, getSelectedVariant(product))}
            products={products}
            userRole={currentRole}
            authToken={authToken}
          />
        )}
      </div>
    </div>
  );
}

const invoiceDeliveryMessages:Record<string,string>={
  checking:'Checking invoice email…',
  queued:'Invoice PDF queued. Delivery and consent checks are pending.',
  deferred:'Invoice email is waiting for a retry. You can keep billing.',
  submitting:'Email submission recorded. Delivery is unconfirmed. Do not resend.',
  accepted:'The email provider accepted this invoice. Inbox delivery is unconfirmed.',
  paused:'Invoice email paused. Ask an administrator to check delivery history.',
  review:'Delivery uncertain. Do not resend. Ask an administrator to check delivery history.',
  unavailable:'Email status unavailable. You can still print and continue billing.'
};
