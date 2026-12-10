// Source-controlled acceptance lock. Never infer acceptance from a caller,
// environment variable, local receipt or successful unit test.
export const migrationExecutionAccepted=false;
export function assertMigrationExecutionAccepted(){
 if(!migrationExecutionAccepted)throw Error('Signed Windows migration acceptance is not complete; live execution is disabled.');
}
export function validateMigrationExecutionConfirmation(confirmation,recoveryId){
 const recovering=recoveryId!==undefined;
 if(recovering&&(typeof recoveryId!=='string'||!/^[a-f0-9]{32}$/.test(recoveryId)))throw Error('Exact migration recovery identifier required.');
 if(confirmation!==(recovering?'RECOVER VERIFIED COORDINATOR MIGRATION':'INSTALL VERIFIED COORDINATOR MIGRATION'))throw Error('Explicit migration approval required.');
 return true;
}
