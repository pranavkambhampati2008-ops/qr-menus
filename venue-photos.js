(function(){
 const MAX_BYTES=128*1024,MAX_INPUT=12*1024*1024;
 function decode(file){
  return new Promise((resolve,reject)=>{
   const url=URL.createObjectURL(file),img=new Image();
   img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
   img.onerror=()=>{URL.revokeObjectURL(url);reject(Error("This image could not be opened. Try a JPEG, PNG or WebP photo."));};
   img.src=url;
  });
 }
 async function jpeg(file){
  if(!file||!file.size||file.size>MAX_INPUT)throw Error("Choose a photo smaller than 12 MB.");
  const img=await decode(file),canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d",{alpha:false});
  if(!ctx||!img.naturalWidth||!img.naturalHeight)throw Error("The image could not be prepared.");
  const scale=Math.min(1,960/Math.max(img.naturalWidth,img.naturalHeight));
  const width=Math.max(1,Math.round(img.naturalWidth*scale)),height=Math.max(1,Math.round(img.naturalHeight*scale));
  for(const [factor,quality] of [[1,.84],[1,.68],[1,.51],[.76,.65],[.55,.62],[.4,.60]]){
   canvas.width=Math.max(1,Math.round(width*factor));canvas.height=Math.max(1,Math.round(height*factor));
   ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
   if(blob?.type==="image/jpeg"&&blob.size<=MAX_BYTES){
    return new Promise((resolve,reject)=>{
     const reader=new FileReader();
     reader.onload=()=>resolve(String(reader.result).split(",",2)[1]);
     reader.onerror=()=>reject(Error("The image could not be read."));
     reader.readAsDataURL(blob);
    });
   }
  }
  throw Error("This photo is still too large after compression. Try a smaller image.");
 }
 window.TableReachPhotos={jpeg};
})();
