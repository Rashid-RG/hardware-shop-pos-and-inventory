// Additional deployment scope, not a replacement for database continuity,
// registered runtime, exact checkpoint, writer ownership or durable holds.
import path from 'node:path';
export function isRegisteredLocalWindowsIdleScope({platform,localAppData,runtime,databaseUrl}){
 if(platform!=='win32'||typeof localAppData!=='string'||typeof runtime!=='string'||typeof databaseUrl!=='string'||!/^[A-Za-z]:\\/.test(localAppData))return false;
 const expected=path.win32.join(localAppData,'RS Nextward','ARS Distributor','runtime');
 if(path.win32.normalize(runtime).toLowerCase()!==expected.toLowerCase())return false;
 try{
  const url=new URL(databaseUrl);
  return url.protocol==='postgresql:'&&url.hostname==='127.0.0.1'&&url.port==='5433'&&url.pathname==='/hardware_pos_ars'&&url.username==='ars'&&url.password.length>0&&!url.search&&!url.hash;
 }catch{return false;}
}
