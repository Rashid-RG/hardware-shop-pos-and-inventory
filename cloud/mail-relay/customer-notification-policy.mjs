// One fail-closed policy for both hosted customer notification routes.
const flags=Object.freeze({
 'customer-invoice':null,
 'customer-payment-receipt':null,
 'customer-registration':'MAIL_CUSTOMER_REGISTRATION_ENABLED',
 'customer-quotation':'MAIL_CUSTOMER_QUOTATION_ENABLED',
 'customer-cheque-status':'MAIL_CUSTOMER_CHEQUE_ENABLED',
 'customer-upcoming-reminder':'MAIL_CUSTOMER_REMINDER_ENABLED',
 'customer-due-reminder':'MAIL_CUSTOMER_REMINDER_ENABLED',
 'customer-overdue-reminder':'MAIL_CUSTOMER_REMINDER_ENABLED',
 'customer-monthly-statement':'MAIL_CUSTOMER_STATEMENT_ENABLED',
 'customer-settled-account':'MAIL_CUSTOMER_SETTLEMENT_ENABLED',
 'customer-invoice-cancellation':'MAIL_CUSTOMER_RETURN_ENABLED',
 'customer-partial-return':'MAIL_CUSTOMER_RETURN_ENABLED',
 'customer-fifo-receipt':'MAIL_CUSTOMER_FIFO_ENABLED',
 'customer-refund-payment':'MAIL_CUSTOMER_REFUND_ENABLED'
});
export function isCustomerNotificationKind(kind){
 return typeof kind==='string'&&Object.hasOwn(flags,kind);
}
export function customerNotificationRoute(path){
 if(typeof path!=='string')return null;
 const match=/^\/v1\/customer-notifications\/([a-z-]+)(\/status)?$/.exec(path);
 if(!match||!isCustomerNotificationKind(match[1]))return null;
 return {kind:match[1],operation:match[2]?'inspect':'submit'};
}
export function customerNotificationEnabled(env,kind){
 if(!isCustomerNotificationKind(kind)||env?.MAIL_RELAY_MODE!=='staging'||env.MAIL_CUSTOMER_FINANCIAL_ENABLED!=='true')return false;
 const flag=flags[kind];
 return flag===null||env[flag]==='true';
}
export function customerNotificationBodyLimit(route){
 if(!route||!isCustomerNotificationKind(route.kind))return 0;
 if(route.operation==='inspect')return 4096;
 if(route.operation!=='submit')return 0;
 return ['customer-invoice','customer-quotation','customer-monthly-statement'].includes(route.kind)?7*1024*1024:128*1024;
}
