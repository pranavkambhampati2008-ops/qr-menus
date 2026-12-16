"use strict";

function escapePdf(value) {
  return String(value).replace(/[^\x20-\x7E]/g, "?").replace(/([\\()])/g, "\\$1");
}
function buildInvoicePdf(invoice) {
  const preview=invoice.paymentStatus==='outstanding';
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","",
    ...["Helvetica","Helvetica-Bold","Courier","Times-Bold"].map(name=>"<< /Type /Font /Subtype /Type1 /BaseFont /"+name+" >>")];
  const pages=[],rows=[],charges=invoice.charges||[];
  const money=n=>Number(n).toFixed(2);
  const date=invoice.settledAt?.toMillis?.()||invoice.settledMs||0;
  const day=date?new Date(date+19800000).toISOString().slice(0,16).replace('T',' ')+' IST':'';
  for(const order of invoice.orders||[])for(const item of order.items||[]){
    const name=String(item.name);
    for(let i=0;i<Math.max(1,name.length);i+=37){
      rows.push({name:name.slice(i,i+37),item:i?null:item});
    }
  }
  const sheets=[];
  const capacity=38,lastCapacity=capacity-7-charges.length;
  while(rows.length>lastCapacity)sheets.push(rows.splice(0,Math.min(capacity,rows.length-1)));
  sheets.push(rows);
  const ink='0.07 0.20 0.18',muted='0.31 0.37 0.35',gold='0.92 0.78 0.52',white='1 1 1';
  for(const [index,sheet] of sheets.entries()){
    const commands=[];
    const rect=(x,y,w,h,color)=>commands.push(color+' rg '+[x,y,w,h].join(' ')+' re f');
    const label=(x,y,str,size=10,font=1,color=ink)=>commands.push('BT '+color+' rg /F'+font+' '+size+' Tf '+x+' '+y+' Td ('+escapePdf(str)+') Tj ET');
    const right=(x,y,str)=>label(x-6*String(str).length,y,str,10,3);
    rect(0,716,595,126,ink);
    label(40,807,preview?'T A B L E   B I L L':invoice.statement?'D A I L Y   S T A T E M E N T':'P A Y M E N T   R E C E I P T',9,2,gold);
    label(487,807,preview?'D U E':'P A I D',10,2,gold);
    const title=String(invoice.restaurantName||'Restaurant');
    label(40,765,title.slice(0,56),Math.min(28,510/title.length*1.1+1),4,white);
    label(40,735,invoice.invoiceNumber,10,2,white);
    label(250,735,invoice.statement?invoice.count+' paid bills':'Table '+invoice.tableId,10,1,white);
    label(420,735,invoice.statement?invoice.day+' IST':day,10,1,white);
    rect(40,671,515,1,'0.76 0.80 0.77');
    for(const [x,s] of [[40,invoice.statement?'RECEIPT / TABLE':'ITEM'],[334,invoice.statement?'':'QTY'],[393,invoice.statement?'ITEMS':'RATE'],[473,'AMOUNT (INR)']])label(x,682,s,9,2,muted);
    let y=652;
    for(const {name,item} of sheet){
      label(40,y,name,10,3);
      if(item){if(!invoice.statement)right(352,y,item.quantity);right(423,y,money(item.unitPrice));right(554,y,money(item.lineTotal));}
      y-=15;
    }
    if(index===sheets.length-1){
      rect(40,y+6,515,1,'0.76 0.80 0.77');y-=12;
      label(40,y,invoice.statement?'Item subtotal across bills':'Item subtotal',10,2);right(554,y,money(invoice.subtotal));y-=15;
      for(const c of charges){
        label(40,y,c.name+(c.kind==='percent'?'  '+c.value/100+'%':invoice.statement?'':'  (fixed)'),10,1,muted);
        right(554,y,money(c.amountPaise/100));y-=15;
      }
      rect(40,y-27,515,32,ink);
      label(51,y-16,preview?'Received: INR '+money(invoice.total-invoice.remaining/100):invoice.statement?'All payment methods':'Payment method: '+String(invoice.paymentMethod||'').toUpperCase(),10,2,white);
      label(339,y-16,(preview?'Bill total: INR ':'Total paid: INR ')+money(invoice.total),13,2,white);
      label(40,y-52,preview?'Balance due: INR '+money(invoice.remaining/100)+'   /   Not proof of payment':invoice.statement?'End of day settlement summary':'Thank you for dining with us.',13,4);
    }else label(40,71,'Continued on the next page',9,1,muted);
    label(40,39,invoice.statement?'Individual receipts are available in Guest billing.':'For tax invoice details, contact the restaurant directly.',9,1,muted);
    label(406,39,(invoice.showWatermark===false?'Page ':'TableReach    /    ')+(index+1)+' of '+sheets.length,9,2,muted);
    const stream=commands.join("\n"),page=objects.length+1;
    pages.push(page+" 0 R");
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents "+(page+1)+" 0 R >>",
      "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream");
  }
  objects[1]="<< /Type /Pages /Kids ["+pages.join(" ")+"] /Count "+pages.length+" >>";
  let output = "%PDF-1.4\n%TR\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(output.length);
    output += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  });
  const xref = output.length;
  output += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) output += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  output += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  return typeof Buffer==="undefined" ? new TextEncoder().encode(output) : Buffer.from(output,"ascii");
}
if(typeof module!=="undefined")module.exports={buildInvoicePdf};
else window.addPaidReceiptActions=function(root,invoice,current){
 if(invoice.paymentStatus!=="paid"||!Array.isArray(invoice.orders))return;
 const name=String(invoice.invoiceNumber||'receipt').replace(/[^a-z0-9_-]/gi,'_')+'.pdf';
 const file=()=>new File([buildInvoicePdf(invoice)],name,{type:'application/pdf'});
 const actions=document.createElement('div'),note=document.createElement('small');
 actions.className='actions';note.setAttribute('role','status');
 function button(label,handler){
  const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
  b.onclick=async()=>{
   if(!current()||!root.isConnected)return;
   try{await handler();}catch(e){if(e.name!=='AbortError')note.textContent='Could not share this file. Download the PDF and attach it manually.';}
  };
  actions.append(b);
 }
 button('Download PDF',()=>{
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([buildInvoicePdf(invoice)],{type:'application/pdf'}));
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 });
 if(navigator.share&&navigator.canShare&&typeof File==='function'){
  button('Share PDF',async()=>{
   const files=[file()];
   if(!navigator.canShare({files})){note.textContent='Download the PDF to attach it in your messaging app.';return;}
   await navigator.share({files,title:'Payment receipt '+invoice.invoiceNumber});
  });
 }
 note.textContent='Share only with the correct guest or café owner. Manual sharing is separate from automatic delivery.';
 root.append(actions,note);
};
