// Owner workstation only. No production grants, customers, credentials or network access.
import {createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {readFile,writeFile,mkdir,realpath,lstat,readdir,open,unlink} from 'node:fs/promises';
import {join,relative,resolve,dirname,isAbsolute,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {licensePayload,issuerFingerprint,licenseRequest,verifyBusinessLicense} from '../scripts/business-license.mjs';

const repository=fileURLToPath(new URL('../',import.meta.url));
const privateFile='rsn-test-private.pem',publicFile='rsn-test-public.txt';
const save=(file,data)=>writeFile(file,data,{flag:'wx',mode:0o600});
const spki=key=>key.export({type:'spki',format:'der'}).toString('base64');
const daysPattern=/^[1-9][0-9]{0,2}$/;
function external(dir){
 const rel=relative(repository,dir);
 if(!(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)))throw Error('Use a private folder outside the source repository.');
}
async function readSmall(file,limit){
 const info=await lstat(file);
 if(!info.isFile()||info.isSymbolicLink()||info.size>limit)throw Error('Invalid file type or size.');
 return readFile(file,'utf8');
}
export function validateRequest(request,publicKey){
 const expected=licenseRequest(request?.businessId);
 if(Object.keys(request).sort().join(',')!=='businessId,channel,issuerFingerprint,product,schema'||
   Object.entries(expected).some(([key,value])=>request[key]!==value))throw Error('Not an RS Nextward ERP TEST request.');
 if(request.issuerFingerprint!==issuerFingerprint(publicKey))throw Error('This installation uses a different issuer.');
 return expected;
}
export function issueTestLicense(request,privateKey,days){
 if(!Number.isInteger(days)||days<1||days>365)throw Error('Choose 1 to 365 days for a TEST grant.');
 const publicKey=createPublicKey(privateKey);
 const fields=validateRequest(request,publicKey);
 const issuedAt=Date.now();
 const grant={...fields,serial:randomBytes(16).toString('hex'),issuedAt,expiresAt:issuedAt+days*86400000};
 const record={grant,signature:sign(null,licensePayload(grant),privateKey).toString('base64url')};
 verifyBusinessLicense(record,fields.businessId,publicKey);
 return record;
}
export async function initialize(directory,passphrase){
 if(typeof passphrase!=='string'||passphrase.trim().length<16)throw Error('Use a passphrase of at least 16 characters.');
 const folder=resolve(directory);
 external(folder);external(await realpath(dirname(folder)));
 await mkdir(folder,{mode:0o700});
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 await save(join(folder,privateFile),privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}));
 await save(join(folder,publicFile),spki(publicKey)+'\n');
 return issuerFingerprint(publicKey);
}
async function prompt(label,secret=false){
 if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Use an interactive terminal.');
 const sink=new Writable({write(_data,_enc,cb){cb();}});
 process.stdout.write(label);
 const rl=createInterface({input:process.stdin,output:secret?sink:process.stdout,terminal:true,historySize:0});
 try{return await rl.question('');}finally{rl.close();if(secret)process.stdout.write('\n');}
}
async function loadRequest(dir,requestPath){
 const root=await realpath(dir);external(root);
 const pub=createPublicKey({key:Buffer.from((await readSmall(join(root,publicFile),512)).trim(),'base64'),format:'der',type:'spki'});
 const request=JSON.parse(await readSmall(requestPath,2048));
 const {businessId}=validateRequest(request,pub);
 return {root,pub,request,businessId};
}
export async function review(dir,requestPath){
 const {request,businessId}=await loadRequest(dir,requestPath);
 return {businessId,issuerFingerprint:request.issuerFingerprint};
}
export async function checkFile(dir,requestPath,file){
 const {pub,businessId}=await loadRequest(dir,requestPath);
 const record=JSON.parse(await readSmall(file,8192));
 if(!record||Object.keys(record).sort().join(',')!=='grant,signature')throw Error('Invalid license file.');
 const result=verifyBusinessLicense(record,businessId,pub);
 return {...result,expiresUtc:new Date(result.expiresAt).toISOString()};
}
export async function issueFile(dir,requestPath,days,passphrase,confirmed){
 const {root,request,businessId}=await loadRequest(dir,requestPath);
 if(confirmed?.businessId!==businessId||confirmed?.issuerFingerprint!==request.issuerFingerprint)throw Error('Request changed. Review again.');
 const pem=await readSmall(join(root,privateFile),4096);
 if(!pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'))throw Error('An encrypted issuer is required.');
 const key=createPrivateKey({key:pem,passphrase});
 const record=issueTestLicense(request,key,Number(days));
 const output=join(dirname(resolve(requestPath)),'RSN-TEST-'+record.grant.serial+'.json');
 external(await realpath(dirname(output)));
 await save(output,JSON.stringify(record,null,2)+'\n');
 return output;
}
async function main([action,dir,requestPath,days,...extra]){
 if(action==='init'&&dir&&!requestPath&&!days&&!extra.length){
  const pass=await prompt('New TEST key passphrase (16+ characters): ',true);
  if(pass!==await prompt('Confirm passphrase: ',true))throw Error('Passphrases do not match.');
  const fingerprint=await initialize(dir,pass);
  console.log('Created encrypted TEST issuer. Keep the private file offline. Public fingerprint:',fingerprint);return;
 }
 if(action!=='issue'||!dir||!requestPath||!daysPattern.test(days)||Number(days)>365||extra.length)
  throw Error('Usage: init <new-private-folder> OR issue <private-folder> <request.json> <days:1-365>');
 const confirmed=await review(dir,requestPath);
 const {businessId}=confirmed;
 console.log('Business:',businessId,'| TEST only | Days:',Number(days));
 if(await prompt('Confirm the customer independently, then type ISSUE: ')!=='ISSUE')throw Error('Cancelled.');
 const output=await issueFile(dir,requestPath,days,await prompt('TEST key passphrase: ',true),confirmed);
 console.log('Send only this license file to the customer:',output);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main(process.argv.slice(2)).catch(err=>{
   console.error(err instanceof SyntaxError?'Invalid request JSON.':err.code?'Could not complete operation. Check the passphrase, folder and file permissions.':err.message);
   process.exitCode=1;
 });

// Inventory is a snapshot of signed files, not a customer account or payment ledger.
export async function register(dir,folder,now=Date.now()){
 const root=await realpath(dir);external(root);
 const pub=createPublicKey({key:Buffer.from((await readSmall(join(root,publicFile),512)).trim(),'base64'),format:'der',type:'spki'});
 const issuer=issuerFingerprint(pub);
 const source=await realpath(folder);external(source);
 const files=(await readdir(source)).filter(name=>/^RSN-TEST-.*\.json$/i.test(name));
 if(files.length>1000)throw Error('Split the archive into smaller folders.');
 const rows=[];
 let rejected=0;
 for(const name of files){
  try{
   const record=JSON.parse(await readSmall(join(source,name),8192));
   if(!record||Object.keys(record).sort().join(',')!=='grant,signature')throw Error();
   const {businessId,issuedAt,expiresAt,serial}=record.grant;
   // Verify at issuance to authenticate historical grants too. Never use
   // this historical result for activation or export.
   verifyBusinessLicense(record,businessId,pub,issuedAt);
   if(name!=='RSN-TEST-'+serial+'.json')throw Error();
   const state=issuedAt>now?'Future':expiresAt<=now?'Expired':expiresAt-now<=30*86400000?'Due soon':'Current';
   rows.push({businessId,serial,state,expires:new Date(expiresAt).toISOString()});
  }catch{rejected++;}
 }
 rows.sort((a,b)=>Date.parse(a.expires)-Date.parse(b.expires)||a.serial.localeCompare(b.serial));
 // Prefer the longest coverage already started. A future file cannot
 // suppress an existing reminder. If all are future, show the first expiry.
 const selected=new Map();
 for(const row of rows){
  if(!selected.has(row.businessId)||row.state!=='Future')selected.set(row.businessId,row);
 }
 let followUp=0;
 for(const row of rows){
  row.primary=selected.get(row.businessId)===row;
  row.followUp=row.primary&&(row.state==='Due soon'||row.state==='Expired');
  if(row.followUp)followUp++;
 }
 return {issuer,rows,rejected,businesses:selected.size,followUp};
}

export async function exportReminders(dir,folder){
 const archive=await realpath(folder);
 const report=await register(dir,archive);
 if(report.rejected)throw Error('Resolve skipped files before exporting.');
 const pending=report.rows.filter(row=>row.followUp);
 if(!pending.length)throw Error('No pending reminders.');
 // Fields are signature-checked fixed-format IDs, generated UTC dates and
 // enum labels. No filenames, customer contacts or user-entered CSV cells.
 const lines=['Business ID,Status,Expiry UTC,TEST serial',
  ...pending.map(row=>[row.businessId,row.state,row.expires,row.serial].join(','))];
 const output=join(archive,'RSN-owner-follow-up-'+randomBytes(8).toString('hex')+'.csv');
 await save(output,lines.join('\r\n')+'\r\n');
 return {output,count:pending.length};
}

export async function prepareCopy(dir,path,folder,serial,destination){
 if(typeof serial!=='string'||!/^[0-9a-f]{32}$/.test(serial))throw Error('Invalid selection.');
 const {pub,businessId,root}=await loadRequest(dir,path);
 const name='RSN-TEST-'+serial+'.json';
 const record=JSON.parse(await readSmall(join(folder,name),8192));
 if(!record||Object.keys(record).sort().join(',')!=='grant,signature')throw Error();
 if(verifyBusinessLicense(record,businessId,pub).serial!==serial)throw Error();
 const snapshot=await register(dir,folder);
 if(!snapshot.rows.some(row=>row.primary&&row.serial===serial&&row.businessId===businessId))
  throw Error('Review the latest coverage before preparing a copy.');
 const target=await realpath(destination);external(target);
 const rel=relative(root,target);
 if(!(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)))throw Error('Choose a folder outside issuer storage.');
 const delivery=join(target,'RSN-delivery-'+serial);
 await mkdir(delivery,{mode:0o700});
 const output=join(delivery,name);
 await save(output,JSON.stringify(record,null,2)+'\n');
 return {output};
}

// Inclusive Sri Lankan civil date; grants use an exclusive UTC instant.
export function renewalExpiry(until){
 if(typeof until!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(until))throw Error('Invalid date.');
 const midnight=Date.parse(until+'T00:00:00Z');
 if(new Date(midnight).toISOString().slice(0,10)!==until)throw Error('Invalid date.');
 return midnight+(24*60-330)*60000;
}
export async function renewGrant(dir,folder,selection,passphrase){
 const {businessId,serial,issuer,until}=selection;
 const fields=licenseRequest(businessId);
 if(typeof serial!=='string'||!/^[0-9a-f]{32}$/.test(serial))throw Error('Bad serial.');
 const expiresAt=renewalExpiry(until);
 const archive=await realpath(folder);external(archive);
 const root=await realpath(dir);external(root);
 const lock=join(archive,'.rsn-renew-'+businessId+'.lock');
 const handle=await open(lock,'wx',0o600);
 try{
  const snapshot=await register(root,archive);
  const prior=snapshot.rows.find(row=>row.businessId===businessId&&row.primary&&row.serial===serial);
  if(snapshot.issuer!==issuer||snapshot.rejected||!prior||snapshot.rows.length>=1000||
     snapshot.rows.some(row=>row.businessId===businessId&&row.state==='Future')||
     expiresAt<=Date.parse(prior.expires))throw Error('Review archive and paid-through date.');
  const issuedAt=Date.now();
  if(expiresAt<=issuedAt||expiresAt>issuedAt+365*86400000)throw Error('Outside TEST period.');
  const pem=await readSmall(join(root,privateFile),4096);
  if(!pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'))throw Error('Encrypted issuer required.');
  const key=createPrivateKey({key:pem,passphrase});
  const pub=createPublicKey(key);
  if(issuerFingerprint(pub)!==issuer)throw Error('Issuer mismatch.');
  const grant={...fields,serial:randomBytes(16).toString('hex'),issuedAt,expiresAt};
  const record={grant,signature:sign(null,licensePayload(grant),key).toString('base64url')};
  verifyBusinessLicense(record,businessId,pub);
  const output=join(archive,'RSN-TEST-'+grant.serial+'.json');
  await save(output,JSON.stringify(record,null,2)+'\n');
  return {output,serial:grant.serial,expiresUtc:new Date(expiresAt).toISOString()};
 }finally{await handle.close();await unlink(lock);}
}
