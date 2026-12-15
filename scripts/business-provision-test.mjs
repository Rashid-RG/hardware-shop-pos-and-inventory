// Disposable PostgreSQL pilot only. Never connect the installer, a shared
// hosted database or an existing business to this rehearsal.
import {randomBytes} from 'node:crypto';
import {lstat,mkdir,realpath,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {issuerFingerprint,licenseRequest,verifyBusinessLicense} from './business-license.mjs';

const hex=n=>randomBytes(n).toString('hex');
export function newBusinessRequest(){return licenseRequest('rsn_biz_'+hex(16));}

export async function provisionTestBusiness({admin,root,id,issuer,license,requestOnly=false,created}){
 // Explicit pending mode still validates the server-generated identifier
 // and pinned public key. No account can be created before activation.
 licenseRequest(id);
 issuerFingerprint(issuer);
 if(requestOnly===true){
   if(license!==undefined)throw Error('Choose either a pending request or a signed grant.');
 }else verifyBusinessLicense(license,id,issuer);
 const connection=admin.connectionParameters;
 if(process.env.GITHUB_ACTIONS!=='true'||connection.host!=='127.0.0.1'||Number(connection.port)!==5432||
   connection.database!=='hardware_pos_ci'||connection.user!=='postgres'||process.platform!=='linux'||
   await realpath(root)!==root||!(await lstat(root)).isDirectory()||((await lstat(root)).mode&0o077)!==0)
   throw Error('A private disposable CI runtime is required.');
 const {rows}=await admin.query('SELECT current_database() AS db,current_user AS role');
 if(rows[0]?.db!=='hardware_pos_ci'||rows[0]?.role!=='postgres')throw Error('Wrong provisioning database.');
 const folder=join(root,id);
 await mkdir(folder,{mode:0o700});
 for(const name of ['uploads','backups'])await mkdir(join(folder,name),{mode:0o700});
 const password=hex(32),secret=hex(32);
 // Generated, strictly validated SQL identifiers only. Never adopt an existing
 // role, directory or database. Record only creations for fixture cleanup.
 await admin.query('CREATE ROLE '+id+' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION');
 created.roles.push(id);
 await admin.query('CREATE DATABASE '+id+' OWNER '+id+' TEMPLATE template0 ALLOW_CONNECTIONS false');
 created.databases.push(id);
 await admin.query('REVOKE ALL ON DATABASE '+id+' FROM PUBLIC');
 const link='postgresql://'+id+':'+password+'@127.0.0.1:5432/'+id;
 const save=(name,data)=>writeFile(join(folder,name),data,{mode:0o600,flag:'wx'});
 await save('.env.local','DATABASE_URL='+link+'\nJWT_SECRET='+secret+'\nRSN_TEST_ISSUER_SPKI='+issuer.export({format:'der',type:'spki'}).toString('base64')+'\n');
 if(requestOnly!==true)await save('license-test.json',JSON.stringify({grant:license.grant,signature:license.signature}));
 await admin.query('ALTER DATABASE '+id+' ALLOW_CONNECTIONS true');
 await admin.query("ALTER ROLE "+id+" LOGIN PASSWORD '"+password+"'");
 return {id,root:folder,connection:link,secret};
}
