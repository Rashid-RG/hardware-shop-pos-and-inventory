// Disposable desktop renderer. No POS listener, installed profile or external
// provider. A test supplies only the actions supported by its isolated fixture.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';

export async function desktopFlow(scenario,fixture,handle){
 const token=randomUUID(),profile=await mkdtemp(join(tmpdir(),'ars-chrome-'));
 let browser,timer,resolve,reject;
 const done=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const server=createServer();
 try{
  const bundle=await build({entryPoints:['tests/ui/desktop-actions.tsx'],bundle:true,write:false,
   define:{'process.env.NODE_ENV':'"production"',ARS_FIXTURE:JSON.stringify({scenario,token,...fixture})}});
  server.on('request',async(req,res)=>{
   try{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'");
    if(req.headers.host!==host)return res.writeHead(403).end();
    if(req.method==='GET'&&req.url==='/'+token)return res.writeHead(200,{'Content-Type':'text/html'}).end(
     '<!doctype html><meta charset="utf-8"><main></main><script src="/'+token+'.js"></script>');
    if(req.method==='GET'&&req.url==='/'+token+'.js')return res.writeHead(200,{'Content-Type':'application/javascript'}).end(bundle.outputFiles[0].contents);
    if(req.headers.authorization!=='Bearer '+token)return res.writeHead(403).end();
    let raw='';
    for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Oversized fixture request');}
    const body=raw?JSON.parse(raw):{};
    if(req.url==='/done'){
     res.writeHead(204).end();
     return body.ok===true?resolve():reject(Error(scenario+' desktop check failed at '+body.step));
    }
    const result=await handle(req.method,req.url,body);
    if(result.disconnect){
     // Cut the reply after headers so the browser observes a partial response
     // instead of transparently retrying a stale keep-alive connection.
     res.writeHead(200,{'Content-Type':'application/json','Content-Length':32});
     res.write('{',()=>res.destroy());
     return;
    }
    res.writeHead(result.status||200,{'Content-Type':'application/json'}).end(JSON.stringify(result.data));
   }catch(error){res.destroy();reject(error);}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  browser=spawn('google-chrome',['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
   '--disable-sync','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port+'/'+token],{stdio:'ignore'});
  browser.once('error',reject);
  browser.once('exit',code=>reject(Error('Desktop browser exited early: '+code)));
  timer=setTimeout(()=>reject(Error(scenario+' desktop timeout')),60000);
  await done;
 }finally{
  clearTimeout(timer);
  if(browser?.pid&&browser.exitCode===null){
   const exited=once(browser,'exit');
   browser.kill();
   await exited;
  }
  server.close();server.closeAllConnections();
  await rm(profile,{recursive:true,force:true,maxRetries:4});
 }
}
