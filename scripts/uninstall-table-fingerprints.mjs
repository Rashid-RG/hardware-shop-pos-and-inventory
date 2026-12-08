// Read-only database fingerprint helper; caller owns the transaction and its lifetime.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,realpath,readdir,open} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
export async function fingerprintPublicTables(client){
 await client.query("SET LOCAL TIME ZONE 'UTC'");
 await client.query("SET LOCAL DateStyle='ISO, YMD'");
 await client.query("SET LOCAL extra_float_digits=3");
 await client.query("SET LOCAL bytea_output='hex'");
 const {rows}=await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE \"C\"");
 const result=Object.create(null);
 for(const {tablename} of rows){
  const quoted='"'+tablename.replaceAll('"','""')+'"';
  const hash=createHash('sha256');
  let count=0;
  await client.query('DECLARE ars_fingerprint_cursor NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS value FROM public.'+quoted+' t ORDER BY row_to_json(t)::text COLLATE "C"');
  try{
   for(;;){
    const batch=await client.query('FETCH FORWARD 256 FROM ars_fingerprint_cursor');
    if(!batch.rows.length)break;
    for(const {value} of batch.rows){hash.update(value+'\n','utf8');count++;}
   }
  }finally{await client.query('CLOSE ars_fingerprint_cursor');}
  result[tablename]={rows:count,sha256:hash.digest('hex')};
 }
 return result;
}
export function assertFingerprintMatch(expected,actual){
 const names=Object.keys(expected).sort();
 if(!names.length||JSON.stringify(names)!==JSON.stringify(Object.keys(actual).sort()))throw Error('Restored table set differs.');
 for(const name of names){
  const a=expected[name],b=actual[name];
  if(!Number.isSafeInteger(a?.rows)||a.rows<0||!/^[a-f0-9]{64}$/.test(a.sha256)||a.rows!==b?.rows||a.sha256!==b.sha256)throw Error('Restored table fingerprint differs.');
 }
}

// Selected public catalog and sequence evidence, not a complete schema dump.
// The caller owns the exclusive maintenance scope and checks activity before
// and after each scan. Never call nextval or setval: sequence reads are direct.
const catalogHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const catalogHex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validRecoveryCatalog(v){
 return [1,2].includes(v?.schema)&&(v.profile===undefined||v.schema===2&&v.profile==='restore-portable-v1')&&catalogHex(v.catalogDigest)&&catalogHex(v.sequenceDigest)&&Number.isSafeInteger(v.catalogCount)&&v.catalogCount>0&&Number.isSafeInteger(v.sequenceCount)&&v.sequenceCount>=0;
}
export function compareRecoveryCatalog(expected,actual){
 if(!validRecoveryCatalog(actual))throw Error('Invalid observed catalog evidence.');
 if(expected===undefined)return 'baseline-unavailable';
 if(!validRecoveryCatalog(expected))throw Error('Invalid retained catalog evidence.');
 return expected.schema===actual.schema&&expected.profile===actual.profile&&expected.catalogDigest===actual.catalogDigest&&expected.sequenceDigest===actual.sequenceDigest&&expected.catalogCount===actual.catalogCount&&expected.sequenceCount===actual.sequenceCount?'matched':'different';
}
const quoteIdent=s=>'"'+s.replaceAll('"','""')+'"';
export async function fingerprintRecoveryCatalog(client,{schema=1,portable=false}={}){
 if(![1,2].includes(schema)||portable&&schema!==2)throw Error('Unsupported catalog fingerprint version.');
 // Stable deparser output on the same registered cluster and release.
 const setting=await client.query("SELECT pg_catalog.current_setting('search_path') AS value");
 if(setting.rows?.length!==1||typeof setting.rows[0].value!=='string')throw Error('Catalog search path unavailable.');
 const previousSearchPath=setting.rows[0].value;
 await client.query("SET LOCAL search_path = pg_catalog");
 const result=await scanRecoveryCatalog(client,{schema,portable});
 // Restore on successful observation; failed scans abort the enclosing
 // maintenance transaction rather than attempting to continue on it.
 const restored=await client.query("SELECT pg_catalog.set_config('search_path',$1,true) AS value",[previousSearchPath]);
 if(restored.rows?.length!==1||restored.rows[0].value!==previousSearchPath)throw Error('Catalog search path restoration failed.');
 return result;
}

