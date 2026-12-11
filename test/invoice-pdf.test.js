"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildInvoicePdf } = require("../lib/invoice-pdf");
const { normalizePhone } = require("../lib/invoice-delivery");

test("paid receipt renderer creates a valid PDF byte stream with invoice totals", () => {
  const pdf = buildInvoicePdf({
    invoiceNumber: "TR-R1-000001",
    restaurantName: "Test Restaurant",
    tableId: "01",
    paymentMethod: "upi",
    subtotal: 250,
    total: 250,
    orders: [{ items: [
      { name: "Masala Dosa", quantity: 2, unitPrice: 100, lineTotal: 200 },
      { name: "Coffee", quantity: 1, unitPrice: 50, lineTotal: 50 }
    ] }]
  });
  const content = pdf.toString("ascii");
  assert.ok(content.startsWith("%PDF-1.4"));
  assert.ok(content.includes("TR-R1-000001"));
  assert.ok(content.includes("Total paid: INR 250"));
  assert.ok(content.endsWith("%%EOF"));
});

test("WhatsApp destination must be a valid international phone number", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "+919876543210");
  assert.equal(normalizePhone("9876543210"), "");
  assert.equal(normalizePhone("+0123456789"), "");
});

test("a consented WhatsApp receipt gets a short-lived private document URL before sending", async () => {
  const { sendWhatsAppInvoice, ensureInvoiceDownloadUrl } = require("../lib/invoice-delivery");
  const previous = {};
  for(const key of ["WHATSAPP_ACCESS_TOKEN","WHATSAPP_PHONE_NUMBER_ID","WHATSAPP_BILL_TEMPLATE_NAME"]){
    previous[key]=process.env[key];process.env[key]="non-production-test";
  }
  const invoice={restaurantId:"test-r",customerPhone:"+919876543210",whatsappConsent:true};
  const pdf=Buffer.from("test");
  try{
    let saved=false;
    const envBucket=process.env.FIREBASE_STORAGE_BUCKET;
    delete process.env.FIREBASE_STORAGE_BUCKET;
    try{
      const env={APP_BASE_URL:"https://receipts.example",GUEST_RATE_LIMIT_KEY:"73".repeat(32)};
      const {linkFor,authorized}=require("../lib/receipt-link");
      const now=1800000000000,id="ac".repeat(32);
      const url=linkFor(id,env,now),query=new URL(url).searchParams;
      assert.equal(authorized(query,env,now+40_000),id);
      assert.equal(authorized(query,env,now+900_000),null);
      assert.equal(authorized(query,{...env,GUEST_RATE_LIMIT_KEY:"74".repeat(32)},now+1000),null);
      const result=await sendWhatsAppInvoice(invoice,"invoice1",pdf,async()=>url,async args=>{
        assert.equal(args.documentUrl,url);return {status:"sent"};
      });
      assert.equal(result.status,"sent");
      const skipped=await sendWhatsAppInvoice({...invoice,whatsappConsent:false},"invoice1",pdf,async()=>{throw new Error("Must not store");});
      assert.equal(skipped.status,"skipped_no_consent");
    }finally{if(envBucket!==undefined)process.env.FIREBASE_STORAGE_BUCKET=envBucket;}
  }finally{
    for(const [key,old] of Object.entries(previous)){if(old===undefined)delete process.env[key];else process.env[key]=old;}
  }
});
