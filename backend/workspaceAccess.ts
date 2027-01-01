import type { DBState } from './normalizedState';
import type { Role } from '../src/types';

// Input is already scoped to a single shop. Build fresh projections so switching
// roles never changes the data used by the pricing and journal services.
export function workspaceRecords(role: Role, data: Omit<DBState,'users'>) {
  if (role==='Super Admin'||role==='Store Manager') return data;
  const sales=role==='Cashier', stock=role==='Inventory Staff';
  return {
    settings:data.settings, manualExpenses:[],activityLogs:[],supplierPayments:[],
    employees:sales?data.employees.map(({id,shopId,name,role})=>({id,shopId,name,role})):[],
    products:stock?data.products:sales?data.products.map(({costPrice,internalCode,variants,...product})=>({
      ...product,variants:variants?.map(({costPrice,...variant})=>variant)
    })):[],
    suppliers:stock?data.suppliers:[],purchaseOrders:stock?data.purchaseOrders:[],stockLogs:stock?data.stockLogs:[],
    customers:sales?data.customers:[],quotations:sales?data.quotations:[],
    transactions:sales?data.transactions.map(({items,...sale})=>({
      ...sale,items:items.map(({costPrice,...item})=>item)
    })):[],
    cashShifts:sales?data.cashShifts:[],invoicePrintLogs:sales?data.invoicePrintLogs:[],
    customerCreditPayments:sales?data.customerCreditPayments:[]
  };
}
