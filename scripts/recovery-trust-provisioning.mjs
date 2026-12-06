import {createPublicKey,createHash} from 'node:crypto';
// Only canonical SPKI public PEM, never private material or a supplied trust pin.
export function describeRecoveryPublicKey(pem){
 if(typeof pem!=='string'||pem.length>8192||!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(pem))throw Error('A standalone SPKI public PEM is required.');
 const key=createPublicKey(pem);
 if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||key.asymmetricKeyDetails.modulusLength>6144)throw Error('Recovery RSA public key must be 3072 to 6144 bits.');
 return Object.freeze({pem:key.export({type:'spki',format:'pem'}),fingerprint:createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')});
}
export function makeRecoveryTrustModule(publicPem,publisherPem,confirmedFingerprint){
 const recovery=describeRecoveryPublicKey(publicPem);
 // Publisher keys can use a different algorithm or size; compare SPKI.
 if(typeof publisherPem!=='string'||!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(publisherPem))throw Error('Publisher public key required.');
 const publisher=createHash('sha256').update(createPublicKey(publisherPem).export({type:'spki',format:'der'})).digest('hex');
 if(recovery.fingerprint===publisher)throw Error('Recovery key must be independent of release signing.');
 if(recovery.fingerprint!==confirmedFingerprint)throw Error('Independently confirmed recovery fingerprint required.');
 return '// Dedicated recovery trust root; generated from independently confirmed public material.\nexport const supportRecoveryPublicKey='+JSON.stringify(recovery.pem)+';\nexport const supportRecoveryKeyFingerprint='+JSON.stringify(recovery.fingerprint)+';\n';
}
