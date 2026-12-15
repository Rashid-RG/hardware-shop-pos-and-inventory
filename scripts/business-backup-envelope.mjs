// Small, disposable TEST archives. Not a replacement for the installed backup
// format. Authenticate both the intended business and the complete dump.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const magic=Buffer.from('RSN-PG-TEST-1:');
const limit=64*1024*1024;
function header(id,key){
 if(typeof id!=='string'||!/^rsn_biz_[a-f0-9]{32}$/.test(id)||!Buffer.isBuffer(key)||key.length!==32)
   throw Error('Invalid business backup binding.');
 return Buffer.concat([magic,Buffer.from(id)]);
}
export function sealBusinessDump(id,key,dump){
 const aad=header(id,key);
 if(!Buffer.isBuffer(dump)||dump.length>limit||!dump.subarray(0,5).equals(Buffer.from('PGDMP')))
   throw Error('Expected a small PostgreSQL custom dump.');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(aad);
 return Buffer.concat([aad,iv,cipher.update(dump),cipher.final(),cipher.getAuthTag()]);
}
export function openBusinessDump(id,key,archive){
 const aad=header(id,key),n=aad.length;
 if(!Buffer.isBuffer(archive)||archive.length<n+33||archive.length>limit+n+28||!archive.subarray(0,n).equals(aad))
   throw Error('Archive does not match the selected business.');
 const cipher=createDecipheriv('aes-256-gcm',key,archive.subarray(n,n+12));
 cipher.setAAD(aad);
 cipher.setAuthTag(archive.subarray(-16));
 const dump=Buffer.concat([cipher.update(archive.subarray(n+12,-16)),cipher.final()]);
 if(!dump.subarray(0,5).equals(Buffer.from('PGDMP')))throw Error('Invalid dump.');
 return dump;
}
