export type FirstBusiness={name:string;address:string;phone:string;invoicePrefix:string};

export function firstBusiness(input:unknown):FirstBusiness{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Enter your business details.');
 const values=input as Record<string,unknown>;
 function field(key:string,max:number){
  const text=values[key];
  if(typeof text!=='string'||text.trim().length>max||/[\x00-\x1f\x7f]/.test(text))throw Error('Check the business details for invalid characters or length.');
  return text.trim();
 }
 const name=field('name',150),address=field('address',250),phone=field('phone',32),invoicePrefix=field('invoicePrefix',16).toUpperCase();
 if(name.length<2)throw Error('Enter your business name (2–150 characters).');
 if(phone&&(!/^[+0-9 ()-]+$/.test(phone)||phone.replace(/\D/g,'').length<7))throw Error('Enter a valid business phone number or leave it blank.');
 if(!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(invoicePrefix))throw Error('Use letters, numbers and single hyphens in the invoice prefix.');
 return {name,address,phone,invoicePrefix};
}
