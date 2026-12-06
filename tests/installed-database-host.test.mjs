import test from 'node:test';
import assert from 'node:assert/strict';
import {validateInstalledDatabaseBinding,installedDatabaseConnection} from '../scripts/installed-database-host.mjs';
const base={schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
test('only registered native database volume and endpoint are accepted',()=>{
 const mint={...base,port:5434,volume:'ars-mint_data'};
 assert.equal(validateInstalledDatabaseBinding('linux',mint).databaseOid,'12345');
 for(const change of [{volume:'unknown'},{port:5432},{activationAllowed:true},{database:'postgres'},{databaseOid:12345}])assert.throws(()=>validateInstalledDatabaseBinding('linux',{...mint,...change}));
 const win={...base,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'};
 assert.equal(validateInstalledDatabaseBinding('win32',win).volume,win.volume);
 assert.throws(()=>validateInstalledDatabaseBinding('win32',{...win,endpoint:'tcp://remote:2375'}));
});
test('connection cannot select another database or remote server',()=>{
 const url='postgresql://ars:fixture@127.0.0.1:5434/hardware_pos_ars';
 assert.equal(installedDatabaseConnection('linux',{DATABASE_URL:url}).port,5434);
 for(const bad of [url.replace('127.0.0.1','remote'),url.replace('5434','5433'),url.replace('hardware_pos_ars','postgres'),url+'?sslmode=require',url.replace('ars:','postgres:')])assert.throws(()=>installedDatabaseConnection('linux',{DATABASE_URL:bad}));
 const password='a'.repeat(96),config={ARS_WINDOWS_PILOT:'1',ARS_WINDOWS_DB_PASSWORD:password,DATABASE_URL:'postgresql://ars:'+password+'@127.0.0.1:5433/hardware_pos_ars'};
 assert.equal(installedDatabaseConnection('win32',config).database,'hardware_pos_ars');
 assert.throws(()=>installedDatabaseConnection('win32',{...config,ARS_WINDOWS_DB_PASSWORD:'wrong'}));
});
