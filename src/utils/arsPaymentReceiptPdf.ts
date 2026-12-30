import {collectionNote,receiptCheque,type CustomerChequeRow} from './customerChequeCoverage.ts';
import {receiptNumber} from './receiptReference.ts';
import {billContacts} from './billContacts.ts';
import {finishArsDocumentPages} from './arsDocumentPageFooter.ts';
import PDFDocument from 'pdfkit';
import { arsPrintLogoPath, isArsPrintBrand, arsDisplayName } from './arsPrintLogo.ts';
import type { CustomerCreditPayment } from '../types';

const money=(n:number)=>'Rs. '+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export function renderArsPaymentReceiptPdf(payment:CustomerCreditPayment,shopName:string,logo:Buffer|null,contact?:{address?:string;phone?:string;email?:string;invoiceCompanyMeta?:{supportEmail?:string}},
  context:{staffName?:string;cheques?:CustomerChequeRow[]}={}):Promise<Buffer>{
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margins:{top:40,left:40,right:40,bottom:85},bufferPages:true,info:{Title:'Payment receipt '+receiptNumber(payment.id),Author:arsDisplayName(shopName)}});
    const chunks:Buffer[]=[];
    doc.on('data',(chunk:Buffer)=>chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',()=>resolve(Buffer.concat(chunks)));
    const width=doc.page.width-80;
    doc.fillColor('#000000').strokeColor('#000000');
    if(!logo&&isArsPrintBrand(shopName)){
      doc.save().translate(40,40).scale(48/615).translate(-245,-320).path(arsPrintLogoPath).fill('#000000','even-odd').restore();
    }else if(logo){try{doc.image(logo,40,40,{fit:[60,48]});}catch{/* text header remains */}}
    doc.font('Helvetica-Bold').fontSize(19).text(arsDisplayName(shopName),110,40,{width:width-70});
    doc.y=Math.max(doc.y+3,66);
    for(const row of billContacts(contact?.address,contact?.phone,contact?.invoiceCompanyMeta?.supportEmail||contact?.email)){
      doc.save().translate(110,doc.y).scale(0.4).path(row.path).lineWidth(2).stroke('#000000').restore();
      doc.font(row.label==='Phone'?'Helvetica-Bold':'Helvetica').fontSize(9).text(row.values.join(' / '),124,doc.y,{width:width-84});
      doc.y+=3;
    }
    doc.y=Math.max(doc.y+12,110);
    const rule=()=>{const y=doc.y;doc.moveTo(40,y).lineTo(40+width,y).lineWidth(0.7).stroke();doc.y=y+12;};
    const field=(label:string,value:string,bold=false)=>{doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(bold?12:10);const labelWidth=width*.44,valueWidth=width-labelWidth-10;const h=Math.max(doc.heightOfString(label+':',{width:labelWidth}),doc.heightOfString(value,{width:valueWidth}));if(doc.y+h+7>doc.page.height-85)doc.addPage();const y=doc.y;doc.text(label+':',40,y,{width:labelWidth});doc.text(value,50+labelWidth,y,{width:valueWidth,align:'right'});doc.y=y+h+7;};
    rule();
    doc.font('Helvetica-Bold').fontSize(16).text('PAYMENT RECEIPT',40,doc.y,{width,align:'center'}).moveDown(0.8);
    field('Receipt number',receiptNumber(payment.id),true);
    const cheque=receiptCheque(payment,context.cheques);
    field('Payment date',String(payment.date).slice(0,10));
    field('Received from',payment.customerName);
    field('Invoice',payment.receiptSnapshot?.invoiceNumber||(payment.invoiceId?'Invoice number unavailable':'Customer account'));
    field('Payment method',payment.paymentMethod);
    if(cheque){
      field('Cheque number',cheque.number);
      field('Issuing bank',cheque.bank);
      field('Clearance date',cheque.day);
    }
    const staff=context.staffName?.trim();
    field('Recorded by',staff&&!staff.includes('@')?staff:'Staff member');
    rule();
    const snapshot=payment.receiptSnapshot;
    if(snapshot?.invoiceTotal!==undefined)field('Invoice total',money(snapshot.invoiceTotal));
    if(snapshot?.previousPayments!==undefined)field('Previous payments',money(snapshot.previousPayments));
    if(snapshot?.returnReduction)field('Sales return credit',money(snapshot.returnReduction));
    field('Amount received',money(payment.amount),true);
    if(snapshot)field(payment.invoiceId?'Invoice balance after payment':'Account balance after payment',money(snapshot.balanceAfter),true);
    else doc.font('Helvetica').fontSize(10).text('Historical balance at collection was not recorded.',40,doc.y,{width}).moveDown();
    const note=collectionNote(payment.note,cheque);
    if(note)field('Notes',note);
    if(doc.y+87>doc.page.height-85)doc.addPage();
    rule();
    doc.y+=16;
    doc.font('Helvetica').fontSize(10).text('Received by: __________________     Customer: __________________',40,doc.y,{width}).moveDown(2);
    doc.text('Thank you for your payment.',40,doc.y,{width,align:'center'}).moveDown(0.5);
    finishArsDocumentPages(doc,arsDisplayName(shopName));
  });
}
