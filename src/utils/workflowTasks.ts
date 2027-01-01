// Search and contextual links use the same destinations. The parent must also
// check the current user's allowed tabs at the moment a link is followed.
export const tasks={
  receive:['customers','Receive payment','collect customer cash'],
  balances:['customer-outstandings','Customer Outstandings','debt statement unpaid balance'],
  history:['outstandings','Payment history','collection receipts'],
  incoming:['outstandings','Customer cheques','incoming pending clearance bounced'],
  outgoing:['outstandings','Supplier cheques','outgoing issue cheques'],
  suppliers:['outstandings','Supplier bills','payables unpaid purchase invoices'],
  handover:['accounting','Cash handovers','pending representative handover'],
  accounts:['accounting','Financial accounts','bank cash account balances'],
  profit:['accounting','Profit report','costs profit by billing price'],
  reconcile:['accounting','Reconciliation','bank reconciliation'],
  valuation:['accounting','Inventory valuation','stock value'],
  eligibility:['payroll','Employee eligibility','payroll staff eligibility'],
  payments:['payroll','Salary payments','pay employee wages'],
  monthly:['payroll','Monthly payroll','prepare salaries'],
  statutory:['payroll','EPF / ETF settlements','statutory payments'],
  reports:['payroll','Payroll reports','salary reports'],
  shipment:['shipments','Import shipment register','freight shipping container'],
  receipt:['warehouse-receiving','Warehouse receiving','receive shipment'],
  deliveries:['purchases','Orders awaiting delivery','pending deliveries late orders'],
  quote:['quotations','Quotations','quote estimate'],
  purchase:['purchases','Purchase orders','supplier orders'],
  stock:['inventory','Stock Management','count stock damage adjust'],
  returns:['register','Sales returns','return invoice items'],
} as const;
export type Task=keyof typeof tasks;
export type ShipmentEstimate={currency:string;exchangeRateLkr:string;freightLkr:string;customsLkr:string;clearanceLkr:string;notes:string};
export type TaskDetails={reference?:string;period?:{from:string;to:string;customerId:string};estimate?:ShipmentEstimate;pendingOnly?:boolean;overdue?:boolean;reviewOnly?:boolean};
export type TaskRequest={task:Task;orderId?:string}&TaskDetails;
export function allowedTask(task:string,allowed:readonly string[]):task is Task{
  return Object.hasOwn(tasks,task)&&allowed.includes(tasks[task as Task][0]);
}

export const awaitingDelivery=(order:{status:string})=>order.status==='Ordered'||order.status==='Partially Received';
