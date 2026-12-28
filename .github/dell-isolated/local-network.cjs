// Restrict application TCP connections to the private TEST database.
const {Socket}=require('node:net');
const connect=Socket.prototype.connect;
Socket.prototype.connect=function(...args){
 const v=Array.isArray(args[0])?args[0][0]:args[0];
 const h=typeof v==='object'?v.host:args[1],p=typeof v==='object'?v.port:v;
 if(h!=='127.0.0.1'||Number(p)!==45471)throw Error('External service unavailable in ARS Isolated TEST.');
 return connect.apply(this,args);
};
