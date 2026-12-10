const crypto = require("node:crypto");
const admin = require("firebase-admin");

module.exports.config = { api: { bodyParser: false } };

function db() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
  }
  return admin.firestore();
}
function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return json(res, 503, { error: "Webhook is not configured." });
    const rawBody = await readRawBody(req);
    const supplied = req.headers["x-razorpay-signature"];
    if (typeof supplied !== "string") return json(res, 400, { error: "Missing webhook signature." });

    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    const expectedBytes = Buffer.from(expected, "hex");
    const suppliedBytes = Buffer.from(supplied, "hex");
    if (expectedBytes.length !== suppliedBytes.length ||
        !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
      return json(res, 400, { error: "Invalid webhook signature." });
    }

    const event = JSON.parse(rawBody.toString("utf8"));
    if (event.event !== "payment.captured") return json(res, 200, { received: true });

    const payment = event.payload?.payment?.entity;
    if (!payment || payment.status !== "captured" ||
        typeof payment.order_id !== "string" || typeof payment.id !== "string") {
      return json(res, 400, { error: "Captured payment payload is incomplete." });
    }

    const store = db();
    const matches = await store.collection("orders")
      .where("razorpayOrderId", "==", payment.order_id).limit(1).get();
    if (matches.empty) return json(res, 409, { received: true, reconciled: false });
    const ref = matches.docs[0].ref;
    const orderId = ref.id;
    const result = await store.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return "missing";
      const order = snap.data();
      if (order.razorpayOrderId !== payment.order_id ||
          order.paymentMethod !== "online" ||
          order.total * 100 !== payment.amount ||
          order.currency !== payment.currency ||
          payment.currency !== "INR") return "mismatch";
      if (order.paymentStatus === "paid") return "already_paid";
      if (order.status !== "awaiting_payment") return "state_conflict";
      tx.update(ref, {
        paymentStatus: "paid",
        status: "new",
        razorpayPaymentId: payment.id,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return "paid";
    });

    if (result === "missing" || result === "mismatch" || result === "state_conflict") {
      console.error("razorpay_webhook_reconciliation_failed", { orderId, result });
      return json(res, 409, { received: true, reconciled: false });
    }
    return json(res, 200, { received: true, reconciled: true });
  } catch (error) {
    console.error("razorpay_webhook_failed", error);
    return json(res, 500, { error: "Webhook processing failed." });
  }
};
