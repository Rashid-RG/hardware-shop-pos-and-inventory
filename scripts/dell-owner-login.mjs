// Only the original device supplies the account. A second entry is manual,
// after the first client has closed, and only before any broker interaction.
export async function dellOwnerLogin(email,ui,authenticate){
 if(typeof email!=='string'||!email||email!==email.trim().toLowerCase())
  throw Object.assign(Error('Device account unavailable.'),{reviewCode:'DEVICE'});
 for(const correction of [false,true]){
  const credential=Object.freeze({email,password:await ui.password(correction)});
  try{return {credential,auth:await authenticate(credential)};}
  catch(error){if(correction||error?.reviewCode!=='ADMIN-LOGIN')throw error;}
 }
}
