// Run recovery fixtures in real time over a loopback-only origin. Chromium's
// virtual clock can exhaust a test budget while strict disk IO is pending.
const http=require('node:http'),path=require('node:path'),{spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function runRecoveryBrowser(code,dir,phases=['']){
 let receive;
 const reportScript=`<script>(()=>{const send=window.fetch.bind(window);const timer=setInterval(()=>{const d=document.body.dataset;if(d.result||d.error){clearInterval(timer);send('/report',{method:'POST',body:JSON.stringify({phase:location.hash.slice(1),result:d.result,error:d.error})});}},20);})()</script>`;
 const server=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/report'){
   let body='';req.on('data',data=>body+=data);
   req.on('end',()=>{try{receive?.(JSON.parse(body));}catch(error){receive?.({error:error.message});}res.end('ok');});
  }else if(req.url==='/fixture.js'){
   res.setHeader('Content-Type','text/javascript');res.end(code);
  }else{
   res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><main></main>'+reportScript+'<script src="/fixture.js"></script>');
  }
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  for(const phase of phases){
   const url='http://127.0.0.1:'+server.address().port+'/#'+phase;
   const browser=spawn(process.env.ARS_CHROME||'google-chrome',['--headless','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+path.join(dir,'profile'),url],{detached:true,stdio:['ignore','ignore','pipe']});
   let stderr='',devtools='';
   browser.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-5000);devtools=devtools||stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1];});
   const done=new Promise(resolve=>{browser.once('exit',resolve);browser.once('error',resolve);});
   try{
    const result=await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error((phase||'fixture')+' timed out: '+stderr)),60000);
     receive=value=>{clearTimeout(timer);resolve(value);};
     browser.once('exit',()=>{clearTimeout(timer);reject(Error((phase||'fixture')+' Chrome exited: '+stderr));});
     browser.once('error',error=>{clearTimeout(timer);reject(error);});
    });
    assert.equal(result.phase,phase,result.error);
    assert.equal(result.result,'passed',phase+' '+(result.error||'Fixture did not finish'));
    if(phase)console.log('First-login resume check passed: '+phase);
   }finally{
    receive=undefined;
    // Ordinary restart tests close Chrome through DevTools. The separate
    // crash regression explicitly SIGKILLs its own isolated process group.
    if(devtools&&browser.exitCode===null)try{
     const socket=new WebSocket(devtools);
     await Promise.race([new Promise(resolve=>{socket.addEventListener('open',()=>{socket.send(JSON.stringify({id:1,method:'Browser.close'}));resolve();},{once:true});socket.addEventListener('error',resolve,{once:true});}),sleep(1000)]);
     await Promise.race([done,sleep(4000)]);socket.close();
    }catch{}
    if(browser.pid&&browser.exitCode===null&&browser.signalCode===null){
     try{process.kill(-browser.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
    }
    await done;
   }
  }
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
module.exports={runRecoveryBrowser};
