import PDFDocument from 'pdfkit';
import {runEpson,validEpsonPaper,validEpsonQueue,epsonMessage} from './epsonInvoice.mjs';

export function calibrationPage(paper){
 if(!validEpsonPaper(paper))throw Error('Choose an invoice form.');
 const [width,height]=paper==='A4'?[210,297]:[240,270];
 const mm=n=>n*72/25.4;
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:[mm(width),mm(height)],margin:0,bufferPages:true,
   info:{Title:'ARS printer alignment test'}});
  const chunks=[];
  doc.on('error',reject).on('data',b=>chunks.push(b)).on('end',()=>resolve(Buffer.concat(chunks)));
  doc.lineWidth(0.65).rect(mm(15),mm(15),mm(width-30),mm(height-30)).stroke();
  const label=(value,y,size=11)=>doc.fontSize(size).text(value,mm(21),mm(y),{lineBreak:false});
  doc.font('Helvetica-Bold');
  label('ARS   /   PRINTER TEST',24,18);
  label('SAMPLE ONLY    -    NO SALE RECORDED',36);
  doc.font('Helvetica');
  label('Epson LQ-310     |     '+width+' x '+height+' mm     |     '+(paper==='A4'?'Single sheet':'Tractor feed'),48);
  label('The border should be 15 mm from each edge. Check the scale below.',60);
  doc.moveTo(mm(22),mm(80)).lineTo(mm(122),mm(80));
  for(let n=0;n<=10;n++)doc.moveTo(mm(22+10*n),mm(76)).lineTo(mm(22+10*n),mm(84));
  doc.stroke();
  label('100 mm',87);
  doc.font('Courier');
  label('Item                           Qty       Unit price       Amount',110,10);
  label('Sample item                      2           125.00       250.00',120,10);
  label('End of test page. Check alignment and paper advance.',height-27,10);
  doc.end();
 });
}

// No sale, invoice, print audit or customer data. Never retry an uncertain print.
export async function printCalibration(input,send=runEpson){
 if(!input||Object.keys(input).sort().join(',')!=='confirmation,paper,queue'||
    input.confirmation!=='PRINT ONE TEST PAGE'||!validEpsonPaper(input.paper)||!validEpsonQueue(input.queue))
  return {ok:false,error:'Select a verified printer and confirm one test page.'};
 const pdf=await calibrationPage(input.paper);
 try{
  const r=await send(input.paper,input.queue,pdf);
  if(r?.ok===true&&r.sent===true&&r.queue===input.queue&&r.paper===input.paper)
   return {ok:true,message:'Test page queued. Check the border, ruler and paper feed.'};
  return {ok:false,error:epsonMessage(r?.code||'uncertain')};
 }catch{return {ok:false,error:epsonMessage('uncertain')};}
}
