"use strict";
const { buildInvoicePdf } = require("./invoice-pdf");

function jsonSafeEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? value.trim() : "";
}
function normalizePhone(value) {
  const phone = String(value || "").replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "";
}
async function claimChannel(db, outboxRef, channel) {
  return db.runTransaction(async tx => {
    const snap = await tx.get(outboxRef);
    if (!snap.exists) throw new Error("DELIVERY_RECORD_MISSING");
    const data = snap.data();
    const state = data[channel] || {};
    if (["sent","delivered","delivery_unknown","skipped_no_consent","daily_pending","daily_sent","daily_failed"].includes(state.status)) return { claimed: false, state };
    if (state.status === "sending" && state.lockedAt?.toMillis?.() > Date.now() - 5 * 60 * 1000) {
      return { claimed: false, state };
    }
    tx.update(outboxRef, {
      [channel + ".status"]: "sending",
      [channel + ".lockedAt"]: require("./firebase-admin").FieldValue.serverTimestamp(),
      [channel + ".attempts"]: (Number(state.attempts) || 0) + 1,
      updatedAt: require("./firebase-admin").FieldValue.serverTimestamp()
    });
    return { claimed: true, state };
  });
}
async function patchChannel(db, outboxRef, channel, patch) {
  const admin = require("./firebase-admin");
  await outboxRef.update({
    [channel]: { ...patch, updatedAt: admin.FieldValue.serverTimestamp() },
    updatedAt: admin.FieldValue.serverTimestamp()
  });
}
async function sendEmail({ to, invoice, pdf }) {
  if (!process.env.RESEND_API_KEY || !process.env.BILL_EMAIL_FROM) return { status: "not_configured", error: "RESEND_API_KEY or BILL_EMAIL_FROM is missing." };
  if (!to) return { status: "missing_destination", error: "Restaurant business email is missing or invalid." };
  if (/\bresend\.dev>?$/i.test(process.env.BILL_EMAIL_FROM.trim()) && to.toLowerCase()!==process.env.BILL_TEST_RECIPIENT?.trim().toLowerCase()) {
    return {status:"domain_required",error:"Verify an email sending domain before sending to another address."};
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json", "Idempotency-Key": invoice.invoiceId + "-email" },
    body: JSON.stringify({
      from: process.env.BILL_EMAIL_FROM,
      to: [to],
      subject: invoice.statement?"Daily statement "+invoice.day+" - "+invoice.restaurantName:"Payment receipt " + invoice.invoiceNumber + " - " + invoice.restaurantName,
      text: invoice.statement?"Attached is your daily statement for "+invoice.day+" (IST). Paid bills: "+invoice.count+". Total paid: INR "+invoice.total.toFixed(2)+".":"Attached is the final payment receipt " + invoice.invoiceNumber + " for table " + invoice.tableId + ". Total paid: INR " + invoice.total + ".",
      attachments: [{ filename: invoice.invoiceNumber + ".pdf", content: pdf.toString("base64") }]
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { status: "failed", error: body.message || "Email provider returned HTTP " + response.status };
  return { status: "sent", providerId: body.id || null };
}
const { linkFor } = require("./receipt-link");
async function ensureInvoiceDownloadUrl(_admin, _invoice, invoiceId) {
  // Re-render the same stored invoice from Firestore with a short-lived signed
  // application link; no Cloud Storage bucket or Blaze storage plan is needed.
  return linkFor(invoiceId);
}
async function sendWhatsAppInvoice(invoice, invoiceId, pdf, makeUrl = ensureInvoiceDownloadUrl, send = sendWhatsApp) {
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID ||
      !process.env.WHATSAPP_BILL_TEMPLATE_NAME) {
    return { status: "not_configured", error: "WhatsApp Cloud API credentials or approved bill template are missing." };
  }
  const to = normalizePhone(invoice.customerPhone);
  if (invoice.whatsappConsent !== true) return { status: "skipped_no_consent" };
  if (!to) return { status: "missing_destination", error: "A valid customer WhatsApp number is missing." };
  // Sign only after explicit consent; never persist or log the bearer URL.
  const documentUrl = await makeUrl(require("./firebase-admin"), invoice, invoiceId, pdf);
  return send({ to, invoice, documentUrl });
}
async function sendWhatsApp({ to, invoice, documentUrl }) {
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID ||
      !process.env.WHATSAPP_BILL_TEMPLATE_NAME) {
    return { status: "not_configured", error: "WhatsApp Cloud API credentials or approved bill template are missing." };
  }
  if (!to) return { status: "missing_destination", error: "A valid customer WhatsApp number is missing." };
  if (!documentUrl) return { status: "not_configured", error: "Secure invoice document URL is unavailable." };
  const version = process.env.WHATSAPP_API_VERSION || "v21.0";
  const url = "https://graph.facebook.com/" + version + "/" + process.env.WHATSAPP_PHONE_NUMBER_ID + "/messages";
  const response = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + process.env.WHATSAPP_ACCESS_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: process.env.WHATSAPP_BILL_TEMPLATE_NAME,
        language: { code: process.env.WHATSAPP_BILL_TEMPLATE_LANGUAGE || "en" },
        components: [
          { type: "header", parameters: [{ type: "document", document: { link: documentUrl, filename: invoice.invoiceNumber + ".pdf" } }] },
          { type: "body", parameters: [
            { type: "text", text: invoice.invoiceNumber },
            { type: "text", text: "INR " + invoice.total }
          ] }
        ]
      }
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.messages?.[0]?.id) return { status: "failed", error: body.error?.message || "WhatsApp template message was not accepted." };
  return { status: "sent", providerId: body.messages[0].id };
}
async function dispatchInvoice(db, invoiceId, onlyChannel) {
  const invoiceRef = db.collection("invoices").doc(invoiceId);
  const outboxRef = db.collection("invoiceDeliveryOutbox").doc(invoiceId);
  const [invoiceSnap, outboxSnap] = await Promise.all([invoiceRef.get(), outboxRef.get()]);
  if (!invoiceSnap.exists || !outboxSnap.exists) throw new Error("INVOICE_OR_OUTBOX_MISSING");
  const invoice = invoiceSnap.data();
  const outbox = outboxSnap.data();
  const pdf = buildInvoicePdf(invoice);
  for (const channel of ["email", "whatsapp"]) {
    if(onlyChannel && channel!==onlyChannel)continue;
    const current = outbox[channel] || {};
    if (["sent","delivered","skipped_no_consent","delivery_unknown","daily_pending","daily_sent","daily_failed"].includes(current.status)) continue;
    if (channel === "whatsapp" && invoice.whatsappConsent !== true) {
      await patchChannel(db, outboxRef, channel, { status: "skipped_no_consent", destination: null, error: "Customer did not consent to WhatsApp bill delivery." });
      continue;
    }
    const claim = await claimChannel(db, outboxRef, channel);
    if (!claim.claimed) continue;
    try {
      const result = channel === "email"
        ? await sendEmail({ to: jsonSafeEmail(invoice.restaurantEmail), invoice, pdf })
        : await sendWhatsAppInvoice(invoice, invoiceId, pdf);
      await patchChannel(db, outboxRef, channel, { ...result, destination: channel === "email" ? jsonSafeEmail(invoice.restaurantEmail) : normalizePhone(invoice.customerPhone) });
    } catch (error) {
      const uncertain = ["TypeError", "TimeoutError", "AbortError"].includes(error.name);
      await patchChannel(db, outboxRef, channel, { status: uncertain ? "delivery_unknown" : "failed",
        error: uncertain ? "Delivery could not be confirmed. Check provider delivery before retrying." : "Receipt delivery failed. Check restricted provider logs." });
    }
  }
  const latest = (await outboxRef.get()).data();
  const states = [latest.email?.status, latest.whatsapp?.status];
  const overall = latest.email?.status==="daily_pending"?"daily_pending":states.every(s => ["sent", "delivered", "skipped_no_consent"].includes(s)) ? "complete"
    : states.some(s => s === "sent" || s === "delivered") ? "partial" : "blocked_or_failed";
  await outboxRef.update({ status: overall, lastAttemptAt: require("./firebase-admin").FieldValue.serverTimestamp(), updatedAt: require("./firebase-admin").FieldValue.serverTimestamp() });
  await invoiceRef.update({ deliveryEmailStatus: latest.email?.status || "pending", deliveryWhatsAppStatus: latest.whatsapp?.status || "pending", deliveryUpdatedAt: require("./firebase-admin").FieldValue.serverTimestamp() });
  return { status: overall, email: latest.email?.status, whatsapp: latest.whatsapp?.status };
}
module.exports = { sendEmail, dispatchInvoice, buildInvoicePdf, normalizePhone, sendWhatsAppInvoice, ensureInvoiceDownloadUrl };
