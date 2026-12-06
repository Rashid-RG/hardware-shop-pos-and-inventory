// Fixed support diagnostic entry. Never accepts install/recover commands.
// Trusted non-elevated launcher independently verifies this complete toolkit
// and the original registered installation before invoking this entry.
import {runOriginalAnchoredPreflight} from './installed-coordinator-entry.mjs';
import {activationStages} from './installed-activation-command.mjs';
let stage='initialization';
const emit=r=>process.stdout.write(JSON.stringify(r)+'\n');
try{
 const [candidateVersion,...extra]=process.argv.slice(2);
 if(extra.length||!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(candidateVersion||''))throw Error('Exact candidate version required.');
 const result=await runOriginalAnchoredPreflight({candidateVersion,onProgress(event){
  if(!Object.hasOwn(activationStages,event.stage))throw Error('Unexpected review stage.');
  stage=event.stage;emit({schema:1,type:'progress',stage,label:activationStages[stage]});
 }});
 if(result.preflightPassed!==true||result.activationAllowed!==false||result.operationalReady!==false)throw Error('Unexpected preflight result.');
 emit({schema:1,type:'result',mode:'review',preflightPassed:true,activationAllowed:false,operationalReady:false});
}catch(error){
 const allowed=['ARS-REVIEW-TIMEOUT','ARS-REVIEW-OUTPUT-LIMIT','ARS-REVIEW-FAILED'];
 emit({schema:1,type:'error',stage,code:allowed.includes(error?.code)?error.code:'ARS-UPDATE-BLOCKED',message:'Read-only update review blocked. No update was activated.'});
 process.exitCode=1;
}
