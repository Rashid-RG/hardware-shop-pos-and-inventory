import type {Pool} from 'pg';
import type {SalesTransaction,InvoiceCompanyMeta} from '../src/types';
import {renderArsInvoicePdf} from '../src/utils/arsInvoicePdf';
import {prepareHeldCustomerEmail} from './services/customerEmailPreparation.mjs';

type Shop={id:string;name:string;invoiceCompanyMeta?:InvoiceCompanyMeta;address?:string;phone?:string;email?:string;taxRate?:number};
// Internal staging adapter. Shop identity and printable logo are resolved by
// the trusted caller, not supplied by a customer email request.
export function prepareCustomerInvoiceOrReceipt(db:Pool,jobId:string,shop:Shop,logo:Buffer|null){
 return prepareHeldCustomerEmail({db,jobId,shop,renderInvoice:(invoice:SalesTransaction,profile:Shop)=>
  renderArsInvoicePdf(invoice,profile.name,{copyType:'Duplicate Copy',printSequence:1,watermarkText:'DUPLICATE COPY'},logo,profile.invoiceCompanyMeta,profile,'ARS-240x270')
 });
}
