import type {Role} from '../types';

type FinanceAccess='all'|'manager'|'admin'|'manager-owner'|'admin-owner';
type FinanceItem={id:string;label:string;access:FinanceAccess};
type FinanceGroup={id:string;label:string;description:string;items:FinanceItem[]};

const groups:FinanceGroup[]=[
 {id:'overview',label:'Overview',description:'Business summary',items:[{id:'overview',label:'Overview',access:'all'}]},
 {id:'money',label:'Cash & banking',description:'Accounts, cheques and reconciliation',items:[
  {id:'accounts',label:'Financial accounts',access:'manager'},
  {id:'cheques',label:'Customer cheques',access:'manager'},
  {id:'suppliercheques',label:'Supplier cheques',access:'manager'},
  {id:'reconcile',label:'Reconciliation',access:'manager'}]},
 {id:'credit',label:'Credit accounts',description:'Customer and supplier balances',items:[
  {id:'receivables',label:'What customers owe',access:'manager'},
  {id:'payables',label:'What we owe suppliers',access:'manager'}]},
 {id:'team',label:'Sales team',description:'Representative access and cash',items:[
  {id:'logins',label:'Representative logins',access:'admin'},
  {id:'handover',label:'Cash handovers',access:'manager-owner'},
  {id:'repaccounts',label:'Representative accounts',access:'manager'}]},
 {id:'ledger',label:'General ledger',description:'Account setup and postings',items:[
  {id:'coa',label:'Chart of accounts',access:'manager'},
  {id:'opening',label:'Opening balances',access:'manager'},
  {id:'ledger',label:'Ledger reports',access:'manager'},
  {id:'mapping',label:'Ledger mapping',access:'manager'},
  {id:'register',label:'Position register',access:'manager'}]},
 {id:'costs',label:'Inventory & costs',description:'Valuation and cost review',items:[
  {id:'valuation',label:'Inventory valuation',access:'manager'},
  {id:'importexpense',label:'Import expenses',access:'manager'},
  {id:'historical',label:'Historical costs',access:'admin-owner'}]},
 {id:'reports',label:'Financial reports',description:'Profit, cash flow and statements',items:[
  {id:'position',label:'Financial position',access:'manager'},
  {id:'profit',label:'Profit',access:'manager'},
  {id:'cashflow',label:'Cash flow',access:'manager'},
  {id:'statements',label:'Financial statements',access:'manager'}]},
];

export function financeNavigation(role:Role,hasOwner:boolean){
 const admin=role==='Super Admin',manager=admin||role==='Store Manager';
 const allowed=(access:FinanceAccess)=>access==='all'||(access==='manager'&&manager)||(access==='admin'&&admin)||(access==='manager-owner'&&manager&&hasOwner)||(access==='admin-owner'&&admin&&hasOwner);
 return groups.map(group=>({...group,items:group.items.filter(item=>allowed(item.access))})).filter(group=>group.items.length>0);
}
export function activeFinanceNavigation(role:Role,hasOwner:boolean,requested:string){
 const available=financeNavigation(role,hasOwner);
 const group=available.find(g=>g.items.some(item=>item.id===requested))||available[0];
 const item=group.items.find(item=>item.id===requested)||group.items[0];
 return {available,group,item};
}
