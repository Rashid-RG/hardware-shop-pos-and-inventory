// Pure recovery decision: observations must come from independent hash verification.
 // Never authorizes application activation, database changes, or deletion of the backup.
export function reviewBootstrapTransition({journal,active,retained,candidate}={}){
 const blocked={action:'manual-review',migrationComplete:false,activationAllowed:false};
 if(!['prepared','switching','committed'].includes(journal)||
 !['legacy','replacement','missing','invalid'].includes(active)||
 !['legacy','missing','invalid'].includes(retained)||
 !['replacement','missing','invalid'].includes(candidate))return blocked;
 if([active,retained,candidate].includes('invalid'))return blocked;
 const result=(action,migrationComplete=false)=>({action,migrationComplete,activationAllowed:false});
 if(journal==='prepared'&&active==='legacy'&&retained==='missing'&&candidate==='replacement')return result('retain-before-switch');
 if(journal==='switching'){
  if(active==='legacy'&&retained==='missing'&&candidate==='replacement')return result('retain-before-switch');
  if(active==='missing'&&retained==='legacy')return result('restore-legacy');
  if(active==='replacement'&&retained==='legacy'&&candidate==='missing')return result('verify-before-commit');
  if(active==='legacy'&&retained==='legacy')return result('verify-restored-legacy');
 }
 if(journal==='committed'&&active==='replacement'&&retained==='legacy'&&candidate==='missing')return result('retain-verified-legacy',true);
 return blocked;
}
