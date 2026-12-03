import {rsNextwardLogoBuffer,rsNextwardPrintWidth} from './rsNextwardPrintLogo';
import { arsPrintLogoPath, isArsPrintBrand, arsDisplayName } from './arsPrintLogo';
import PDFDocument from 'pdfkit';
import type { BusinessReport } from './businessReport';

export function renderBusinessReportPdf(report:BusinessReport, brand:{name:string;address:string;phone:string}, logo:Buffer|null):Promise<Buffer>{
 brand={...brand,name:arsDisplayName(brand.name)};
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:'A4',layout:'landscape',margin:0,bufferPages:true,info:{Title:report.title,Author:brand.name,Creator:'RS Nextward'}});
  const chunks:Buffer[]=[];
  doc.on('data',(b:Buffer)=>chunks.push(b));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));
  try {
   const left=32,right=doc.page.width-32,width=right-left,bottom=doc.page.height-48;
   const navy='#000000',gold='#000000',ink='#000000';
   const text=(s:string,x:number,y:number,w:number,size=9,bold=false,color=ink,align:'left'|'right'='left')=>{doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(color).text(s,x,y,{width:w,align,lineBreak:false,ellipsis:true});};
   const format=(v:string|number,i:number)=>typeof v==='number'?v.toLocaleString('en-LK',{minimumFractionDigits:report.moneyColumns?.includes(i)?2:0,maximumFractionDigits:2}):String(v??'');
   const weights=report.headers.map(h=>/description|address|customer|supplier|product|notes|reference/i.test(h)?1.65:1);
   const sum=weights.reduce((a,b)=>a+b,0), widths=weights.map(w=>width*w/sum);
   let y=0,tablePageTop=0;
   const wrapped=(s:string,x:number,y:number,w:number,size=9,bold=false)=>{doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(ink).text(s,x,y,{width:w,lineGap:1});return doc.y;};
   const header=()=>{
    if(isArsPrintBrand(brand.name)){doc.save().translate(left,22).scale(45/615).translate(-245,-320).path(arsPrintLogoPath).fill('#000000','even-odd').restore();}
    else if(logo){try{doc.image(logo,left,22,{fit:[78,45]});}catch{text('ARS',left,28,78,24,true,navy);}}
    else text('ARS',left,28,78,24,true,navy);
    const nameEnd=wrapped(brand.name,left+90,22,width-95,18,true);
    const contactEnd=wrapped([brand.address,brand.phone].filter(Boolean).join(' | '),left+90,nameEnd+4,width-95,9);
    const ruleY=Math.max(72,contactEnd+9);
    doc.rect(left,ruleY,width,1).fill(gold);
    const titleEnd=wrapped(report.title,left,ruleY+12,width,15,true);
    y=wrapped(report.period,left,titleEnd+5,width,9)+12;
    if(y>bottom-100)throw Error('Report header is too long for the PDF page.');
    tablePageTop=y;
   };
   const tableHeader=()=>{
    doc.rect(left,y,width,31).lineWidth(0.7).strokeColor(ink).stroke();let x=left;
    report.headers.forEach((h,i)=>{doc.font('Helvetica-Bold').fontSize(8).fillColor(ink).text(h,x+4,y+5,{width:widths[i]-8,height:24,ellipsis:true});x+=widths[i];});y+=31;
   };
   header();
   const metrics=report.summary||[];
   for(let i=0;i<metrics.length;i+=4){
    const group=metrics.slice(i,i+4),w=(width-24)/4;
    const measured=group.map(m=>{
     doc.font('Helvetica').fontSize(8);const labelHeight=doc.heightOfString(m.label,{width:w-16,lineGap:1});
     doc.font('Helvetica-Bold').fontSize(13);const valueHeight=doc.heightOfString(format(m.value,-1),{width:w-16,lineGap:1});
     return {labelHeight,valueHeight};
    });
    const height=Math.max(44,...measured.map(m=>m.labelHeight+m.valueHeight+21));
    if(height>bottom-tablePageTop-40)throw Error('Report summary is too long for the PDF page.');
    if(y+height+39>bottom){doc.addPage();header();}
    group.forEach((m,j)=>{const x=left+j*(w+8);doc.rect(x,y,w,height).lineWidth(0.5).strokeColor(ink).stroke();const labelEnd=wrapped(m.label,x+8,y+7,w-16,8);wrapped(format(m.value,-1),x+8,labelEnd+4,w-16,13,true);});
    y+=height+8;
   }
   if(y+31>bottom){doc.addPage();header();}
   tableHeader();
   for(let index=0;index<report.rows.length;index++){
    const values=report.headers.map((_,i)=>format(report.rows[index][i]??'',i));
    doc.font('Helvetica').fontSize(8);
    const heights=values.map((v,i)=>doc.heightOfString(v,{width:widths[i]-8,lineGap:1}));
    const maxHeight=Math.max(20,...heights.map(h=>Math.ceil(h)+10));
    // Reject oversized rows rather than silently clipping business descriptions.
    const capacity=bottom-tablePageTop-31;
    if(maxHeight>capacity){
     throw new Error('A report row is too long for the PDF page. Export Excel for the complete record.');
    }
    if(y+maxHeight>bottom){doc.addPage();header();tableHeader();}
    doc.moveTo(left,y+maxHeight).lineTo(right,y+maxHeight).lineWidth(0.35).strokeColor(ink).stroke();
    let x=left;
    values.forEach((v,i)=>{doc.font('Helvetica').fontSize(8).fillColor(ink).text(v,x+4,y+5,{width:widths[i]-8,lineGap:1,align:typeof report.rows[index][i]==='number'?'right':'left'});x+=widths[i];});
    y+=maxHeight;
   }
   if(!report.rows.length)text('No matching records',left,y+12,width,10);
   const range=doc.bufferedPageRange();
   for(let i=0;i<range.count;i++){
    doc.switchToPage(range.start+i);
    const fy=doc.page.height-36;
    doc.rect(left,fy-6,width,1).fill(gold);
    text(brand.name+' | Confidential | '+report.rows.length+' records',left,fy,width/2,8);
    doc.image(rsNextwardLogoBuffer(),right-rsNextwardPrintWidth,fy-3,{width:rsNextwardPrintWidth});
    text('Powered by RS Nextward | Page '+(i+1)+' of '+range.count,left,fy+18,width-105,8,false,ink,'right');
   }
   doc.end();
  }catch(e){doc.destroy();reject(e);}
 });
}
