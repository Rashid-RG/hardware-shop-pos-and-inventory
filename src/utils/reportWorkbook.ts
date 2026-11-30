import {rsNextwardLogoBase64,rsNextwardWorkbookWidth,rsNextwardWorkbookHeight} from './rsNextwardPrintLogo';
import { buildReportChart, nativeChartXml } from './reportChart';
import { BusinessReport, reportBrand, downloadReport, safeReportLogo } from './businessReport';
import type { StoreSettings } from '../types';
import { invoiceFooter } from './invoiceFooter';

// Minimal uncompressed ZIP writer for OpenXML. No remote libraries or executable formulas.
const enc=new TextEncoder();
const xml=(v:unknown)=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const crcTable=Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc(b:Uint8Array){let c=0xffffffff;for(const n of b)c=crcTable[(c^n)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(entries:Record<string,string|Uint8Array>){
  const chunks:Uint8Array[]=[];const directory:Uint8Array[]=[];let offset=0,centralSize=0;
  for(const [name,content] of Object.entries(entries)){
    const n=enc.encode(name),b=typeof content==='string'?enc.encode(content):content;
    const local=new Uint8Array(30+n.length),l=new DataView(local.buffer),checksum=crc(b);
    l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint32(14,checksum,true);l.setUint32(18,b.length,true);l.setUint32(22,b.length,true);l.setUint16(26,n.length,true);local.set(n,30);
    const central=new Uint8Array(46+n.length),d=new DataView(central.buffer);
    d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint32(16,checksum,true);d.setUint32(20,b.length,true);d.setUint32(24,b.length,true);d.setUint16(28,n.length,true);d.setUint32(42,offset,true);central.set(n,46);
    chunks.push(local,b);directory.push(central);offset+=local.length+b.length;centralSize+=central.length;
  }
  const end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,directory.length,true);e.setUint16(10,directory.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
  return new Blob([...chunks,...directory,end].map(b=>new Uint8Array(b).buffer),{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships', pkg='http://schemas.openxmlformats.org/package/2006/relationships';
function col(i:number){let n=i+1,s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;}
function cell(v:string|number,i:number,r:number,style:number){const ref=col(i)+r;return typeof v==='number'&&Number.isFinite(v)?'<c r="'+ref+'" s="'+style+'"><v>'+v+'</v></c>':'<c r="'+ref+'" s="'+style+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';}
function row(n:number,values:(string|number)[],style:(i:number)=>number,height=22){return '<row r="'+n+'" ht="'+height+'" customHeight="1">'+values.map((v,i)=>cell(v,i,n,style(i))).join('')+'</row>';}
const styles='<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red](#,##0.00)"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="12"/><name val="Calibri"/></font><font><b/><color rgb="FF152945"/><sz val="20"/><name val="Calibri"/></font><font><b/><color rgb="FF152945"/><sz val="12"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF152945"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F4F8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFD66B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="3" fillId="4" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
export async function buildBusinessWorkbook(report:BusinessReport,settings:StoreSettings){
 const brand=reportBrand(settings),logo=safeReportLogo(brand.logo);let png:Uint8Array|undefined;
 if(logo){try{const image=new Image();image.src=logo;await image.decode();const canvas=document.createElement('canvas');canvas.width=160;canvas.height=100;const ctx=canvas.getContext('2d')!;const scale=Math.min(160/image.width,100/image.height);ctx.drawImage(image,(160-image.width*scale)/2,(100-image.height*scale)/2,image.width*scale,image.height*scale);const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));if(blob)png=new Uint8Array(await blob.arrayBuffer());}catch{/* profile text remains available */}}
 // Size detailed records for real values, not just column headings. Keep
 // long identifiers and addresses wrapped, without truncating their cell data.
 const columnWidths=report.headers.map((h,i)=>{
  const baseline=/customer id|supplier id|reference|invoice no|product code/i.test(h)?30:/shop name|customer|supplier|address|description|notes/i.test(h)?28:15;
  const longest=report.rows.reduce((max,r)=>Math.max(max,...String(r[i]??'').split(/\r?\n/).map(line=>Array.from(line).length)),0);
  return Math.min(48,Math.max(baseline,h.length+5,longest+3));
 });
 const detailHeight=(r:(string|number)[])=>{
  const lines=Math.max(1,...report.headers.map((_,i)=>String(r[i]??'').split(/\r?\n/).reduce((n,line)=>n+Math.max(1,Math.ceil(Array.from(line).length/Math.max(1,Math.floor((columnWidths[i]-3)*0.8)))),0)));
  return Math.min(409,Math.max(24,lines*16+8));
 };
 const endCol=col(Math.max(1,report.headers.length-1));
 // A4 worksheet printing: fit the width, let rows flow onto as many pages as needed.
 const pageSetup='<pageMargins left="0.3" right="0.3" top="0.45" bottom="0.45" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>';
 const pageProperties='<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>';
 const footer='<headerFooter><oddFooter>'+xml('&L'+brand.name+'&R'+invoiceFooter.credit+' | &P / &N')+'</oddFooter></headerFooter>';
 const summaryRows=[row(1,[brand.name],()=>2,32),row(2,[brand.address],()=>0),row(3,[brand.phone],()=>0),row(5,[report.title],()=>2,30),row(6,[report.period],()=>0),row(7,['Generated: '+new Date().toLocaleString()],()=>0),row(9,['Metric','Value'],()=>1),...((report.summary||[]).map((m,i)=>row(i+10,[m.label,m.value],j=>j===0?3:typeof m.value==='number'&&/LKR/i.test(m.label)?6:0,26))),row(11+(report.summary?.length||0),['Records',report.rows.length],()=>3),row(13+(report.summary?.length||0),[invoiceFooter.credit],()=>0)];
 const chart=buildReportChart(report),chartStart=17+(report.summary?.length||0);
 if(chart){summaryRows.push(row(chartStart-2,[chart.title],()=>2,30),row(chartStart-1,['Category',chart.label],()=>1),...chart.points.map((p,i)=>row(chartStart+i,[p.name,p.value],j=>j===0?4:chart.label.includes('LKR')?5:4,26)));}
 const summary='<worksheet xmlns="'+ns+'" xmlns:r="'+rel+'">'+pageProperties+'<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="2" width="30" customWidth="1"/><col min="3" max="5" width="20" customWidth="1"/></cols><sheetData>'+summaryRows.join('')+'</sheetData>'+pageSetup+footer+'<drawing r:id="rId1"/>'+'</worksheet>';
 const details='<worksheet xmlns="'+ns+'" xmlns:r="'+rel+'">'+pageProperties+'<sheetViews><sheetView workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+report.headers.map((h,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+columnWidths[i]+'" customWidth="1"/>').join('')+'</cols><sheetData>'+row(1,[brand.name],()=>2,30)+row(2,[report.title+' | '+report.period],()=>0)+row(3,[invoiceFooter.credit],()=>0)+row(4,report.headers,()=>1,32)+report.rows.map((r,i)=>row(i+5,r,j=>report.moneyColumns?.includes(j)?(i%2?6:5):(i%2?7:4),detailHeight(r))).join('')+'</sheetData><autoFilter ref="A4:'+endCol+Math.max(4,report.rows.length+4)+'"/>'+pageSetup+footer+'<drawing r:id="rId1"/></worksheet>';
 const entries:Record<string,string|Uint8Array>={
 '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'+'<Default Extension="png" ContentType="image/png"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/drawings/drawing2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'+(chart?'<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>':'')+'</Types>',
 '_rels/.rels':'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="Overview" sheetId="1" r:id="rId1"/><sheet name="Detailed records" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="1">\'Detailed records\'!$1:$4</definedName></definedNames></workbook>',
 'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
 'xl/styles.xml':styles,'xl/worksheets/sheet1.xml':summary,'xl/worksheets/sheet2.xml':details};
 if(png){entries['xl/media/logo.png']=png;entries['xl/worksheets/_rels/sheet1.xml.rels']='<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/drawing" Target="../drawings/drawing1.xml"/></Relationships>';entries['xl/drawings/_rels/drawing1.xml.rels']='<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/image" Target="../media/logo.png"/></Relationships>';entries['xl/drawings/drawing1.xml']='<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+rel+'"><xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="1524000" cy="952500"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Company logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>';}
 if(chart){
  const drawing='xl/drawings/drawing1.xml',relationships='xl/drawings/_rels/drawing1.xml.rels';
  const anchor='<xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="6600000" cy="'+Math.max(2600000,Math.min(5200000,1250000+chart.points.length*360000))+'"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Report analysis"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>';
  if(!png){
   entries['xl/worksheets/_rels/sheet1.xml.rels']='<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/drawing" Target="../drawings/drawing1.xml"/></Relationships>';
   entries[drawing]='<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+rel+'"></xdr:wsDr>';
   entries[relationships]='<Relationships xmlns="'+pkg+'"></Relationships>';
  }
  entries[drawing]=String(entries[drawing]).replace('</xdr:wsDr>',anchor+'</xdr:wsDr>');
  entries[relationships]=String(entries[relationships]).replace('</Relationships>','<Relationship Id="rId2" Type="'+rel+'/chart" Target="../charts/chart1.xml"/></Relationships>');
  entries['xl/charts/chart1.xml']=nativeChartXml(chart,chartStart);
 }
 // Embed the shared parent-brand artwork in both sheets, independently of the shop logo and chart.
 const drawing='xl/drawings/drawing1.xml',relationships='xl/drawings/_rels/drawing1.xml.rels';
 const drawingRoot='<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+rel+'">';
 const relRoot='<Relationships xmlns="'+pkg+'">';
 const sheetDrawing=(n:number)=>relRoot+'<Relationship Id="rId1" Type="'+rel+'/drawing" Target="../drawings/drawing'+n+'.xml"/></Relationships>';
 const imageRel='<Relationship Id="rId3" Type="'+rel+'/image" Target="../media/rs-nextward.png"/>';
 const imageAnchor=(column:number,offset:number)=>'<xdr:oneCellAnchor><xdr:from><xdr:col>'+column+'</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>'+offset+'</xdr:rowOff></xdr:from><xdr:ext cx="'+rsNextwardWorkbookWidth+'" cy="'+rsNextwardWorkbookHeight+'"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="RS Nextward logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
 entries['xl/media/rs-nextward.png']=Uint8Array.from(atob(rsNextwardLogoBase64),c=>c.charCodeAt(0));
 entries['xl/worksheets/_rels/sheet1.xml.rels']=sheetDrawing(1);
 entries[drawing]=String(entries[drawing]||drawingRoot+'</xdr:wsDr>').replace('</xdr:wsDr>',imageAnchor(4,0)+'</xdr:wsDr>');
 entries[relationships]=String(entries[relationships]||relRoot+'</Relationships>').replace('</Relationships>',imageRel+'</Relationships>');
 entries['xl/worksheets/_rels/sheet2.xml.rels']=sheetDrawing(2);
 entries['xl/drawings/drawing2.xml']=drawingRoot+imageAnchor(Math.max(1,report.headers.length-1),0)+'</xdr:wsDr>';
 entries['xl/drawings/_rels/drawing2.xml.rels']=relRoot+imageRel+'</Relationships>';
 return zip(entries);
}

export async function exportBusinessWorkbook(report:BusinessReport,settings:StoreSettings){
 downloadReport(await buildBusinessWorkbook(report,settings),report.filename+'.xlsx');
}
