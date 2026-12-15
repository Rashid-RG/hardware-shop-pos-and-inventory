// TEST-only offline entitlement. The caller supplies an independently trusted
// Ed25519 public key, never a key from a customer file or a database record.
// No license state is consulted by billing, read access or disaster recovery.
import {verify,createHash} from 'node:crypto';

export function issuerFingerprint(key){
 if(key?.type!=='public'||key.asymmetricKeyType!=='ed25519')throw Error('Invalid TEST issuer.');
 return createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
}

export function licenseRequest(businessId){
 if(typeof businessId!=='string'||!/^rsn_biz_[0-9a-f]{32}$/.test(businessId))throw Error('Invalid business identity.');
 return Object.freeze({schema:1,product:'RS Nextward ERP',channel:'TEST',businessId});
}

export function licensePayload(grant){
 if(!grant||typeof grant!=='object'||Array.isArray(grant)||
   Object.keys(grant).sort().join(',')!=='businessId,channel,expiresAt,issuedAt,product,schema,serial'||
   typeof grant.serial!=='string'||!/^[0-9a-f]{32}$/.test(grant.serial))throw Error('Invalid license format.');
 const request=licenseRequest(grant.businessId);
 for(const key of Object.keys(request))if(grant[key]!==request[key])throw Error('Wrong license product or channel.');
 const {issuedAt,expiresAt,serial}=grant;
 if(!Number.isSafeInteger(issuedAt)||issuedAt<1||!Number.isSafeInteger(expiresAt)||expiresAt<=issuedAt)
   throw Error('Invalid license period.');
 return Buffer.from(JSON.stringify({...request,serial,issuedAt,expiresAt}));
}

export function verifyBusinessLicense(record,businessId,issuer,now=Date.now()){
 const {grant,signature}=record||{};
 const bytes=licensePayload(grant);
 if(!issuer||issuer.type!=='public'||issuer.asymmetricKeyType!=='ed25519'||
    typeof signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(signature)||
    Buffer.from(signature,'base64url').toString('base64url')!==signature||
    !verify(null,bytes,issuer,Buffer.from(signature,'base64url')))throw Error('License signature not verified.');
 if(grant.businessId!==businessId)throw Error('License belongs to another business.');
 if(!Number.isSafeInteger(now)||now<grant.issuedAt||now>=grant.expiresAt)throw Error('License is not current.');
 return Object.freeze({businessId,serial:grant.serial,expiresAt:grant.expiresAt});
}
