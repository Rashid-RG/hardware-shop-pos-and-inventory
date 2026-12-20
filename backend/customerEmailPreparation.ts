import type {Pool} from 'pg';
import type {SalesTransaction,InvoiceCompanyMeta} from '../src/types';
import {renderArsInvoicePdf} from '../src/utils/arsInvoicePdf';
import {renderBusinessReportPdf} from '../src/utils/businessReportPdf';
import type {BusinessReport} from '../src/utils/businessReport';
import {readMonthlyCustomerStatement} from './customerEmailStatements';
import {receivableAging} from './receivableAging';
import {prepareHeldCustomerEmail} from './services/customerEmailPreparation.mjs';

type Shop={id:string;name:string;invoiceCompanyMeta?:InvoiceCompanyMeta;address?:string;phone?:string;email?:string;taxRate?:number};
// Internal staging adapter. Shop identity and printable logo are resolved by
// the trusted caller, not supplied by a customer email request.
export function prepareCustomerInvoiceOrReceipt(db:Pool,jobId:string,shop:Shop,logo:Buffer|null,allowUnpostedTestInvoice=false){
 return prepareHeldCustomerEmail({db,jobId,shop,allowUnpostedTestInvoice,readAging:receivableAging,readStatement:readMonthlyCustomerStatement,renderStatement:(report:BusinessReport,profile:Shop)=>renderBusinessReportPdf(report,{name:profile.name,address:profile.address||'',phone:profile.phone||''},logo),renderInvoice:(invoice:SalesTransaction,profile:Shop)=>
  renderArsInvoicePdf(invoice,profile.name,{emailCopy:true,copyType:'Original Copy',printSequence:1,watermarkText:'ORIGINAL COPY'},logo,profile.invoiceCompanyMeta,profile,'ARS-240x270'),
  renderQuotation:(report:BusinessReport,profile:Shop)=>renderBusinessReportPdf(report,{name:profile.name,address:profile.address||'',phone:profile.phone||''},logo)
 });
}
