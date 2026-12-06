// Run only on an authorized support/release workstation. Does not read private keys,
// modify the repository, enable recovery, or sign customer approvals.
import {readFileSync,lstatSync,realpathSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {describeRecoveryPublicKey,makeRecoveryTrustModule} from './recovery-trust-provisioning.mjs';
function publicPem(file){
 const p=resolve(file),s=lstatSync(p);
 if(!s.isFile()||s.size<1||s.size>8192||realpathSync(p)!==p)throw Error('Plain public key file required.');
 return readFileSync(p,'utf8');
}
try{
 const [action,keyPath,publisherPath,fingerprint,output,...extra]=process.argv.slice(2);
 if(!keyPath||extra.length)throw Error('Usage: inspect PUBLIC.pem or prepare PUBLIC.pem PUBLISHER.pem CONFIRMED_SHA256 OUTPUT.mjs');
 const pem=publicPem(keyPath);
 if(action==='inspect'&&!publisherPath){console.log(describeRecoveryPublicKey(pem).fingerprint);}
 else if(action==='prepare'&&publisherPath&&fingerprint&&output){
  const target=resolve(output);
  if(realpathSync(dirname(target))!==dirname(target))throw Error('Plain output directory required.');
  const source=makeRecoveryTrustModule(pem,publicPem(publisherPath),fingerprint);
  writeFileSync(target,source,{flag:'wx',mode:0o600});
  console.log('Public trust candidate prepared. Independent release review required; production recovery remains disabled.');
 }else throw Error('Invalid provisioning operation.');
}catch(error){console.error(error.message);process.exitCode=1;}
