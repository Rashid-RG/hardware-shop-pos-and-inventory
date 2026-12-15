import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {newBusinessRequest,provisionTestBusiness} from '../scripts/business-provision-test.mjs';
import {licensePayload,verifyBusinessLicense} from '../scripts/business-license.mjs';
import {sealBusinessDump} from '../scripts/business-backup-envelope.mjs';
import {fetchBusinessCopy,publishBusinessCopy} from '../scripts/business-drive-test.mjs';
const a=newBusinessRequest(),b=newBusinessRequest();
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const grant={...a,serial:randomBytes(16).toString('hex'),issuedAt:Date.now()-1000,expiresAt:Date.now()+600000};
const license={grant,signature:sign(null,licensePayload(grant),privateKey).toString('base64url')};
test('offline TEST license is bound to issuer, business, validity window and product',()=>{
 const check=(record=license,id=a.businessId,issuer=publicKey,now)=>verifyBusinessLicense(record,id,issuer,now);
 assert.equal(check().businessId,a.businessId);
 assert.throws(()=>check(license,b.businessId));
 assert.throws(()=>check(license,a.businessId,generateKeyPairSync('ed25519').publicKey));
 assert.throws(()=>check(license,a.businessId,publicKey,grant.expiresAt));
 assert.throws(()=>check(license,a.businessId,publicKey,grant.issuedAt-1));
 for(const change of [{channel:'production'},{businessId:b.businessId},{product:'Other'},{extra:'x'},{expiresAt:grant.expiresAt+1}])
   assert.throws(()=>check({...license,grant:{...grant,...change}}));
});
test('wrong license or installed database cannot enter pilot provisioning',async()=>{
 const admin={connectionParameters:{host:'127.0.0.1',port:5432,database:'hardware_pos_ars',user:'postgres'}};
 const provision=id=>provisionTestBusiness({admin,issuer:publicKey,license,id});
 await assert.rejects(provision(b.businessId),/another business/);
 await assert.rejects(provision(a.businessId),/disposable CI/);
});
const key=randomBytes(32),dump=Buffer.from('PGDMPsynthetic company record');
const archive=sealBusinessDump(a.businessId,key,dump);
const id=a.businessId;
test('cloud storage is scoped, read back, authenticated and owner-checked',async()=>{
 const files=new Map();
 const transport={verifyOwner:async()=>true,write:async(k,data)=>files.set(k,Buffer.from(data)),read:async k=>files.get(k)};
 const {digest}=await publishBusinessCopy({id,key,archive,transport});
 const [path]=files.keys();
 assert.equal(path,'ars-encrypted:rsn-test/v1/'+id+'/'+digest+'.enc');
 assert.deepEqual(await fetchBusinessCopy({id,key,digest,transport}),dump);
 await assert.rejects(fetchBusinessCopy({id:b.businessId,key,digest,transport}));
 await assert.rejects(fetchBusinessCopy({id,key,digest:'../other',transport}));
 await assert.rejects(fetchBusinessCopy({id,key:randomBytes(32),digest,transport}));
 files.get(path)[50]^=1;
 await assert.rejects(fetchBusinessCopy({id,key,digest,transport}),/mismatch/);
});
test('no upload without owner verification; owner changes or incomplete downloads never count as success',async()=>{
 let writes=0,checks=0;
 const transport={verifyOwner:async()=>false,write:async()=>writes++,read:async()=>archive};
 const send=()=>publishBusinessCopy({id,key,archive,transport});
 await assert.rejects(send(),/owner/);assert.equal(writes,0);
 transport.verifyOwner=async()=>++checks<3;
 await assert.rejects(send(),/owner/);assert.equal(writes,1);
 transport.verifyOwner=async()=>true;
 transport.read=async()=>archive.subarray(0,-1);
 await assert.rejects(send(),/mismatch/);
});
