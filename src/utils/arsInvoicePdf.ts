import {billContacts} from './billContacts.ts';
import {savedSaleUnit} from './reporting.ts';
import {savedInvoiceLinePricing} from './invoiceTotals.ts';
import {rsNextwardLogoBuffer,rsNextwardPrintWidth} from './rsNextwardPrintLogo.ts';
import { arsPrintLogoPath, isArsPrintBrand, arsDisplayName } from './arsPrintLogo.ts';
import PDFDocument from 'pdfkit';
import { invoiceFooter } from './invoiceFooter.ts';
import {readCheckoutPaymentSummary} from './mixedCheckout.ts';
import type { SalesTransaction, InvoiceCompanyMeta } from '../types';

type InvoiceMeta = {
  emailCopy?: boolean;
  copyType: string;
  printSequence: number;
  watermarkText: string;
  secondaryWatermarkText?: string;
  printedBy?: string;
  printedAt?: string;
};
type Contact = { address?: string; phone?: string; email?: string; taxRate?: number };
const formatMoney = (amount: number) => 'Rs. ' + amount.toLocaleString('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const safe = (value: unknown, fallback = '-') => String(value ?? '').trim() || fallback;

function invoiceUnit(item: SalesTransaction['items'][number]): string {return savedSaleUnit(item) || '—';}

/** Render the approved ARS invoice; continuous forms repeat the full header and fixed footer. */
export const renderArsInvoicePdf = async (
  tx: SalesTransaction,
  shopName: string,
  meta: InvoiceMeta,
  logo: Buffer | null,
  company?: InvoiceCompanyMeta,
  contact?: Contact,
  paper: 'A4' | 'ARS-240x270' = 'A4',
): Promise<Buffer> => new Promise((resolve, reject) => {
  shopName = arsDisplayName(shopName);
  const continuous = paper === 'ARS-240x270';
  const mm = (value: number) => value * 72 / 25.4;
  const pageWidth = continuous ? mm(240) : 595.28;
  const pageHeight = continuous ? mm(270) : 841.89;
  const doc = new PDFDocument({
    size: continuous ? [pageWidth, pageHeight] : 'A4', layout: 'portrait', margin: 0, bufferPages: true,
    info: { Title: 'Invoice ' + tx.invoiceNumber, Author: shopName },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);
  try {
  // Map the reference layout into the measured continuous form, without stretching glyphs.
  // LQ-310 calibration: the 90% physical test printed the full right edge,
  // while 100% at 210 mm clipped it. Keep a 185 mm content width and
  // an 11 mm PDF left inset to leave extra room on the observed right boundary.
  // Retain full page height and native font sizes; do not scale the entire page.
  const left = 26, right = 569, width = right - left;
  const physicalLeft = continuous ? mm(11) : left;
  const physicalWidth = continuous ? mm(185) : width;
  const xScale = physicalWidth / width;
  const px = (x: number) => physicalLeft + (x - left) * xScale;
  const pw = (w: number) => w * xScale;
  const rowFont = continuous ? 9.2 : 8.6;
  const ink = '#000000', rule = '#000000';
  type Align = 'left' | 'center' | 'right';
  const text = (value: string, x: number, y: number, w: number, size = 10,
    bold = false, align: Align = 'left', color = ink) => {
    const font=bold?'Helvetica-Bold':'Helvetica';
    doc.font(font).fontSize(size);
    const available=pw(w),measured=doc.widthOfString(value);
    // Preserve saved identifiers and financial amounts. A fixed field may
    // shrink modestly but must never spill into its neighbour.
    const fitted=measured>available?Math.max(7,Math.min(size,size*available/measured)):size;
    doc.font(font).fontSize(fitted).fillColor(color);
    if(/[\r\n]/.test(value)||doc.widthOfString(value)>available+.01)throw Error('Invoice fixed field exceeds printable width. Shorten contact details or request layout review.');
    doc.text(value, px(x), y, {width:available,align,lineBreak:false});
  };
  const line = (x: number, y: number, x2: number, y2: number) =>
    doc.moveTo(px(x), y).lineTo(px(x2), y2).lineWidth(0.6).strokeColor(rule).stroke();
  const outline = (x: number, y: number, w: number, h: number) =>
    doc.roundedRect(px(x), y, pw(w), h, 4).lineWidth(0.8).strokeColor(rule).stroke();
  const field = (name: string, value: string, x: number, y: number, key: number, w: number) => {
    text(name, x, y, key, 9);
    text(':', x + key, y, 8, 9);
    text(value, x + key + 12, y, w - key - 12, 9, false);
  };
  const sectionIcon = (kind: 'person' | 'calendar' | 'note', x: number, y: number) => {
    doc.save().translate(x, y).lineWidth(1.2).strokeColor(ink).fillColor(ink);
    if (kind === 'person') {
      doc.circle(6, 3, 2.7).fill();
      doc.roundedRect(0, 7, 12, 5, 2).fill();
    } else if (kind === 'calendar') {
      doc.roundedRect(0, 2, 12, 10, 1).stroke();
      doc.moveTo(0, 5).lineTo(12, 5).moveTo(3, 0).lineTo(3, 3).moveTo(9, 0).lineTo(9, 3).stroke();
      for (const dx of [3, 7]) doc.rect(dx, 7, 2, 2).fill();
    } else {
      doc.path('M1 0 L8 0 L12 4 L12 13 L1 13 Z M8 0 L8 4 L12 4 M3 7 L10 7 M3 10 L8 10').stroke();
    }
    doc.restore();
  };
  // Saved tax amount is authoritative. The current shop rate is not historical evidence.
  // Physical sample (2026-12-03): the header and final signature/footer
  // should sit nearer the paper edges at 100% scale. Keep a fixed bottom
  // zone and at least 5 mm nominal clearance for its lowest rule and page
  // number baseline. The actual printer feed offset must be verified in shop.
  // Preserve A4, horizontal calibration, and the flexible item body.
  const footerY = continuous ? pageHeight - mm(22) : 768;
  const pageNumberOffset = continuous ? 42 : 44;
  const footerRuleEndOffset = continuous ? 47 : 50;
  const showDiscount = Number(tx.discountAmount || 0) !== 0;
  const showTax = Number(tx.tax || 0) !== 0;
  const paymentArrangement=readCheckoutPaymentSummary(tx.wholesaleMeta?.checkoutPaymentSummary,tx.total);
  const summaryBoxHeight = Math.max(70, 8 + 22 + 16 * (1 + Number(showDiscount) + Number(showTax) + (paymentArrangement?5:tx.paymentMethod === 'Cash' ? 0 : 2)));
  // Reserve the final-page signature area and handwriting space above it.
  const signatureY = footerY - 44;
  const noticeHeight = meta.emailCopy ? 56 : 0;
  const summaryHeight = 9 + summaryBoxHeight + 72 + noticeHeight;
  const issued = new Date(tx.date).toLocaleString('en-GB', {timeZone:'Asia/Colombo',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true});
  const emailLabel = meta.emailCopy ? meta.copyType.toUpperCase().replace(/^ORIGINAL COPY$/, 'DIGITAL COPY') : '';
  const title = (Number(tx.tax || 0) > 0 && company?.vatRegistrationNo ? 'TAX INVOICE' : 'CUSTOMER INVOICE') + (meta.emailCopy ? ' - '+emailLabel : '');
  const wrap = (value:string,x:number,y:number,w:number,size=9,bold=false) => {
    doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(ink);
    const h=doc.heightOfString(value,{width:pw(w)});
    // Preflight before drawing so PDFKit cannot silently add a page while
    // rendering an exceptionally long company/customer header.
    if(!Number.isFinite(h)||y+h>footerY-24)throw Error('Invoice header or notes exceed printable area. Shorten contact details.');
    doc.text(value,px(x),y,{width:pw(w)});
    return y+h;
  };
  // The latest full physical print shows spare top-of-form clearance.
  // Move the complete repeated header 6 mm higher, not to the paper edge:
  // the first header field remains about 11.6 mm from the PDF page top.
  const headerOffset = continuous ? mm(6) : 0;
  const itemBottom=footerY-6;
  const finalItemBottom=footerY-summaryHeight;
  const header = (continued:boolean) => {
    // A4 retains its compact continuation design. Tractor-feed invoices repeat
    // the complete first-page header at the same coordinates on every sheet.
    if(continued&&!continuous){
      text(shopName,left,19+headerOffset,260,13,true);
      text(title+' (CONTINUED)',300,19+headerOffset,269,10,true,'right');
      text(tx.invoiceNumber,left,37+headerOffset,260,10,true);
      text(safe(tx.customerName),300,37+headerOffset,269,9,false,'right');
      text('Sales Rep.: '+safe(tx.salesRepName,'Not recorded'),left,51+headerOffset,270,9);
      if(tx.paymentMethod==='Credit Account'&&tx.creditDueDate&&/^\d{4}-\d{2}-\d{2}$/.test(tx.creditDueDate))
        text('Due Date: '+tx.creditDueDate.split('-').reverse().join('/'),300,51+headerOffset,269,9,false,'right');
      line(left,65+headerOffset,right,65+headerOffset);
      return 76+headerOffset;
    }
    if(!logo&&isArsPrintBrand(shopName)){
      doc.save().translate(px(left),18+headerOffset).scale(39/615).translate(-245,-320)
        .path(arsPrintLogoPath).fill(ink,'even-odd').restore();
    }else if(logo){try{doc.image(logo,px(left),16+headerOffset,{fit:[48,48]});}catch{/* name remains */}}
    let leftY=wrap(arsDisplayName(safe(company?.companyLegalName,shopName)),83,16+headerOffset,225,15,true)+3;
    for(const row of billContacts(contact?.address,contact?.phone,company?.supportEmail||contact?.email)){
      doc.save().translate(px(83),leftY).scale(0.4).path(row.path).lineWidth(2).stroke(ink).restore();
      const bold=row.label==='Phone';
      doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(9);
      let lineText='';
      for(const value of row.values){
        const proposed=lineText?lineText+' / '+value:value;
        if(lineText&&doc.widthOfString(proposed)>pw(212)){
          leftY=wrap(lineText,96,leftY,212,9,bold)+1;
          lineText=value;
        }else lineText=proposed;
      }
      leftY=wrap(lineText,96,leftY,212,9,bold)+3;
    }
    outline(322,16+headerOffset,247,19);
    text(title,322,19+headerOffset,247,11,true,'center');
    field('Invoice No',tx.invoiceNumber,326,41+headerOffset,57,243);
    field('Issued At',issued,326,54+headerOffset,57,243);
    field('Payment',safe(tx.paymentMethod),326,67+headerOffset,57,243);
    field('Currency','LKR (Rs.)',326,80+headerOffset,57,243);
    const boundary=Math.max(leftY,94+headerOffset)+5;
    line(left,boundary,right,boundary);
    let cy=wrap('Customer: '+safe(tx.customerName,'Walk-in Customer'),left,boundary+7,270,10,true)+2;
    cy=wrap('Address: '+safe(tx.customerAddress),left,cy,270,9)+2;
    cy=wrap('Phone: '+safe(tx.customerPhone),left,cy,270,9);
    let ry=wrap('Sales Rep.: '+safe(tx.salesRepName,'Not recorded'),310,boundary+7,259,9)+2;
    ry=wrap('Line items: '+tx.items.length,310,ry,259,9)+2;
    if(tx.paymentMethod==='Credit Account'&&tx.creditDueDate&&/^\d{4}-\d{2}-\d{2}$/.test(tx.creditDueDate))ry=wrap('Due Date: '+tx.creditDueDate.split('-').reverse().join('/'),310,ry,259,9);
    return Math.max(cy,ry)+9;
  };
  const hasDiscount=tx.items.some(i=>Number(i.discount||0)>0||Number(i.discountAmount||0)>0);
  const cols=hasDiscount?[left,46,114,225,310,341,367,438,498,right]:[left,46,128,256,361,393,421,494,right];
  const headings=hasDiscount?['#','Product Code','Item Name','Description','U/M','Qty','Rate','Discount','Amount']:['#','Product Code','Item Name','Description','U/M','Qty','Rate','Amount'];
  const alignments:Align[]=hasDiscount?['center','left','left','left','center','center','right','right','right']:['center','left','left','left','center','center','right','right'];
  let tableTop=0,bodyStart=0;
  const tableStart=(continued:boolean)=>{
    tableTop=header(continued);
    headings.forEach((name,i)=>text(name,cols[i]+3,tableTop+4,cols[i+1]-cols[i]-6,8.5,true,alignments[i]));
    bodyStart=tableTop+17;
    if(bodyStart>=itemBottom)throw Error('Invoice header exceeds printable area. Shorten company or customer contact details.');
    line(left,bodyStart,right,bodyStart);
    return bodyStart;
  };
  const closeTable=(bottom:number)=>doc.rect(px(left),tableTop,pw(width),bottom-tableTop).lineWidth(.7).strokeColor(rule).stroke();
  const rows=tx.items.map((item,index)=>{
    const gross=Number(item.quantity)*Number(item.sellingPrice);
    const percentAdjusted=gross*(1-Number(item.discount||0)/100);
    const fixed=Math.min(percentAdjusted,Math.max(0,Number(item.discountAmount||0)));
    // Match the checkout calculation and its per-line cent rounding order.
    const lineAmount=tx.wholesaleMeta?.lineMathVersion===1?savedInvoiceLinePricing(item,1).lineTotal:Math.round(Math.max(0,percentAdjusted-fixed)*100)/100;
    const discount=Math.round((gross-lineAmount)*100)/100;
    const values=[String(index+1),safe(item.variantSku),safe(item.productName),String(item.invoiceDescription||'').trim(),invoiceUnit(item),String(item.quantity),formatMoney(Number(item.sellingPrice)),...(hasDiscount?[discount?formatMoney(discount):'-']:[]),formatMoney(lineAmount)];
    // Keep code and monetary fields on a single line when possible; long
    // values still wrap rather than being clipped or silently abbreviated.
    const padding=continuous?2:3;
    const fontSizes=values.map((value,i)=>{
      if(!continuous||![1,5,6,values.length-1,...(hasDiscount?[7]:[])].includes(i))return rowFont;
      doc.font(i===values.length-1?'Helvetica-Bold':'Helvetica').fontSize(rowFont);
      const measured=doc.widthOfString(value);
      const space=pw(cols[i+1]-cols[i]-padding*2);
      return measured>space?Math.max(8,Math.min(rowFont,rowFont*space/measured)):rowFont;
    });
    const height=Math.max(13,Math.ceil(Math.max(...values.map((v,i)=>doc.font(i===values.length-1?'Helvetica-Bold':'Helvetica').fontSize(fontSizes[i]).heightOfString(v,{width:pw(cols[i+1]-cols[i]-padding*2)}))))+3);
    return {values,height,fontSizes,padding};
  });
  let y=tableStart(false);
  rows.forEach(({values,height,fontSizes,padding},index)=>{
    // Move the last row to a fresh page when that also accommodates totals.
    // An unusually tall row that cannot share a page with totals gets its
    // own printable page; totals then occupy a clearly identified final page.
    const last=index===rows.length-1;
    const fitsWithSummaryOnFresh=continuous?bodyStart+height<=finalItemBottom:true;
    const limit=last&&fitsWithSummaryOnFresh?finalItemBottom:itemBottom;
    if(y+height>limit&&y>bodyStart){closeTable(y);doc.addPage();y=tableStart(true);}
    if(y+height>itemBottom)throw Error('Invoice item text is too long for a single page.');
    values.forEach((value,i)=>doc.font(i===values.length-1?'Helvetica-Bold':'Helvetica').fontSize(fontSizes[i]).fillColor(ink)
      .text(value,px(cols[i]+padding),y+1.5,{width:pw(cols[i+1]-cols[i]-padding*2),align:alignments[i]}));
    y+=height;
  });
  closeTable(y);
  if(y+summaryHeight>footerY){doc.addPage();y=header(true);if(continuous){text('Invoice totals — continued',left,y,width,10,true);y+=15;}}
  if(y+summaryHeight>footerY)throw Error('Invoice summary exceeds printable area. Shorten company or customer contact details.');
  const top=y+9;
  outline(left,top,264,summaryBoxHeight);
  text('Notes',left+8,top+5,248,10,true);
  wrap('Goods once sold will be exchanged only with original invoice and management approval.',left+8,top+20,248,9);
  text('Thank you for your business.',left+8,top+summaryBoxHeight-17,248,9);
  const knownPaid = tx.paymentMethod === 'Credit Account' ? 0
    : tx.cashReceived != null ? Math.min(Number(tx.total), Math.max(0, Number(tx.cashReceived)))
    : String(tx.paymentStatus || '').toUpperCase() === 'PAID' ? Number(tx.total) : null;
  const discountLabel = tx.wholesaleMeta?.invoiceDiscountMode === 'percent'
    ? 'Discount (' + Number(tx.wholesaleMeta.invoiceDiscountPercent || 0) + '%)'
    : tx.wholesaleMeta?.invoiceDiscountMode === 'amount' ? 'Discount (Fixed)' : 'Discount';
  const summary = [
    ['Subtotal', formatMoney(tx.subtotal)],
    ...(showDiscount ? [[discountLabel, formatMoney(tx.discountAmount || 0)]] : []),
    ...(showTax ? [['Tax (saved amount)', formatMoney(tx.tax || 0)]] : []),
    ['Total', formatMoney(tx.total)],
    ...(paymentArrangement?[
      ['Cash at Issue',formatMoney(paymentArrangement.cash)],['Bank at Issue',formatMoney(paymentArrangement.bankTransfer)],['Pending Cheques',formatMoney(paymentArrangement.pendingCheques)],['Other Credit',formatMoney(paymentArrangement.otherCredit)],['Due at Issue',formatMoney(paymentArrangement.outstandingAtIssue)]
    ]:tx.paymentMethod === 'Cash'
      ? []
      : [['Amount Paid', knownPaid == null ? 'Not recorded' : formatMoney(knownPaid)], ['Balance Due', knownPaid == null ? 'Not recorded' : formatMoney(Math.max(0, tx.total - knownPaid))]]),
  ];
  outline(304, top, 265, summaryBoxHeight);
  let summaryY = top + 4;
  summary.forEach(([name, amount]) => {
    const isTotal = name === 'Total';
    const emphasized = isTotal || name === 'Amount Paid' || name === 'Balance Due' || name === 'Due at Issue';
    const rowHeight = isTotal ? 22 : 16;
    if (isTotal) {
      line(304, summaryY, 569, summaryY);
      if (tx.paymentMethod !== 'Cash') line(304, summaryY + rowHeight, 569, summaryY + rowHeight);
    }
    const size = isTotal ? 13 : 10;
    const yy = summaryY + (isTotal ? 4 : 2);
    text(name, 314, yy, 124, size, emphasized, 'left', ink);
    text(amount, 439, yy, 120, size, true, 'right', ink);
    summaryY += rowHeight;
  });
  if (meta.emailCopy) {
    // Leave the existing handwriting space intact on the final sheet.
    const noticeY = footerY - 72 - noticeHeight + 6;
    const navy = '#14263E';
    doc.save();
    doc.rect(px(left), noticeY, pw(width), 46).lineWidth(1).stroke(navy);
    doc.rect(px(left), noticeY, pw(width), 18).fill(navy);
    doc.rect(px(left), noticeY, pw(5), 18).fill('#F6BE32');
    text('SYSTEM-GENERATED ELECTRONIC COPY', left+11, noticeY+4, 315, 10, true, 'left', '#FFFFFF');
    text('FOR YOUR RECORDS', left+332, noticeY+5, width-342, 8.5, true, 'right', '#FFFFFF');
    text('This invoice was automatically generated and sent by email.', left+11, noticeY+21, width-22, 10, true);
    text('This copy does not contain a handwritten signature. Please retain the original printed invoice for your records.', left+11, noticeY+33, width-22, 9);
    doc.restore();
  }
  ['Prepared By', 'Received By', 'Authorized By'].forEach((title, i) => {
    const x = left + i * width / 3;
    doc.moveTo(px(x+18), signatureY).lineTo(px(x+width/3-18), signatureY).lineWidth(0.9).strokeColor(ink).stroke();
    text(title, x, signatureY+5, width/3, 10, true, 'center');
    text(i === 1 ? 'Customer' : shopName, x, signatureY+19, width/3, 9, false, 'center');
  });
  const range = doc.bufferedPageRange();
  for (let page = 0; page < range.count; page++) {
    doc.switchToPage(range.start + page);
    if (meta.emailCopy) {
      // Center on the printable area, including on offset tractor-feed forms.
      const cx = physicalLeft + physicalWidth / 2;
      const cy = pageHeight / 2;
      doc.save().rotate(-43, {origin: [cx, cy]});
      doc.font('Helvetica-Bold').fillColor('#14263E');
      const stamp = (label: string, size: number, offset: number, opacity: number) => {
        doc.fontSize(size).fillOpacity(opacity);
        doc.text(label, cx - doc.widthOfString(label) / 2, cy + offset, {lineBreak: false});
      };
      stamp('DIGITAL COPY', 84, -56, 0.14);
      stamp('VERIFY BEFORE PAYMENT', 31, 25, 0.21);
      doc.restore();
    }
    line(left, footerY, right, footerY);
    text('Printed by ' + shopName + '.', left, footerY+6, 363, 10, true);
    // Fixed footer regions do not depend on the number or height of rows.
    doc.font('Helvetica').fontSize(8).fillColor(ink).text(invoiceFooter.goods + ' ' + invoiceFooter.thanks,
      px(left), footerY+20, {width: pw(355)});
    text(`Page ${page+1} of ${range.count}`, left, footerY+pageNumberOffset, 110, 7);
    line(400, footerY+8, 400, footerY+footerRuleEndOffset);
    text('Powered by RS Nextward', 411, footerY+6, 158, 8, false, 'right');
    doc.image(rsNextwardLogoBuffer(),px(right)-rsNextwardPrintWidth,footerY+21,{width:rsNextwardPrintWidth});
  }
  doc.end();
  } catch(error) {doc.destroy();reject(error);}
});
