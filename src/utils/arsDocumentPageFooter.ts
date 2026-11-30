import {rsNextwardLogoBuffer,rsNextwardPrintWidth} from './rsNextwardPrintLogo.ts';
import {invoiceFooter} from './invoiceFooter.ts';

/** Requires buffered pages and a 40 pt content margin plus reserved footer space. */
export function finishArsDocumentPages(doc:PDFKit.PDFDocument,shopName:string){
 const pages=doc.bufferedPageRange();
 for(let i=0;i<pages.count;i++){
  doc.switchToPage(pages.start+i);
  const bottom=doc.page.margins.bottom;
  doc.page.margins.bottom=0;
  const left=40,right=doc.page.width-40,y=doc.page.height-51;
  doc.strokeColor('#000000').lineWidth(.5).moveTo(left,y-6).lineTo(right,y-6).stroke();
  doc.font('Helvetica').fontSize(8).fillColor('#000000').text(shopName+' | Page '+(i+1)+' of '+pages.count,left,y,{width:right-left-150,lineBreak:false});
  doc.font('Helvetica-Bold').fontSize(8).text(invoiceFooter.credit,right-150,y,{width:150,align:'right',lineBreak:false});
  doc.image(rsNextwardLogoBuffer(),right-rsNextwardPrintWidth,y+12,{width:rsNextwardPrintWidth});
  doc.page.margins.bottom=bottom;
 }
 doc.end();
}
