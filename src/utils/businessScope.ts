import type {StoreSettings} from '../types';

type Scope={role:string;scopedShopId?:string;fixedShopId?:string;allowedShopIds?:string[]};
export function canManageInstallation(user?:Scope|null){
 return user?.role==='Super Admin'&&!user.scopedShopId&&!user.fixedShopId&&!user.allowedShopIds?.length;
}

// Whole-installation exports include every branch. Never infer authority from a shop header.
export function canAccessBackup(user:Scope|undefined,address:string|undefined){
 return canManageInstallation(user)&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address||'');
}

export function visibleSettings(settings:StoreSettings,activeShopId:string,user:Scope){
 const profiles=(settings.shopProfiles||[]).filter(shop=>
   (!user.scopedShopId||shop.id===user.scopedShopId)&&
   (!user.fixedShopId||shop.id===user.fixedShopId)&&
   (!user.allowedShopIds?.length||user.allowedShopIds.includes(shop.id)));
 const active=profiles.find(p=>p.id===activeShopId);
 if(!active)throw Error('Assigned shop unavailable.');
 if(canManageInstallation(user))return {...settings,activeShopId};
 // Use the selected profile, not the database default branch's contact details.
 return {...settings,activeShopId,shopProfiles:profiles,storeName:active.name,
   logoUrl:active.logoUrl||'',address:active.address||'',phone:active.phone||'',
   taxRate:active.taxRate??0,invoicePrefix:active.invoicePrefix||''};
}
