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
    if (state.status === "sent" || state.status === "delivered") return { claimed: false, state };
    if (state.status === "sending" && state.lockedAt?.toMillis?.() > Date.now() - 5 * 60 * 1000) {
      return { claimed: false, state };
    }
    tx.update(outboxRef, {
      [channel + ".status"]: "sending",
      [channel + ".lockedAt"]: require("firebase-admin").firestore.FieldValue.serverTimestamp(),
      [channel + ".attempts"]: (Number(state.attempts) || 0) + 1,
      updatedAt: require("firebase-admin").firestore.FieldValue.serverTimestamp()
    });
    return { claimed: true, state };
  });
}
async function patchChannel(db, outboxRef, channel, patch) {
  const admin = require("firebase-admin");
  await outboxRef.update({
    [channel]: { ...patch, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
}
async function sendEmail({ to, invoice, pdf }) {
  if (!process.env.RESEND_API_KEY || !process.env.BILL_EMAIL_FROM) return { status: "not_configured", error: "RESEND_API_KEY or BILL_EMAIL_FROM is missing." };
  if (!to) return { status: "missing_destination", error: "Restaurant business email is missing or invalid." };
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.BILL_EMAIL_FROM,
      to: [to],
      subject: "Payment receipt " + invoice.invoiceNumber + " - " + invoice.restaurantName,
      text: "Attached is the final payment receipt " + invoice.invoiceNumber + " for table " + invoice.tableId + ". Total paid: INR " + invoice.total + ".",
      attachments: [{ filename: invoice.invoiceNumber + ".pdf", content: pdf.toString("base64") }]
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { status: "failed", error: body.message || "Email provider returned HTTP " + response.status };
  return { status: "sent", providerId: body.id || null };
}
async function sendWhatsApp({ to, invoice, pdf }) {
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) return { status: "not_configured", error: "WhatsApp Cloud API credentials are missing." };
  if (!to) return { status: "missing_destination", error: "A valid customer WhatsApp number is missing." };
  const version = process.env.WHATSAPP_API_VERSION || "v21.0";
  const base = "https://graph.facebook.com/" + version + "/" + process.env.WHATSAPP_PHONE_NUMBER_ID;
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([pdf], { type: "application/pdf" }), invoice.invoiceNumber + ".pdf");
  const upload = await fetch(base + "/media", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.WHATSAPP_ACCESS_TOKEN },
    body: form
  });
  const media = await upload.json().catch(() => ({}));
  if (!upload.ok || !media.id) return { status: "failed", error: media.error?.message || "WhatsApp media upload failed." };
  const send = await fetch(base + "/messages", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.WHATSAPP_ACCESS_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "document",
      document: { id: media.id, filename: invoice.invoiceNumber + ".pdf", caption: "Your paid bill " + invoice.invoiceNumber + " · INR " + invoice.total }
    })
  });
  const body = await send.json().catch(() => ({}));
  if (!send.ok || !body.messages?.[0]?.id) return { status: "failed", error: body.error?.message || "WhatsApp message was not accepted." };
  return { status: "sent", providerId: body.messages[0].id };
}
async function dispatchInvoice(db, invoiceId) {
  const invoiceRef = db.collection("invoices").doc(invoiceId);
  const outboxRef = db.collection("invoiceDeliveryOutbox").doc(invoiceId);
  const [invoiceSnap, outboxSnap] = await Promise.all([invoiceRef.get(), outboxRef.get()]);
  if (!invoiceSnap.exists || !outboxSnap.exists) throw new Error("INVOICE_OR_OUTBOX_MISSING");
  const invoice = invoiceSnap.data();
  const outbox = outboxSnap.data();
  const pdf = buildInvoicePdf(invoice);
  const tasks = [];
  for (const channel of ["email", "whatsapp"]) {
    const current = outbox[channel] || {};
    if (["sent", "delivered", "skipped_no_consent", "missing_destination", "not_configured"].includes(current.status)) continue;
    if (channel === "whatsapp" && invoice.whatsappConsent !== true) {
      await patchChannel(db, outboxRef, channel, { status: "skipped_no_consent", destination: null, error: "Customer did not consent to WhatsApp bill delivery." });
      continue;
    }
    const claim = await claimChannel(db, outboxRef, channel);
    if (!claim.claimed) continue;
    try {
      const result = channel === "email"
        ? await sendEmail({ to: jsonSafeEmail(invoice.restaurantEmail), invoice, pdf })
        : await sendWhatsApp({ to: normalizePhone(invoice.customerPhone), invoice, pdf });
      await patchChannel(db, outboxRef, channel, { ...result, destination: channel === "email" ? jsonSafeEmail(invoice.restaurantEmail) : normalizePhone(invoice.customerPhone) });
    } catch (error) {
      await patchChannel(db, outboxRef, channel, { status: "failed", error: error.message || "Delivery failed." });
    }
  }
  const latest = (await outboxRef.get()).data();
  const states = [latest.email?.status, latest.whatsapp?.status];
  const overall = states.every(s => ["sent", "delivered", "skipped_no_consent"].includes(s)) ? "complete"
    : states.some(s => s === "sent" || s === "delivered") ? "partial" : "blocked_or_failed";
  await outboxRef.update({ status: overall, lastAttemptAt: require("firebase-admin").firestore.FieldValue.serverTimestamp(), updatedAt: require("firebase-admin").firestore.FieldValue.serverTimestamp() });
  return { status: overall, email: latest.email?.status, whatsapp: latest.whatsapp?.status };
}
module.exports = { dispatchInvoice, buildInvoicePdf, normalizePhone };
