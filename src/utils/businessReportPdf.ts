import {rsNextwardLogoBuffer,rsNextwardPrintWidth} from './rsNextwardPrintLogo';
import { arsPrintLogoPath, isArsPrintBrand, arsDisplayName } from './arsPrintLogo';
import PDFDocument from 'pdfkit';
import type { BusinessReport } from './businessReport';
import {reportMetricColumns,formatReportValue,reportColumnWidths,reportGrandTotal} from './businessReportLayout.ts';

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
   const format=(v:string|number,i:number)=>formatReportValue(report,v,i);
   doc.font('Helvetica').fontSize(8);
   const widths=reportColumnWidths(report,width,v=>doc.widthOfString(v));
   const numeric=(i:number)=>report.moneyColumns?.includes(i)||report.rows.some(r=>typeof r[i]==='number');
   let y=0,tablePageTop=0;
   const wrapped=(s:string,x:number,y:number,w:number,size=9,bold=false)=>{doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(ink);const h=doc.heightOfString(s,{width:w,lineGap:1});if(!Number.isFinite(h)||y+h>bottom)throw Error('Report text exceeds printable area. Export Excel for the complete record.');doc.text(s,x,y,{width:w,lineGap:1});return doc.y;};
   const header=()=>{
    if(isArsPrintBrand(brand.name)){doc.save().translate(left,22).scale(45/615).translate(-245,-320).path(arsPrintLogoPath).fill('#000000','even-odd').restore();}
    else if(logo){try{doc.image(logo,left,22,{fit:[54,40]});}catch{text('ARS',left,28,54,20,true,navy);}}
    else text('ARS',left,28,54,20,true,navy);
    const nameEnd=wrapped(brand.name,left+63,23,width-68,17,true);
    const contact=[brand.address,brand.phone].filter(Boolean).join(' | ');
    const contactEnd=contact?wrapped(contact,left+63,nameEnd+3,width-68,8.5):nameEnd;
    const ruleY=Math.max(66,contactEnd+8);
    doc.rect(left,ruleY,width,1).fill(gold);
    const titleEnd=wrapped(report.title,left,ruleY+8,width,14,true);
    y=wrapped(report.period,left,titleEnd+4,width,9)+9;
    if(y>bottom-100)throw Error('Report header is too long for the PDF page.');
    tablePageTop=y;
   };
   doc.font('Helvetica-Bold').fontSize(8);
   const tableHeaderHeight=Math.max(22,...report.headers.map((h,i)=>Math.ceil(doc.heightOfString(h,{width:widths[i]-8,lineGap:1}))+8));
   const tableHeader=()=>{
    if(y+tableHeaderHeight>bottom)throw Error('Report column headings exceed printable area.');
    doc.moveTo(left,y).lineTo(right,y).lineWidth(.8).strokeColor(ink).stroke();
    doc.moveTo(left,y+tableHeaderHeight).lineTo(right,y+tableHeaderHeight).lineWidth(.8).stroke();
    let x=left;
    report.headers.forEach((h,i)=>{doc.font('Helvetica-Bold').fontSize(8).fillColor(ink).text(h,x+4,y+4,{width:widths[i]-8,lineGap:1,align:numeric(i)?'right':'left'});x+=widths[i];});y+=tableHeaderHeight;
   };
   header();
   const metrics=report.summary||[];
   const metricCols=reportMetricColumns(metrics.length);
   for(let i=0;i<metrics.length;i+=metricCols){
    const group=metrics.slice(i,i+metricCols),w=(width-(metricCols-1)*6)/metricCols;
    const measured=group.map(m=>{
     doc.font('Helvetica').fontSize(8);const labelHeight=doc.heightOfString(m.label,{width:w-16,lineGap:1});
     doc.font('Helvetica-Bold').fontSize(13);const valueHeight=doc.heightOfString(format(m.value,-1),{width:w-16,lineGap:1});
     return {labelHeight,valueHeight};
    });
    const height=Math.max(36,...measured.map(m=>m.labelHeight+m.valueHeight+14));
    if(height>bottom-tablePageTop-40)throw Error('Report summary is too long for the PDF page.');
    if(y+height+tableHeaderHeight+10>bottom){doc.addPage();header();}
    group.forEach((m,j)=>{const x=left+j*(w+6);doc.rect(x,y,w,height).lineWidth(0.5).strokeColor(ink).stroke();const labelEnd=wrapped(m.label,x+8,y+5,w-16,8);wrapped(format(m.value,-1),x+8,labelEnd+2,w-16,13,true);});
    y+=height+6;
   }
   if(y+tableHeaderHeight+20>bottom){doc.addPage();header();}
   tableHeader();
   const total=reportGrandTotal(report),rows=total?[...report.rows,total]:report.rows;
   for(let index=0;index<rows.length;index++){
    const isTotal=!!total&&index===rows.length-1;
    const values=report.headers.map((_,i)=>format(rows[index][i]??'',i));
    doc.font(isTotal?'Helvetica-Bold':'Helvetica').fontSize(8);
    const heights=values.map((v,i)=>doc.heightOfString(v,{width:widths[i]-8,lineGap:1}));
    const maxHeight=Math.max(17,...heights.map(h=>Math.ceil(h)+7));
    // Reject oversized rows rather than silently clipping business descriptions.
    const capacity=bottom-tablePageTop-tableHeaderHeight;
    if(maxHeight>capacity){
     throw new Error('A report row is too long for the PDF page. Export Excel for the complete record.');
    }
    if(y+maxHeight>bottom){doc.addPage();header();tableHeader();}
    if(isTotal)doc.moveTo(left,y).lineTo(right,y).lineWidth(.8).strokeColor(ink).stroke();
    doc.moveTo(left,y+maxHeight).lineTo(right,y+maxHeight).lineWidth(isTotal?.8:.35).strokeColor(ink).stroke();
    let x=left;
    values.forEach((v,i)=>{doc.font(isTotal?'Helvetica-Bold':'Helvetica').fontSize(8).fillColor(ink).text(v,x+4,y+3,{width:widths[i]-8,lineGap:1,align:numeric(i)?'right':'left'});x+=widths[i];});
    y+=maxHeight;
   }
   if(!report.rows.length){
    if(y+28>bottom){doc.addPage();header();tableHeader();}
    if(y+28>bottom)throw Error('Report header leaves no printable space for the empty report message.');
    text('No matching records',left,y+12,width,10);
   }
   const range=doc.bufferedPageRange();
   for(let i=0;i<range.count;i++){
    doc.switchToPage(range.start+i);
    const fy=doc.page.height-36;
    doc.rect(left,fy-6,width,1).fill(gold);
    text(brand.name+' | Confidential | '+report.rows.length+' records',left,fy,width*.48,8);
    text('Page '+(i+1)+' of '+range.count,left+width*.48,fy,width*.16,8,false,ink,'right');
    doc.image(rsNextwardLogoBuffer(),right-rsNextwardPrintWidth,fy-3,{width:rsNextwardPrintWidth});
    text('Powered by RS Nextward',right-155,fy+14,155,8,false,ink,'right');
   }
   doc.end();
  }catch(e){doc.destroy();reject(e);}
 });
}
