import {TaskLink,useListState} from './WorkflowLinks';
import {InvoiceCopyLink} from './ShopFinder';
import {itemRefund} from '../utils/collectionHistory';
import {ItemReturns} from './ItemReturns';
import type {Receivable} from "../utils/receivableRegister";
import {ChequeSummary,useChequeRegister} from './CustomerCheques';
import ChequeManagementPanel,{type QuickCheque} from './ChequeManagementPanel';
import {chequeLabel,chequeCoverage,collectionNote,receiptCheque} from '../utils/customerChequeCoverage';
import {receiptNumber} from '../utils/receiptReference';
import {CustomerPaymentHistory} from './CustomerPaymentHistory';
import {useResumeForm} from './WorkspaceResume';
import {ReturnLabel} from './WorkspaceNavigation';
import {useDraftParent,useWorkCopy} from './WorkRecovery';
import {useEntryDraft} from '../utils/useEntryDraft';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import { SidePanelFrame } from './SidePanelFrame';
import { reportDay, savedSaleUnit } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { notify } from '../utils/notifications';
import { EditorDialogFrame } from './EditorDialogFrame';
import { StaffContactEditor, type StaffContactUpdate } from './StaffContactEditor';
import { UnsavedEditorDialog, type UnsavedEditorDecision } from './UnsavedEditorDialog';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import {
  Users,
  UserCheck,
  Plus,
  Search,
  Mail,
  Phone,
  MapPin,
  Award,
  DollarSign,
  Briefcase,
  X,
  Gauge,
  Wallet,
  Receipt,
} from 'lucide-react';
import { Customer, Employee, Role, CustomerCreditPayment, SalesTransaction, StoreSettings } from '../types';
import { CustomerLedgerPanel } from './CustomerLedgerPanel';
import {CustomerEmailPreferencesEditor} from './CustomerEmailPreferencesEditor';
import {useCustomerReturnHistory,invoiceReturnReduction} from '../utils/customerReturnHistory';
import { MixedInvoiceRefundPanel } from './MixedInvoiceRefundPanel';
import {refundRecoveryState} from '../utils/refundRecovery';
import {readCheckoutPaymentSummary} from '../utils/mixedCheckout';
import { CustomerReportsView } from './CustomerReportsView';


type PendingCollection = {requestId:string;customerId:string;invoiceId?:string;amount:number;paymentMethod:string;date:string;note?:string;destinationAccountId?:string};
type CollectionAccount={id:string;name:string;kind:string;active:boolean};
interface CustomerEmployeeViewProps {
  onInvoiceFor?:(customerId:string)=>void;
  focusCustomer?:{id:string;payment?:boolean};
  onCollectionFinished?:()=>void;
  initialCollection?: {customerId:string;invoiceId:string};
  paymentActorName?:string;
  paymentDraftOwner:string;
  collectionAuthToken?:string;
  collectionShopId?:string;
  taxConfig: StoreSettings;
  viewMode: 'customers' | 'employees';
  customers: Customer[];
  employees: Employee[];
  customerCreditPayments: CustomerCreditPayment[];
  transactions: SalesTransaction[];
  currentRole: Role;
  onAddCustomer: (custData: Omit<Customer, 'id' | 'purchaseCount'>) => Promise<void>;
  onUpdateCustomer: (customerId: string, details: Pick<Customer, 'name' | 'phone' | 'email' | 'address'> & {billingMode?:string}) => Promise<void>;
  onAddEmployee: (empData: Omit<Employee, 'id' | 'performanceScore'>) => Promise<void>;
  onUpdateStaffContact?: (id:string,update:StaffContactUpdate)=>Promise<void>;
  onSetCreditLimit: (customerId: string, creditLimit: number) => Promise<void>;
  onAddCreditPayment: (payload: PendingCollection) => Promise<CustomerCreditPayment>;
  onFetchPaymentReceipt: (paymentId:string)=>Promise<Blob>;
  onRefreshAfterRefund?:()=>Promise<void>;
}

