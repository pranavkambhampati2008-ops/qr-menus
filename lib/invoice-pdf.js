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
    "----------------------------------------------------------------"
  ];
  for (const order of invoice.orders || []) {
    for (const item of order.items || []) {
      lines.push(item.quantity + " x " + item.name + " @ INR " + item.unitPrice + " = INR " + item.lineTotal);
    }
  }
  lines.push(
    "----------------------------------------------------------------",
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

  const pageLines = 52;
  const pages = [];
  for (let i = 0; i < wrapped.length; i += pageLines) pages.push(wrapped.slice(i, i + pageLines));
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  const pageIds = [];
  for (const page of pages) {
    const commands = ["BT", "/F1 10 Tf", "50 790 Td", "14 TL"];
    page.forEach((line, index) => {
      if (index) commands.push("T*");
      commands.push("(" + escapePdf(line) + ") Tj");
    });
    commands.push("ET");
    const stream = commands.join("\n");
    const contentId = objects.length + 1;
    objects.push("<< /Length " + Buffer.byteLength(stream, "ascii") + " >>\nstream\n" + stream + "\nendstream");
    const pageId = objects.length + 1;
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents " + contentId + " 0 R >>");
    pageIds.push(pageId);
  }
  objects[1] = "<< /Type /Pages /Kids [" + pageIds.map(id => id + " 0 R").join(" ") + "] /Count " + pageIds.length + " >>";

  let output = "%PDF-1.4\n%TR\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(output, "ascii"));
    output += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  });
  const xref = Buffer.byteLength(output, "ascii");
  output += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) output += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  output += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  return Buffer.from(output, "ascii");
}
module.exports = { buildInvoicePdf };
