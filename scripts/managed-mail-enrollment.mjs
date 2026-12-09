// A trusted operator issues the invitation; the local registration screen
// cannot create or choose an owner or a service URL. Never persist the invite.
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const identity=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&v===v.toLowerCase()&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v);
const exact=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
export function parseManagedInvitation(value,{bootstrapId,expectedEmail}){
 if(typeof value!=='string'||value.length>2048||!uuid(bootstrapId)||!email(expectedEmail))throw Error('Invalid approved invitation.');
 let r;try{r=JSON.parse(value);}catch{throw Error('Invalid approved invitation.');}
 const fields=['invite','ownerId','email','installationId','expiresAt'];
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==fields.length||!fields.every(k=>Object.hasOwn(r,k))||!identity(r.ownerId)||r.installationId!==bootstrapId||r.email!==expectedEmail||typeof r.invite!=='string'||!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(r.invite)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=0)throw Error('Invitation does not match the approved installation and registered email.');
 // The server enforces expiration. A consumed invitation can still
 // reconcile a retained authorized credential after the response was lost.
 return Object.freeze({...r});
}
export async function enrollManagedInstallation({origin,bootstrapId,owner,database,consent,invitation,store,client,stillCurrent}){
 if(consent!==true||owner?.role!=='Super Admin'||typeof owner.userId!=='string'||!owner.userId||owner.userId.length>512||typeof owner.userCreatedAt!=='string'||!Number.isFinite(Date.parse(owner.userCreatedAt))||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||database?.database!=='hardware_pos_ars'||typeof database.system_identifier!=='string'||!/^\d{1,30}$/.test(database.system_identifier)||typeof database.database_oid!=='string'||!/^\d{1,20}$/.test(database.database_oid)||typeof stillCurrent!=='function')throw Error('Protected enrollment consent and identity required.');
 const invite=parseManagedInvitation(invitation,{bootstrapId,expectedEmail:owner.email});
 const check=async()=>{if(!await stillCurrent())throw Error('Local enrollment authorization changed.');};
 await check();
 const name='mailstage-'+bootstrapId;
 const stage={schema:1,kind:'mailstage',id:bootstrapId,origin,ownerId:invite.ownerId,installationId:bootstrapId,email:owner.email,userId:owner.userId,userCreatedAt:new Date(owner.userCreatedAt).toISOString(),database:database.database,systemIdentifier:database.system_identifier,databaseOid:database.database_oid};
 // Persist the local database and account identity before any redemption.
 // Native storage permits only exact replay; conflicts require review.
 await store.write(name,stage);
 if(!exact(stage,await store.read(name)))throw Error('Protected enrollment identity differs.');
 await check();
 const result=await client.redeemInvitation({...invite,expectedEmail:owner.email});
 await check();
 return result?.state==='retained'&&result.recordId===bootstrapId?{state:'enrolled-staging'}:{state:'held-for-review'};
}
