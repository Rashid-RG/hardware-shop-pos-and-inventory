// Capability only: routes must still authenticate the local unrestricted owner.
// Never treat an arbitrary external runtime or a readiness-only child as installed.
export function localRecoveryRuntimeAllowed({platform,windowsPilot,bootstrapDisabled,external,production,loopback,managedRuntime,verifiedDesktop,operational}={}){
 if(platform!=='win32'||windowsPilot!==true||bootstrapDisabled!==false)return false;
 if(external===false)return true; // Preserve existing release-local desktop support.
 return external===true&&production===true&&loopback===true&&managedRuntime===true&&verifiedDesktop===true&&operational===true;
}