export default function CustomerEmployeeView({
  focusCustomer,initialCollection,onCollectionFinished,onInvoiceFor,
  taxConfig,
  viewMode,
  customers,
  employees,
  customerCreditPayments,
  transactions,
  currentRole,
  onAddCustomer,
  onUpdateCustomer,
  onAddEmployee,
  onUpdateStaffContact,
  onSetCreditLimit,
  paymentDraftOwner,paymentActorName,
  collectionAuthToken,
  collectionShopId,
  onAddCreditPayment,
  onFetchPaymentReceipt,
  onRefreshAfterRefund,
}: CustomerEmployeeViewProps) {
  const activeTab = viewMode;
  const returnHistoryState=useCustomerReturnHistory(viewMode==='customers'&&['Super Admin','Store Manager'].includes(currentRole)?collectionAuthToken:undefined,collectionShopId,transactions,customerCreditPayments);
  const [customerSort,setCustomerSort]=useState('default');
  const [searchTerm, setSearchTerm] = useListState<string>('CustomerEmployeeView/searchTerm','');
  const [cards,setCards]=useState(false);
  const [visibleCount, setVisibleCount] = useState(12);
  const [staffFileId,setStaffFileId]=useState<string|null>(null);
  const [staffContactId,setStaffContactId]=useState<string|null>(null);
  const staffFile=employees.find(emp=>emp.id===staffFileId&&(!collectionShopId||emp.shopId===collectionShopId));
  const canEditStaff=!!onUpdateStaffContact&&!!collectionShopId&&['Super Admin','Store Manager'].includes(currentRole);
  const staffContact=canEditStaff?employees.find(emp=>emp.id===staffContactId&&emp.shopId===collectionShopId):undefined;
  useEffect(()=>{setStaffFileId(null);setStaffContactId(null);},[collectionAuthToken,collectionShopId,paymentDraftOwner,currentRole,viewMode]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [emailPreferencesId,setEmailPreferencesId]=useState<string|null>(null);
  useEffect(()=>setEmailPreferencesId(null),[collectionAuthToken,collectionShopId,currentRole,viewMode]);
  const [customerFileTab, setCustomerFileTab] = useState<'overview'|'ledger'|'activity'|'receipts'|'cheques'>('overview');
  useEffect(()=>{if(!selectedCustomerId){setCustomerFileTab('overview');setEmailPreferencesId(null);}},[selectedCustomerId]);
  const [isReportsOpen, setIsReportsOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editDetails, setEditDetails] = useState({ billingMode:'', name: '', phone: '', email: '', address: '' });
  const [isEditingCustomer, setIsEditingCustomer] = useState(false);

  const fileScroll=useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{if(fileScroll.current)fileScroll.current.scrollTop=0;},[customerFileTab,selectedCustomerId]);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [customerHistorySearch, setCustomerHistorySearch] = useState('');
  const [customerHistoryFrom, setCustomerHistoryFrom] = useState('');
  const [customerHistoryTo, setCustomerHistoryTo] = useState('');
  const [customerHistoryType, setCustomerHistoryType] = useState<'all' | 'invoices' | 'payments'>('all');
  const [balanceFilter, setBalanceFilter] = useListState<'all' | 'owing' | 'clear' | 'no-credit' | 'at-limit'>('CustomerEmployeeView/balanceFilter','all');


  // Customer Form states
  const [isCustOpen, setIsCustOpen] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custBalance, setCustBalance] = useState(0);
  const [isCustSubmitting, setIsCustSubmitting] = useState(false);
  const customerSaveLock=useRef(false);
  const [customerExit,setCustomerExit]=useState<'add'|'edit'|null>(null);
  const [creditEdit, setCreditEdit] = useState<Record<string, string>>({});
  const [paymentDraft, setPaymentDraft] = useState<Customer | null>(null);
  const [paymentInvoiceId,setPaymentInvoiceId]=useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [paymentDate, setPaymentDate] = useState(reportDay(new Date()));
  const [paymentNote, setPaymentNote] = useState('');
  const paymentInitial=useRef({invoiceId:'',date:''});
  const paymentDiscard=useConfirmationDialog();
  const initialCollectionHandled=useRef(false);
  useEffect(()=>{
    if(!initialCollection||initialCollectionHandled.current)return;
    const customer=customers.find(c=>c.id===initialCollection.customerId&&c.shopId===collectionShopId);
    const invoice=transactions.find(t=>t.id===initialCollection.invoiceId&&t.customerId===initialCollection.customerId&&t.shopId===collectionShopId&&t.status==='Completed'&&t.paymentMethod==='Credit Account');
    if(!customer||!invoice)return;
    initialCollectionHandled.current=true;
    openCustomerPayment(customer,invoice.id);
  },[initialCollection,customers,transactions,collectionShopId]);
  const [isPaymentSubmitting, setIsPaymentSubmitting] = useState(false);
  const [intent,setIntent]=useState<Omit<QuickCheque,'onClose'>&{scope:string}>();
  const [chequeRevision,refreshCheques]=useState(0);
  const chequeScope=JSON.stringify([collectionAuthToken,collectionShopId,currentRole,paymentDraftOwner]);
  const quick= intent?.scope===chequeScope?intent:undefined;
  useEffect(()=>{setIntent(undefined);},[chequeScope]);
  const paymentStorageKey='ars:pending-collection:'+JSON.stringify([paymentDraftOwner,taxConfig.activeShopId]);
  const [pendingCollection,setPendingCollection]=useState<PendingCollection|null>(()=>{try{return JSON.parse(localStorage.getItem(paymentStorageKey)||'null');}catch{return null;}});
  const paymentLock=useRef(false);
  const accountRequest=useRef<AbortController|null>(null);
  const [addingAccount,setAddingAccount]=useState(false);
  const [accountRevision,setAccountRevision]=useState(0);
  const [newAccountName,setNewAccountName]=useState('');
  const [createdAccount,setCreatedAccount]=useState('');
  useWorkspaceBlocker(()=>paymentLock.current||isPaymentSubmitting);
  useWorkspaceBlocker(()=>!!accountRequest.current);
  const [destinationAccountId,setDestinationAccountId]=useState('');
  const [collectionAccounts,setCollectionAccounts]=useState<CollectionAccount[]>([]);
  const [destinationError,setDestinationError]=useState('');
  const [destinationLoading,setDestinationLoading]=useState(false);
  const representativeCollection=currentRole==='Cashier';
  const [representativeBalance,setRepresentativeBalance]=useState<number|null>(null);
  const destinationEnabled=!!collectionAuthToken&&!!collectionShopId&&['Super Admin','Store Manager'].includes(currentRole);
  const compatibleDestinations=collectionAccounts.filter(a=>a.active&&(paymentMethod==='Cash'?['Office Cash','Representative Cash'].includes(a.kind):paymentMethod==='Bank Transfer'?a.kind==='Bank':false));
  useEffect(()=>{
    setDestinationAccountId('');setCollectionAccounts([]);setDestinationError('');
    setCreatedAccount('');setNewAccountName('');setAddingAccount(false);
    setRepresentativeBalance(null);setDestinationLoading(false);
    if(!paymentDraft||(!destinationEnabled&&!representativeCollection))return;
    if(representativeCollection&&(!collectionAuthToken||!collectionShopId)){setDestinationError('Representative account access is unavailable.');return;}
    const controller=new AbortController();
    setDestinationLoading(true);
    fetch(representativeCollection?'/api/representative/me':'/api/financial-accounts',{headers:{Authorization:'Bearer '+collectionAuthToken,'X-Shop-Id':collectionShopId||''},cache:'no-store',signal:controller.signal})
      .then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Unable to load destinations.');if(representativeCollection){if(!data.accountId||!data.accountName||!Number.isFinite(data.balance))throw Error('Assigned cash account unavailable.');if(!controller.signal.aborted){setRepresentativeBalance(data.balance);setDestinationAccountId(data.accountId);}return [{id:data.accountId,name:data.accountName,kind:'Representative Cash',active:true}] as CollectionAccount[];}if(!Array.isArray(data))throw Error('Unable to load destinations.');return data as CollectionAccount[];})
      .then(data=>{if(!controller.signal.aborted)setCollectionAccounts(data);})
      .catch(error=>{if(!controller.signal.aborted)setDestinationError(error.message||'Unable to load destinations.');})
      .finally(()=>{if(!controller.signal.aborted)setDestinationLoading(false);});
    return ()=>controller.abort();
  },[paymentDraft?.id,destinationEnabled,representativeCollection,collectionAuthToken,collectionShopId,accountRevision]);

  const needsDestination=destinationEnabled&&(paymentMethod==='Cash'||paymentMethod==='Bank Transfer');
  const destinationKind=paymentMethod==='Cash'?'Office Cash':'Bank';
  const missingDestination=needsDestination&&!destinationLoading&&!destinationError&&!compatibleDestinations.length;
  const accountNameTaken=missingDestination&&collectionAccounts.some(a=>a.name.trim().toLowerCase()===newAccountName.trim().toLowerCase());
  useEffect(()=>()=>{accountRequest.current?.abort();accountRequest.current=null;},
    [paymentDraft?.id,collectionAuthToken,collectionShopId,currentRole]);
  // This action creates an empty destination only. Never submit or replay a collection here.
  const addDestination=async()=>{
    const name=newAccountName.trim();
    if(!paymentDraft||paymentDraft.shopId!==collectionShopId||!collectionShopId||!collectionAuthToken||
       !missingDestination||!name||name.length>120||accountNameTaken||paymentDiscard.request||
       accountRequest.current||addingAccount||paymentLock.current||isPaymentSubmitting||pendingCollection)return;
    const controller=new AbortController();
    accountRequest.current=controller;setAddingAccount(true);
    try{
      const response=await fetch('/api/financial-accounts',{
        method:'POST',headers:{Authorization:'Bearer '+collectionAuthToken,'X-Shop-Id':collectionShopId,'Content-Type':'application/json'},
        body:JSON.stringify({name,kind:destinationKind}),signal:controller.signal,
      });
      const data=await response.json();
      if(controller.signal.aborted)return;
      if(response.status!==201||typeof data?.id!=='string'||!data.id||data.name!==name||
         data.kind!==destinationKind||data.active!==true||data.balance!==0)throw Error();
      setCollectionAccounts(rows=>[...rows,{id:data.id,name,kind:destinationKind,active:true}]);
      setNewAccountName('');setDestinationAccountId(data.id);setCreatedAccount(data.id);
    }catch{
      if(!controller.signal.aborted)setDestinationError('Account creation unconfirmed. Refresh accounts and check the list before trying again.');
    }finally{
      if(accountRequest.current===controller){accountRequest.current=null;setAddingAccount(false);}
    }
  };


  // Employee Form states
  const [isEmpOpen, setIsEmpOpen] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empRole, setEmpRole] = useState<Role>('Cashier');
  const [empPhone, setEmpPhone] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empSalary, setEmpSalary] = useState(3000);
  const [empAttendance, setEmpAttendance] = useState<'Present' | 'Absent' | 'On Leave'>('Present');
  const [isEmpSubmitting, setIsEmpSubmitting] = useState(false);
  const employeeSaveLock=useRef(false);
  const [employeeExit,setEmployeeExit]=useState(false);
  useDraftParent('Staff contact',d=>{
    if(!canEditStaff||activeTab!=='employees'||typeof d.id!=='string'||!employees.some(e=>e.id===d.id&&e.shopId===collectionShopId))return false;
    setStaffContactId(d.id);return true;
  });
  useDraftParent('Invoice refund',d=>{
    if(!destinationEnabled||activeTab!=='customers'||!collectionShopId||!onRefreshAfterRefund)return false;
    const invoice=transactions.find(t=>t.id===d.id&&t.shopId===collectionShopId&&t.status==='Completed'&&t.paymentMethod==='Credit Account');
    if(!invoice?.customerId||!customers.some(c=>c.id===invoice.customerId))return false;
    if(selectedCustomerId!==invoice.customerId){setSelectedCustomerId(invoice.customerId);return false;}
    setCustomerFileTab('activity');setSelectedInvoiceId(invoice.id);return true;
  });
  const addCustomerDirty=!!(custName||custPhone||custEmail||custAddress||custBalance!==0);
  const employeeDirty=!!(empName||empPhone||empEmail||empRole!=='Cashier'||empSalary!==3000||empAttendance!=='Present');
  const finishCustomerDraft=useWorkCopy('Customer',isCustOpen,{custName,custPhone,custEmail,custAddress,custBalance},undefined,false,addCustomerDirty);
  const finishCustomerProfileDraft=useWorkCopy('Customer profile',!!editingCustomer,{editDetails,id:editingCustomer?.id,original:editingCustomer&&{billingMode:editingCustomer.billingMode,name:editingCustomer.name,phone:editingCustomer.phone,email:editingCustomer.email,address:editingCustomer.address}},d=>{
    if(!canOnboard||pendingCollection||viewMode!=='customers')return false;
    const person=customers.find(c=>c.id===d.id&&c.id!=='cust-walkin'&&(!collectionShopId||c.shopId===collectionShopId));
    if(!person||!d.original||person.billingMode!==d.original.billingMode||(['name','phone','email','address'] as const).some(k=>person[k]!==d.original?.[k]))return false;
    setEditingCustomer(person);
    setEditDetails(d.editDetails);
  },!!pendingCollection);
  useWorkCopy('Credit limits',true,{creditEdit},d=>{
    if(!canOnboard||viewMode!=='customers'||!Object.keys(d.creditEdit).every(id=>customers.some(c=>c.id===id&&id!=='cust-walkin'&&(!collectionShopId||c.shopId===collectionShopId))))return false;
    // Keep each row independent. Only reveal rows belonging to this shop.
    setVisibleCount(Math.max(12,customers.length));setCreditEdit(d.creditEdit);
  });
  const finishStaffDraft=useWorkCopy('Staff',isEmpOpen,{empName,empPhone,empEmail,empSalary,empAttendance,empRole},undefined,false,employeeDirty);
  const paymentDirty=!!paymentDraft&&(!!newAccountName.trim()||paymentInvoiceId!==paymentInitial.current.invoiceId||paymentDate!==paymentInitial.current.date||paymentAmount!==''||paymentMethod!=='Cash'||paymentNote!==''||(!representativeCollection&&destinationAccountId!==''));
  const finishCustomerPaymentDraft=useWorkCopy('Customer payment',!!paymentDraft,{paymentInvoiceId,paymentAmount,paymentMethod,paymentDate,paymentNote,destinationAccountId,customerId:paymentDraft?.id},d=>{
    if(quick||pendingCollection||initialCollection||viewMode!=='customers')return false;
    const person=customers.find(c=>c.id===d.customerId&&c.id!=='cust-walkin');if(!person||d.paymentInvoiceId&&!transactions.some(t=>t.id===d.paymentInvoiceId&&t.customerId===person.id))return false;openCustomerPayment(person,d.paymentInvoiceId);
    setPaymentInvoiceId(d.paymentInvoiceId);setPaymentAmount(d.paymentAmount);setPaymentMethod(['Cash','Bank Transfer','Cheque'].includes(d.paymentMethod)?d.paymentMethod:'');
    setPaymentDate(d.paymentDate);setPaymentNote(d.paymentNote);setDestinationAccountId(d.destinationAccountId);
  },!!pendingCollection||!!quick,paymentDirty);


  const beginCustomerEdit = (customer: Customer) => {
    if(isCustOpen||editingCustomer||customerSaveLock.current||customerExit||!['Super Admin','Store Manager'].includes(currentRole)||customer.id==='cust-walkin')return;
    setEditingCustomer(customer);
    setEditDetails({ billingMode:customer.billingMode||'',name: customer.name, phone: customer.phone, email: customer.email, address: customer.address });
  };

  const saveCustomerEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if(customerSaveLock.current||isEditingCustomer||customerExit)return;
    if (!editingCustomer || !editDetails.name.trim() || !['Super Admin','Store Manager'].includes(currentRole) || editingCustomer.id==='cust-walkin') {
      notify.warning('Customer shop name is required.');
      return;
    }
    customerSaveLock.current=true;
    setIsEditingCustomer(true);
    try {
      await onUpdateCustomer(editingCustomer.id, {
        billingMode: editDetails.billingMode,
        name: editDetails.name.trim(),
        phone: editDetails.phone.trim(),
        email: editDetails.email.trim(),
        address: editDetails.address.trim(),
      });
      setEditingCustomer(null);
      finishCustomerProfileDraft();notify.success('Customer details updated.');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not update customer.');
    } finally {
      customerSaveLock.current=false;
      setIsEditingCustomer(false);
    }
  };

  // Hiding sensitive salaries based on logged-in role permissions
  const hidesSalaries = ['Cashier', 'Inventory Staff'].includes(currentRole);
  const canOnboard = ['Super Admin', 'Store Manager'].includes(currentRole);

  const customerCopy=useEntryDraft('customer',paymentDraftOwner,collectionShopId,currentRole,isCustOpen,
    {custName,custPhone,custEmail,custAddress},v=>{setCustName(v.custName);setCustPhone(v.custPhone);setCustEmail(v.custEmail);setCustAddress(v.custAddress);});
  const staffCopy=useEntryDraft('staff',paymentDraftOwner,collectionShopId,currentRole,isEmpOpen&&canOnboard,
    {empName,empPhone,empEmail},v=>{setEmpName(v.empName);setEmpPhone(v.empPhone);setEmpEmail(v.empEmail);});
  useResumeForm(isCustOpen&&addCustomerDirty?{customer:{custName,custPhone,custEmail,custAddress,custBalance}}:
    isEmpOpen&&employeeDirty?{staff:{empName,empPhone,empEmail,empSalary,empAttendance,empRole}}:null,saved=>{
    if(pendingCollection||initialCollection)return;
    if(saved.customer&&viewMode==='customers'){
      const c=saved.customer;
      setCustName(c.custName);setCustPhone(c.custPhone);setCustEmail(c.custEmail);
      setCustAddress(c.custAddress);setCustBalance(c.custBalance);setIsCustOpen(true);
    }else if(saved.staff&&viewMode==='employees'&&canOnboard){
      const e=saved.staff;
      setEmpName(e.empName);setEmpPhone(e.empPhone);setEmpEmail(e.empEmail);
      setEmpSalary(e.empSalary);setEmpAttendance(e.empAttendance);setEmpRole(e.empRole);setIsEmpOpen(true);
    }
  },isCustSubmitting||isEmpSubmitting||!!pendingCollection);
  const handleSubmitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if(customerSaveLock.current||isCustSubmitting||customerExit)return;
    if (!custName.trim()) {
      notify.warning('Must designate Customer Name');
      return;
    }
    customerSaveLock.current=true;
    setIsCustSubmitting(true);
    try {
      await onAddCustomer({
        name: custName,
        phone: custPhone,
        email: custEmail,
        address: custAddress,
        loyaltyBalance: custBalance,
      });
      finishCustomerDraft();notify.success('Customer shop registered successfully. Showing matching records in the customer directory.');
      setSearchTerm(custName.trim());setBalanceFilter('all');setVisibleCount(12);
      customerCopy.clear();setIsCustOpen(false);
      setCustName('');
      setCustPhone('');
      setCustEmail('');
      setCustAddress('');
      setCustBalance(0);
    } catch (err) {
      notify.error('Failed to register customer: ' + err);
    } finally {
      customerSaveLock.current=false;
      setIsCustSubmitting(false);
    }
  };

  // Only the contact editor and registration draft are compared here.
  // Credit changes and collection settlement retain their separate handlers.
  const editCustomerDirty=!!editingCustomer&&(['name','phone','email','address'] as const).some(key=>editDetails[key]!==editingCustomer[key])
    ||!!editingCustomer&&(editDetails.billingMode||'')!==(editingCustomer.billingMode||'');
  const customerEditorBusy=isCustSubmitting||isEditingCustomer||customerSaveLock.current;
  const discardCustomerEditor=(kind:'add'|'edit')=>{
    if(kind==='add'){
      customerCopy.clear();setIsCustOpen(false);setCustName('');setCustPhone('');setCustEmail('');setCustAddress('');setCustBalance(0);
    }else setEditingCustomer(null);
  };
  const requestCustomerClose=(kind:'add'|'edit')=>{
    if(customerEditorBusy||customerExit)return;
    if(kind==='add'?addCustomerDirty:editCustomerDirty){setCustomerExit(kind);return;}
    discardCustomerEditor(kind);
  };
  const settleCustomerExit=(choice:UnsavedEditorDecision)=>{
    const kind=customerExit;
    setCustomerExit(null);
    if(!kind||choice==='stay'||customerEditorBusy)return;
    if(choice==='discard'){discardCustomerEditor(kind);return;}
    requestAnimationFrame(()=>{
      const form=document.getElementById(kind==='add'?'ars-add-customer-editor':'ars-edit-customer-editor');
      if(form instanceof HTMLFormElement&&!customerSaveLock.current)form.requestSubmit();
    });
  };
  useEffect(()=>{
    if((!isCustOpen&&!editingCustomer)||customerExit||customerEditorBusy||paymentDraft||pendingCollection||isEmpOpen)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();
      requestCustomerClose(editingCustomer?'edit':'add');
    };
    document.addEventListener('keydown',keydown);
    return ()=>document.removeEventListener('keydown',keydown);
  });
  const employeeBusy=isEmpSubmitting||employeeSaveLock.current;
  const staffRoleLabel=(role:Role)=>role==='Cashier'?'Sales Representative':role;
  const discardEmployeeEditor=()=>{
    staffCopy.clear();setIsEmpOpen(false);setEmpName('');setEmpRole('Cashier');setEmpPhone('');setEmpEmail('');setEmpSalary(3000);setEmpAttendance('Present');
  };
  const requestEmployeeClose=()=>{
    if(employeeBusy||employeeExit)return;
    if(employeeDirty){setEmployeeExit(true);return;}
    discardEmployeeEditor();
  };
  const settleEmployeeExit=(choice:UnsavedEditorDecision)=>{
    if(!employeeExit)return;
    setEmployeeExit(false);
    if(choice==='stay'||employeeBusy)return;
    if(choice==='discard'){discardEmployeeEditor();return;}
    requestAnimationFrame(()=>{
      const form=document.getElementById('ars-staff-editor');
      if(form instanceof HTMLFormElement&&!employeeSaveLock.current)form.requestSubmit();
    });
  };
  useEffect(()=>{
    if(!isEmpOpen||employeeBusy||employeeExit||isCustOpen||editingCustomer||paymentDraft)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();requestEmployeeClose();
    };
    document.addEventListener('keydown',keydown);
    return ()=>document.removeEventListener('keydown',keydown);
  });
  const handleSubmitEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if(employeeSaveLock.current||isEmpSubmitting||employeeExit||!canOnboard)return;
    if (!empName.trim() || !empRole) {
      notify.warning('Must designate staff name and role');
      return;
    }
    employeeSaveLock.current=true;
    setIsEmpSubmitting(true);
    try {
      await onAddEmployee({
        name: empName,
        role: empRole,
        phone: empPhone,
        email: empEmail,
        salary: empSalary,
        attendanceStatus: empAttendance,
      });
      finishStaffDraft();notify.success('Staff member registered successfully. Showing matching records in the staff directory.');
      setSearchTerm(empName.trim());setVisibleCount(12);
      discardEmployeeEditor();
    } catch (err) {
      notify.error('Failed to register employee: ' + err);
    } finally {
      employeeSaveLock.current=false;
      setIsEmpSubmitting(false);
    }
  };

  // The customer directory shows only matching customers, but the detail
  // workspace always uses the complete scoped records, not the card preview.
  const normalizedCustomerSearch = searchTerm.trim().toLowerCase();
  const filteredCustomers = customers.filter((c) => {
    const matchesText = [c.name, c.id, c.phone, c.email, c.address]
      .some((value) => String(value || '').toLowerCase().includes(normalizedCustomerSearch));
    const matchesBalance = balanceFilter === 'all'
      || (balanceFilter === 'owing' && Number(c.creditBalance || 0)>0)
      || (balanceFilter === 'clear' && Number(c.creditBalance || 0)<=0)
      || (balanceFilter === 'no-credit' && c.id!=='cust-walkin' && Number(c.creditLimit||0)<=0)
      || (balanceFilter === 'at-limit' && Number(c.creditLimit||0)>0 && Number(c.creditBalance||0)>=Number(c.creditLimit));
    return matchesText && matchesBalance;
  });
  const owingCustomers = customers.filter(c=>Number(c.creditBalance || 0)>0);
  const outstandingTotal = owingCustomers.reduce((sum,c)=>sum+Number(c.creditBalance || 0),0);
  if(customerSort==='name')filteredCustomers.sort((a,b)=>a.name.localeCompare(b.name));
  else if(customerSort==='orders')filteredCustomers.sort((a,b)=>Number(b.purchaseCount||0)-Number(a.purchaseCount||0)||a.name.localeCompare(b.name));
  else if (customerSort==='balance'||balanceFilter === 'owing') filteredCustomers.sort((a,b)=>Number(b.creditBalance || 0)-Number(a.creditBalance || 0)||a.name.localeCompare(b.name));

  const selectedCustomer = customers.find((customer) => customer.id === selectedCustomerId);
  const badgeScope=JSON.stringify([collectionShopId,currentRole,collectionAuthToken]);
  const visibleMail=JSON.stringify(filteredCustomers.slice(0,visibleCount).filter(c=>c.id!=='cust-walkin'&&c.email&&c.shopId===collectionShopId).map(c=>[c.id,c.email]));
  const [badges,setBadges]=useState<{scope:string;records:Map<string,{email:string;state:string}>}>({scope:'',records:new Map()});
  useEffect(()=>{
    if(activeTab!=='customers'||!canOnboard||!collectionShopId||!collectionAuthToken||visibleMail==='[]')return;
    const request=new AbortController();
    const ids=JSON.parse(visibleMail).map(([id]:string[])=>id);
    let timer:number;
    async function refresh(){
      const records=new Map<string,{email:string;state:string}>();
      try{
        for(let i=0;i<ids.length;i+=40){
          const params=new URLSearchParams();
          for(const id of ids.slice(i,i+40))params.append('id',id);
          const r=await fetch('/api/customer-invoice-badges?'+params,{cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(7000)]),
            headers:{Authorization:'Bearer '+collectionAuthToken,'X-Shop-Id':collectionShopId!}});
          if(!r.ok)throw Error();
          for(const row of await r.json())records.set(row.id,row);
        }
      }catch{records.clear();}
      if(request.signal.aborted)return;
      setBadges({scope:badgeScope,records});
      timer=window.setTimeout(refresh,[...records.values()].some(r=>['waiting','queued'].includes(r.state))?12000:60000);
    }
    void refresh();
    return ()=>{request.abort();window.clearTimeout(timer);};
  },[badgeScope,visibleMail,activeTab,canOnboard,emailPreferencesId]);
  const emailBadge=(c:Customer)=>{
    const row=badges.scope===badgeScope?badges.records.get(c.id):null;
    const state=row&&row.email===c.email?row.state:'';
    const label=!c.email?'No email':state==='verified'?'Verified':state==='expired'?'Link expired':
      state==='waiting'||state==='queued'?'Pending':state==='off'?'Email off':'Check status';
    return <span className={'inline-flex w-fit whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold '+(state==='verified'?'bg-emerald-50 text-emerald-800':state==='expired'||state==='waiting'?'bg-amber-50 text-amber-900':'bg-slate-100 text-slate-600')}>{label}</span>;
  };
  const matchesShop = (recordShopId?: string) =>
    !selectedCustomer?.shopId || recordShopId === selectedCustomer.shopId;
  const selectedInvoices = selectedCustomer
    ? transactions.filter((tx) => tx.customerId === selectedCustomer.id && matchesShop(tx.shopId))
    : [];
  const selectedPayments = selectedCustomer
    ? customerCreditPayments.filter((payment) =>
        payment.customerId === selectedCustomer.id && matchesShop(payment.shopId))
    : [];

  const profileLimit=Number(selectedCustomer?.creditLimit||0);
  const profileDebt=Number(selectedCustomer?.creditBalance||0);
  const canRegister=destinationEnabled&&!!paymentDraftOwner&&!pendingCollection;
  const register=useChequeRegister(destinationEnabled&&selectedCustomer?collectionAuthToken:undefined,collectionShopId,selectedCustomer?.id,chequeRevision,true);
  const chequeData=register?.data;
  const registerSelected=canRegister&&selectedCustomer&&profileDebt>0&&!paymentDraft?
    ()=>setIntent({scope:chequeScope,customerId:selectedCustomer.id}):undefined;
  const chequeBlock=(history:boolean)=>destinationEnabled&&(register?
    <ChequeSummary history={history} data={chequeData} transactions={selectedInvoices} debt={profileDebt}
      register={registerSelected} refresh={()=>refreshCheques(v=>v+1)} view={()=>setCustomerFileTab('cheques')}/>:
    <p role="status">Checking cheques…</p>);
  const profileUsage=profileLimit>0?Math.max(0,profileDebt)/profileLimit*100:null;
  const selectedInvoice = selectedInvoices.find((invoice) => invoice.id === selectedInvoiceId);
  const selectedRefundRecovery=selectedInvoice&&collectionShopId&&selectedInvoice.shopId===collectionShopId?refundRecoveryState(collectionShopId,selectedInvoice.id).state:'clear';
  const invoiceCollectionSummary=(tx:SalesTransaction)=>{
    const total=Number(tx.total||0);
    if(tx.status==='Refunded')return {status:'Refunded',paid:0,balance:0,uncertain:false};
    if(tx.paymentMethod!=='Credit Account'){
      const paid=tx.paymentStatus==='UNPAID'?0:Math.min(total,Math.max(0,Number(tx.cashReceived??total)));
      return {status:paid>=total?'Paid':paid>0?'Partially paid':'Unpaid',paid,balance:Math.max(0,total-paid),uncertain:false};
    }
    const incomplete=selectedPayments.some(p=>!p.invoiceId)||(['Super Admin','Store Manager'].includes(currentRole)&&!returnHistoryState.history);
    const paid=Math.round(selectedPayments.filter(p=>p.invoiceId===tx.id).reduce((sum,p)=>sum+Number(p.amount),0)*100)/100;
    const returned=invoiceReturnReduction(tx,returnHistoryState.history);
    const balance=Math.max(0,Math.round((total-paid-returned)*100)/100);
    const uncertain=incomplete||Math.round((total-paid-returned)*100)<0;
    const settled=returned>0?(paid>0?'Paid + return':'Returned'):'Paid';
    return {status:uncertain?'Reconciliation required':balance===0?settled:paid>0?'Partially paid':'Unpaid',paid,balance,returned,uncertain};
  };
  const bills=new Map<string,Receivable>(chequeData?.invoices.map(i=>[i.id,i] as const));
  const invoiceFigures=selectedInvoices.map(tx=>{
    const figures=invoiceCollectionSummary(tx);
    const matching=bills.get(tx.id);
    const coverage=chequeData&&chequeCoverage(chequeData.rows,figures.balance,tx.id);
    const safe=chequeData?.account?.requires_review===false&&coverage?.excess===0&&!figures.uncertain&&matching&&matching.bucket!=='Review'&&matching.outstanding===figures.balance&&
      matching.pending_cheques===coverage?.total&&matching.uncovered===coverage?.uncovered&&chequeData?.account?.recorded_balance===profileDebt;
    return {id:tx.id,...figures,pending:coverage?.total,uncovered:safe?matching.uncovered:null};
  });
  const figuresById=new Map(invoiceFigures.map(f=>[f.id,f]));
  const activitySummary=[
    selectedInvoices.reduce((n,t)=>n+(t.status==='Refunded'?0:Number(t.total)),0),
    invoiceFigures.reduce((n,f)=>n+f.paid,0),
    invoiceFigures.reduce((n,f)=>n+(f.returned||0),0),profileDebt
  ];
  const selectedCollectionSummary=selectedInvoice?invoiceCollectionSummary(selectedInvoice):null;
  const selectedMixedSummary=selectedInvoice?readCheckoutPaymentSummary(selectedInvoice.wholesaleMeta?.checkoutPaymentSummary,selectedInvoice.total):undefined;
  const normalizedHistorySearch = customerHistorySearch.trim().toLowerCase();
  const activityRows = [
    ...(selectedInvoices.map((tx) => ({
      id: tx.id, type: 'Invoice' as const, date: tx.date, reference: tx.invoiceNumber,
      description: `${tx.items.length} product line(s) · ${tx.paymentMethod}`,
      amount: Number(tx.total || 0), status: figuresById.get(tx.id)!.status,
      figures:figuresById.get(tx.id)!,credit:tx.paymentMethod==='Credit Account'&&tx.status==='Completed',
    }))),
    ...(selectedPayments.map((payment) => ({
      id: payment.id, type: 'Payment' as const, date: payment.date,
      reference: payment.invoiceId ? payment.receiptSnapshot?.invoiceNumber || selectedInvoices.find(tx=>tx.id===payment.invoiceId)?.invoiceNumber || "Check invoice" : "Customer account", description: [receiptNumber(payment.id),payment.paymentMethod,chequeLabel(payment,chequeData?.rows),collectionNote(payment.note,receiptCheque(payment,chequeData?.rows))].filter(Boolean).join(' · ') || 'Credit repayment',
      amount: Number(payment.amount || 0), status: itemRefund(payment,returnHistoryState.history)>0?(itemRefund(payment,returnHistoryState.history)===payment.amount?'Refunded collection':'Partially refunded'):returnHistoryState.history?.refunds.some(r=>r.paymentId===payment.id&&r.shopId===payment.shopId&&r.customerId===payment.customerId)?'Refunded collection':payment.paymentMethod==='Cheque'?(chequeLabel(payment,chequeData?.rows)?'Cheque cleared':'Review cheque'):'Received',
    }))),
  ].sort((left,right)=>reportDay(right.date).localeCompare(reportDay(left.date))||
    (right.date.length>10&&left.date.length>10?Date.parse(right.date)-Date.parse(left.date):Number(right.date.length>10)-Number(left.date.length>10))||
    right.type.localeCompare(left.type)||right.reference.localeCompare(left.reference,'en',{numeric:true})||right.id.localeCompare(left.id));
  const historyRows = activityRows.filter((row) => {
    if(customerHistoryType==='payments'&&row.type!=='Payment')return false;
    if(customerHistoryType==='invoices'&&row.type!=='Invoice')return false;
    const date = reportDay(row.date);
    const text = [row.reference, row.description, row.status, row.type].join(' ').toLowerCase();
    return (!customerHistoryFrom || date >= customerHistoryFrom)
      && (!customerHistoryTo || date <= customerHistoryTo)
      && (!normalizedHistorySearch || text.includes(normalizedHistorySearch));
  });

  const openCustomerFile = (customerId: string,section:'overview'|'ledger'|'email'='overview') => {
    setCustomerFileTab(section==='ledger'?'ledger':'overview');
    setEmailPreferencesId(section==='email'?customerId:null);
    setSelectedCustomerId(customerId);
    setSelectedInvoiceId(null);
    setCustomerHistorySearch('');
    setCustomerHistoryFrom('');
    setCustomerHistoryTo('');
    setCustomerHistoryType('all');
  };

  // Saving a customer populates the search box. Only search staff on their own tab.
  const staffQuery = searchTerm.toLowerCase();
  const filteredEmployees = activeTab === 'employees' ? employees.filter(e =>
    String(e.name ?? '').toLowerCase().includes(staffQuery) ||
    (typeof e.role === 'string' && (e.role.toLowerCase().includes(staffQuery) ||
      staffRoleLabel(e.role).toLowerCase().includes(staffQuery))) ||
    String(e.email ?? '').toLowerCase().includes(staffQuery)
  ) : [];

  const customerDirectoryReport = ():BusinessReport => ({
    title:'Customer directory',filename:'ars-customer-directory',period:'Current matching customers',
    headers:['Customer ID','Shop name','Phone','Email','Address','Credit limit (LKR)','Outstanding (LKR)','Invoice count'],
    rows:filteredCustomers.map(c=>[c.id,c.name,c.phone,c.email,c.address,Number(c.creditLimit||0),Number(c.creditBalance||0),c.purchaseCount]),moneyColumns:[5,6],
    summary:[{label:'Matching customers',value:filteredCustomers.length},{label:'Outstanding (LKR)',value:filteredCustomers.reduce((sum,c)=>sum+Number(c.creditBalance||0),0)}]
  });
  const customerStatementReport = ():BusinessReport => {
    if(!selectedCustomer)throw new Error('Select a customer first.');
    return {title:'Customer statement — '+selectedCustomer.name,filename:'ars-customer-statement-'+selectedCustomer.id.replace(/[^a-zA-Z0-9_-]/g,''),period:(customerHistoryFrom||'All dates')+' to '+(customerHistoryTo||'Latest')+' | '+customerHistoryType,
    headers:['Customer ID','Shop name','Date','Record type','Reference','Details','Status','Amount (LKR)'],
    rows:historyRows.map(row=>[selectedCustomer.id,selectedCustomer.name,reportDay(row.date),row.type,row.reference,row.description,row.status,row.amount]),moneyColumns:[7],
    summary:[{label:'Matching activity records',value:historyRows.length},{label:'Current outstanding (LKR; not period total)',value:Number(selectedCustomer.creditBalance||0)}]};
  };

  const staffReport = ():BusinessReport => ({
 title:'Staff directory',filename:'ars-staff',period:'Matching employees',headers:['Name','Role','Phone','Email','Attendance','Performance score',...(!hidesSalaries?['Salary (LKR)']:[])],moneyColumns:!hidesSalaries?[6]:[],
 rows:filteredEmployees.map(e=>[e.name,staffRoleLabel(e.role),e.phone,e.email,e.attendanceStatus,e.performanceScore,...(!hidesSalaries?[e.salary]:[])]),summary:[{label:'Matching employees',value:filteredEmployees.length}]
 });
  const formatSalary = (amount: number) => `Rs.${amount.toLocaleString('en-US')}`;
  const formatMoney = (amount: number) => `Rs.${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const recentPaymentsForCustomer = (customerId: string) =>
    customerCreditPayments.filter((payment) => payment.customerId === customerId && payment.shopId === customers.find(c=>c.id===customerId)?.shopId).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);

  const handleSaveCreditLimit = async (customerId: string) => {
    const customer=customers.find(c=>c.id===customerId);
    if(!canOnboard||!customer||customer.id==='cust-walkin')return;
    const raw=creditEdit[customerId] ?? String(Number(customer.creditLimit || 0));
    const value = Number(raw);
    if (!raw.trim() || !Number.isFinite(value) || value < 0 || Math.abs(value*100-Math.round(value*100))>0.00001) {
      notify.warning('Enter a valid credit limit amount.');
      return;
    }
    const clearSubmittedEdit=()=>setCreditEdit(previous=>{
      if(previous[customerId]!==raw)return previous;
      const next={...previous};delete next[customerId];return next;
    });
    if(value===Number(customer.creditLimit||0))return clearSubmittedEdit();
    try {
      await onSetCreditLimit(customerId, value);
      clearSubmittedEdit();
      notify.success('Customer credit limit updated.');
    } catch (err) {
      notify.error('Failed to update credit limit: ' + err);
    }
  };

  const collectionPayments=customerCreditPayments.filter(p=>p.customerId===paymentDraft?.id&&p.shopId===paymentDraft?.shopId);
  const hasUnallocatedCollections=collectionPayments.some(p=>!p.invoiceId);
  const collectibleInvoices=transactions.filter(tx=>tx.customerId===paymentDraft?.id&&tx.shopId===paymentDraft?.shopId&&tx.paymentMethod==='Credit Account'&&tx.status==='Completed').map(tx=>({id:tx.id,number:tx.invoiceNumber,date:tx.date,balance:Math.round((Number(tx.total)-collectionPayments.filter(p=>p.invoiceId===tx.id).reduce((sum,p)=>sum+Number(p.amount),0)-invoiceReturnReduction(tx,returnHistoryState.history))*100)/100})).filter(tx=>tx.balance>0);
  const selectedCollectionInvoice=collectibleInvoices.find(tx=>tx.id===paymentInvoiceId);
  const collectionMaximum=Math.min(Number(paymentDraft?.creditBalance||0),hasUnallocatedCollections?Number(paymentDraft?.creditBalance||0):selectedCollectionInvoice?.balance||0);

  const collectionAmount=Number(paymentAmount);
  const validCollectionAmount=Number.isFinite(collectionAmount)&&collectionAmount>0&&collectionAmount<=collectionMaximum&&Math.abs(collectionAmount*100-Math.round(collectionAmount*100))<1e-6;
  const collectionDestinationReady=representativeCollection ? paymentMethod==='Cash'&&!destinationLoading&&compatibleDestinations.some(a=>a.id===destinationAccountId) : !(destinationEnabled&&['Cash','Bank Transfer'].includes(paymentMethod))||(!destinationLoading&&compatibleDestinations.some(a=>a.id===destinationAccountId));
  const collectionReady=['Cash','Bank Transfer','Cheque'].includes(paymentMethod)&&!addingAccount&&validCollectionAmount&&collectionDestinationReady&&(hasUnallocatedCollections||!!selectedCollectionInvoice)&&!!paymentDate&&paymentDate<=reportDay(new Date());

  const openCustomerPayment=(customer:Customer,invoiceId='')=>{
    if(paymentDraft||pendingCollection||paymentLock.current||paymentDiscard.request||customer.id==='cust-walkin')return;
    const date=reportDay(new Date());
    paymentInitial.current={invoiceId,date};
    setPaymentDraft(customer);setPaymentInvoiceId(invoiceId);setPaymentAmount('');setPaymentMethod('Cash');setPaymentDate(date);setPaymentNote('');setDestinationAccountId('');
  };
  useEffect(()=>{
    if(!focusCustomer||viewMode!=='customers'||initialCollection)return;
    const person=customers.find(c=>c.id===focusCustomer.id&&c.shopId===collectionShopId&&c.id!=='cust-walkin');
    if(!person)return;
    if(focusCustomer.payment&&Number(person.creditBalance)>0)openCustomerPayment(person);
    else openCustomerFile(person.id);
  },[focusCustomer]);
  const closePaymentEditor=async()=>{
    if(!paymentDraft||pendingCollection||isPaymentSubmitting||paymentLock.current||accountRequest.current||paymentDiscard.request)return;
    // Financial recording must remain an explicit Save or Save & Print action.
    // A close prompt must never submit a payment or discard a preserved request.
    if(paymentDirty&&!await paymentDiscard.ask({title:'Discard unrecorded payment?',message:'These payment details have not been recorded. Keep editing to record the payment using Save Payment or Save & Print Receipt. Discarding this form does not change customer balances.',confirmLabel:'Discard draft',destructive:true}))return;
    if(paymentLock.current)return;
    setPaymentDraft(null);setPaymentInvoiceId('');setPaymentAmount('');setPaymentMethod('Cash');setPaymentDate(reportDay(new Date()));setPaymentNote('');setDestinationAccountId('');
    onCollectionFinished?.();
  };
  useEffect(()=>{
    if(quick||!paymentDraft||pendingCollection||isPaymentSubmitting||paymentDiscard.request||isCustOpen||editingCustomer||isEmpOpen)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();void closePaymentEditor();
    };
    document.addEventListener('keydown',keydown);
    return ()=>document.removeEventListener('keydown',keydown);
  });
  const openPaymentReceipt=async(paymentId:string,mode:'print'|'download',preview?:Window|null)=>{
    let target=preview;
    if(mode==='print'&&target===undefined)target=window.open('','_blank');
    try{
      const blob=await onFetchPaymentReceipt(paymentId);
      const url=URL.createObjectURL(blob);
      if(mode==='print'&&target&&!target.closed){
        target.location.replace(url);
        target.focus();
        const cleanup=window.setInterval(()=>{if(target?.closed){URL.revokeObjectURL(url);window.clearInterval(cleanup);}},5000);
      }else{
        const link=document.createElement('a');link.href=url;link.download=receiptNumber(paymentId)+'.pdf';document.body.appendChild(link);link.click();link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),60000);
        if(mode==='print')notify.warning('Print preview unavailable. Receipt downloaded instead.');
      }
    }catch(error){target?.close();notify.warning('Payment receipt unavailable. Do not record the payment again; retry from payment history.');}
  };

  const handleSubmitCreditPayment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if(quick||paymentMethod==='Cheque')return;
    if(destinationEnabled){
      try{
        if(localStorage.getItem('ars:pending-cheque:'+JSON.stringify([paymentDraftOwner,collectionShopId]))){
          notify.warning('Verify the pending cheque request in Accounting before recording a payment.');return;
        }
      }catch{notify.warning('Unable to check pending cheques. Check browser storage.');return;}
    }
    if (!paymentDraft || isPaymentSubmitting || paymentLock.current || accountRequest.current || pendingCollection || paymentDiscard.request) return;
    const amount = Number(paymentAmount);
    if(!hasUnallocatedCollections&&!selectedCollectionInvoice){notify.warning('Select an unpaid invoice.');return;}
    if(!Number.isFinite(amount)||amount>collectionMaximum){notify.warning('Payment exceeds the outstanding balance.');return;}
    if (!validCollectionAmount) {
      notify.warning('Enter a valid payment amount.');
      return;
    }
    if(representativeCollection&&(paymentMethod!=='Cash'||destinationLoading||!compatibleDestinations.some(a=>a.id===destinationAccountId))){notify.warning('Your assigned representative cash account must be available before collection.');return;}
    if(destinationEnabled&&['Cash','Bank Transfer'].includes(paymentMethod)&&!compatibleDestinations.some(a=>a.id===destinationAccountId)){notify.warning('Select a valid financial destination.');return;}
    if(!collectionReady){notify.warning('Check the payment amount, date and receiving account.');return;}
    const printRequested=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-receipt')==='print';
    const preview=printRequested?window.open('','_blank'):undefined;
    if(preview)preview.document.body.textContent='Saving payment…';
    const request:PendingCollection={
        requestId:crypto.randomUUID(),
        customerId: paymentDraft.id,
        invoiceId: hasUnallocatedCollections?undefined:paymentInvoiceId,
        amount,
        paymentMethod,
        destinationAccountId: (destinationEnabled||representativeCollection)&&compatibleDestinations.some(a=>a.id===destinationAccountId)?destinationAccountId:undefined,
        date: paymentDate,
        note: paymentNote || undefined,
      };
    try{localStorage.setItem(paymentStorageKey,JSON.stringify(request));}catch{preview?.close();notify.error('Cannot safely preserve payment request. Check browser storage.');return;}
    setPendingCollection(request);
    await submitPreservedCollection(request,printRequested,preview);
  };
  const submitPreservedCollection=async(request:PendingCollection,printRequested=false,preview?:Window|null)=>{
    if(paymentLock.current)return;
    paymentLock.current=true;
    setIsPaymentSubmitting(true);
    try{
      const savedPayment=await onAddCreditPayment(request);
      try{localStorage.removeItem(paymentStorageKey);}
      catch{notify.warning('Payment saved. Local recovery copy could not be cleared. Check Payment history before retrying.');}
      setPendingCollection(null);
      finishCustomerPaymentDraft();notify.success('Customer payment recorded.');
      setPaymentDraft(null);
      setPaymentAmount('');
      setPaymentMethod('Cash');
      setPaymentDate(reportDay(new Date()));
      setPaymentNote('');
      if(printRequested){
        try{await openPaymentReceipt(savedPayment.id,'print',preview);}
        catch{preview?.close();notify.warning('Payment saved. Open Payment history for a receipt. Do not repeat the payment.');}
      }
      onCollectionFinished?.();
    } catch (err) {
      preview?.close();
      if(err instanceof Error&&'rejectedRequestId' in err&&err.rejectedRequestId===request.requestId){
        try{localStorage.removeItem(paymentStorageKey);}catch{notify.error('Cannot unlock this request. Check local storage.');return;}
        setPendingCollection(null);
        const person=customers.find(c=>c.id===request.customerId);
        if(person){
          setPaymentDraft(person);setPaymentInvoiceId(request.invoiceId||'');setPaymentAmount(String(request.amount));
          setPaymentDate(request.date);setPaymentNote(request.note||'');setDestinationAccountId('');
          setPaymentMethod(['Cash','Bank Transfer'].includes(request.paymentMethod)?request.paymentMethod:'');
          setAccountRevision(n=>n+1);
        }
        notify.error('Payment was not saved. '+err.message+' Review the details before saving.');
        return;
      }
      notify.error('Payment outcome not confirmed. Retry the preserved request; do not enter a new payment. '+err);
    } finally {
      paymentLock.current=false;
      setIsPaymentSubmitting(false);
    }
  };

  return (
    <div className="ars-directory space-y-2 motion-safe:animate-fade-in font-sans selection:bg-amber-100">
      {viewMode==='employees'&&<div className="ars-work-links"><TaskLink task="monthly"/><TaskLink task="eligibility"/><TaskLink task="payments"/></div>}
      {pendingCollection&&<section role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm">
        <strong>Unconfirmed payment request</strong>
        <p>Rs. {pendingCollection.amount.toFixed(2)} · {pendingCollection.paymentMethod} · {pendingCollection.date}</p>
        <p>Retry this exact request before recording another payment. This will not deduct the amount twice.</p>
        <button type="button" disabled={isPaymentSubmitting} onClick={()=>void submitPreservedCollection(pendingCollection)} className="mt-2 rounded bg-amber-400 px-4 py-2 font-semibold disabled:opacity-40">Retry saved payment request</button>
      </section>}
      {activeTab === 'customers' && <section aria-label="Customer account overview" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <button type="button" aria-pressed={balanceFilter==='all'} onClick={()=>{setBalanceFilter('all');setVisibleCount(12);}} className="rounded-xl border border-slate-200 bg-white p-3 text-left transition aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-[#182a45] focus-visible:outline-amber-500 hover:border-indigo-400"><span className="block text-xs text-slate-500">Customer accounts</span><strong className="block text-lg text-slate-900">{customers.length}</strong></button>
        <button type="button" aria-pressed={balanceFilter==='owing'} onClick={()=>{setBalanceFilter('owing');setVisibleCount(12);}} className="rounded-xl border border-rose-200 bg-white p-3 text-left transition aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-[#182a45] focus-visible:outline-amber-500 hover:border-rose-400"><span className="block text-xs text-slate-500">Total positive outstanding</span><strong className="block text-lg text-rose-700 break-words">{formatMoney(outstandingTotal)}</strong><span className="text-xs text-slate-500">{owingCustomers.length} accounts owing · View accounts</span></button>
        <button type="button" aria-pressed={balanceFilter==='clear'} onClick={()=>{setBalanceFilter('clear');setVisibleCount(12);}} className="rounded-xl border border-slate-200 bg-white p-3 text-left transition aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-[#182a45] focus-visible:outline-amber-500 hover:border-emerald-400"><span className="block text-xs text-slate-500">No outstanding balance</span><strong className="block text-lg text-emerald-700">{customers.length-owingCustomers.length}</strong></button>
      <div className="rounded-xl bg-[#182a45] p-3 text-white"><span className="block text-xs font-medium text-slate-200">Available credit</span><strong className="text-lg tabular-nums text-amber-300">{formatMoney(customers.reduce((sum,c)=>sum+Math.max(0,Number(c.creditLimit||0)-Math.max(0,Number(c.creditBalance||0))),0))}</strong></div>
      </section>}
      {/* FILTER SEARCH AREA */}
      <div className="ars-search-tools bg-white p-2 rounded-xl border border-slate-200/80 shadow-sm flex flex-col lg:flex-row flex-wrap gap-2 items-stretch lg:items-center justify-between">
        <div className="relative w-full lg:flex-1 lg:min-w-64">
          <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
          <input
            id="relationship-search-input"
            type="search"
            aria-label={activeTab==='customers'?'Search customers':'Search staff'}
            placeholder={activeTab === 'customers' ? 'Name, phone, ID, email or address' : 'Search staff members...'}
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setVisibleCount(12); }}
            className="w-full pl-9 pr-4 py-2 bg-slate-50 text-slate-800 text-sm rounded-lg border border-slate-250 focus:outline-none focus:border-amber-500"
          />
        </div>

        {activeTab === 'customers' && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="ars-customer-balance-filter" className="text-xs font-semibold text-slate-600">Balance</label>
            <select id="ars-customer-balance-filter" value={balanceFilter}
              onChange={(e) => { setBalanceFilter(e.target.value as typeof balanceFilter); setVisibleCount(12); }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <option value="all">All customers</option>
              <option value="owing">Outstanding</option>
              <option value="clear">No outstanding</option>
              <option value="no-credit">No credit limit</option>
              <option value="at-limit">At or over credit limit</option>
            </select>

            <button type="button" id="ars-open-customer-reports" onClick={() => setIsReportsOpen(true)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
              Open customer reports
            </button>
            <ReportExportMenu report={customerDirectoryReport} settings={taxConfig}/>
          </div>
        )}
        {activeTab==='employees'&&canOnboard&&<ReportExportMenu report={staffReport} settings={taxConfig}/>}
        <div>
          {activeTab === 'customers' ? (
            <button
              id="btn-register-customer"
              onClick={() => {if(!editingCustomer&&!customerSaveLock.current&&!customerExit)setIsCustOpen(true);}}
              className="bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-bold px-4 py-2.5 rounded-lg flex items-center justify-center gap-1.5 transition"
            >
              <Plus className="w-4 h-4" /> Add Customer Shop
            </button>
          ) : (
            canOnboard && (
              <button
                id="btn-onboard-employee"
                onClick={() => {if(canOnboard&&!employeeBusy&&!employeeExit&&!isCustOpen&&!editingCustomer&&!staffFile)setIsEmpOpen(true);}}
                className="bg-[#182a45] hover:bg-[#294264] text-white text-xs font-bold px-4 py-3 rounded-xl flex items-center justify-center gap-1.5 transition"
              >
                <Plus className="w-4 h-4" /> Add Sales Representative
              </button>
            )
          )}
        </div>
      </div>


      {activeTab==='customers'&&<div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-slate-600">
        <div className="flex items-center gap-3"><span role="status"><strong className="text-slate-900">{filteredCustomers.length}</strong> of {customers.length} customers</span>
          {(searchTerm||balanceFilter!=='all')&&<button type="button" className="font-semibold underline underline-offset-4" onClick={()=>{setBalanceFilter('all');setSearchTerm('');setVisibleCount(12);}}>Clear filters</button>}
        </div>
        <div role="group" aria-label="Customer layout" className="flex rounded-lg border bg-white p-1">{['List','Cards'].map((name,i)=><button type="button" key={name} aria-pressed={cards===!!i} className="rounded-md px-3 py-1.5 font-semibold aria-pressed:bg-[#182a45] aria-pressed:text-white" onClick={()=>setCards(!!i)}>{name}</button>)}</div>
        <label>Sort by <select value={customerSort} onChange={e=>{setCustomerSort(e.target.value);setVisibleCount(12);}} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <option value="default">Default order</option><option value="name">Shop name A–Z</option><option value="balance">Highest outstanding</option><option value="orders">Most purchases</option>
        </select></label>
      </div>}
      {/* TAB 1 CONTENT: CUSTOMER DIRECTORY */}
      {activeTab === 'customers' && (
        <div className={cards?'grid grid-cols-1 items-start md:grid-cols-2 2xl:grid-cols-3 gap-2':'overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100'}>
          {!cards&&<div className="ars-client-row hidden bg-[#182a45] px-4 py-3 text-xs font-semibold text-white lg:grid"><span>Customer</span><span>Email</span><span className="text-right">Credit limit</span><span className="text-right">Outstanding</span><span className="text-right">Actions</span></div>}
          {filteredCustomers.slice(0, visibleCount).map((c) => (
            <div
              key={c.id}
              id={`customer-card-${c.id}`}
              className={cards?'min-w-0 rounded-xl border bg-white p-3 shadow-sm':'min-w-0 px-4 py-3 hover:bg-slate-50 focus-within:bg-amber-50/40'}
            >
              <div>
                {!cards?<div className="ars-client-row grid gap-y-2 text-sm">
                  <div className="min-w-0"><button type="button" onClick={()=>openCustomerFile(c.id)} className="block w-full truncate text-left font-bold text-[#182a45] hover:underline" title={c.name}>{c.name}</button>
                    <span className="block truncate text-xs text-slate-500">{c.phone||c.email||'No contact details'}</span></div>
                  {canOnboard&&collectionAuthToken&&c.id!=='cust-walkin'&&c.shopId===collectionShopId?<button type="button" className="w-fit" onClick={()=>openCustomerFile(c.id,'email')} aria-label={'Manage email for '+c.name}>{emailBadge(c)}</button>:<span className="truncate">{c.email||'—'}</span>}
                  <div className="tabular-nums lg:text-right"><span className="lg:hidden">Credit limit </span>{formatMoney(Number(c.creditLimit||0))}</div>
                  <div className={'font-bold tabular-nums lg:text-right '+(Number(c.creditBalance)>0?'text-rose-700':'text-emerald-700')}><span className="lg:hidden">Due </span>{formatMoney(Number(c.creditBalance||0))}</div>
                  <div className="flex flex-wrap gap-1 lg:justify-end">
                    {Number(c.creditBalance)>0&&c.id!=='cust-walkin'&&(canOnboard||representativeCollection)&&<button type="button" className="rounded-lg bg-amber-400 px-3 py-2 font-bold text-slate-900" onClick={()=>openCustomerPayment(c)}>Pay</button>}
                    <button type="button" className="rounded-lg bg-[#182a45] px-3 py-2 font-bold text-white" onClick={()=>openCustomerFile(c.id)}>View</button>
                  </div>
                </div>:<>
                <div className="flex items-start gap-3">
                  <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#182a45] font-bold text-amber-300">{c.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</span>
                  <div className="min-w-0 flex-1 break-words">
                    <h4 className="font-sans font-bold text-slate-900 text-base">{c.name}</h4>
                    <span className="text-[11px] font-mono text-slate-500 block tracking-wider uppercase mt-0.5">
                      {emailBadge(c)}
                    </span>
                  </div>

                  <span className="flex items-center gap-1 bg-amber-50 text-amber-700 text-[10px] font-mono font-bold px-2 py-0.5 rounded">
                    <Award className="w-3.5 h-3.5 shrink-0 text-amber-500" /> {c.loyaltyBalance} PTS
                  </span>
                </div>

                <div className="my-2 pt-2 border-t border-slate-100 space-y-1.5 text-sm text-slate-600 break-words">
                  <p className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>{c.phone}</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate" title={c.email}>{c.email || "No email"}</span>
                  </p>
                  <p className="flex items-center gap-2 font-sans text-slate-500 text-[11px]">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate" title={c.address}>{c.address || "No address"}</span>
                  </p>
                </div>

                <div className="mt-1 grid grid-cols-2 gap-2 text-xs [overflow-wrap:anywhere]">
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                    <p className="font-semibold text-slate-600">Credit Limit</p>
                    <p className="font-mono font-bold text-slate-900 mt-1">{formatMoney(Number(c.creditLimit || 0))}</p>
                  </div>
                  <div className={`rounded-lg border p-2 ${Number(c.creditBalance || 0) > 0 ? 'border-rose-100 bg-rose-50' : 'border-emerald-100 bg-emerald-50'}`}>
                    <p className={`font-semibold ${Number(c.creditBalance || 0) > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>Outstanding balance</p>
                    <p className={`text-sm tabular-nums font-bold mt-1 ${Number(c.creditBalance || 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{formatMoney(Number(c.creditBalance || 0))}</p>
                  </div>
                </div>

                </>}
                {c.id!=='cust-walkin'&&<div className="mt-1 flex flex-wrap gap-x-4 text-xs font-semibold text-slate-600">
                  {onInvoiceFor&&<button type="button" className="py-1 hover:underline" onClick={()=>onInvoiceFor(c.id)}>Create invoice</button>}
                  <button type="button" className="py-1 hover:underline" onClick={()=>openCustomerFile(c.id,'ledger')}>Ledger</button>
                  {canOnboard&&<button type="button" className="py-1 hover:underline" onClick={()=>beginCustomerEdit(c)}>Edit</button>}
                </div>}
                {c.id !== 'cust-walkin' && (
                  <details className="mt-2 rounded-lg border border-slate-100 bg-slate-50/80 p-2 space-y-2">
                    <summary className="cursor-pointer rounded-lg px-2 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2">Credit actions &amp; recent payments</summary>
                    <div className="mt-2 space-y-2">
                    <p className="text-xs text-slate-600">A zero limit stops new credit. Existing bills stay payable. Cash sales and collections remain available.</p>
                    {canOnboard&&<div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        value={creditEdit[c.id] ?? String(Number(c.creditLimit || 0))}
                        onChange={(e) => setCreditEdit((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        className="min-w-0 flex-1 bg-white border border-slate-200 p-2 rounded text-xs font-mono focus:outline-none focus:border-amber-500"
                        aria-label={`Credit limit for ${c.name}`} step="0.01" placeholder="Set credit limit"
                      />
                      <button type="button" aria-label={`Save Limit for ${c.name}`} onClick={() => handleSaveCreditLimit(c.id)} className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold">
                        Save Limit
                      </button>
                    </div>}

                    {(canOnboard||representativeCollection)&&<div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">Record repayment against outstanding balance.</span>
                      <button
                        type="button" aria-label={`Record Payment for ${c.name}`} onClick={()=>openCustomerPayment(c)}
                        className="px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Wallet className="w-3.5 h-3.5" /> Record Payment
                      </button>
                    </div>}

                    <h5 className="text-xs font-semibold text-slate-700">Recent payments</h5>
                    {recentPaymentsForCustomer(c.id).length === 0 && <p className="text-xs text-slate-500">No recorded credit payments.</p>}
                    {recentPaymentsForCustomer(c.id).length > 0 && (
                      <div className="border-t border-slate-100 pt-2 space-y-1 text-[10px] font-mono text-slate-600">
                        {recentPaymentsForCustomer(c.id).map((payment) => (
                          <div key={payment.id} className="flex items-center justify-between gap-2">
                            <span>{payment.date} • {payment.paymentMethod}</span>
                            <strong className="text-emerald-700">{formatMoney(payment.amount)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                  </details>
                )}
              </div>

              {cards&&<div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
              <span className="text-xs text-slate-600">{c.purchaseCount} {c.purchaseCount===1?'purchase':'purchases'}</span>
              <button type="button" onClick={() => openCustomerFile(c.id)}
                className="rounded-lg bg-[#182a45] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#294264] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700">
                Open customer file
              </button>
              </div>}
            </div>
          ))}

          {filteredCustomers.length > visibleCount && (
            <button type="button" className="col-span-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              onClick={() => setVisibleCount(value => value + 12)}>
              Show 12 more customer shops ({filteredCustomers.length - visibleCount} remaining)
            </button>
          )}

          {filteredCustomers.length === 0 && (
            <div className="col-span-full py-16 text-center bg-white border border-dashed border-slate-200 rounded-xl text-slate-400">
              <Users className="w-9 h-9 mx-auto opacity-40 text-slate-400" />
              <p className="text-xs font-semibold mt-2">No matching customer accounts</p><button type="button" onClick={()=>{setSearchTerm('');setBalanceFilter('all');setVisibleCount(12);}} className="mt-2 text-xs font-semibold text-indigo-700 underline">Clear filters</button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'customers' && isReportsOpen && (
        <CustomerReportsView customers={customers} settings={taxConfig} invoices={transactions}
          payments={customerCreditPayments} returnHistory={returnHistoryState.history} returnHistoryError={returnHistoryState.error} onClose={() => setIsReportsOpen(false)} />
      )}

      {activeTab === 'customers' && selectedCustomer && createPortal(
        <SidePanelFrame id="ars-customer-workspace" onResizePanel={()=>{if(fileScroll.current)fileScroll.current.scrollTop=0;}} aria-label="Customer details and full history">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 sm:px-4">
            <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Customer file</p>
              <h2 className="text-lg font-bold text-slate-900">{selectedCustomer.name}</h2>
              <details className="text-xs text-slate-600"><summary className="w-fit cursor-pointer">Customer ID</summary>{selectedCustomer.id}</details>
            </div>
              {canOnboard && selectedCustomer.id !== 'cust-walkin' && (
                <button type="button" onClick={() => beginCustomerEdit(selectedCustomer)}
                  className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-bold text-indigo-800">
                  Edit shop details
                </button>
              )}
            <button type="button" onClick={() => setSelectedCustomerId(null)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100">
              <ReturnLabel destination="customers"/>
            </button>
          </header>
          <nav aria-label="Customer file sections" className="flex shrink-0 flex-wrap gap-2 border-b bg-white px-3 py-2">{([["overview","Overview"],["ledger","Account ledger"],["activity","Invoices & payments"],["receipts","Payment history"],["cheques","Cheque history"]] as const).filter(([id])=>id!=="cheques"||destinationEnabled).map(([id,label])=><button key={id} type="button" aria-pressed={customerFileTab===id} onClick={()=>setCustomerFileTab(id)} className={customerFileTab===id?"rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white":"rounded-lg px-3 py-2 text-xs font-semibold text-slate-600"}>{label}</button>)}</nav>
          <div ref={fileScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
            <div className="mx-auto max-w-7xl space-y-3">
              <div hidden={customerFileTab!=="overview"} className="space-y-3">
                <section aria-label="Credit overview" className="ars-credit-summary rounded-xl border bg-white p-3">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div><span>Outstanding balance</span><strong className={profileDebt>0?'text-rose-800':'text-slate-900'}>{formatMoney(profileDebt)}</strong></div>
                    <div><span>Available credit</span><strong className="text-teal-800">{formatMoney(Math.max(0,profileLimit-Math.max(0,profileDebt)))}</strong></div>
                    <div><span>Credit limit</span><strong>{formatMoney(profileLimit)}</strong></div>
                    <button type="button" onClick={()=>setCustomerFileTab('receipts')} className="rounded-lg bg-teal-50 px-3 py-2 text-left text-teal-900 hover:bg-teal-100">
                      <span>{selectedPayments.length} payment {selectedPayments.length===1?'record':'records'}</span>
                      <strong>Payment history →</strong>
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold">
                    {profileUsage===null?<span>No new credit · cash sales and collections available</span>:<>
                      <span>{profileUsage.toFixed(1)}% credit used</span>
                      <progress aria-label="Credit used" max={100} value={Math.min(profileUsage,100)} />
                      {profileDebt>profileLimit&&<span className="text-rose-800">Over limit by {formatMoney(profileDebt-profileLimit)}</span>}
                    </>}
                  </div>
                </section>
                <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
                <div><p className="text-xs text-slate-500">Phone</p><p className="break-words font-semibold">{selectedCustomer.phone || 'Not provided'}</p></div>
                <div><p className="text-xs text-slate-500">Email</p><div className="my-1">{emailBadge(selectedCustomer)}</div><p className="break-words font-semibold">{selectedCustomer.email || 'Not provided'}</p>{canOnboard&&collectionAuthToken&&collectionShopId&&selectedCustomer.shopId===collectionShopId&&selectedCustomer.id!=='cust-walkin'&&<button type="button" onClick={()=>setEmailPreferencesId(selectedCustomer.id)} className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">Email preferences</button>}</div>
                <div><p className="text-xs text-slate-500">Address</p><p className="break-words font-semibold">{selectedCustomer.address || 'Not provided'}</p></div>
                <div><p className="text-xs text-slate-500">Recorded purchases</p><p className="font-semibold">{selectedInvoices.length} {selectedInvoices.length===1?'invoice':'invoices'}</p></div>
              </section>
                {customerFileTab==='overview'&&chequeBlock(false)}
                <section aria-label="Recent customer activity"  className="rounded-xl border bg-white p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold">Recent activity</h3>
                    <button type="button" className="rounded-lg border px-3 py-2 text-xs font-semibold text-teal-800"
                      onClick={()=>{setCustomerHistorySearch('');setCustomerHistoryFrom('');setCustomerHistoryTo('');setCustomerHistoryType('all');setCustomerFileTab('activity');}}>View all activity →</button>
                  </div>
                  {!activityRows.length&&<p className="text-sm text-slate-600">No invoices or credit payments recorded.</p>}
                  {activityRows.slice(0,5).map(row=><div key={row.type+'-'+row.id} className="ars-activity-row">
                    <span>{reportDay(row.date)}</span><strong>{row.type}</strong><span>{row.reference}</span>
                    <span className="ars-activity-status" data-state={row.status}>{row.status}</span>
                    <strong className="text-right tabular-nums">{formatMoney(row.amount)}</strong>
                  </div>)}
                </section>
              </div>
              {customerFileTab==='cheques'&&chequeBlock(true)}
              {customerFileTab==='receipts'&&<div key={JSON.stringify([collectionShopId,selectedCustomer.id,currentRole])}>
                <CustomerPaymentHistory
                customer={selectedCustomer} shopId={collectionShopId} settings={taxConfig}
                token={destinationEnabled?collectionAuthToken:undefined}
                invoices={selectedInvoices} payments={selectedPayments} returns={returnHistoryState.history}
                onRegisterCheque={registerSelected} onViewCheques={destinationEnabled?()=>setCustomerFileTab('cheques'):undefined}
                staffName={value=>{
                  if(!value||!value.includes('@'))return value;
                  if(value===paymentDraftOwner&&paymentActorName)return paymentActorName;
                  const matches=employees.filter(e=>e.shopId===collectionShopId&&e.email===value);
                  return matches.length===1?matches[0].name:'Staff member';
                }}
                receipt={openPaymentReceipt}/></div>}
              <div hidden={customerFileTab!=="ledger"} key={selectedCustomer.id}>
                <CustomerLedgerPanel customer={selectedCustomer} settings={taxConfig}
                  invoices={selectedInvoices} payments={selectedPayments} authToken={['Super Admin','Store Manager'].includes(currentRole)?collectionAuthToken:undefined} shopId={collectionShopId} returnHistory={returnHistoryState.history} returnHistoryError={returnHistoryState.error} />
              </div>
              <section hidden={customerFileTab!=="activity"} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="text-lg font-bold">Complete customer activity</h3>
                    <p className="text-xs text-slate-500">All matching records are shown; no recent-only limit. Invoice amounts and credit payments are different record types.</p></div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">{historyRows.length} matching records</span>
                </div>
                <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {['Total invoiced','Paid against invoices','Return credit','Outstanding balance'].map((title,index)=>{
                    return <div className="rounded-lg bg-slate-50 p-3 text-xs" key={title}>{title}<strong className="block text-base">{(index===1||index===2)&&invoiceFigures.some(f=>f.uncertain)?'Review':formatMoney(activitySummary[index])}</strong></div>;
                  })}
                </div>
                <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div><label htmlFor="customer-history-search" className="mb-1 block text-xs font-semibold">Search activity</label>
                    <input id="customer-history-search" value={customerHistorySearch} onChange={(e) => setCustomerHistorySearch(e.target.value)}
                      placeholder="Invoice, reference or notes" className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></div>
                  <div><label htmlFor="customer-history-type" className="mb-1 block text-xs font-semibold">Record type</label>
                    <select id="customer-history-type" value={customerHistoryType}
                      onChange={(e) => setCustomerHistoryType(e.target.value as typeof customerHistoryType)}
                      className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm">
                      <option value="all">Invoices and payments</option><option value="invoices">Invoices only</option><option value="payments">Payments only</option>
                    </select></div>
                  <div><label htmlFor="customer-history-from" className="mb-1 block text-xs font-semibold">From date</label>
                    <input id="customer-history-from" type="date" value={customerHistoryFrom}
                      onChange={(e) => setCustomerHistoryFrom(e.target.value)} className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></div>
                  <div><label htmlFor="customer-history-to" className="mb-1 block text-xs font-semibold">To date</label>
                    <input id="customer-history-to" type="date" value={customerHistoryTo}
                      onChange={(e) => setCustomerHistoryTo(e.target.value)} className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></div>
                </div>
                <div className="ars-collection-list" aria-label="Invoices and payments">
                  {historyRows.map((row) => (
                    <article key={row.type+'-'+row.id} className="space-y-2 border-b border-slate-200 py-3 text-sm">
                      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className="font-semibold text-slate-600">{row.type}</span>
                        {row.type==='Invoice'?(
                          <button type="button" onClick={() => setSelectedInvoiceId(row.id)}
                            className="font-bold text-indigo-800 underline-offset-2 hover:underline">
                            {row.reference} · <span className="whitespace-nowrap">View items</span>
                          </button>
                        ):<strong>{row.reference}</strong>}
                        <time className="whitespace-nowrap text-xs text-slate-600">{reportDay(row.date)}</time>
                        <span className="ars-activity-status" data-state={row.status}>{row.status}</span>
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                          {row.type==='Invoice'&&row.credit&&!row.figures.uncertain&&row.figures.balance>0&&(canOnboard||representativeCollection)&&
                            <button type="button" className="rounded-lg bg-amber-400 px-3 py-2 font-bold" onClick={()=>openCustomerPayment(selectedCustomer,row.id)}>Pay</button>}
                          {row.type==='Payment'&&<>
                            <strong className="whitespace-nowrap tabular-nums">{formatMoney(row.amount)}</strong>
                            <button type="button" onClick={()=>void openPaymentReceipt(row.id,'print')} className="rounded border px-2 py-1 text-xs font-semibold">Reprint</button>
                            <button type="button" onClick={()=>void openPaymentReceipt(row.id,'download')} className="rounded border px-2 py-1 text-xs font-semibold">PDF</button>
                          </>}
                        </div>
                      </header>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>{row.description}</span>
                        {row.type==='Invoice'&&row.credit&&destinationEnabled&&(row.figures.balance>0||row.figures.pending!==0)&&
                          <p className="flex flex-wrap gap-x-3 rounded bg-amber-50 px-2 py-1 font-semibold text-amber-900">
                            <span>Pending {row.figures.pending===undefined?'unavailable':formatMoney(row.figures.pending)}</span>
                            <span>{row.figures.uncovered!=null?'Uncovered '+formatMoney(row.figures.uncovered):'Check coverage'}</span>
                          </p>}
                      </div>
                      {row.type==='Invoice'&&<dl className="ars-invoice-amounts rounded-lg bg-slate-50 p-2 tabular-nums">
                        {['Invoice total','Paid','Return credit','Outstanding'].map((label,index)=>
                          <div key={label}><dt className="text-xs text-slate-600">{label}</dt>
                            <dd className="font-semibold">{index&&row.figures.uncertain?'Review':
                              formatMoney([row.amount,row.figures.paid,row.figures.returned||0,row.figures.balance][index])}</dd>
                          </div>)}
                      </dl>}
                    </article>
                  ))}
                  {historyRows.length === 0 && <p className="p-6 text-center text-sm text-slate-500">No records match these filters.</p>}
                </div>
                {selectedInvoice && (
                  <section aria-label="Selected customer invoice details" className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
                    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase text-indigo-700">Invoice details</p>
                        <h4 className="text-base font-bold">{selectedInvoice.invoiceNumber}</h4><InvoiceCopyLink id={selectedInvoice.id}/>
                        <p className="text-xs text-slate-600">{reportDay(selectedInvoice.date)} · {selectedInvoice.paymentMethod} · {selectedInvoice.status || 'Completed'}</p>
                      </div>
                      {destinationEnabled&&collectionAuthToken&&collectionShopId&&selectedInvoice.shopId===collectionShopId&&onRefreshAfterRefund&&selectedInvoice.status==="Completed"&&<ItemReturns key={selectedInvoice.id} single token={collectionAuthToken} shopId={collectionShopId} invoices={[selectedInvoice]} onRefresh={onRefreshAfterRefund}/>}
                      <button type="button" onClick={() => setSelectedInvoiceId(null)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">Close invoice details</button>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                      <table className="w-full min-w-[600px] text-left text-sm">
                        <thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr>
                          <th className="p-2">Product</th><th className="p-2">Description</th><th className="p-2">U/M</th>
                          <th className="p-2 text-right">Qty</th><th className="p-2 text-right">Price</th>
                          <th className="p-2 text-right">Discount</th>
                        </tr></thead>
                        <tbody>{selectedInvoice.items.map((item, index) => (
                          <tr key={`${item.productId}-${index}`} className="border-t border-slate-100">
                            <td className="p-2 font-semibold">{item.productName}{item.variantName ? ` · ${item.variantName}` : ''}</td>
                            <td className="p-2 text-slate-600">{item.invoiceDescription || '—'}</td>
                            <td className="p-2">{savedSaleUnit(item)||'Not recorded'}{item.sellingUnitId&&Number.isSafeInteger(item.baseUnitsPerSaleUnit)&&Number(item.baseUnitsPerSaleUnit)>0&&<p className="text-xs text-slate-500">{item.baseUnitsPerSaleUnit} base units / U/M</p>}</td>
                            <td className="p-2 text-right">{item.quantity}</td>
                            <td className="p-2 text-right">{formatMoney(Number(item.sellingPrice || 0))}</td>
                            <td className="p-2 text-right">{Number(item.discount || 0)}%{Number(item.discountAmount || 0) > 0 ? ` + ${formatMoney(Number(item.discountAmount))}` : ''}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      <p>Subtotal: <strong>{formatMoney(Number(selectedInvoice.subtotal || 0))}</strong></p>
                      <p>Invoice discount: <strong>{formatMoney(Number(selectedInvoice.discountAmount || 0))}</strong></p>
                      <p>Tax: <strong>{formatMoney(Number(selectedInvoice.tax || 0))}</strong></p>
                      <p>Total: <strong>{formatMoney(Number(selectedInvoice.total || 0))}</strong></p>
                    </div>
                    <p className="mt-2 text-xs text-slate-600">Saved invoice amounts and selling units reflect the original transaction, not today's product prices or stock configuration.</p>
                    {selectedInvoice.status==='Refunded'&&<div className="mt-3 rounded-lg border bg-white p-3 text-sm"><strong>Refunded invoice</strong><p className="text-xs text-slate-600">Refund date: {selectedInvoice.refundedAt?reportDay(selectedInvoice.refundedAt):'Not recorded'}</p>{selectedInvoice.refundReason&&<p className="break-words text-xs">Recorded reason: {selectedInvoice.refundReason}</p>}</div>}
                    {selectedCollectionSummary&&<div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><strong>Payment status: {selectedCollectionSummary.status}</strong>
                      {!selectedCollectionSummary.uncertain&&selectedCollectionSummary.balance>0&&selectedInvoice.paymentMethod==='Credit Account'&&selectedCustomer&&<button type="button" onClick={()=>openCustomerPayment(selectedCustomer,selectedInvoice.id)} className="rounded bg-emerald-700 px-3 py-2 text-xs font-bold text-white">Record payment for this invoice</button>}</div>
                      {selectedCollectionSummary.uncertain?<p className="mt-2 text-xs text-amber-800">Exact invoice balance requires reconciliation or verified return history. Refresh customer records.</p>:selectedInvoice.status!=='Refunded'&&<div className="mt-2 grid grid-cols-2 gap-2 text-sm"><p>Collected: <strong>{formatMoney(selectedCollectionSummary.paid)}</strong></p>{!!selectedCollectionSummary.returned&&<p>Return credit <strong>{formatMoney(selectedCollectionSummary.returned)}</strong></p>}<p>Outstanding: <strong>{formatMoney(selectedCollectionSummary.balance)}</strong></p></div>}
                    </div>}
                    {destinationEnabled&&collectionAuthToken&&collectionShopId&&selectedInvoice.shopId===collectionShopId&&onRefreshAfterRefund&&(selectedRefundRecovery==='pending'||(selectedInvoice.status==='Completed'&&selectedInvoice.paymentMethod==='Credit Account'&&((selectedMixedSummary&&(selectedMixedSummary.cash>0||selectedMixedSummary.bankTransfer>0))||selectedPayments.some(p=>p.invoiceId===selectedInvoice.id))))&&<MixedInvoiceRefundPanel key={JSON.stringify([paymentDraftOwner,collectionShopId,selectedInvoice.id])} invoice={selectedInvoice} token={collectionAuthToken} shopId={collectionShopId} onRefresh={onRefreshAfterRefund} recoveryOnly={selectedInvoice.status!=='Completed'||selectedInvoice.paymentMethod!=='Credit Account'||!((selectedMixedSummary&&(selectedMixedSummary.cash>0||selectedMixedSummary.bankTransfer>0))||selectedPayments.some(p=>p.invoiceId===selectedInvoice.id))}/>}
                  </section>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <ReportExportMenu report={customerStatementReport} settings={taxConfig}/>
                  <button type="button" onClick={() => { setCustomerHistorySearch(''); setCustomerHistoryFrom(''); setCustomerHistoryTo(''); setCustomerHistoryType('all'); }}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold hover:bg-slate-50">Clear activity filters</button>
                  {selectedCustomer.id !== 'cust-walkin' && (
                    <button type="button" onClick={()=>openCustomerPayment(selectedCustomer)}
                      className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800">Record credit repayment</button>
                  )}
                </div>
              </section>
            </div>
          </div>
        </SidePanelFrame>, document.body
      )}

      {activeTab==='customers'&&canOnboard&&collectionAuthToken&&collectionShopId&&selectedCustomer&&selectedCustomer.id===emailPreferencesId&&selectedCustomer.shopId===collectionShopId&&<React.Fragment key={JSON.stringify([collectionAuthToken,collectionShopId,selectedCustomer.id,currentRole])}><CustomerEmailPreferencesEditor customerId={selectedCustomer.id} customerName={selectedCustomer.name} customerEmail={selectedCustomer.email||''} shopId={collectionShopId} authToken={collectionAuthToken} canEdit={currentRole==='Super Admin'} onChangeAddress={()=>{setEmailPreferencesId(null);beginCustomerEdit(selectedCustomer);}} onClose={()=>setEmailPreferencesId(null)}/></React.Fragment>}
      {customerExit&&<UnsavedEditorDialog title="Save customer changes?" onDecision={settleCustomerExit}/>}
      {editingCustomer && createPortal(
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
          <EditorDialogFrame compact title="Edit customer shop" subtitle={editingCustomer.name+' · Contact details and default pricing. Invoice history and balances stay unchanged.'} section="Customers" closeLabel="Close customer editor" busy={isEditingCustomer} onClose={()=>requestCustomerClose('edit')}>
          <form id="ars-edit-customer-editor" aria-label="Edit customer shop details" onSubmit={saveCustomerEdit} className="min-h-0 flex flex-1 flex-col text-sm">
            <fieldset disabled={customerEditorBusy} className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto overscroll-contain p-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><label htmlFor="customer-edit-name" className="mb-1 block text-sm font-semibold">Shop name *</label>
                <input id="customer-edit-name" required maxLength={160} value={editDetails.name}
                  onChange={(e) => setEditDetails((d) => ({ ...d, name: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm" /></div>
              <label className="sm:col-span-2 text-sm font-semibold">Default billing prices
                <select className="mt-1 w-full rounded-lg border p-2" value={editDetails.billingMode||''} onChange={e=>setEditDetails({...editDetails,billingMode:e.target.value})}>
                  <option value="">Choose on each bill</option><option value="retail">Retail</option>
                  <option value="wholesale">Wholesale</option><option value="dealer">Dealer</option>
                </select>
              </label>
              <div><label htmlFor="customer-edit-phone"  className="mb-1 block text-sm font-semibold">Phone</label>
                <input id="customer-edit-phone" maxLength={60} value={editDetails.phone}
                  onChange={(e) => setEditDetails((d) => ({ ...d, phone: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm" /></div>
              <div><label htmlFor="customer-edit-email" className="mb-1 block text-sm font-semibold">Email (optional)</label>
                {currentRole==='Super Admin'&&<p className="mb-1 text-xs text-slate-600">With invoice email setup, a new address receives a confirmation link. Leave blank to skip email.</p>}
                <input id="customer-edit-email" type="email" maxLength={254} value={editDetails.email}
                  onChange={(e) => setEditDetails((d) => ({ ...d, email: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm" /></div>
              <div className="sm:col-span-2"><label htmlFor="customer-edit-address" className="mb-1 block text-sm font-semibold">Shop address</label>
                <textarea id="customer-edit-address" maxLength={1000} rows={3} value={editDetails.address}
                  onChange={(e) => setEditDetails((d) => ({ ...d, address: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm" /></div>
            </fieldset>
            <div className="shrink-0 flex flex-wrap items-center gap-2 border-t border-slate-200 p-4">
              <p role="status" className="w-full text-xs text-slate-600">{editCustomerDirty?'Unsaved changes':'No unsaved changes'}</p>
              <button type="button" disabled={isEditingCustomer} onClick={()=>requestCustomerClose('edit')}
                className="flex-1 rounded-lg border border-slate-300 p-3 text-sm font-semibold">Cancel</button>
              <button type="submit" disabled={isEditingCustomer}
                className="flex-1 rounded-lg bg-[#182a45] p-3 text-sm font-bold text-white disabled:opacity-50">
                {isEditingCustomer ? 'Saving...' : 'Save customer'}
              </button>
            </div>
          </form>
          </EditorDialogFrame>
        </div>, document.body
      )}

      {paymentDiscard.request&&<ConfirmationDialog request={paymentDiscard.request} onDecision={paymentDiscard.settle}/>}
      {quick&&destinationEnabled&&collectionShopId&&collectionAuthToken&&<ChequeManagementPanel
        authToken={collectionAuthToken} shopId={collectionShopId} owner={paymentDraftOwner}
        customers={customers} transactions={transactions} onRefresh={onRefreshAfterRefund}
        quick={{...quick,onClose:result=>{
          setIntent(undefined);
          if(result==='cancel')return;
          if(paymentDraft){finishCustomerPaymentDraft();setPaymentDraft(null);}
          refreshCheques(n=>n+1);
          if(result==='saved')onCollectionFinished?.();
          if(result==='saved')notify.success('Cheque registered. The balance changes only after clearance.');
          else notify.warning('Check the saved cheque request in Accounting before collecting.');
        }}}/>}
      {!quick && paymentDraft && !pendingCollection && createPortal(
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 z-[120]">
          <EditorDialogFrame title="Record customer payment" subtitle={paymentDraft.name+' · Record money already received.'} section="Customer accounts" closeLabel="Close customer payment" busy={isPaymentSubmitting||addingAccount} onClose={()=>void closePaymentEditor()}>
            <form id="ars-customer-payment-editor" onSubmit={handleSubmitCreditPayment} className="min-h-0 flex flex-1 flex-col text-sm font-sans">
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-py-4 px-4 py-3">
              <fieldset disabled={isPaymentSubmitting} className="min-w-0 space-y-3">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 md:grid-cols-4">
                <div><p className="text-xs text-slate-600">Customer outstanding</p><strong className="block break-words text-lg text-slate-900">{formatMoney(Number(paymentDraft.creditBalance||0))}</strong></div>
                <div><p className="text-xs text-slate-600">Payment maximum</p><strong className="block break-words text-lg text-slate-900">{!hasUnallocatedCollections&&!selectedCollectionInvoice?'Select an invoice':formatMoney(Math.max(0,collectionMaximum))}</strong></div>
                <div><p className="text-xs text-slate-600">Est. customer balance</p><strong className="block break-words text-lg text-emerald-800">{validCollectionAmount?formatMoney(Number(paymentDraft.creditBalance||0)-collectionAmount):'—'}</strong></div>
                <div><p className="text-xs text-slate-600">Est. invoice balance</p><strong className="block break-words text-lg text-emerald-800">{validCollectionAmount&&!hasUnallocatedCollections&&selectedCollectionInvoice?formatMoney(selectedCollectionInvoice.balance-collectionAmount):'—'}</strong></div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="min-w-0">
                {hasUnallocatedCollections?<p role="status" className="mb-2 rounded bg-amber-50 p-2 text-amber-900">Historical payments are not allocated to invoices. Record against the customer account until reconciled.</p>:<>
                  <label htmlFor="collection-invoice" className="block font-semibold mb-1">Outstanding invoice *</label>
                  <select id="collection-invoice" required value={paymentInvoiceId} onChange={e=>{setPaymentInvoiceId(e.target.value);setPaymentAmount('');}} className="w-full rounded-lg border border-slate-300 p-2">
                    <option value="">Select an invoice</option>
                    {[...collectibleInvoices].sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(tx=><option key={tx.id} value={tx.id}>{tx.number} · {reportDay(tx.date)} · {formatMoney(tx.balance)}</option>)}
                  </select>
                </>}
                {!hasUnallocatedCollections&&!collectibleInvoices.length&&<p role="status" className="mb-2 rounded bg-amber-50 p-2 text-amber-900">No collectible invoice found. Reconcile the account before recording a payment.</p>}
              </div>
              <div className="min-w-0">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                <label htmlFor="collection-amount" className="font-semibold text-slate-700">Amount (Rs.) *</label>
                {collectionMaximum>0&&<button type="button" onClick={()=>setPaymentAmount(collectionMaximum.toFixed(2))} className="font-semibold text-blue-800 underline underline-offset-2">Pay maximum</button>}
                </div>
                <input id="collection-amount" type="number" min="0.01" max={collectionMaximum} step="0.01" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono" required />
                {paymentAmount!==''&&!validCollectionAmount&&<p role="alert" className="mt-2 text-rose-700">Enter a valid amount up to {formatMoney(Math.max(0,collectionMaximum))}, with at most two decimal places.</p>}
              </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
                <div>
                  <label htmlFor="collection-method" className="block text-slate-700 font-semibold mb-1">Method</label>
                  <select id="collection-method" required disabled={addingAccount} value={paymentMethod} onChange={(e) => {
                    if(e.target.value==='Cheque'){
                      if(canRegister&&!paymentLock.current&&!accountRequest.current&&!isPaymentSubmitting){
                        setIntent({scope:chequeScope,customerId:paymentDraft.id,invoiceId:paymentInvoiceId||undefined,
                          amount:paymentAmount||undefined,received:paymentDate,note:paymentNote});
                      }
                      return;
                    }
                    setPaymentMethod(e.target.value);setDestinationAccountId('');setNewAccountName('');setCreatedAccount('');}} className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500">
                    {!paymentMethod&&<option value="">Select a supported method</option>}<option>Cash</option>
                    {!representativeCollection&&<><option>Bank Transfer</option>{canRegister&&<option value="Cheque">Cheque · register pending</option>}</>}
                  </select>
                </div>
                <div>
                  <label htmlFor="collection-date" className="block text-slate-700 font-semibold mb-1">Date</label>
                  <input id="collection-date" type="date" required max={reportDay(new Date())} value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono" />
                </div>
              {representativeCollection&&<div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1"><p className="font-semibold">Your assigned cash account</p>{destinationLoading?<p role="status">Loading account…</p>:destinationError?<p role="alert" className="text-red-700">{destinationError}</p>:compatibleDestinations.length?<><p>{compatibleDestinations[0].name}</p><p>Recorded cash held: {formatMoney(representativeBalance??0)}</p><p className="text-xs text-slate-500">Cash will be posted automatically to your assigned account.</p></>:<p className="text-amber-800">Ask a Super Admin to link your account before collecting.</p>}</div>}
                {needsDestination&&<div className="min-w-0 sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label htmlFor="collection-destination" className="font-semibold text-slate-700">Received into *</label>
                    <button type="button" disabled={destinationLoading||addingAccount} onClick={()=>setAccountRevision(r=>r+1)}
                      className="text-xs font-semibold text-blue-800 underline underline-offset-2 disabled:opacity-50">Refresh accounts</button>
                  </div>
                  <select id="collection-destination" required disabled={destinationLoading||!!destinationError||missingDestination||addingAccount}
                    value={destinationAccountId} onChange={e=>{setDestinationAccountId(e.target.value);setCreatedAccount('');}}
                    className="w-full rounded-lg border border-slate-300 p-2 disabled:bg-slate-50">
                    <option value="">{destinationLoading?'Loading accounts…':destinationError?'Refresh required':missingDestination?
                      (paymentMethod==='Cash'?'No active cash account':'No active bank account'):'Select financial account'}</option>
                    {compatibleDestinations.map(a=><option key={a.id} value={a.id}>{a.name} · {a.kind}</option>)}
                  </select>
                  {createdAccount&&<p role="status" className="mt-1 text-xs text-emerald-800">Account created and selected. Payment still unsaved.</p>}
                </div>}
              </div>
              {needsDestination&&destinationError&&<p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{destinationError}</p>}
              {missingDestination&&<section aria-label="Set up receiving account" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-auto basis-48">
                    <label className="mb-1 block font-semibold text-slate-900" htmlFor="new-destination">New {destinationKind} account name</label>
                    <input id="new-destination" maxLength={120} value={newAccountName} disabled={addingAccount}
                      onChange={e=>setNewAccountName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}
                      placeholder={paymentMethod==='Cash'?'e.g. Main Cash':'e.g. Business Bank'}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2"/>
                  </div>
                  <button type="button" className="rounded-lg bg-[#182a45] px-4 py-2 font-semibold text-white disabled:opacity-50"
                    disabled={addingAccount||!newAccountName.trim()||accountNameTaken} onClick={()=>void addDestination()}>
                    {addingAccount?'Creating…':'Create & select'}
                  </button>
                </div>
                {accountNameTaken&&<p role="alert" className="mt-1 text-rose-800">That account name is already in use.</p>}
                <p className="mt-1 text-xs text-amber-950">Starts at Rs. 0.00. This creates an account only. Manage accounts in Accounting → Cash &amp; banking → Financial accounts.</p>
              </section>}
              <div>
                <label htmlFor="collection-note" className="block text-slate-700 font-semibold mb-1">Note</label>
                <input id="collection-note" value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500" placeholder="Receipt no, memo..." />
              </div>

              </fieldset>
              </div>
              <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
                <p role="status" className="mb-2 text-xs text-slate-600">{paymentDirty?'Unrecorded payment details':'No payment details entered'} · {pendingCollection?'Check the previous payment before saving.':!selectedCollectionInvoice&&!hasUnallocatedCollections?'Select an outstanding invoice.':!validCollectionAmount?'Enter a valid amount.':!collectionDestinationReady?'Check the receiving account.':!paymentDate||paymentDate>reportDay(new Date())?'Check the payment date.':'Confirm the amount and account before saving.'}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={isPaymentSubmitting||addingAccount} onClick={()=>void closePaymentEditor()} className="flex-1 rounded-lg bg-slate-100 px-3 py-2.5 text-sm font-semibold text-slate-700">Cancel</button>
                  <button type="submit" disabled={!!pendingCollection || isPaymentSubmitting || !collectionReady} className="flex-1 rounded-lg bg-[#182a45] px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-40">
                    {isPaymentSubmitting ? 'Saving...' : 'Save Payment'}
                  </button>
                  <button type="submit" data-receipt="print" disabled={!!pendingCollection || isPaymentSubmitting || !collectionReady} className="w-full rounded-lg bg-amber-400 px-3 py-2.5 text-sm font-bold text-slate-900 disabled:opacity-40 sm:w-auto sm:flex-1">Save &amp; Print Receipt</button>
                </div>
              </footer>
            </form>
          </EditorDialogFrame>
        </div>, document.body
      )}

      {/* TAB 2 CONTENT: EMPLOYEE ROSTER */}
      {activeTab === 'employees' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 auto-rows-min">
          {filteredEmployees.slice(0, visibleCount).map((emp) => {
            const isPresent = emp.attendanceStatus === 'Present';
            const isOnLeave = emp.attendanceStatus === 'On Leave';

            return (
              <div
                key={emp.id}
                id={`employee-card-${emp.id}`}
                className="bg-white p-3 rounded-xl border border-slate-150 shadow-2xs flex flex-col justify-between hover:shadow-xs transition"
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div className="min-w-0 pr-2">
                      <h4 className="font-sans font-bold text-slate-900 text-sm truncate">{emp.name}</h4>
                      <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest mt-0.5 truncate flex items-center gap-1.5">
                        <Briefcase className="w-3.5 h-3.5 text-slate-400" /> {staffRoleLabel(emp.role)}
                      </p>
                    </div>

                    <span
                      className={`px-2.5 py-0.5 text-[9px] font-mono font-bold uppercase rounded ${
                        isPresent
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-150'
                          : isOnLeave
                          ? 'bg-amber-50 text-amber-800 border border-amber-150'
                          : 'bg-rose-50 text-rose-800 border-rose-150'
                      }`}
                    >
                      {emp.attendanceStatus}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600 truncate">{emp.phone || 'No phone registered'}</p>
                </div>
                <button type="button" onClick={()=>setStaffFileId(emp.id)} className="mt-2 w-full rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700">Open staff profile</button>
              </div>
            );
          })}
          {filteredEmployees.length > visibleCount && (
            <button type="button" className="col-span-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              onClick={() => setVisibleCount(value => value + 12)}>
              Show 12 more staff members ({filteredEmployees.length - visibleCount} remaining)
            </button>
          )}
        </div>
      )}

      {activeTab==='employees'&&staffContact&&collectionShopId&&onUpdateStaffContact&&<React.Fragment key={JSON.stringify([collectionAuthToken,collectionShopId,paymentDraftOwner,staffContact.id])}><StaffContactEditor employee={staffContact} shopId={collectionShopId} onSave={onUpdateStaffContact} onClose={()=>setStaffContactId(null)}/></React.Fragment>}
      {activeTab==='employees'&&staffFile&&!staffContact&&createPortal(
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
          <EditorDialogFrame compact title={staffFile.name} subtitle={staffRoleLabel(staffFile.role)+' · Staff record'} section="Staff directory" closeLabel="Close representative profile" onClose={()=>setStaffFileId(null)}>
            <div aria-label="Sales representative profile" className="min-h-0 flex-1 grid grid-cols-1 gap-3 overflow-y-auto overscroll-contain p-4 text-sm sm:grid-cols-2">
              <div><p className="text-xs text-slate-500">Role</p><strong>{staffRoleLabel(staffFile.role)}</strong></div><div><p className="text-xs text-slate-500">Attendance status</p><strong>{staffFile.attendanceStatus}</strong></div>
              <div><p className="text-xs text-slate-500">Phone</p><p className="break-words">{staffFile.phone||'—'}</p></div><div><p className="text-xs text-slate-500">Email</p><p className="break-words">{staffFile.email||'—'}</p></div>
              {!hidesSalaries&&<div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Monthly base wage</p><strong>{formatSalary(staffFile.salary)}</strong></div>}<div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Performance score</p><strong>{staffFile.performanceScore}%</strong></div>
            </div>
            <footer className="shrink-0 border-t p-3 flex flex-wrap justify-end gap-2">{canEditStaff&&staffFile.shopId===collectionShopId&&<button type="button" onClick={()=>setStaffContactId(staffFile.id)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold">Edit contact details</button>}<button type="button" onClick={()=>setStaffFileId(null)} className="rounded-lg bg-[#182a45] px-4 py-2.5 text-sm font-semibold text-white">Back to staff directory</button></footer>
          </EditorDialogFrame>
        </div>,document.body)}
      {/* DIALOG 1: ADD CUSTOMER MODAL */}
      {isCustOpen && createPortal(
        <div id="customer-modal-backdrop" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[120]">
          <EditorDialogFrame compact title="Register wholesale customer shop" subtitle="Add contact information and opening loyalty points. Manage credit after registration." section="Customers" closeLabel="Close customer registration" busy={isCustSubmitting} onClose={()=>requestCustomerClose('add')}>
            <form id="ars-add-customer-editor" onSubmit={handleSubmitCustomer} className="min-h-0 flex flex-1 flex-col text-sm font-sans">
              <fieldset disabled={customerEditorBusy} className="min-h-0 flex-1 overflow-y-auto overscroll-contain grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="input-cust-name" className="block text-slate-700 font-semibold mb-1">Customer shop name *</label>
                <input
                  id="input-cust-name"
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="Registered shop name"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label htmlFor="input-cust-phone" className="block text-slate-700 font-semibold mb-1">Contact number</label>
                <input
                  id="input-cust-phone"
                  type="text"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  placeholder="e.g. 07X XXX XXXX"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                />
              </div>

              <div>
                <label htmlFor="input-cust-email" className="block text-slate-700 font-semibold mb-1">Email address (optional)</label>
                {currentRole==='Super Admin'&&<p className="mb-1 text-xs text-slate-600">With invoice email setup, a new address receives a confirmation link. Leave blank to skip email.</p>}
                <input
                  id="input-cust-email"
                  type="email"
                  value={custEmail}
                  onChange={(e) => setCustEmail(e.target.value)}
                  placeholder="shop@example.lk"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="input-cust-address" className="block text-slate-700 font-semibold mb-1">Billing address</label>
                <input
                  id="input-cust-address"
                  type="text"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  placeholder="Shop address, town, Sri Lanka"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="input-cust-balance" className="block text-slate-700 font-semibold mb-1">Opening loyalty points (optional)</label>
                <input
                  id="input-cust-balance"
                  type="number"
                  min="0"
                  value={custBalance}
                  aria-describedby="customer-loyalty-help"
                  onChange={(e) => setCustBalance(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                />
                <p id="customer-loyalty-help" className="mt-1 text-xs text-slate-600">Loyalty points are not a credit limit or an opening amount owed. Manage credit separately after registration.</p>
              </div>

              </fieldset>
              <div className="shrink-0 border-t border-slate-200 bg-white p-4 flex flex-wrap items-center gap-3">
                <p role="status" className="w-full text-xs text-slate-600">{customerCopy.status||(addCustomerDirty?'Unsaved changes':'No unsaved changes')}</p>
                <button
                  type="button"
                  disabled={isCustSubmitting}
                  onClick={()=>requestCustomerClose('add')}
                  className="flex-1 py-2.5 text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                >
                  Cancel
                </button>
                <button
                  id="btn-cust-onboard-submit"
                  type="submit"
                  disabled={isCustSubmitting}
                  className="flex-1 py-2.5 text-sm font-bold text-white bg-[#182a45] hover:bg-slate-700 rounded-lg shadow-3xs"
                >
                  {isCustSubmitting ? 'Registering customer...' : 'Register customer'}
                </button>
              </div>
            </form>
          </EditorDialogFrame>
        </div>, document.body
      )}

      {/* DIALOG 2: ONBOARD STAFF MODAL */}
      {employeeExit&&isEmpOpen&&canOnboard&&<UnsavedEditorDialog title="Save staff changes?" onDecision={settleEmployeeExit}/>}
      {isEmpOpen && canOnboard && createPortal(
        <div id="employee-modal-backdrop" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[120]">
          <EditorDialogFrame compact title="Register staff member" subtitle="Add a staff record and assign its existing operational role." section="Staff" closeLabel="Close staff registration" busy={isEmpSubmitting} onClose={requestEmployeeClose}>
            <form id="ars-staff-editor" onSubmit={handleSubmitEmployee} className="min-h-0 flex flex-1 flex-col text-sm font-sans">
              <fieldset disabled={employeeBusy} className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-3 p-4">
              <div>
                <label htmlFor="input-emp-name" className="block text-slate-700 font-semibold mb-1">Staff Member Name *</label>
                <input
                  id="input-emp-name"
                  type="text"
                  required
                  value={empName}
                  onChange={(e) => setEmpName(e.target.value)}
                  placeholder="Representative full name"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label htmlFor="input-emp-role" className="block text-slate-700 font-semibold mb-1">Operational role</label>
                <select
                  id="input-emp-role"
                  value={empRole}
                  onChange={(e) => setEmpRole(e.target.value as Role)}
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 text-xs"
                >
                  <option value="Super Admin">Super Admin</option>
                  <option value="Store Manager">Store Manager</option>
                  <option value="Cashier">Sales Representative</option>
                  <option value="Inventory Staff">Inventory Staff</option>
                </select>
                <p className="mt-1 text-xs text-slate-600">This is a staff record, not a login account. Login access is managed separately.</p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="input-emp-phone" className="block text-slate-700 font-semibold mb-1">Phone Contact</label>
                  <input
                    id="input-emp-phone"
                    type="text"
                    value={empPhone}
                    onChange={(e) => setEmpPhone(e.target.value)}
                    placeholder="e.g. 07X XXX XXXX"
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="input-emp-email" className="block text-slate-700 font-semibold mb-1">Email address</label>
                  <input
                    id="input-emp-email"
                    type="email"
                    value={empEmail}
                    onChange={(e) => setEmpEmail(e.target.value)}
                    placeholder="representative@example.lk"
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-400 font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="input-emp-salary" className="block text-slate-700 font-semibold mb-1">Base Monthly Salary (Rs.)</label>
                <input
                  id="input-emp-salary"
                  type="number"
                  min="500"
                  value={empSalary}
                  onChange={(e) => setEmpSalary(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                />
              </div>

              <div>
                <label htmlFor="input-emp-attendance" className="block text-slate-700 font-semibold mb-1">Initial Shift Status</label>
                <select
                  id="input-emp-attendance"
                  value={empAttendance}
                  onChange={(e) => setEmpAttendance(e.target.value as typeof empAttendance)}
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none text-xs"
                >
                  <option value="Present">Present (On Duty)</option>
                  <option value="Absent">Absent (Off duty)</option>
                  <option value="On Leave">On Approved Leave</option>
                </select>
              </div>

              </fieldset>
              <div className="shrink-0 border-t border-slate-200 bg-white p-4 flex flex-wrap gap-3">
                <p role="status" className="w-full text-xs text-slate-600">{staffCopy.status||(employeeDirty?'Unsaved changes':'No unsaved changes')}</p>
                <button
                  type="button"
                  disabled={isEmpSubmitting}
                  onClick={requestEmployeeClose}
                  className="flex-1 py-2.5 text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                >
                  Cancel
                </button>
                <button
                  id="btn-emp-onboard-submit"
                  type="submit"
                  disabled={isEmpSubmitting}
                  className="flex-1 py-2.5 text-sm font-bold text-white bg-[#182a45] hover:bg-slate-700 rounded-lg shadow-3xs"
                >
                  {isEmpSubmitting ? 'Onboarding staff...' : 'Register staff member'}
                </button>
              </div>
            </form>
          </EditorDialogFrame>
        </div>, document.body
      )}
    </div>
  );
}