// Fixed search path and protected scope required. Isolated restore uses
// read-only SELECT transactions in its private, networkless instance.
export async function fingerprintIsolatedPortableCatalog(client){
 return scanRecoveryCatalog(client,{schema:2,portable:true});
}
async function scanRecoveryCatalog(client,{schema,portable}){
 const queries=[
  ["relations","SELECT json_build_array(c.relname,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,c.relispartition,pg_get_expr(c.relpartbound,c.oid),CASE WHEN c.relkind='p' THEN pg_get_partkeydef(c.oid) END,CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,false) END)::text AS value FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')"],
  ["columns","SELECT json_build_array(c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),co.collname,cn.nspname)::text AS value FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum LEFT JOIN pg_collation co ON co.oid=a.attcollation LEFT JOIN pg_namespace cn ON cn.oid=co.collnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped"],
  ["constraints","SELECT json_build_array(c.relname,k.conname,k.contype,k.convalidated,k.condeferrable,k.condeferred,pg_get_constraintdef(k.oid,false))::text AS value FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"],
  ["indexes","SELECT json_build_array(c.relname,ic.relname,i.indisvalid,i.indisready,i.indislive,pg_get_indexdef(i.indexrelid))::text AS value FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"],
  ["triggers","SELECT json_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false))::text AS value FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal"],
  ["sequence-definitions","SELECT json_build_array(c.relname,format_type(s.seqtypid,NULL),s.seqstart::text,s.seqincrement::text,s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle)::text AS value FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"]
 ];
 // Version 2 extends the public-schema observation without silently
 // treating historical version 1 fingerprints as equivalent.
 if(schema===2)queries.push(
  ['namespace-security',"SELECT json_build_array(n.nspname,pg_get_userbyid(n.nspowner),n.nspacl::text)::text AS value FROM pg_namespace n WHERE n.nspname='public'"],
  ['relation-security',"SELECT json_build_array(c.relname,c.relkind,pg_get_userbyid(c.relowner),c.relacl::text,c.reloptions,c.relreplident,c.relispopulated,(SELECT am.amname FROM pg_am am WHERE am.oid=c.relam))::text AS value FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"],
  ['column-security',"SELECT json_build_array(c.relname,a.attnum,a.attname,a.attacl::text,a.attoptions,a.attfdwoptions,a.attstorage,a.attcompression)::text AS value FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped"],
  ['routines',"SELECT json_build_array(p.proname,pg_get_function_identity_arguments(p.oid),p.prokind,pg_get_userbyid(p.proowner),p.proacl::text,p.proconfig,p.prosecdef,p.proleakproof,p.provolatile,p.proparallel,p.proisstrict,p.proretset,p.procost,p.prorows,CASE WHEN p.prokind<>'a' THEN pg_get_functiondef(p.oid) END)::text AS value FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'"],
  ['aggregates',"SELECT json_build_array(p.proname,pg_get_function_identity_arguments(p.oid),a.aggkind,a.aggnumdirectargs,a.aggtransfn::regprocedure::text,a.aggfinalfn::regprocedure::text,a.aggcombinefn::regprocedure::text,a.aggserialfn::regprocedure::text,a.aggdeserialfn::regprocedure::text,a.aggmtransfn::regprocedure::text,a.aggminvtransfn::regprocedure::text,a.aggmfinalfn::regprocedure::text,a.aggfinalextra,a.aggmfinalextra,a.aggfinalmodify,a.aggmfinalmodify,a.aggsortop::regoperator::text,format_type(a.aggtranstype,NULL),format_type(a.aggmtranstype,NULL),a.aggtransspace,a.aggmtransspace,a.agginitval,a.aggminitval)::text AS value FROM pg_aggregate a JOIN pg_proc p ON p.oid=a.aggfnoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'"],
  ['policies',"SELECT json_build_array(c.relname,p.polname,p.polcmd,p.polpermissive,ARRAY(SELECT CASE WHEN r=0 THEN 'PUBLIC' ELSE pg_get_userbyid(r) END FROM unnest(p.polroles) r ORDER BY 1),pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))::text AS value FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"],
  ['inheritance',"SELECT json_build_array(cn.nspname,c.relname,pn.nspname,p.relname,i.inhseqno,i.inhdetachpending)::text AS value FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid JOIN pg_namespace cn ON cn.oid=c.relnamespace JOIN pg_class p ON p.oid=i.inhparent JOIN pg_namespace pn ON pn.oid=p.relnamespace WHERE cn.nspname='public' OR pn.nspname='public'"],
  ['types',"SELECT json_build_array(t.typname,t.typtype,t.typcategory,pg_get_userbyid(t.typowner),t.typacl::text,t.typnotnull,t.typdefault,format_type(t.typbasetype,t.typtypmod),t.typinput::regprocedure::text,t.typoutput::regprocedure::text,t.typreceive::regprocedure::text,t.typsend::regprocedure::text,t.typdelim,t.typlen,t.typbyval,t.typalign,t.typstorage,t.typcollation::regcollation::text)::text AS value FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'"],
  ['enum-labels',"SELECT json_build_array(t.typname,e.enumlabel,e.enumsortorder)::text AS value FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'"],
  ['domain-constraints',"SELECT json_build_array(t.typname,k.conname,k.convalidated,pg_get_constraintdef(k.oid,false))::text AS value FROM pg_constraint k JOIN pg_type t ON t.oid=k.contypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'"],
  ['rules',"SELECT json_build_array(c.relname,r.rulename,r.ev_enabled,pg_get_ruledef(r.oid,false))::text AS value FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"],
  ['sequence-ownership',"SELECT json_build_array(s.relname,tn.nspname,t.relname,a.attname,d.deptype)::text AS value FROM pg_depend d JOIN pg_class s ON s.oid=d.objid JOIN pg_namespace sn ON sn.oid=s.relnamespace JOIN pg_class t ON t.oid=d.refobjid JOIN pg_namespace tn ON tn.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid WHERE d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass AND s.relkind='S' AND sn.nspname='public' AND d.deptype IN ('a','i')"],
  ['extensions',"SELECT json_build_array(e.extname,e.extversion,n.nspname,pg_get_userbyid(e.extowner),e.extrelocatable,e.extcondition)::text AS value FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace"],
  ['default-privileges',"SELECT json_build_array(pg_get_userbyid(a.defaclrole),n.nspname,a.defaclobjtype,a.defaclacl::text)::text AS value FROM pg_default_acl a LEFT JOIN pg_namespace n ON n.oid=a.defaclnamespace WHERE a.defaclnamespace=0 OR n.nspname='public'"],
  ['database-security',"SELECT json_build_array(d.datname,pg_get_userbyid(d.datdba),d.datacl::text,d.datallowconn,d.datconnlimit)::text AS value FROM pg_database d WHERE d.datname=current_database()"],
  ['database-role-settings',"SELECT json_build_array(CASE WHEN s.setrole=0 THEN 'ALL' ELSE pg_get_userbyid(s.setrole) END,s.setconfig)::text AS value FROM pg_db_role_setting s WHERE s.setdatabase=0 OR s.setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())"],
  ['role-attributes',"SELECT json_build_array(rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls,rolconnlimit,rolvaliduntil)::text AS value FROM pg_roles"],
  ['role-memberships',"SELECT json_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),pg_get_userbyid(grantor),admin_option,inherit_option,set_option)::text AS value FROM pg_auth_members"],
  ['event-triggers',"SELECT json_build_array(evtname,evtevent,pg_get_userbyid(evtowner),evtfoid::regprocedure::text,evtenabled,evttags)::text AS value FROM pg_event_trigger"]
 );
 // A disposable pg_restore remaps owners and skips ACLs. These
 // omissions apply ONLY to the separate portable comparison profile.
 const omitted=new Set(['namespace-security','default-privileges','database-security','database-role-settings','role-attributes','role-memberships']);
 const portableQueries=portable?queries.filter(([kind])=>!omitted.has(kind)).map(([kind,sql])=>{
  const substitutions={
   'relation-security':'pg_get_userbyid(c.relowner),c.relacl::text,',
   'column-security':'a.attacl::text,',
   'routines':'pg_get_userbyid(p.proowner),p.proacl::text,',
   'types':'pg_get_userbyid(t.typowner),t.typacl::text,',
   'extensions':'pg_get_userbyid(e.extowner),',
   'event-triggers':'pg_get_userbyid(evtowner),'
  };
  const change=substitutions[kind];
  if(change){if(sql.split(change).length!==2)throw Error('Portable catalog projection differs.');sql=sql.replace(change,'');}
  // Independent restores can regenerate the numeric internal pg_attver
  // column option. Exclude ONLY that exact option in the portable profile.
  // Preserve NULL/empty semantics for ordinary columns, ordering and every
  // other option; the full same-cluster catalog remains byte-for-byte strict.
  if(kind==='column-security'){
   const field='a.attoptions,';
   if(sql.split(field).length!==2)throw Error('Portable column option projection differs.');
   const projection="CASE WHEN EXISTS(SELECT 1 FROM unnest(a.attoptions) AS av(option) WHERE av.option ~ '^pg_attver=[0-9]+$') THEN NULLIF(ARRAY(SELECT av.option FROM unnest(a.attoptions) WITH ORDINALITY AS av(option,position) WHERE av.option !~ '^pg_attver=[0-9]+$' ORDER BY av.position),ARRAY[]::text[]) ELSE a.attoptions END,";
   sql=sql.replace(field,()=>projection);
  }
  return [kind,sql];
 }):queries;
 const catalog=[];
 for(const [kind,sql] of portableQueries){
  const q=await client.query(sql);
  if(!Array.isArray(q?.rows)||q.rows.some(r=>typeof r?.value!=='string'))throw Error('Incomplete catalog observation.');
  const values=q.rows.map(r=>r.value).sort();
  catalog.push([kind,values]);
 }
 const sequenceNames=await client.query("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S'");
 if(!Array.isArray(sequenceNames?.rows)||sequenceNames.rows.some(r=>typeof r?.name!=='string'||!r.name||r.name.includes('\0')))throw Error('Incomplete sequence inventory.');
 const names=sequenceNames.rows.map(r=>r.name).sort();
 if(new Set(names).size!==names.length||names.length!==catalog.find(([kind])=>kind==='sequence-definitions')[1].length)throw Error('Sequence inventory differs.');
 const sequences=[];
 for(const name of names){
  const q=await client.query('SELECT last_value::text AS value,is_called FROM public.'+quoteIdent(name));
  const row=q?.rows?.[0];
  if(q?.rows?.length!==1||typeof row?.value!=='string'||! /^-?\d+$/.test(row.value)||typeof row.is_called!=='boolean')throw Error('Incomplete sequence state.');
  sequences.push([name,row.value,row.is_called]);
 }
 const result={schema,...(portable?{profile:'restore-portable-v1'}:{}),catalogDigest:catalogHash(portable?['restore-portable-v1',catalog]:schema===1?catalog:[schema,catalog]),sequenceDigest:catalogHash(sequences),catalogCount:catalog.reduce((n,[,v])=>n+v.length,0),sequenceCount:names.length};
 if(!validRecoveryCatalog(result))throw Error('Invalid recovery catalog fingerprint.');
 return result;
}

