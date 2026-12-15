import {rsNextwardLogoDataUrl,rsNextwardHtmlWidth} from './rsNextwardPrintLogo';
import { arsPrintLogoUrl, isArsPrintBrand, arsDisplayName } from './arsPrintLogo';
import type { StoreSettings } from '../types';
import { invoiceFooter } from './invoiceFooter';
import {reportMetricColumns,reportColumnWeights,reportGrandTotal} from './businessReportLayout';

export type ReportCell = string | number;
export interface BusinessReport {
  title: string;
  filename: string;
  period: string;
  headers: string[];
  rows: ReportCell[][];
  summary?: {label:string; value:ReportCell}[];
  moneyColumns?: number[];
  csvPreamble?: ReportCell[][];
}
export function reportBrand(settings:StoreSettings) {
  const shop=settings.shopProfiles?.find(s=>s.id===settings.activeShopId);
  const name=arsDisplayName(shop?.name?.trim() || (settings.shopProfiles?.length ? '' : settings.storeName?.trim()) || 'Business');
  const fallback=!settings.shopProfiles?.length || !!shop && settings.activeShopId===shop.id && name===arsDisplayName(settings.storeName?.trim()||'');
  return {name,address:shop?.address || (fallback?settings.address:'') || '',phone:shop?.phone || (fallback?settings.phone:'') || '',
    logo:isArsPrintBrand(name)?arsPrintLogoUrl:shop?.logoUrl || (fallback?settings.logoUrl:'') || ''};
}
const escapeHtml=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function buildReportCsv(report:BusinessReport, settings?:StoreSettings) {
  const cell=(value:ReportCell)=>'"'+(typeof value==='string'&&/^[\s\u0000-\u001f]*[=+@-]/.test(value)?"'"+value:String(value??'')).replace(/"/g,'""')+'"';
  return new Blob(['\uFEFF'+[...(settings ? [['Company',reportBrand(settings).name]] : []),...(report.csvPreamble || []),report.headers,...report.rows].map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
}
export function saveReportCsv(report:BusinessReport, settings?:StoreSettings) {
  downloadReport(buildReportCsv(report,settings),report.filename+'.csv');
}
export function downloadReport(blob:Blob,filename:string) {
  const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
export function safeReportLogo(value:string) {
  if(value===arsPrintLogoUrl)return value;
  if(!value)return '';
  try { const url=new URL(value,window.location.origin); return url.origin===window.location.origin&&/^https?:$/.test(url.protocol)?url.href:/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)?value:''; } catch{return '';}
}
export function printBusinessReport(report:BusinessReport,settings:StoreSettings,existingWindow?:Window) {
  const brand=reportBrand(settings),logo=safeReportLogo(brand.logo);
  const popup=existingWindow || window.open('','_blank','width=1100,height=800');
  if(!popup)throw new Error('Allow the report popup in your browser.');
  popup.opener=null;
  const totals=reportGrandTotal(report),weights=reportColumnWeights(report),weightSum=weights.reduce((a,b)=>a+b,0);
  const fmt=(v:ReportCell,i:number)=>typeof v==='number'?v.toLocaleString('en-LK',{minimumFractionDigits:report.moneyColumns?.includes(i)?2:0,maximumFractionDigits:2}):v;
  popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+escapeHtml(report.title)+'</title><style>@page{size:A4 landscape;margin:13mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#000000;margin:0}header{display:flex;gap:12px;align-items:center;border-bottom:1px solid #000000;padding:6px 0}header img{width:60px;height:48px;object-fit:contain}h1{font-size:21px;margin:0}h2{font-size:17px;margin:12px 0 4px}p{margin:5px 0;color:#000000} .cards{display:grid;gap:6px;margin:10px 0}.metric{break-inside:avoid;border:1px solid #000000;padding:7px;min-width:0;overflow-wrap:anywhere}.metric b{display:block;font-size:15px;margin-top:3px}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}th{background:white;color:#000000;text-align:left;font-size:9px}td,th{padding:4px;border-bottom:1px solid #000000;overflow-wrap:anywhere}tfoot{display:table-row-group;font-weight:bold}tfoot td{border-top:1px solid #000000}td.num{text-align:right;font-variant-numeric:tabular-nums}tr{break-inside:avoid}thead th{border-top:1px solid #000000;border-bottom:1px solid #000000}footer{margin-top:20px;border-top:1px solid #000000;padding-top:10px;display:flex;justify-content:space-between}button{padding:10px 20px;background:white;color:#000000;border:1px solid #000000;cursor:pointer}@media screen{body{padding:25px}}body{overflow-wrap:anywhere}header>*{min-width:0}th,td{overflow-wrap:anywhere;font-variant-numeric:tabular-nums}img{max-width:100%}h1,h2,h3{break-after:avoid}header,.sign,.totals{break-inside:avoid}@media print{button{display:none}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><button id="print">Print / Save PDF</button><header>'+(logo?'<img alt="Company logo" src="'+escapeHtml(logo)+'">':'')+'<div><h1>'+escapeHtml(brand.name)+'</h1><p>'+escapeHtml(brand.address)+'</p><p>'+escapeHtml(brand.phone)+'</p></div></header><h2>'+escapeHtml(report.title)+'</h2><p>'+escapeHtml(report.period)+' | Generated '+escapeHtml(new Date().toLocaleString())+' | Confidential</p><div class="cards" style="grid-template-columns:repeat('+reportMetricColumns(report.summary?.length||0)+',minmax(0,1fr))">'+(report.summary||[]).map(m=>'<div class="metric">'+escapeHtml(m.label)+'<b>'+escapeHtml(typeof m.value==='number'?m.value.toLocaleString('en-LK',{maximumFractionDigits:2}):m.value)+'</b></div>').join('')+'</div><table><colgroup>'+weights.map(w=>'<col style="width:'+(100*w/weightSum)+'%">').join('')+'</colgroup><thead><tr>'+report.headers.map(h=>'<th>'+escapeHtml(h)+'</th>').join('')+'</tr></thead><tbody>'+report.rows.map(row=>'<tr>'+row.map((v,i)=>'<td class="'+(typeof v==='number'?'num':'')+'">'+escapeHtml(fmt(v,i))+'</td>').join('')+'</tr>').join('')+'</tbody>'+(totals?'<tfoot><tr>'+totals.map((v,i)=>'<td class="'+(typeof v==='number'?'num':'')+'">'+escapeHtml(fmt(v,i))+'</td>').join('')+'</tr></tfoot>':'')+'</table><footer><span>'+escapeHtml(brand.name)+' • '+report.rows.length+' records</span><span style="text-align:right"><strong>'+escapeHtml(invoiceFooter.credit)+'</strong><br><img alt="RS Nextward logo" src="'+rsNextwardLogoDataUrl+'" style="width:'+rsNextwardHtmlWidth+';height:auto"></span></footer></body></html>');
  popup.document.close();popup.document.getElementById('print')?.addEventListener('click',()=>popup.print());
}
