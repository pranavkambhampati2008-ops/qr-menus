"use strict";

function escapePdf(value) {
  return String(value).replace(/[^\x20-\x7E]/g, "?").replace(/([\\()])/g, "\\$1");
}
function buildInvoicePdf(invoice) {
  const lines = [
    "TABLEREACH - PAYMENT RECEIPT",
    "",
    "Invoice: " + invoice.invoiceNumber,
    "Restaurant: " + invoice.restaurantName,
    "Table: " + invoice.tableId,
    "Payment method: " + String(invoice.paymentMethod || "").toUpperCase(),
    "Payment status: PAID",
    "",
    "ITEMS",
    "-----------------------------------------------"
  ];
  for (const order of invoice.orders || []) {
    for (const item of order.items || []) {
      lines.push(item.quantity + " x " + item.name + " @ INR " + item.unitPrice + " = INR " + item.lineTotal);
    }
  }
  lines.push(
    "-----------------------------------------------",
    "Subtotal: INR " + invoice.subtotal,
    "Total paid: INR " + invoice.total,
    "",
    "This receipt confirms payment recorded by the restaurant.",
    "For tax invoice details, contact the restaurant directly."
  );
  const wrapped = [];
  for (const line of lines) {
    if (line.length <= 88) wrapped.push(line);
    else for (let i = 0; i < line.length; i += 88) wrapped.push(line.slice(i, i + 88));
  }
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const pages=[];
  for(let offset=0;offset<wrapped.length;offset+=50){
    const commands=["BT","/F1 10 Tf","50 790 Td","14 TL"];
    for(const line of wrapped.slice(offset,offset+50))commands.push("("+escapePdf(line)+") Tj","T*");
    commands.push("ET","BT","/F1 9 Tf","50 48 Td","("+escapePdf(invoice.invoiceNumber)+" - Page "+(pages.length+1)+" of "+Math.ceil(wrapped.length/50)+") Tj","ET");
    const stream=commands.join("\n"),page=objects.length+1;
    pages.push(page+" 0 R");
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents "+(page+1)+" 0 R >>",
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