// Live upload inventory for interrupted-start comparison. Never follows links,
// writes files or publishes filenames. The caller holds native maintenance locks.
const sameUploadPath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const sameUploadStat=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs','mode','nlink'].every(k=>a[k]===b[k]);
const uploadStat=p=>lstat(p,{bigint:true});
export function validRecoveryUploads(v){
 return v?.schema===1&&catalogHex(v.digest)&&Number.isSafeInteger(v.fileCount)&&v.fileCount>=0&&Number.isSafeInteger(v.directoryCount)&&v.directoryCount>=1;
}
export function compareRecoveryUploads(expected,actual){
 if(!validRecoveryUploads(actual))throw Error('Invalid observed upload evidence.');
 if(expected===undefined)return 'baseline-unavailable';
 if(!validRecoveryUploads(expected))throw Error('Invalid retained upload evidence.');
 return expected.digest===actual.digest&&expected.fileCount===actual.fileCount&&expected.directoryCount===actual.directoryCount?'matched':'different';
}
export async function fingerprintRecoveryUploads(root,{signal,assertActive=async()=>{}}={}){
 if(typeof root!=='string'||!isAbsolute(root)||typeof assertActive!=='function')throw Error('Absolute upload root required.');
 const check=async()=>{if(signal?.aborted)throw Error('Upload observation interrupted.');await assertActive();if(signal?.aborted)throw Error('Upload observation interrupted.');};
 const records=[],observed=[];
 let fileCount=0,directoryCount=0;
 async function walk(p,relative,depth){
  await check();
  if(depth>64||records.length>=100000)throw Error('Upload inventory limit exceeded.');
  const before=await uploadStat(p);
  if(!sameUploadPath(await realpath(p),p)||before.isSymbolicLink())throw Error('Unsafe upload path.');
  if(before.isDirectory()){
   directoryCount++;
   const names=(await readdir(p)).sort();
   records.push(['directory',relative]);
   for(const name of names)await walk(join(p,name),relative?relative+'/'+name:name,depth+1);
   if(JSON.stringify((await readdir(p)).sort())!==JSON.stringify(names))throw Error('Upload directory changed.');
   observed.push({p,before,names});
  }else if(before.isFile()&&before.nlink===1n){
   const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    if(!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(256*1024);
    let count=0n;
    for(;;){
     const {bytesRead}=await fd.read(buffer,0,buffer.length,null);
     if(!bytesRead)break;
     hash.update(buffer.subarray(0,bytesRead));count+=BigInt(bytesRead);
     if(count>before.size||signal?.aborted)throw Error('Upload file changed or observation interrupted.');
    }
    if(count!==before.size||!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    records.push(['file',relative,count.toString(),hash.digest('hex')]);fileCount++;
    observed.push({p,before});
   }finally{await fd.close();}
  }else throw Error('Unsupported upload entry.');
  if(!sameUploadStat(before,await uploadStat(p))||!sameUploadPath(await realpath(p),p))throw Error('Upload entry changed.');
 }
 await walk(root,'',0);
 for(const item of observed){
  if(!sameUploadStat(item.before,await uploadStat(item.p))||!sameUploadPath(await realpath(item.p),item.p)||item.names&&JSON.stringify((await readdir(item.p)).sort())!==JSON.stringify(item.names))throw Error('Upload inventory changed.');
 }
 await check();
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}

// Convert a streamed Windows ZIP inventory to exactly the live tree digest.
// The Windows backup writer includes the top-level uploads directory.
export function fingerprintArchivedUploads(entries){
 if(!Array.isArray(entries)||entries.length>100000)throw Error('Invalid archive inventory.');
 const nodes=new Map([['',{kind:'directory',children:new Set()}]]),explicit=new Set(),casePaths=new Map([['','']]);
 function add(relative,kind,size,digest){
  const key=relative.toLowerCase();
  if(casePaths.has(key)&&casePaths.get(key)!==relative)throw Error('Ambiguous archive path.');
  casePaths.set(key,relative);
  const existing=nodes.get(relative);
  if(existing){if(existing.kind!==kind)throw Error('Conflicting archive path.');return;}
  if(nodes.size>=100000)throw Error('Archive inventory limit exceeded.');
  const slash=relative.lastIndexOf('/'),parent=slash<0?'':relative.slice(0,slash),name=relative.slice(slash+1);
  if(parent)add(parent,'directory');
  if(nodes.get(parent)?.kind!=='directory')throw Error('Conflicting archive parent.');
  nodes.get(parent).children.add(name);
  nodes.set(relative,kind==='directory'?{kind,children:new Set()}:{kind,size,digest});
 }
 for(const entry of entries){
  if(typeof entry?.name!=='string'||entry.name.length>32767||!['file','directory'].includes(entry.kind))throw Error('Invalid archive entry.');
  const name=entry.name.replaceAll('\\','/');
  const parts=name.replace(/\/$/,'').split('/');
  if(parts[0]!=='uploads'||parts.length>65||parts.some(v=>!v||v==='.'||v==='..'||/[\x00-\x1f<>:"|?*]/.test(v)||/[. ]$/.test(v)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)))throw Error('Unsafe archive path.');
  const relative=parts.slice(1).join('/');
  if(explicit.has(relative)||(!relative&&entry.kind!=='directory')||(entry.kind==='directory')!==name.endsWith('/'))throw Error('Duplicate or malformed archive entry.');
  explicit.add(relative);
  if(entry.kind==='file'&&(typeof entry.size!=='string'||! /^\d+$/.test(entry.size)||!catalogHex(entry.digest)))throw Error('Invalid archive file evidence.');
  add(relative,entry.kind,entry.size,entry.digest);
 }
 // A truly empty ZIP may be emitted for an empty uploads directory.
 const records=[];let fileCount=0,directoryCount=0;
 function visit(relative){
  const v=nodes.get(relative);
  if(v.kind==='directory'){
   records.push(['directory',relative]);directoryCount++;
   for(const name of [...v.children].sort())visit(relative?relative+'/'+name:name);
  }else{records.push(['file',relative,v.size,v.digest]);fileCount++;}
 }
 visit('');
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}
) THEN NULLIF(ARRAY(SELECT av.option FROM unnest(a.attoptions) WITH ORDINALITY AS av(option,position) WHERE av.option !~ '^pg_attver=[0-9]+
 }):queries;
 const catalog=[];
 for(const [kind,sql] of portableQueries){
  const q=await client.query(sql);
  if(!Array.isArray(q?.rows)||q.rows.some(r=>typeof r?.value!=='string'))throw Error('Incomplete catalog observation.');
  const values=q.rows.map(r=>r.value).sort();
  catalog.push([kind,values]);
 }
 const sequenceNames=await client.query("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S'");
 if(!Array.isArray(sequenceNames?.rows)||sequenceNames.rows.some(r=>typeof r?.name!=='string'||!r.name||r.name.includes('\0')))throw Error('Incomplete sequence inventory.');
 const names=sequenceNames.rows.map(r=>r.name).sort();
 if(new Set(names).size!==names.length||names.length!==catalog.find(([kind])=>kind==='sequence-definitions')[1].length)throw Error('Sequence inventory differs.');
 const sequences=[];
 for(const name of names){
  const q=await client.query('SELECT last_value::text AS value,is_called FROM public.'+quoteIdent(name));
  const row=q?.rows?.[0];
  if(q?.rows?.length!==1||typeof row?.value!=='string'||! /^-?\d+$/.test(row.value)||typeof row.is_called!=='boolean')throw Error('Incomplete sequence state.');
  sequences.push([name,row.value,row.is_called]);
 }
 const result={schema,...(portable?{profile:'restore-portable-v1'}:{}),catalogDigest:catalogHash(portable?['restore-portable-v1',catalog]:schema===1?catalog:[schema,catalog]),sequenceDigest:catalogHash(sequences),catalogCount:catalog.reduce((n,[,v])=>n+v.length,0),sequenceCount:names.length};
 if(!validRecoveryCatalog(result))throw Error('Invalid recovery catalog fingerprint.');
 return result;
}

// Live upload inventory for interrupted-start comparison. Never follows links,
// writes files or publishes filenames. The caller holds native maintenance locks.
const sameUploadPath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const sameUploadStat=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs','mode','nlink'].every(k=>a[k]===b[k]);
const uploadStat=p=>lstat(p,{bigint:true});
export function validRecoveryUploads(v){
 return v?.schema===1&&catalogHex(v.digest)&&Number.isSafeInteger(v.fileCount)&&v.fileCount>=0&&Number.isSafeInteger(v.directoryCount)&&v.directoryCount>=1;
}
export function compareRecoveryUploads(expected,actual){
 if(!validRecoveryUploads(actual))throw Error('Invalid observed upload evidence.');
 if(expected===undefined)return 'baseline-unavailable';
 if(!validRecoveryUploads(expected))throw Error('Invalid retained upload evidence.');
 return expected.digest===actual.digest&&expected.fileCount===actual.fileCount&&expected.directoryCount===actual.directoryCount?'matched':'different';
}
export async function fingerprintRecoveryUploads(root,{signal,assertActive=async()=>{}}={}){
 if(typeof root!=='string'||!isAbsolute(root)||typeof assertActive!=='function')throw Error('Absolute upload root required.');
 const check=async()=>{if(signal?.aborted)throw Error('Upload observation interrupted.');await assertActive();if(signal?.aborted)throw Error('Upload observation interrupted.');};
 const records=[],observed=[];
 let fileCount=0,directoryCount=0;
 async function walk(p,relative,depth){
  await check();
  if(depth>64||records.length>=100000)throw Error('Upload inventory limit exceeded.');
  const before=await uploadStat(p);
  if(!sameUploadPath(await realpath(p),p)||before.isSymbolicLink())throw Error('Unsafe upload path.');
  if(before.isDirectory()){
   directoryCount++;
   const names=(await readdir(p)).sort();
   records.push(['directory',relative]);
   for(const name of names)await walk(join(p,name),relative?relative+'/'+name:name,depth+1);
   if(JSON.stringify((await readdir(p)).sort())!==JSON.stringify(names))throw Error('Upload directory changed.');
   observed.push({p,before,names});
  }else if(before.isFile()&&before.nlink===1n){
   const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    if(!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(256*1024);
    let count=0n;
    for(;;){
     const {bytesRead}=await fd.read(buffer,0,buffer.length,null);
     if(!bytesRead)break;
     hash.update(buffer.subarray(0,bytesRead));count+=BigInt(bytesRead);
     if(count>before.size||signal?.aborted)throw Error('Upload file changed or observation interrupted.');
    }
    if(count!==before.size||!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    records.push(['file',relative,count.toString(),hash.digest('hex')]);fileCount++;
    observed.push({p,before});
   }finally{await fd.close();}
  }else throw Error('Unsupported upload entry.');
  if(!sameUploadStat(before,await uploadStat(p))||!sameUploadPath(await realpath(p),p))throw Error('Upload entry changed.');
 }
 await walk(root,'',0);
 for(const item of observed){
  if(!sameUploadStat(item.before,await uploadStat(item.p))||!sameUploadPath(await realpath(item.p),item.p)||item.names&&JSON.stringify((await readdir(item.p)).sort())!==JSON.stringify(item.names))throw Error('Upload inventory changed.');
 }
 await check();
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}

// Convert a streamed Windows ZIP inventory to exactly the live tree digest.
// The Windows backup writer includes the top-level uploads directory.
export function fingerprintArchivedUploads(entries){
 if(!Array.isArray(entries)||entries.length>100000)throw Error('Invalid archive inventory.');
 const nodes=new Map([['',{kind:'directory',children:new Set()}]]),explicit=new Set(),casePaths=new Map([['','']]);
 function add(relative,kind,size,digest){
  const key=relative.toLowerCase();
  if(casePaths.has(key)&&casePaths.get(key)!==relative)throw Error('Ambiguous archive path.');
  casePaths.set(key,relative);
  const existing=nodes.get(relative);
  if(existing){if(existing.kind!==kind)throw Error('Conflicting archive path.');return;}
  if(nodes.size>=100000)throw Error('Archive inventory limit exceeded.');
  const slash=relative.lastIndexOf('/'),parent=slash<0?'':relative.slice(0,slash),name=relative.slice(slash+1);
  if(parent)add(parent,'directory');
  if(nodes.get(parent)?.kind!=='directory')throw Error('Conflicting archive parent.');
  nodes.get(parent).children.add(name);
  nodes.set(relative,kind==='directory'?{kind,children:new Set()}:{kind,size,digest});
 }
 for(const entry of entries){
  if(typeof entry?.name!=='string'||entry.name.length>32767||!['file','directory'].includes(entry.kind))throw Error('Invalid archive entry.');
  const name=entry.name.replaceAll('\\','/');
  const parts=name.replace(/\/$/,'').split('/');
  if(parts[0]!=='uploads'||parts.length>65||parts.some(v=>!v||v==='.'||v==='..'||/[\x00-\x1f<>:"|?*]/.test(v)||/[. ]$/.test(v)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)))throw Error('Unsafe archive path.');
  const relative=parts.slice(1).join('/');
  if(explicit.has(relative)||(!relative&&entry.kind!=='directory')||(entry.kind==='directory')!==name.endsWith('/'))throw Error('Duplicate or malformed archive entry.');
  explicit.add(relative);
  if(entry.kind==='file'&&(typeof entry.size!=='string'||! /^\d+$/.test(entry.size)||!catalogHex(entry.digest)))throw Error('Invalid archive file evidence.');
  add(relative,entry.kind,entry.size,entry.digest);
 }
 // A truly empty ZIP may be emitted for an empty uploads directory.
 const records=[];let fileCount=0,directoryCount=0;
 function visit(relative){
  const v=nodes.get(relative);
  if(v.kind==='directory'){
   records.push(['directory',relative]);directoryCount++;
   for(const name of [...v.children].sort())visit(relative?relative+'/'+name:name);
  }else{records.push(['file',relative,v.size,v.digest]);fileCount++;}
 }
 visit('');
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}
 ORDER BY av.position),ARRAY[]::text[]) ELSE a.attoptions END,");
  }
  return [kind,sql];
 }):queries;
 const catalog=[];
 for(const [kind,sql] of portableQueries){
  const q=await client.query(sql);
  if(!Array.isArray(q?.rows)||q.rows.some(r=>typeof r?.value!=='string'))throw Error('Incomplete catalog observation.');
  const values=q.rows.map(r=>r.value).sort();
  catalog.push([kind,values]);
 }
 const sequenceNames=await client.query("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S'");
 if(!Array.isArray(sequenceNames?.rows)||sequenceNames.rows.some(r=>typeof r?.name!=='string'||!r.name||r.name.includes('\0')))throw Error('Incomplete sequence inventory.');
 const names=sequenceNames.rows.map(r=>r.name).sort();
 if(new Set(names).size!==names.length||names.length!==catalog.find(([kind])=>kind==='sequence-definitions')[1].length)throw Error('Sequence inventory differs.');
 const sequences=[];
 for(const name of names){
  const q=await client.query('SELECT last_value::text AS value,is_called FROM public.'+quoteIdent(name));
  const row=q?.rows?.[0];
  if(q?.rows?.length!==1||typeof row?.value!=='string'||! /^-?\d+$/.test(row.value)||typeof row.is_called!=='boolean')throw Error('Incomplete sequence state.');
  sequences.push([name,row.value,row.is_called]);
 }
 const result={schema,...(portable?{profile:'restore-portable-v1'}:{}),catalogDigest:catalogHash(portable?['restore-portable-v1',catalog]:schema===1?catalog:[schema,catalog]),sequenceDigest:catalogHash(sequences),catalogCount:catalog.reduce((n,[,v])=>n+v.length,0),sequenceCount:names.length};
 if(!validRecoveryCatalog(result))throw Error('Invalid recovery catalog fingerprint.');
 return result;
}

