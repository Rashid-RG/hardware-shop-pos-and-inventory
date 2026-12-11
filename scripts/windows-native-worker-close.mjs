// A timeout before handshake cannot have dispatched lifecycle requests.
// Once the worker has accepted the handshake, never force-kill it: a
// graceful shutdown/restart or durable transaction may be in progress.
export async function closeNativeWorker({child,exit,initializing,graceMs=30000,killMs=5000}){
 const wait=async ms=>{
  let timer;
  try{return await Promise.race([exit.then(value=>({closed:true,value})),new Promise(resolve=>{timer=setTimeout(()=>resolve({closed:false}),ms);})]);}
  finally{clearTimeout(timer);}
 };
 child.stdin.end();
 let result=await wait(graceMs);
 if(result.closed)return result.value;
 if(!initializing)throw Error('Native mutex release unconfirmed; retained maintenance evidence must be reviewed.');
 child.kill();
 result=await wait(killMs);
 if(!result.closed)throw Error('Native initialization termination unconfirmed.');
 return result.value;
}
