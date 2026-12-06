export type BillingLayout='wholesale'|'grid'|'quick';
export function billingLayoutPreference(value:unknown):BillingLayout{
 return value==='grid'||value==='quick'||value==='wholesale'?value:'wholesale';
}
export function billingShortcut(event:Pick<KeyboardEvent,'key'|'ctrlKey'|'altKey'|'metaKey'|'shiftKey'|'repeat'|'isComposing'>){
 if(event.repeat||event.isComposing||event.altKey||event.metaKey||event.shiftKey)return null;
 if(event.ctrlKey)return event.key.toLowerCase()==='n'?'new':null;
 switch(event.key){case 'F2':return 'search';case 'F3':return 'customer';case 'F4':return 'representative';case 'F8':return 'review';default:return null;}
}
