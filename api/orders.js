const crypto = require("node:crypto");
const admin = require("firebase-admin");

function db() {
  if (!admin.apps.length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    }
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

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const { restaurantId, tableId, items, idempotencyKey } = req.body || {};
    if (!safeId(restaurantId) || !safeId(tableId)) {
      return json(res, 400, { error: "Scan the restaurant's table QR code to place an order." });
    }
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
      return json(res, 400, { error: "A valid order request key is required. Refresh the menu and try again." });
    }
    if (!Array.isArray(items) || !items.length || items.length > 30) {
      return json(res, 400, { error: "Your cart is empty or too large." });
    }

    const store = db();
    const restaurantRef = store.collection("restaurants").doc(restaurantId);
    const tableRef = restaurantRef.collection("tables").doc(tableId);
    const sessionRef = restaurantRef.collection("tableSessions").doc(tableId);
    const restaurantSnap = await restaurantRef.get();
    if (!restaurantSnap.exists || restaurantSnap.data().status !== "active" || (restaurantSnap.data().subscriptionStatus && restaurantSnap.data().subscriptionStatus !== "active")) {
      return json(res, 404, { error: "This restaurant menu is unavailable." });
    }
    const tableSnap = await tableRef.get();
    if (!tableSnap.exists || tableSnap.data().active !== true) {
      return json(res, 404, { error: "This table QR is not registered or is inactive. Please ask staff for help." });
    }

    const normalized = [];
    for (const item of items) {
      if (!safeId(item.id)) return json(res, 400, { error: "Invalid menu item." });
      const quantity = Number(item.quantity);
      const snap = await restaurantRef.collection("menuItems").doc(item.id).get();
      if (!snap.exists || snap.data().available === false) {
        return json(res, 409, { error: "An item in your cart is no longer available. Refresh the menu and try again." });
      }
      const product = snap.data();
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20 ||
          !Number.isInteger(product.price) || product.price < 1) {
        return json(res, 400, { error: "Invalid item quantity or price." });
      }
      normalized.push({
        id: item.id, name: product.name, unitPrice: product.price,
        quantity, lineTotal: product.price * quantity
      });
    }
    const total = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
    if (!Number.isSafeInteger(total) || total < 1 || total > 200000) {
      return json(res, 400, { error: "Order total is outside the permitted range." });
    }

    const requestFingerprint = hash(JSON.stringify({
      restaurantId, tableId,
      items: normalized.map(({ id, quantity }) => ({ id, quantity }))
        .sort((a, b) => a.id.localeCompare(b.id))
    }));
    const now = admin.firestore.FieldValue.serverTimestamp();
    let orderId, sessionId, existingOrder;
    await store.runTransaction(async tx => {
      const [restaurantInTx, table, session] = await Promise.all([tx.get(restaurantRef), tx.get(tableRef), tx.get(sessionRef)]);
      if (!restaurantInTx.exists || restaurantInTx.data().status !== "active" || (restaurantInTx.data().subscriptionStatus && restaurantInTx.data().subscriptionStatus !== "active")) throw new Error("RESTAURANT_UNAVAILABLE");
      if (!table.exists || table.data().active !== true) throw new Error("TABLE_INACTIVE");
      let sessionData = session.exists ? session.data() : null;
      let createSession = false;
      let sessionSequence = sessionData?.sequence || 0;
      if (!sessionData || sessionData.status === "closed") {
        sessionSequence += 1;
        sessionId = tableId + "-" + sessionSequence;
        createSession = true;
      } else {
        if (sessionData.status !== "open") throw new Error("BILL_ALREADY_REQUESTED");
        sessionId = sessionData.sessionId;
      }
      orderId = hash(restaurantId + "|" + sessionId + "|" + idempotencyKey);
      const orderRef = store.collection("orders").doc(orderId);
      const snap = await tx.get(orderRef);
      if (snap.exists) {
        if (snap.data().requestFingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_CONFLICT");
        existingOrder = true;
        return;
      }
      if (createSession) {
        tx.set(sessionRef, {
          restaurantId, tableId, sessionId, sequence: sessionSequence, status: "open",
          createdAt: now, updatedAt: now
        });
      }
      tx.create(orderRef, {
        restaurantId, restaurantName: restaurantInTx.data().name || "Restaurant",
        tableId, tableSessionId: sessionId, items: normalized,
        subtotal: total, total, currency: "INR",
        paymentMethod: "unselected", paymentStatus: "unpaid",
        status: "new", requestFingerprint,
        createdAt: now, updatedAt: now
      });
    });

    return json(res, existingOrder ? 200 : 201, {
      orderId, sessionId, tableId, status: "new", paymentStatus: "unpaid",
      alreadySubmitted: !!existingOrder
    });
  } catch (error) {
    if (error.message === "TABLE_INACTIVE") return json(res, 404, { error: "This table QR is inactive." });
    if (error.message === "RESTAURANT_UNAVAILABLE") return json(res, 404, { error: "This restaurant menu is unavailable." });
    if (error.message === "BILL_ALREADY_REQUESTED") return json(res, 409, { error: "The bill has already been requested for this table. Please ask staff before adding another order." });
    if (error.message === "IDEMPOTENCY_CONFLICT") return json(res, 409, { error: "This order request key was already used for a different cart." });
    console.error("order_create_failed", error);
    return json(res, 500, { error: "We could not place your order. Please try again or ask staff for help." });
  }
};
