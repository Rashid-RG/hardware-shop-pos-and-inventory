import {businessEmail,businessPhones} from './billContacts.ts';
export type FirstBusiness={name:string;address:string;phone:string;email?:string;invoicePrefix:string};

export function firstBusiness(input:unknown):FirstBusiness{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Enter your business details.');
 const values=input as Record<string,unknown>;
 function field(key:string,max:number){
  const text=values[key];
  if(typeof text!=='string'||text.trim().length>max||/[\x00-\x1f\x7f]/.test(text))throw Error('Check the business details for invalid characters or length.');
  return text.trim();
 }
 const name=field('name',150),address=field('address',250),phone=businessPhones(field('phone',100)),invoicePrefix=field('invoicePrefix',16).toUpperCase();
 if(name.length<2)throw Error('Enter your business name (2–150 characters).');
 const email=values.email===undefined?'':businessEmail(field('email',254));
 if(!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(invoicePrefix))throw Error('Use letters, numbers and single hyphens in the invoice prefix.');
 return {name,address,phone,invoicePrefix,...(email?{email}:{})};
}
