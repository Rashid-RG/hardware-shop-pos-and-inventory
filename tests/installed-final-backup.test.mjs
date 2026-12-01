import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,appendFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {pinFinalBackup,verifyPinnedFinalBackup} from '../scripts/installed-final-backup.mjs';
const intent={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64)},expected={database:'hardware_pos_ars',systemIdentifier:'12345',databaseOid:'123'};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ars-final-backup-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const folder=join(root,'pinned'),source=join(root,'source');await mkdir(folder);await mkdir(source);
 const stem='ars-hardware_pos_ars-fixture-with-uploads',archive=join(source,stem+'.dump');
 for(const [name,data] of [[stem+'.dump','database fixture'],[stem+'-uploads.zip','uploads fixture']]){await writeFile(join(source,name),data);await writeFile(join(source,name+'.sha256'),createHash('sha256').update(data).digest('hex')+'  '+name+'\n');}
 const controller=new AbortController(),scope={signal:controller.signal,assertActive:async()=>true};
 const args={folder,archive,intent,expected,scope,tables:{products:{rows:1,sha256:'e'.repeat(64)}}};
 return {args,source,folder,stem,controller};
}
test('final archive retains independently verified database and uploads copies and binds them to update',async t=>{
 const f=await fixture(t);const r=await pinFinalBackup(f.args);assert.equal(r.quiesced,true);assert.equal(r.verified,true);
 const options={folder:f.folder,binding:{...intent,backup:r.digest},expected,scope:f.args.scope};
 await rm(f.source,{recursive:true});assert.equal(await verifyPinnedFinalBackup(options),true);
 await assert.rejects(verifyPinnedFinalBackup({...options,binding:{...options.binding,candidate:'f'.repeat(64)}}),/binding mismatch/);
 await appendFile(join(f.folder,f.stem+'-uploads.zip'),'changed');await assert.rejects(verifyPinnedFinalBackup(options),/component mismatch/);
});
test('final backup cannot overwrite existing evidence, omit uploads, or proceed after abort',async t=>{
 const f=await fixture(t);await rm(join(f.source,f.stem+'-uploads.zip'));await assert.rejects(pinFinalBackup(f.args));
 await writeFile(join(f.folder,'partial'),'retained');await assert.rejects(pinFinalBackup(f.args),/empty/);
 f.controller.abort();await assert.rejects(pinFinalBackup(f.args),/protection lost/);
});
