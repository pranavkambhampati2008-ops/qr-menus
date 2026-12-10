// Payment verification handler: validates Razorpay signatures, checks the captured payment against the stored order, and reconciles the order in a Firestore transaction.
const crypto = require("node:crypto");
const admin = require("firebase-admin");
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
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (typeof orderId !== "string" || !/^[a-f0-9]{64}$/.test(orderId) ||
        ![razorpay_order_id, razorpay_payment_id, razorpay_signature].every(v => typeof v === "string" && v.length > 0 && v.length < 256)) {
      return json(res, 400, { error: "Missing or invalid payment verification fields." });
    }
    const secret = process.env.RAZORPAY_KEY_SECRET;
    const keyId = process.env.RAZORPAY_KEY_ID;
    if (!secret || !keyId) return json(res, 503, { error: "Payment verification is not configured." });
    const expected = crypto.createHmac("sha256", secret).update(razorpay_order_id + "|" + razorpay_payment_id).digest("hex");
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(razorpay_signature, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 400, { error: "Payment signature could not be verified." });

    const store = db();
    const ref = store.collection("orders").doc(orderId);
    const snap = await ref.get();
    if (!snap.exists || snap.data().razorpayOrderId !== razorpay_order_id) return json(res, 404, { error: "Order not found for this payment." });
    if (snap.data().paymentStatus === "paid") return json(res, 200, { ok: true, orderId, paymentStatus: "paid" });

    const auth = Buffer.from(keyId + ":" + secret).toString("base64");
    const paymentResponse = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(razorpay_payment_id), { headers: { Authorization: "Basic " + auth } });
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok || payment.order_id !== razorpay_order_id || payment.amount !== snap.data().total * 100 || payment.currency !== "INR" || payment.status !== "captured") {
      return json(res, 409, { error: "Payment is not captured or does not match this order. Contact the restaurant before retrying." });
    }

    const result = await store.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (!current.exists || current.data().razorpayOrderId !== razorpay_order_id) return "missing";
      if (current.data().paymentStatus === "paid") return "already_paid";
      if (current.data().paymentMethod !== "online" || current.data().status !== "awaiting_payment" || current.data().total * 100 !== payment.amount) return "conflict";
      tx.update(ref, { paymentStatus: "paid", status: "new", razorpayPaymentId: razorpay_payment_id, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      return "paid";
    });
    if (result === "missing") return json(res, 404, { error: "Order not found for this payment." });
    if (result === "conflict") return json(res, 409, { error: "Order state changed. Contact the restaurant before retrying." });
    return json(res, 200, { ok: true, orderId, paymentStatus: "paid" });
  } catch (error) {
    console.error("payment_verify_failed", error);
    return json(res, 500, { error: "Payment could not be reconciled here. Contact the restaurant with your payment reference; do not pay again." });
  }
};