// Authoritative encrypted device records in a strict IndexedDB transaction.
// The existing localStorage copy is a compatibility mirror, not evidence of
// durable storage. Never import the mirror again after the scoped migration.
const databaseName='ars-encrypted-work-v1',storeName='records';
let opening;
function database(){
 if(!opening)opening=new Promise((resolve,reject)=>{
  if(!globalThis.indexedDB){reject(Error('Durable recovery storage unavailable'));return;}
  const request=globalThis.indexedDB.open(databaseName,1);
  request.onupgradeneeded=()=>request.result.createObjectStore(storeName);
  request.onerror=()=>reject(request.error||Error('Recovery database unavailable'));
  request.onblocked=()=>reject(Error('Recovery database upgrade blocked'));
  request.onsuccess=()=>{
   const db=request.result;
   db.onversionchange=()=>{db.close();opening=undefined;};
   resolve(db);
  };
 }).catch(error=>{opening=undefined;throw error;});
 return opening;
}
function transaction(db,write,run){
 return new Promise((resolve,reject)=>{
  let tx,result;
  try{
   tx=db.transaction(storeName,write?'readwrite':'readonly',write?{durability:'strict'}:undefined);
   if(write&&tx.durability!=='strict'){
    tx.abort();throw Error('Strict recovery durability unavailable');
   }
   tx.oncomplete=()=>resolve(result);
   tx.onabort=()=>reject(tx.error||Error('Recovery transaction aborted'));
   tx.onerror=()=>{}; // An unhandled request error aborts the transaction.
   run(tx.objectStore(storeName),value=>{result=value;},()=>{try{tx.abort();}catch{}});
  }catch(error){try{tx?.abort();}catch{}reject(error);}
 });
}
export async function openDurableWorkRecords(storage,scope){
 const db=await database();
 // Capture only encrypted legacy records in this authenticated key namespace.
 // The marker and every imported record commit together. Another window that
 // has migrated already wins; deleted drafts can never return from a mirror.
 await transaction(db,true,(store,done,abort)=>{
  const marker=store.get(scope);
  marker.onsuccess=()=>{
   try{
    if(marker.result!==undefined)return;
    for(let i=0;i<storage.length;i++){
     const name=storage.key(i);
     if(!name||name===scope||!name.startsWith(scope))continue;
     const record=storage.getItem(name);
     if(record!==null)store.put(record,name);
    }
    store.put(true,scope);
   }catch{abort();}
  };
 });
 const range=()=>IDBKeyRange.bound(scope,scope+'\uffff',true,false);
 return {
  async put(name,record){
   await transaction(db,true,store=>store.put(record,name));
   // Keep older-version readers useful; never treat this mirror as durable.
   try{storage.setItem(name,record);}catch{}
  },
  async remove(name,expected){
   const removed=await transaction(db,true,(store,done)=>{
    const request=store.get(name);
    request.onsuccess=()=>{
     if(expected!==undefined&&request.result!==expected){done(false);return;}
     store.delete(name);done(true);
    };
   });
   if(removed)try{
    if(expected===undefined||storage.getItem(name)===expected)storage.removeItem(name);
   }catch{}
  },
  list(){
   return transaction(db,false,(store,done)=>{
    const rows=[],cursor=store.openCursor(range());
    cursor.onsuccess=()=>{
     if(!cursor.result){done(rows);return;}
     rows.push([cursor.result.key,cursor.result.value]);cursor.result.continue();
    };
   });
  }
 };
}
