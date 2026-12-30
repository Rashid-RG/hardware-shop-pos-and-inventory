export function businessPhones(value:string){
  const parts=value.split(',').map(s=>s.trim());
  if(parts.length>3)throw Error('Enter up to three business phone numbers.');
  parts.forEach((part,i)=>{
    if(part&&(part.length>32||!/^\+?[\d ()-]+$/.test(part)||!/^\d{7,15}$/.test(part.replace(/\D/g,''))))
      throw Error('Check business phone '+(i+1)+': enter 7–15 digits, or leave it blank.');
  });
  return parts.filter(Boolean).join(', ');
}

export function businessEmail(value:string){
  const email=value.trim();
  if(email&&(email.length>254||!/^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email)))
    throw Error('Enter a valid business email or leave it blank.');
  return email;
}

function formattedNumber(value:string){
  const digits=value; // Keep existing business-specific spacing and punctuation.
  if(/^0\d{9}$/.test(digits))return digits.replace(/^(\d{3})(\d{3})(\d{4})$/,'$1 $2 $3');
  if(/^\+94\d{9}$/.test(digits))return digits.replace(/^(\+94)(\d{2})(\d{3})(\d{4})$/,'$1 $2 $3 $4');
  return value;
}

// The same 24-unit line drawings are used by the browser and PDFKit.
const icons={
  Address:'M12 22 C9 18 4 13 4 9 C4 -1 20 -1 20 9 C20 13 15 18 12 22 Z M9 9 C9 5 15 5 15 9 C15 13 9 13 9 9 Z',
  Phone:'M3 3 L8 3 L10 8 L7 11 C8 13 11 16 13 17 L16 14 L21 16 L21 21 C12 23 1 12 3 3 Z',
  Email:'M2 5 L22 5 L22 19 L2 19 Z M2 5 L12 13 L22 5'
};

export function billContacts(address='',phone='',email=''){
  return [
    {label:'Address',path:icons.Address,values:[address.trim()]},
    {label:'Phone',path:icons.Phone,values:phone.split(',').map(s=>formattedNumber(s.trim()))
      .filter((v,i,all)=>all.findIndex(n=>n.replace(/[\s()-]/g,'')===v.replace(/[\s()-]/g,''))===i)},
    {label:'Email',path:icons.Email,values:[email.trim()]}
  ].map(row=>({...row,values:row.values.filter(Boolean)})).filter(row=>row.values.length);
}

export function contactHtml(address:string,phone:string,email:string,escape:(text:string)=>string){
  return billContacts(address,phone,email).map(row=>
    '<div class="meta" style="overflow-wrap:anywhere"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-label="'+row.label+'"><path d="'+row.path+'"/></svg> '+
    row.values.map(v=>'<span style="display:inline-block;max-width:100%">'+escape(v)+'</span>').join(' / ')+'</div>'
  ).join('');
}
