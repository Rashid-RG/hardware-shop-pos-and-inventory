import {crc32,inflateSync} from 'node:zlib';

// Only the small, non-interlaced RGB/RGBA PNG produced by the setup canvas.
// Do not accept external URLs, file paths, SVG or unbounded compressed pixels.
export function setupLogo(value){
 if(value===undefined||value==='')return '';
 const invalid=()=>{throw Error('Choose a valid business logo or remove it to continue.');};
 if(typeof value!=='string'||value.length>30000||!value.startsWith('data:image/png;base64,'))invalid();
 const encoded=value.slice(22),png=Buffer.from(encoded,'base64');
 if(png.toString('base64')!==encoded||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')invalid();
 let stride=0,height=0;
 const chunks=[];
 for(let pos=8;pos+12<=png.length;){
   const n=png.readUInt32BE(pos),end=pos+8+n;
   if(end+4>png.length||crc32(png.subarray(pos+4,end))!==png.readUInt32BE(end))invalid();
   const type=png.toString('latin1',pos+4,pos+8),bytes=png.subarray(pos+8,end);
   if(pos===8){
     if(type!=='IHDR'||n!==13||bytes[8]!==8||![2,6].includes(bytes[9])||bytes[10]||bytes[11]||bytes[12])invalid();
     const width=bytes.readUInt32BE(0);
     height=bytes.readUInt32BE(4);
     if(!width||!height||width>640||height>640)invalid();
     stride=1+width*(bytes[9]===6?4:3);
   }else if(type==='IDAT')chunks.push(bytes);
   else if(type==='IEND'){
     if(n||end+4!==png.length||!chunks.length)invalid();
     let raw;
     try{raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:stride*height});}catch{invalid();}
     if(raw.length!==stride*height)invalid();
     for(let i=0;i<raw.length;i+=stride)if(raw[i]>4)invalid();
     return value;
   }else if(!['sRGB','pHYs','gAMA','cHRM'].includes(type))invalid();
   pos=end+4;
 }
 invalid();
}
