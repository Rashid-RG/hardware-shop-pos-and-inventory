// Materialize only committed TEST sources. Never edit the working installation,
// copy its .env, run an installer, sign a release or contact a provider.
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {workersOrigin} from '../cloud/production/boundary.mjs';

export function reviewPackage(pkg,label){
 if(pkg.name!=='hardware-shop-pos-and-inventory'||pkg.arsWindowsTestMailProtocol!=='staging-owner-v1'||
    pkg.arsWindowsPreparedRuntime!=='production-v1'||['arsWindowsInvoiceProtocol','arsWindowsRecoveryProtocol',
    'arsProductionWorkersSubdomain','arsWindowsServiceReview'].some(k=>Object.hasOwn(pkg,k)))
  throw Error('Expected the unmodified TEST service profile');
 workersOrigin('account-recovery',label);
 const {arsWindowsTestMailProtocol,arsWindowsAutomaticUpdateProtocol,...base}=pkg;
 return {...base,arsWindowsServiceReview:'disabled-v1',arsProductionWorkersSubdomain:label,
  arsWindowsInvoiceProtocol:'production-invoices-v1',arsWindowsRecoveryProtocol:'production-recovery-v1'};
}

// Build metadata only. Desktop opt-ins, owner IDs and secrets are never exported.
export function servicePackage(pkg,label){
 if(pkg.version!=='1.1.22'||pkg.arsWindowsAutomaticUpdateProtocol!=='fresh-registered-v1'||
    Object.hasOwn(pkg,'arsWindowsPhoneProtocol'))throw Error('Use the original 1.1.22 TEST source.');
 const {arsWindowsServiceReview,...base}=reviewPackage(pkg,label);
 return {...base,arsWindowsAutomaticUpdateProtocol:pkg.arsWindowsAutomaticUpdateProtocol,arsWindowsPhoneProtocol:'recovery-only-v1'};
}
export function exportReview(root,destination,label,service=false){
 const dir=resolve(destination);
 const localEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
 const git=(args,env=localEnv)=>execFileSync('git',args,{cwd:root,encoding:'utf8',env}).trim();
 if(git(['branch','--show-current'])!==(service?'codex/ars-1119-services-test':'codex/windows-erp-resume-test'))throw Error('Expected TEST branch');
 const commit=git(['rev-parse','HEAD']);
 if(git(['show',commit+':scripts/prepare-desktop-service-review.mjs']).replaceAll('\r\n','\n')!==readFileSync(fileURLToPath(import.meta.url),'utf8').replaceAll('\r\n','\n').trim())
  throw Error('Use the committed review script');
 const pkg=(service?servicePackage:reviewPackage)(JSON.parse(git(['show',commit+':package.json'])),label);
 const parent=realpathSync(resolve(dir,'..'));
 if((parent+sep).toLowerCase().startsWith((realpathSync(root)+sep).toLowerCase()))throw Error('Choose a new directory outside the checkout');
 const temp=mkdtempSync(join(tmpdir(),'ars-review-index-'));
 try{
  const env={...localEnv,GIT_INDEX_FILE:join(temp,'index')};
  git(['read-tree',commit],env);
  if(git(['ls-files','--stage'],env).split('\n').some(row=>!/^100(644|755) /.test(row)||/\t(?:.*\/)?\.env(?:$|\.(?!example$|sample$))/.test(row)))
   throw Error('Review linked files or environment files before exporting');
  mkdirSync(dir);
  git(['checkout-index','--all','--prefix='+dir.split(sep).join('/')+'/'],env);
  const lock=JSON.parse(readFileSync(join(dir,'package-lock.json'),'utf8'));
  if(lock.version!==pkg.version||lock.packages?.['']?.version!==pkg.version)throw Error('Lockfile version mismatch');
  writeFileSync(join(dir,'package.json'),JSON.stringify(pkg,null,2)+'\n');
  return {commit,version:pkg.version,dir,services:service?'requires-private-configuration':'disabled'};
 }finally{rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const service=process.argv.length===5&&process.argv[4]==='--service-1120';
 if(!service&&process.argv.length!==4)throw Error('Expected a new output directory and a public workers.dev account label');
 console.log(exportReview(fileURLToPath(new URL('../',import.meta.url)),process.argv[2],process.argv[3],service));
}
