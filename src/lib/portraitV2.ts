export type CropV2={x:number;y:number;w:number;h:number};
export type PixelV2={x:number;y:number};
export const fullV2:CropV2={x:0,y:0,w:1,h:1};
const within=(n:number)=>Math.min(1,Math.max(0,Number.isFinite(n)?n:0));
export function regionV2(a:PixelV2,b:PixelV2):CropV2{
  const x=within(a.x),y=within(a.y),u=within(b.x),v=within(b.y);
  return {x:Math.min(x,u),y:Math.min(y,v),w:Math.abs(u-x),h:Math.abs(v-y)};
}
export function dimensionsV2(width:number,height:number,crop:CropV2){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>32000000)
    throw Error("图片过大或尺寸无效，请先裁剪。");
  const x=Math.ceil(within(crop.x)*width),y=Math.ceil(within(crop.y)*height);
  const w=Math.floor(within(crop.x+crop.w)*width)-x,h=Math.floor(within(crop.y+crop.h)*height)-y;
  if(w<1||h<1)throw Error("请框选更大的区域。");
  const ratio=Math.min(1,1024/Math.max(w,h));
  return {x,y,w,h,width:Math.max(1,Math.round(w*ratio)),height:Math.max(1,Math.round(h*ratio))};
}
export function pictureHeaderV2(mime:string,header:string) {
  switch(mime) {
    case "image/png":return header.startsWith("\x89PNG\r\n\x1a\n");
    case "image/jpeg":return header.startsWith("\xff\xd8\xff");
    case "image/webp":return header.startsWith("RIFF")&&header.slice(8,12)==="WEBP";
    default:return false;
  }
}
export async function readPictureV2(file:File){
  if(!file.size||file.size>8*1024*1024)throw Error("请选择 8 MB 内的 PNG、JPG 或 WebP 文件。");
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
  if(!pictureHeaderV2(file.type,String.fromCharCode(...bytes)))throw Error("请使用 PNG、JPG 或 WebP 文件。");
  const image=await createImageBitmap(file).catch(()=>{throw Error("图片解码失败，请换一张图片。")});
  try{
    dimensionsV2(image.width,image.height,fullV2);
    return image;
  }catch(e){image.close();throw e}
}
export function renderV2(image:ImageBitmap,crop:CropV2,target=document.createElement("canvas")){
  const {x,y,w,h,width,height}=dimensionsV2(image.width,image.height,crop);
  target.width=width;target.height=height;
  const ctx=target.getContext("2d",{alpha:false});
  if(!ctx)throw Error("无法预览此图片。");
  // Discard everything beyond the crop before downsampling. Filters must not
  // interpolate neighbouring pixels into the selected region.
  const copy=document.createElement("canvas");
  copy.width=w;copy.height=h;
  const clip=copy.getContext("2d");
  if(!clip)throw Error("无法裁切此图片。");
  try{
    clip.drawImage(image,x,y,w,h,0,0,w,h);
    ctx.fillStyle="white";ctx.fillRect(0,0,width,height);
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(copy,0,0,width,height);
  }finally{copy.width=copy.height=1}
  return target;
}
export function localPictureV2(image:ImageBitmap,crop:CropV2){
  const canvas=renderV2(image,crop);
  try{
    const data=canvas.toDataURL("image/jpeg",.9);
    if(!data.startsWith("data:image/jpeg;base64,")||data.length>2796200)throw Error("预览图仍超过 2 MB，请缩小选区。");
    return data;
  }finally{canvas.width=canvas.height=1}
}
export type SwatchV2={hex:string;share:number};
export function swatchesV2(pixels:Uint8ClampedArray):SwatchV2[]{
  const bins=new Map<number,number[]>();
  for(let i=0;i+3<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    const key=((r>>5)<<6)|((g>>5)<<3)|(b>>5);
    const total=bins.get(key)??[0,0,0,0];
    total[0]+=r;total[1]+=g;total[2]+=b;total[3]++;
    bins.set(key,total);
  }
  return [...bins.values()].sort((a,b)=>b[3]-a[3]).slice(0,5).map(([r,g,b,n])=>({
    hex:"#"+[r,g,b].map(c=>Math.round(c/n).toString(16).padStart(2,"0")).join("").toUpperCase(),
    share:Math.round(n*4000/pixels.length)/10
  }));
}
export function localSwatchesV2(image:ImageBitmap,crop:CropV2){
  const canvas=renderV2(image,crop);
  try{
    const ctx=canvas.getContext("2d");
    if(!ctx)throw Error("无法读取颜色。");
    return swatchesV2(ctx.getImageData(0,0,canvas.width,canvas.height).data);
  }finally{canvas.width=canvas.height=1}
}
