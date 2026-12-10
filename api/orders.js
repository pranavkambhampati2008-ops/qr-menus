const crypto = require("node:crypto");
const admin = require("firebase-admin");
const catalog = require("../lib/catalog");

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
function safeId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
}
function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function orderResponse(orderId, data) {
  if (data.paymentStatus === "paid") {
    return { orderId, status: data.status, paymentStatus: "paid", alreadyPaid: true };
  }
  if (data.paymentMethod === "counter") {
    return { orderId, status: data.status, paymentStatus: data.paymentStatus };
  }
  return {
    orderId,
    razorpayOrderId: data.razorpayOrderId,
    amount: data.total * 100,
    currency: "INR",
    keyId: process.env.RAZORPAY_KEY_ID,
    restaurantName: data.restaurantName
  };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const {
      restaurantId: requestedRestaurantId,
      tableId,
      items,
      paymentMethod,
      idempotencyKey
    } = req.body || {};
    const restaurantId = requestedRestaurantId || "aurum-demo";

    if (!safeId(restaurantId) || !safeId(tableId)) {
      return json(res, 400, { error: "A valid restaurant and table QR are required." });
    }
    if (!["counter", "online"].includes(paymentMethod)) {
      return json(res, 400, { error: "Choose counter or online payment." });
    }
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
      return json(res, 400, { error: "A valid order request key is required. Refresh the menu and try again." });
    }
    if (!Array.isArray(items) || !items.length || items.length > 30) {
      return json(res, 400, { error: "Your cart is empty or too large." });
    }

    const store = db();
    let restaurantName = "AURUM";
    const normalized = [];

    if (restaurantId === "aurum-demo" && !requestedRestaurantId) {
      for (const item of items) {
        const product = catalog[item.id];
        const quantity = Number(item.quantity);
        if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
          return json(res, 400, { error: "Invalid cart item or quantity." });
        }
        normalized.push({
          id: item.id,
          name: product.name,
          unitPrice: product.price,
          quantity,
          lineTotal: product.price * quantity
        });
      }
    } else {
      const restaurantSnap = await store.collection("restaurants").doc(restaurantId).get();
      if (!restaurantSnap.exists || restaurantSnap.data().status !== "active") {
        return json(res, 404, { error: "This restaurant menu is unavailable." });
      }
      restaurantName = restaurantSnap.data().name || "Restaurant";
      for (const item of items) {
        if (!safeId(item.id)) return json(res, 400, { error: "Invalid menu item." });
        const quantity = Number(item.quantity);
        const snap = await store.collection("restaurants").doc(restaurantId)
          .collection("menuItems").doc(item.id).get();
        if (!snap.exists || snap.data().available === false) {
          return json(res, 409, { error: "An item in your cart is no longer available. Refresh the menu and try again." });
        }
        const product = snap.data();
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20 ||
            !Number.isInteger(product.price) || product.price < 1) {
          return json(res, 400, { error: "Invalid item quantity or price." });
        }
        normalized.push({
          id: item.id,
          name: product.name,
          unitPrice: product.price,
          quantity,
          lineTotal: product.price * quantity
        });
      }
    }

    const total = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
    if (!Number.isSafeInteger(total) || total < 1 || total > 200000) {
      return json(res, 400, { error: "Order total is outside the permitted range." });
    }
    if (paymentMethod === "online" &&
        (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)) {
      return json(res, 503, { error: "Online payments are not configured yet. Please choose pay at counter." });
    }

    const requestFingerprint = hash(JSON.stringify({
      restaurantId, tableId, paymentMethod,
      items: normalized.map(({ id, quantity }) => ({ id, quantity }))
        .sort((a, b) => a.id.localeCompare(b.id))
    }));
    const orderId = hash(restaurantId + "|" + tableId + "|" + idempotencyKey);
    const orderRef = store.collection("orders").doc(orderId);
    const now = admin.firestore.FieldValue.serverTimestamp();
    const base = {
      restaurantId, restaurantName, tableId, items: normalized,
      subtotal: total, total, currency: "INR", paymentMethod,
      paymentStatus: paymentMethod === "counter" ? "unpaid" : "pending",
      status: paymentMethod === "counter" ? "new" : "awaiting_payment",
      requestFingerprint,
      creationState: paymentMethod === "counter" ? "complete" : "creating_payment_order",
      createdAt: now, updatedAt: now
    };

    const reservation = await store.runTransaction(async tx => {
      const snap = await tx.get(orderRef);
      if (snap.exists) {
        const existing = snap.data();
        if (existing.requestFingerprint !== requestFingerprint) {
          return { conflict: true };
        }
        if (paymentMethod === "counter" || existing.razorpayOrderId) {
          return { existing: true, data: existing };
        }
        const updatedAtMs = existing.updatedAt?.toMillis?.() || 0;
        if (existing.creationState === "creating_payment_order" &&
            updatedAtMs && Date.now() - updatedAtMs < 90000) {
          return { processing: true };
        }
        tx.update(orderRef, {
          creationState: "creating_payment_order",
          updatedAt: now
        });
        return { retry: true };
      }
      tx.create(orderRef, base);
      return { created: true };
    });

    if (reservation.conflict) {
      return json(res, 409, { error: "This order request key was already used for a different cart." });
    }
    if (reservation.processing) {
      return json(res, 409, { error: "Your order is still being processed. Wait a moment and check again; do not submit a second order." });
    }
    if (reservation.existing) {
      return json(res, 200, orderResponse(orderId, reservation.data));
    }
    if (paymentMethod === "counter") {
      return json(res, reservation.created ? 201 : 200, {
        orderId, status: "new", paymentStatus: "unpaid"
      });
    }

    try {
      const auth = Buffer.from(
        process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET
      ).toString("base64");
      const response = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: "Basic " + auth,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          amount: total * 100,
          currency: "INR",
          receipt: orderId.slice(0, 40),
          notes: { restaurantId, tableId, orderId }
        })
      });
      const paymentOrder = await response.json();
      if (!response.ok || !paymentOrder.id) {
        throw new Error(paymentOrder.error?.description || "Payment provider could not create an order.");
      }
      await orderRef.update({
        razorpayOrderId: paymentOrder.id,
        creationState: "complete",
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return json(res, 201, {
        orderId, razorpayOrderId: paymentOrder.id,
        amount: paymentOrder.amount, currency: paymentOrder.currency,
        keyId: process.env.RAZORPAY_KEY_ID, restaurantName
      });
    } catch (error) {
      await orderRef.update({
        creationState: "payment_order_failed",
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      throw error;
    }
  } catch (error) {
    console.error("order_create_failed", error);
    return json(res, 500, { error: "We could not place your order. Please try again or pay at the counter." });
  }
};
