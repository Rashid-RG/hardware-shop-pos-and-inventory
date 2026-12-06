// Offline publisher preparation. Does not sign or publish automatically.
// The release owner must separately establish exact CI artifact provenance.
import {writeFile,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute,sep,dirname} from 'node:path';
import {createToolkitInventory} from './windows-maintenance-toolkit-inventory.mjs';
try{
 const [root,version,commit,sourceArchiveDigest,output,...extra]=process.argv.slice(2);
 if(!root||!output||extra.length)throw Error('Usage: node prepare-windows-toolkit-inventory.mjs ROOT VERSION COMMIT SOURCE_SHA256 OUTPUT');
 const project=await realpath(resolve(root)),target=resolve(output);
 const parent=await realpath(dirname(target));
 const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 if(!same(parent,dirname(target)))throw Error('Use a plain output directory.');
 const rel=relative(project,target);
 if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw Error('Manifest output must remain outside toolkit tree.');
 const manifest=await createToolkitInventory(project,{version,commit,sourceArchiveDigest});
 await writeFile(target,manifest,{flag:'wx',mode:0o600});
 console.log('Toolkit inventory prepared. Not signed, published or authorized.');
}catch(error){console.error(error.message);process.exitCode=1;}
