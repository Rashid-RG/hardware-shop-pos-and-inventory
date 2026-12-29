// Offline dual-account credential check. Does not issue tokens or authorize recovery.
import bcrypt from 'bcryptjs';
import {createHash} from 'node:crypto';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,independenceVerified:false};
const normalized=v=>typeof v==='string'?v.trim().toLowerCase():'';
export function globalRecoveryPolicy(email,config){
 if(!config||typeof config!=='object')return false;
 if(String(config.SUPER_ADMIN_ALLOWED_SHOPS??'').split(',').some(x=>x.trim()))return false;
 for(const entry of String(config.USER_FIXED_SHOPS??'').split(',').map(x=>x.trim()).filter(Boolean)){
  const i=entry.indexOf('=');
  if(i<=0||!entry.slice(i+1).trim())return false;
  if(normalized(entry.slice(0,i))===normalized(email))return false;
 }
 return true;
}
function credentialValid(c){return typeof c?.email==='string'&&normalized(c.email).length>0&&c.email.length<=254&&typeof c.password==='string'&&Buffer.byteLength(c.password,'utf8')>=1&&Buffer.byteLength(c.password,'utf8')<=72;}
async function verifyAccounts(client,expected,config,credentials,dell=false){
 const [operator,reviewer]=credentials;
 let begun=false,reason='ADMIN-DATABASE';
 try{
  if(!['hardware_pos','hardware_pos_ars','hardware_pos_ci'].includes(expected?.database)||!/^[0-9]{1,20}$/.test(expected?.systemIdentifier??'')||!/^[0-9]{1,10}$/.test(expected?.databaseOid??''))throw Error('Invalid binding.');
  reason='ADMIN-INPUT';
  if(![1,2].includes(credentials.length)||credentials.some(c=>!credentialValid(c)))throw Error('Invalid input.');
  reason='ADMIN-SCOPE';
  if(credentials.some(c=>!globalRecoveryPolicy(c.email,config))||(credentials.length===2&&normalized(operator.email)===normalized(reviewer.email)))throw Error('Not eligible.');
  // Also honor any stricter process-level scope; never use it to relax file policy.
  if(credentials.some(c=>!globalRecoveryPolicy(c.email,process.env)))throw Error('Not eligible.');
  reason='ADMIN-QUERY';
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL statement_timeout='5000ms'");
  const identity=await client.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,current_setting('transaction_read_only')='on' AS read_only,current_setting('transaction_isolation')='repeatable read' AS snapshot FROM pg_control_system()");
  reason='ADMIN-DATABASE';
  const a=identity.rows[0];
  if(identity.rows.length!==1||a.database!==expected.database||a.system_identifier!==expected.systemIdentifier||a.database_oid!==expected.databaseOid||a.read_only!==true||a.snapshot!==true)throw Error('Identity mismatch.');
  const accounts=[];
  for(const credential of credentials){
   reason='ADMIN-QUERY';
   const result=await client.query("SELECT id,email,role,password_hash,updated_at::text AS revision FROM users WHERE lower(email)=$1 LIMIT 2",[normalized(credential.email)]);
   const row=result.rows[0];
   reason='ADMIN-LOGIN';
   if(result.rows.length!==1||typeof row.id!=='string'||!row.id||normalized(row.email)!==normalized(credential.email)||row.role!=='Super Admin'||!globalRecoveryPolicy(row.email,config)||!globalRecoveryPolicy(row.email,process.env)||typeof row.revision!=='string'||! /^\$2[aby]\$(0[4-9]|1[0-4])\$[./A-Za-z0-9]{53}$/.test(row.password_hash??''))throw Error('Not eligible.');
   reason='ADMIN-VERIFY';
   const valid=await bcrypt.compare(credential.password,row.password_hash);
   if(valid!==true){reason='ADMIN-LOGIN';throw Error('Not eligible.');}
   accounts.push({id:row.id,revisionDigest:createHash('sha256').update(JSON.stringify([row.id,row.email,row.role,row.revision,row.password_hash])).digest('hex')});
  }
  if(accounts.length===2&&accounts[0].id===accounts[1].id)throw Error('Distinct accounts required.');
  reason='ADMIN-QUERY';
  await client.query('ROLLBACK');begun=false;
  return accounts.length===2?{state:'distinct-admin-credentials-verified',operator:accounts[0],reviewer:accounts[1],credentialsVerified:true,distinctAccountsVerified:true,...blocked}:{state:'single-admin-credential-verified',operator:accounts[0],credentialsVerified:true,distinctAccountsVerified:false,...blocked};
 }catch{
  if(begun)try{await client.query('ROLLBACK');}catch{reason='ADMIN-QUERY';}
  // Only this local TEST console receives a category. Never return SQL,
  // identifiers, exception text or different codes for unknown users.
  if(dell)throw Object.assign(Error('Local check stopped.'),{reviewCode:reason});
  return {state:'offline-authentication-denied',credentialsVerified:false,distinctAccountsVerified:false,...blocked};
 }
}

export async function verifyOfflineRecoveryPair(client,expected,config,operator,reviewer){return verifyAccounts(client,expected,config,[operator,reviewer]);}
// Only for generating a support request; does not satisfy dual-account approval.
export async function verifyOfflineRecoveryOperator(client,expected,config,operator){return verifyAccounts(client,expected,config,[operator]);}

// A new 1.1.12 request does not exist until after the fenced comparison.
export async function verifyOwner112Login(client,expected,config,operator){
 return verifyAccounts(client,expected,config,[operator],true);
}
// Same read-only policy. Also require the account from the original request.
export async function verifyDellOperator(client,expected,config,operator,request){
 const auth=await verifyAccounts(client,expected,config,[operator],true);
 const hash=value=>createHash('sha256').update(value).digest('hex');
 if(request?.operatorIdDigest!==hash(auth.operator.id)||request.operatorRevisionDigest!==hash(auth.operator.revisionDigest))
  throw Object.assign(Error('Local check stopped.'),{reviewCode:'ADMIN-REQUEST'});
 return auth;
}