// Live upload inventory for interrupted-start comparison. Never follows links,
// writes files or publishes filenames. The caller holds native maintenance locks.
const sameUploadPath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const sameUploadStat=(a,b)=>['dev','ino','size','mtimeNs','ctimeNs','mode','nlink'].every(k=>a[k]===b[k]);
const uploadStat=p=>lstat(p,{bigint:true});
export function validRecoveryUploads(v){
 return v?.schema===1&&catalogHex(v.digest)&&Number.isSafeInteger(v.fileCount)&&v.fileCount>=0&&Number.isSafeInteger(v.directoryCount)&&v.directoryCount>=1;
}
export function compareRecoveryUploads(expected,actual){
 if(!validRecoveryUploads(actual))throw Error('Invalid observed upload evidence.');
 if(expected===undefined)return 'baseline-unavailable';
 if(!validRecoveryUploads(expected))throw Error('Invalid retained upload evidence.');
 return expected.digest===actual.digest&&expected.fileCount===actual.fileCount&&expected.directoryCount===actual.directoryCount?'matched':'different';
}
export async function fingerprintRecoveryUploads(root,{signal,assertActive=async()=>{}}={}){
 if(typeof root!=='string'||!isAbsolute(root)||typeof assertActive!=='function')throw Error('Absolute upload root required.');
 const check=async()=>{if(signal?.aborted)throw Error('Upload observation interrupted.');await assertActive();if(signal?.aborted)throw Error('Upload observation interrupted.');};
 const records=[],observed=[];
 let fileCount=0,directoryCount=0;
 async function walk(p,relative,depth){
  await check();
  if(depth>64||records.length>=100000)throw Error('Upload inventory limit exceeded.');
  const before=await uploadStat(p);
  if(!sameUploadPath(await realpath(p),p)||before.isSymbolicLink())throw Error('Unsafe upload path.');
  if(before.isDirectory()){
   directoryCount++;
   const names=(await readdir(p)).sort();
   records.push(['directory',relative]);
   for(const name of names)await walk(join(p,name),relative?relative+'/'+name:name,depth+1);
   if(JSON.stringify((await readdir(p)).sort())!==JSON.stringify(names))throw Error('Upload directory changed.');
   observed.push({p,before,names});
  }else if(before.isFile()&&before.nlink===1n){
   const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    if(!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(256*1024);
    let count=0n;
    for(;;){
     const {bytesRead}=await fd.read(buffer,0,buffer.length,null);
     if(!bytesRead)break;
     hash.update(buffer.subarray(0,bytesRead));count+=BigInt(bytesRead);
     if(count>before.size||signal?.aborted)throw Error('Upload file changed or observation interrupted.');
    }
    if(count!==before.size||!sameUploadStat(before,await fd.stat({bigint:true})))throw Error('Upload file changed.');
    records.push(['file',relative,count.toString(),hash.digest('hex')]);fileCount++;
    observed.push({p,before});
   }finally{await fd.close();}
  }else throw Error('Unsupported upload entry.');
  if(!sameUploadStat(before,await uploadStat(p))||!sameUploadPath(await realpath(p),p))throw Error('Upload entry changed.');
 }
 await walk(root,'',0);
 for(const item of observed){
  if(!sameUploadStat(item.before,await uploadStat(item.p))||!sameUploadPath(await realpath(item.p),item.p)||item.names&&JSON.stringify((await readdir(item.p)).sort())!==JSON.stringify(item.names))throw Error('Upload inventory changed.');
 }
 await check();
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}

