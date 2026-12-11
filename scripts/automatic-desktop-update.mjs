// Background preparation is not authorization to install. The native
// coordinator still owns all shutdown, backup, release and recovery gates.
const stable=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
export function createAutomaticDesktopUpdate({download,allowed}){
 let attempted;
 return Object.freeze({
  observe(offer){
   if(!allowed()||offer?.state!=='available'||!stable(offer.version)||attempted===offer.version)return false;
   // Never interfere with an explicit manual operation or resume a cancelled
   // or failed attempt repeatedly while the operator is using the POS.
   const current=download.status();
   if(current.phase!=='idle'&&!(current.version!==offer.version&&['build-staged','backup-ready'].includes(current.phase)))return false;
   if(!download.prepareOneClick(offer.version))return false;
   attempted=offer.version;
   return true;
  },
  readyVersion(offer){
   if(!allowed()||offer?.state!=='available'||!stable(offer.version))return null;
   const current=download.status();
   return current.version===offer.version&&['build-staged','backup-ready'].includes(current.phase)?offer.version:null;
  }
 });
}
