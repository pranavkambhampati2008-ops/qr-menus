"use strict";
const crypto = require("node:crypto");
const { FieldValue, Timestamp } = require("../../lib/firebase-admin");
const { store, send } = require("../../lib/subscriptions");
const { logFailure } = require("../../lib/guest-controls");
const { sandboxBillingEnabled } = require("../../lib/manual-subscriptions");

const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const states = {
  "subscription.activated": "active", "subscription.charged": "active", "subscription.resumed": "active",
  "subscription.pending": "past_due", "subscription.halted": "suspended", "subscription.cancelled": "suspended",
  "subscription.paused": "suspended", "subscription.completed": "suspended"
};
const priority = { active: 0, past_due: 1, suspended: 2 };
const stamp = () => FieldValue.serverTimestamp();
async function rawBody(req) {
  const chunks = [];
  let length = 0;
  for await (const part of req) {
    const b = Buffer.from(part);
    length += b.length;
    if (length > 512 * 1024) throw Object.assign(new Error("Webhook too large"), { status: 413 });
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}
function seconds(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 9_999_999_999 ? value : null;
}
async function webhook(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
  if (!sandboxBillingEnabled()) return send(res, 404, { error: "Subscription webhook disabled." });
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return send(res, 503, { error: "Webhook verification is not configured." });
    const signature = req.headers?.["x-razorpay-signature"];
    if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) {
      return send(res, 400, { error: "Invalid webhook signature." });
    }
    const body = await rawBody(req);
    const expected = crypto.createHmac("sha256", secret).update(body).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"))) {
      return send(res, 400, { error: "Invalid webhook signature." });
    }
    let event;
    try { event = JSON.parse(body.toString("utf8")); }
    catch { return send(res, 400, { error: "Malformed webhook JSON." }); }
    const eventId = req.headers?.["x-razorpay-event-id"] || event?.id;
    const created = seconds(event?.created_at);
    if (!validId(eventId) || !created || typeof event?.event !== "string") {
      return send(res, 400, { error: "Missing event identity or creation time." });
    }
    const nextStatus = Object.hasOwn(states, event.event) ? states[event.event] : null;
    if (!nextStatus) return send(res, 200, { received: true, ignored: true });
    const entity = event.payload?.subscription?.entity;
    const payment = event.payload?.payment?.entity;
    const restaurantId = entity?.notes?.restaurantId;
    if (!validId(entity?.id) || !validId(restaurantId)) return send(res, 400, { error: "Malformed subscription event." });

    const db = store();
    const subRef = db.doc("subscriptions/" + restaurantId);
    const restRef = db.doc("restaurants/" + restaurantId);
    const eventRef = db.doc("razorpayWebhookEvents/" + eventId);
    const amount = payment?.amount;
    const paid = event.event === "subscription.charged" && validId(payment?.id) &&
      payment?.status === "captured" && payment.currency === "INR" && Number.isSafeInteger(amount) && amount > 0;
    const invoiceRef = paid ? db.doc("subscriptionInvoices/" + crypto.createHash("sha256").update(entity.id+"|"+payment.id).digest("hex")) : null;
    const outcome = await db.runTransaction(async tx => {
      const [seen, current, restaurant, invoice] = await Promise.all([
        tx.get(eventRef), tx.get(subRef), tx.get(restRef), invoiceRef ? tx.get(invoiceRef) : null
      ]);
      if (seen.exists) return { duplicate: true };
      const sub = current.data();
      if (!restaurant.exists || !sub || sub.billingMode === "manual" || sub.razorpaySubscriptionId !== entity.id) return { ignored: true };
      const previousTime = Number(sub.lastWebhookCreated || 0);
      const stale = created < previousTime ||
        (created === previousTime && priority[nextStatus] < (priority[sub.status] ?? -1));
      if (!stale) {
        const patch = { status: nextStatus, razorpayStatus: entity.status || null, updatedAt: stamp(),
          lastWebhookEvent: event.event, lastWebhookCreated: created };
        if (seconds(entity.current_start)) patch.currentPeriodStart = Timestamp.fromMillis(entity.current_start * 1000);
        if (seconds(entity.current_end)) patch.currentPeriodEnd = Timestamp.fromMillis(entity.current_end * 1000);
        if (paid) patch.lastPaymentId = payment.id;
        tx.set(subRef, patch, { merge: true });
        tx.update(restRef, { subscriptionStatus: nextStatus, planId: sub.planId || "", subscriptionUpdatedAt: stamp() });
      }
      tx.create(eventRef, { event: event.event, subscriptionId: entity.id, providerCreatedAt: created, stale, receivedAt: stamp() });
      if (invoiceRef && !invoice.exists) {
        const gstRate = Number(sub.gstRate ?? 18), basePaise = Math.round(amount / (1 + gstRate / 100));
        tx.create(invoiceRef, { restaurantId, subscriptionId: entity.id, paymentId: payment.id,
          planId: sub.planId || "", planName: sub.planName || "", currency: "INR", baseAmountPaise: basePaise,
          gstRate, gstAmountPaise: amount-basePaise, totalAmountPaise: amount, status: "paid", createdAt: stamp() });
      }
      return { stale };
    });
    return send(res, 200, { received: true, ...outcome });
  } catch (error) {
    if (error.status === 413) return send(res, 413, { error: "Webhook too large." });
    logFailure("razorpay_subscription_webhook_failed", error);
    return send(res, 500, { error: "Webhook processing failed." });
  }
}
module.exports = webhook;
module.exports.config = { api: { bodyParser: false } };
