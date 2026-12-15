import {arsPrintLogoUrl,isArsPrintBrand} from './arsPrintLogo';
import {sanitizeImageSrc} from './sanitizeImageSrc';

// Profile artwork wins. Never look up another branch by name or position.
export function documentLogo(name:string,source?:string){
 const logo=sanitizeImageSrc(source);
 if(logo && (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(logo)||/^\/uploads\/shops\/[\w.-]+$/.test(logo)))return logo;
 return isArsPrintBrand(name)?arsPrintLogoUrl:'';
}

// Keep a printable copy in shop_profiles, not an external URL or a machine-local file.
// Bound encoded size so even 50 branches fit in the settings request budget.
export async function prepareBusinessLogo(file:File){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>5*1024*1024)
   throw Error('Choose a PNG, JPG or WebP image up to 5 MB.');
 const url=URL.createObjectURL(file);
 try{
   const image=new Image();
   image.src=url;
   try{await image.decode();}catch{throw Error('Cannot read this image. Choose a different logo.');}
   const w=image.naturalWidth,h=image.naturalHeight;
   if(!w||!h||w*h>24000000)throw Error('Choose a smaller image, up to 24 megapixels.');
   const canvas=document.createElement('canvas');
   const ctx=canvas.getContext('2d');
   if(!ctx)throw Error('Image preview unavailable. Please reopen Company Profile.');
   for(const edge of [640,480,320,240,160,120]){
     const scale=Math.min(1,edge/Math.max(w,h));
     canvas.width=Math.max(1,Math.round(w*scale));
     canvas.height=Math.max(1,Math.round(h*scale));
     ctx.imageSmoothingQuality='high';
     ctx.drawImage(image,0,0,canvas.width,canvas.height);
     const data=canvas.toDataURL('image/png');
     if(data.startsWith('data:image/png;base64,')&&data.length<=30000)return data;
   }
   throw Error('Logo is too detailed. Try a simpler PNG with a plain background.');
 }finally{URL.revokeObjectURL(url);}
}
