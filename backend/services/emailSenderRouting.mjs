// Sender addresses are trusted local configuration only; never taken from
// an invoice, recipient, message body or customer request.
import {validNotificationEmail} from './businessEmail.mjs';
export function validSenderPair(system,business){
 return validNotificationEmail(system)&&(business===undefined||business===''||(validNotificationEmail(business)&&business.toLowerCase()!==system.toLowerCase()));
}
export function senderIdentity(config,kind){
 if(!['system','business'].includes(kind)||!config||!validSenderPair(config.from,config.businessFrom))throw Error('Invalid configured sender identity.');
 if(!config.businessFrom)return config.from;
 return kind==='system'?'RS Nextward <'+config.from+'>':'ARS Distributors <'+config.businessFrom+'>';
}