// Convert a streamed Windows ZIP inventory to exactly the live tree digest.
// The Windows backup writer includes the top-level uploads directory.
export function fingerprintArchivedUploads(entries){
 if(!Array.isArray(entries)||entries.length>100000)throw Error('Invalid archive inventory.');
 const nodes=new Map([['',{kind:'directory',children:new Set()}]]),explicit=new Set(),casePaths=new Map([['','']]);
 function add(relative,kind,size,digest){
  const key=relative.toLowerCase();
  if(casePaths.has(key)&&casePaths.get(key)!==relative)throw Error('Ambiguous archive path.');
  casePaths.set(key,relative);
  const existing=nodes.get(relative);
  if(existing){if(existing.kind!==kind)throw Error('Conflicting archive path.');return;}
  if(nodes.size>=100000)throw Error('Archive inventory limit exceeded.');
  const slash=relative.lastIndexOf('/'),parent=slash<0?'':relative.slice(0,slash),name=relative.slice(slash+1);
  if(parent)add(parent,'directory');
  if(nodes.get(parent)?.kind!=='directory')throw Error('Conflicting archive parent.');
  nodes.get(parent).children.add(name);
  nodes.set(relative,kind==='directory'?{kind,children:new Set()}:{kind,size,digest});
 }
 for(const entry of entries){
  if(typeof entry?.name!=='string'||entry.name.length>32767||!['file','directory'].includes(entry.kind))throw Error('Invalid archive entry.');
  const name=entry.name.replaceAll('\\','/');
  const parts=name.replace(/\/$/,'').split('/');
  if(parts[0]!=='uploads'||parts.length>65||parts.some(v=>!v||v==='.'||v==='..'||/[\x00-\x1f<>:"|?*]/.test(v)||/[. ]$/.test(v)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)))throw Error('Unsafe archive path.');
  const relative=parts.slice(1).join('/');
  if(explicit.has(relative)||(!relative&&entry.kind!=='directory')||(entry.kind==='directory')!==name.endsWith('/'))throw Error('Duplicate or malformed archive entry.');
  explicit.add(relative);
  if(entry.kind==='file'&&(typeof entry.size!=='string'||! /^\d+$/.test(entry.size)||!catalogHex(entry.digest)))throw Error('Invalid archive file evidence.');
  add(relative,entry.kind,entry.size,entry.digest);
 }
 // A truly empty ZIP may be emitted for an empty uploads directory.
 const records=[];let fileCount=0,directoryCount=0;
 function visit(relative){
  const v=nodes.get(relative);
  if(v.kind==='directory'){
   records.push(['directory',relative]);directoryCount++;
   for(const name of [...v.children].sort())visit(relative?relative+'/'+name:name);
  }else{records.push(['file',relative,v.size,v.digest]);fileCount++;}
 }
 visit('');
 return {schema:1,digest:catalogHash(records),fileCount,directoryCount};
}
