import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard, ShoppingCart, Package, Truck, Users2,
  Settings2, LogOut, ShieldCheck, FileBarChart2, FileText,
  Timer, Calculator, X, ChevronDown, Store, ArrowUpRight, Layers3,
  UserRoundCog, Ship, Building2, Landmark, ClipboardCheck, DatabaseBackup, RefreshCw, Search,
} from 'lucide-react';
import { Role } from '../types';
import {BusinessBrand} from './BusinessBrand';

type Tab = 'dashboard' | 'pos' | 'products' | 'inventory' | 'purchases' | 'imports' | 'shipments' | 'warehouse-receiving' | 'partners' | 'customers' | 'staff' | 'payroll' | 'reports' | 'quotations' | 'shifts' | 'accounting' | 'company-profile' | 'backup-recovery' | 'software-update' | 'db-admin' | 'calculators' | 'my-collections' | 'register' | 'outstandings' | 'customer-outstandings';
interface SidebarProps {
  canBackup?:boolean;
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  currentRole: Role;
  currentUser: string;
  activeShopId: string;
  shopProfiles: Array<{ id: string; name: string; logoUrl?: string }>;
  isShopLocked?: boolean;
  onOpenProfile: () => void;
  onSwitchShop: (shopId: string) => void;
  onLogout: () => void;
  onClose?: () => void;
}
type NavItem = {
  id: Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Role[];
};
type NavGroup = { id: string; title: string; items: NavItem[] };
const ALL_ROLES: Role[] = ['Super Admin', 'Store Manager', 'Cashier', 'Inventory Staff'];
const SALES_ROLES: Role[] = ['Super Admin', 'Store Manager', 'Cashier'];
const STOCK_ROLES: Role[] = ['Super Admin', 'Store Manager', 'Inventory Staff'];
const MANAGERS: Role[] = ['Super Admin', 'Store Manager'];

const pinnedItems: NavItem[] = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard, roles: ALL_ROLES },
  { id: 'pos', label: 'Billing & Invoices', icon: ShoppingCart, roles: SALES_ROLES },
  { id: 'customer-outstandings', label: 'Customer Outstandings', icon: Users2, roles: MANAGERS },
  { id: 'outstandings', label: 'Bills & Payments', icon: Landmark, roles: MANAGERS },
  { id: 'reports', label: 'Reports', icon: FileBarChart2, roles: SALES_ROLES },
];
const groups: NavGroup[] = [
  { id: 'sales', title: 'Billing & Invoices', items: [
  { id: 'quotations', label: 'Quotations', icon: FileText, roles: SALES_ROLES },
  { id: 'shifts', label: 'Cash Shifts', icon: Timer, roles: SALES_ROLES },
  ] },
  { id: 'inventory', title: 'Stock & Purchases', items: [
  { id: 'products', label: 'Products', icon: Package, roles: STOCK_ROLES },
  { id: 'inventory', label: 'Stock Management', icon: Layers3, roles: STOCK_ROLES },
  { id: 'purchases', label: 'Suppliers & Purchasing', icon: Truck, roles: STOCK_ROLES },
  { id: 'imports', label: 'Import Landed Costs', icon: Ship, roles: MANAGERS },
  { id: 'shipments', label: 'Import Shipments', icon: Ship, roles: MANAGERS },
  { id: 'warehouse-receiving', label: 'Warehouse Receiving', icon: ClipboardCheck, roles: STOCK_ROLES },
  ] },
  { id: 'people', title: 'Customers & Staff', items: [
  { id: 'customers', label: 'Customers', icon: Users2, roles: SALES_ROLES },
  { id: 'staff', label: 'Staff', icon: UserRoundCog, roles: MANAGERS },
  { id: 'payroll', label: 'Payroll', icon: Landmark, roles: ['Super Admin'] },
  ] },
  { id: 'bills', title: 'Bills & Payments', items: [
  { id: 'my-collections', label: 'My Collections', icon: Landmark, roles: ['Cashier'] },
  { id: 'accounting', label: 'Accounting', icon: Settings2, roles: MANAGERS },
  ] },
  { id: 'tools', title: 'All tools', items: [
  { id: 'register', label: 'Manual Entry Center', icon: ClipboardCheck, roles: MANAGERS },
  { id: 'calculators', label: 'Calculators', icon: Calculator, roles: ALL_ROLES },
  { id: 'partners', label: 'Partner Capital', icon: Landmark, roles: ['Super Admin'] },
  { id: 'company-profile', label: 'Company Profile', icon: Building2, roles: MANAGERS },
  { id: 'backup-recovery', label: 'Backup & Recovery', icon: DatabaseBackup, roles: ['Super Admin'] },
  { id: 'software-update', label: 'Software Update', icon: RefreshCw, roles: ['Super Admin'] },
  { id: 'db-admin', label: 'System Administration', icon: ShieldCheck, roles: ['Super Admin'] },
  ] },
];
const groupIcons={sales:ShoppingCart,inventory:Package,people:Users2,bills:Landmark,tools:Layers3};
const menu=['dashboard','sales','customer-outstandings','inventory','people','bills','reports','tools'];
const primary:Record<string,Tab>={sales:'pos',bills:'outstandings'};

