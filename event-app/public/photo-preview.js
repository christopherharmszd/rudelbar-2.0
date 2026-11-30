import {stripJpegMetadata} from './compact-jpeg.js';

export async function preparePhoto(file,maxPhotoMB){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>maxPhotoMB*1024**2)throw new Error('Bitte ein JPG-, PNG- oder WebP-Foto bis '+maxPhotoMB+' MB auswählen.');
 const image=await createImageBitmap(file);
 try{
  const scale=Math.min(1,1400/image.width,1400/image.height),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#f3eee3';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
  if(!jpeg)throw new Error('Das Foto konnte nicht vorbereitet werden.');
  const preview=new Blob([stripJpegMetadata(new Uint8Array(await jpeg.arrayBuffer()))],{type:'image/jpeg'});
  if(preview.size>750000)throw new Error('Bitte ein kleineres Foto auswählen.');
  return preview;
 }finally{image.close();}
}
