"use strict";
const crypto = require("node:crypto");
const admin = require("firebase-admin");

module.exports.config = { api: { bodyParser: false } };

function database() {
  if (!admin.apps.length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    else {
      if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
    }
  }
  return admin.firestore();
}
function json(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
function validSignature(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || !signature || !secret || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("WEBHOOK_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
module.exports = async (req,res) => {
  if (req.method === "GET") {
    const q = req.query || {};
    if (!process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) return json(res,503,{error:"Webhook verification is not configured."});
    if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
      res.statusCode = 200; res.setHeader("Content-Type","text/plain"); res.end(String(q["hub.challenge"] || "")); return;
    }
    return json(res,403,{error:"Webhook verification failed."});
  }
  if (req.method !== "POST") return json(res,405,{error:"Method not allowed"});
  try {
    const raw = await readRaw(req);
    if (!validSignature(raw, req.headers?.["x-hub-signature-256"], process.env.WHATSAPP_APP_SECRET)) {
      return json(res,401,{error:"Invalid webhook signature."});
    }
    const payload = JSON.parse(raw.toString("utf8"));
    const db = database();
    let updated = 0;
    for (const entry of payload.entry || []) for (const change of entry.changes || []) {
      for (const status of change.value?.statuses || []) {
        if (!status.id || !["sent","delivered","read","failed"].includes(status.status)) continue;
        const matches = await db.collection("invoiceDeliveryOutbox").where("whatsapp.providerId","==",status.id).limit(5).get();
        for (const doc of matches.docs) {
          const current = doc.data().whatsapp?.status;
          const next = status.status === "read" || status.status === "delivered" ? "delivered" : status.status;
          if (current === "delivered" && next !== "delivered") continue;
          const emailState = doc.data().email?.status || "pending";
          const overall = ["sent","delivered","skipped_no_consent"].includes(emailState) &&
            ["sent","delivered","skipped_no_consent"].includes(next) ? "complete" :
            (["sent","delivered"].includes(emailState) || ["sent","delivered"].includes(next)) ? "partial" : "blocked_or_failed";
          const patch = {
            "whatsapp.status": next,
            "whatsapp.webhookStatus": status.status,
            "whatsapp.webhookStatusAt": admin.firestore.FieldValue.serverTimestamp(),
            status: overall,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
          };
          if (status.errors?.length) patch["whatsapp.error"] = status.errors.map(e=>e.title||e.message||"WhatsApp delivery failed").join("; ");
          await doc.ref.update(patch);
          await db.collection("invoices").doc(doc.id).update({
            deliveryWhatsAppStatus: next,
            deliveryStatus: overall,
            deliveryUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
          });
          updated++;
        }
      }
    }
    return json(res,200,{received:true,updated});
  } catch(error) {
    if(error.message==="WEBHOOK_TOO_LARGE")return json(res,413,{error:"Webhook payload too large."});
    console.error("whatsapp_webhook_failed",error);
    return json(res,400,{error:"Invalid webhook payload."});
  }
};
module.exports.validSignature = validSignature;