const getGroupForTab = (tab: Tab): string | null =>
  groups.find((group) => group.items.some((item) => item.id === tab))?.id || null;

export default function Sidebar({
  activeTab, setActiveTab, currentRole, currentUser, activeShopId, shopProfiles,
  canBackup=false, isShopLocked = false, onOpenProfile, onSwitchShop, onLogout, onClose,
}: SidebarProps) {
  const currentShop = shopProfiles.find((shop) => shop.id === activeShopId);
  const initials = currentUser.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'AR';
  const [expandedGroups, setExpandedGroups] = useState<string[]>(() => {
    const group = getGroupForTab(activeTab);
    return group ? [group] : [];
  });
  useEffect(() => {
    const group = getGroupForTab(activeTab);
    setExpandedGroups(group?[group]:[]);
  }, [activeTab]);

  const [moduleSearch,setModuleSearch]=useState('');
  useEffect(()=>setModuleSearch(''),[currentRole,activeShopId]);
  const query=moduleSearch.trim().toLowerCase();
  const availableItems=[...pinnedItems,...groups.flatMap(group=>group.items)].filter(item=>item.roles.includes(currentRole)).filter(item=>item.id!=='backup-recovery'||canBackup);
  const searchNames:Partial<Record<Tab,string>>={
    'customer-outstandings':'customer balances customer outstandings amounts owed receive payment customer statements',
    dashboard:'dashboard daily work',
    outstandings:'outstandings outstanding balances unpaid bills supplier payments collections cheques overdue',
  };
  const matchingItems=availableItems.filter(item=>item.label.toLowerCase().includes(query)||searchNames[item.id]?.includes(query)||groups.some(group=>group.items.some(member=>member.id===item.id)&&group.title.toLowerCase().includes(query)));
  const navigate = (tab: Tab) => { if(!availableItems.some(item=>item.id===tab))return;setModuleSearch('');setActiveTab(tab);onClose?.(); };
  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const selected = activeTab === item.id;
    return (
      <button key={item.id} id={`nav-btn-${item.id}`} type="button" aria-current={selected ? 'page' : undefined}
        onClick={() => navigate(item.id)}
        className={`group flex min-w-0 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${selected ? 'bg-amber-400 text-slate-950 shadow-sm' : 'text-slate-300 hover:bg-white/[0.085] hover:text-white'}`}>
        <Icon className={`h-[17px] w-[17px] shrink-0 ${selected ? 'text-slate-900' : 'text-slate-400 group-hover:text-amber-300'}`} />
        <span className="min-w-0 flex-1 break-words">{item.label}</span>
        {selected && <span className="h-1.5 w-1.5 rounded-full bg-slate-900" />}
      </button>
    );
  };

  return (
    <aside onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&window.matchMedia('(max-width: 767px)').matches)onClose?.();}} id="sidebar-container" aria-label="Main navigation" className="flex h-full min-h-0 w-[238px] shrink-0 flex-col border-r border-white/10 bg-[#101d32] text-white shadow-xl shadow-slate-950/10">
      <div className="shrink-0 border-b border-white/10 px-3 py-2">
        <div className="flex items-center justify-between gap-1">
          <BusinessBrand shop={currentShop} />
          {onClose && (
            <button type="button" aria-label="Close navigation" onClick={onClose} className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 md:hidden">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 px-2 pt-2 md:hidden"><div className="flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-2 py-1.5"><Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true"/><input id="ars-module-search" type="search" aria-label="Find a module" placeholder="Find a module..." value={moduleSearch} onChange={e=>setModuleSearch(e.target.value)} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;
          if(e.key==='Escape'&&moduleSearch){e.stopPropagation();setModuleSearch('');}
          if(e.key==='Enter'&&query&&matchingItems.length===1){e.preventDefault();navigate(matchingItems[0].id);}}} className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-slate-400 outline-none focus-visible:ring-1 focus-visible:ring-amber-300"/>{moduleSearch&&<button type="button" aria-label="Clear module search" onClick={()=>setModuleSearch('')} className="rounded p-1 hover:bg-white/10"><X className="h-3.5 w-3.5"/></button>}</div></div>
      <nav aria-label="Modules" className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin] [scrollbar-color:#536078_transparent]">
        {query?<div className="space-y-1"><p role="status" className="px-2 py-1 text-xs text-slate-400">{matchingItems.length} matching modules</p>{matchingItems.map(renderItem)}{!matchingItems.length&&<p className="px-2 py-3 text-xs text-slate-300">No accessible modules match your search.</p>}</div>:<>
        <div className="ars-menu">
          {menu.map(id=>{
            const group=groups.find(g=>g.id===id);
            const direct=availableItems.find(item=>item.id===(group?primary[id]:id));
            if(!group)return direct?renderItem(direct):null;
            const items=group.items.filter(item=>availableItems.includes(item));
            if(!items.length)return direct?renderItem(direct):null;
            if(!direct&&items.length===1)return renderItem(items[0]);
            const expanded=expandedGroups.includes(group.id);
            const hasActive=items.some(item=>item.id===activeTab);
            const Icon=groupIcons[id as keyof typeof groupIcons];
            return <section key={id} aria-label={group.title}>
              <div className="flex gap-1">
                {direct&&renderItem(direct)}
                <button type="button" className={'ars-group '+(hasActive?'is-current':'')} aria-expanded={expanded}
                  aria-label={direct?group.title+' options':group.title} aria-controls={expanded?'ars-nav-group-'+id:undefined}
                  onClick={()=>setExpandedGroups(expanded?[]:[id])}>
                  {!direct&&<><Icon className="size-[17px] shrink-0"/><span>{group.title}</span></>}
                  <ChevronDown className={'size-4 shrink-0 '+(expanded?'rotate-180':'')}/>
                </button>
              </div>
              {expanded&&<div id={'ars-nav-group-'+id} className="ars-submenu">{items.map(renderItem)}</div>}
            </section>;
          })}
        </div>
        </>}
      </nav>

      <div className="shrink-0 border-t border-white/10 bg-[#0c1729] px-2.5 py-2">
        <div className="relative mb-2 flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-2.5">
          <Store className="h-4 w-4 shrink-0 text-amber-300" />
          <select id="ars-shop-switcher" aria-label="Shop / Branch" value={activeShopId} onChange={(e) => onSwitchShop(e.target.value)} disabled={isShopLocked}
            className="min-w-0 flex-1 appearance-none bg-transparent py-1.5 pr-5 text-xs font-semibold text-white outline-none disabled:opacity-70">
            {(shopProfiles || []).map((shop) => <option className="text-slate-900" key={shop.id} value={shop.id}>{shop.name}</option>)}
          </select>
          {isShopLocked ? <ShieldCheck className="pointer-events-none absolute right-2 h-4 w-4 text-slate-400" /> : <ChevronDown className="pointer-events-none absolute right-2 h-4 w-4 text-slate-400" />}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onOpenProfile} title="Edit profile" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1.5 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-400">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-700 text-xs font-bold">{initials}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold">{currentUser}</span>
              <span className="block truncate text-[10px] text-slate-400">{currentRole==='Cashier'?'Sales Representative':currentRole}</span>
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>
          <button type="button" onClick={onLogout} title="Sign out" aria-label="Sign out" className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-400">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-center text-[10px] text-slate-500">Powered by RS Nextward</p>
      </div>
    </aside>
  );
}
