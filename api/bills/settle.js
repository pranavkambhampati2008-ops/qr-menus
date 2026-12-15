"use strict";
const admin = require("../../lib/firebase-admin");
const { dispatchInvoice, buildInvoicePdf } = require("../../lib/invoice-delivery");
const { authorized } = require("../../lib/receipt-link");

function store() {
  if (!admin.getApps().length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.cert(JSON.parse(raw)) });
    }
  }
  return admin.getFirestore();
}
function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
function safeId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

module.exports = async (req, res) => {
  if (req.method === "GET") {
    try {
      const params = new URL(req.url || "/", "http://localhost").searchParams;
      const id = authorized(params);
      if (!id) return json(res, 404, { error: "Receipt link is unavailable." });
      const invoice = (await store().collection("invoices").doc(id).get()).data();
      if (!invoice || !invoice.whatsappConsent || invoice.paymentStatus !== "paid") return json(res,404,{error:"Receipt link is unavailable."});
      res.status(200);
      res.setHeader("Content-Type","application/pdf");
      res.setHeader("Cache-Control","private, no-store");
      res.setHeader("Referrer-Policy","no-referrer");
      res.end(buildInvoicePdf(invoice));
    } catch { return json(res, 404, { error: "Receipt link is unavailable." }); }
    return;
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const authorization = req.headers?.authorization || req.headers?.Authorization || "";
    const match = /^Bearer (.+)$/.exec(authorization);
    if (!match) return json(res, 401, { error: "Staff sign-in is required." });

    const db = store();
    if(req.body?.action)return json(res,200,await require("../../lib/visit").operate(db,req));
    const decoded = await admin.getAuth().verifyIdToken(match[1], true);
    const { billId, paymentMethod } = req.body || {};
    if (!safeId(billId) || !["cash", "card", "upi", "other"].includes(paymentMethod)) {
      return json(res, 400, { error: "Select a valid payment method and bill." });
    }
    const restaurantId=req.body.restaurantId||decoded.restaurantId;
    if(!safeId(restaurantId))return json(res,403,{error:"Restaurant access required."});
    const memberRef=db.doc("restaurants/"+restaurantId+"/members/"+decoded.uid);
    const billRef = db.collection("bills").doc(billId);
    const invoiceRef = db.collection("invoices").doc(billId);
    const outboxRef = db.collection("invoiceDeliveryOutbox").doc(billId);
    let result;
    await db.runTransaction(async tx => {
      const member=(await tx.get(memberRef)).data();
      const {check}=require("../../lib/visit");
      check(require("../../lib/pilot-access").memberSessionCurrent(member,decoded)&&
        (["owner","manager"].includes(member.role)||(member.role==="staff"&&decoded.staff===true&&decoded.restaurantId===restaurantId)),"Restaurant team access required.",403);
      const billSnap = await tx.get(billRef);
      if (!billSnap.exists || billSnap.data().restaurantId !== restaurantId) throw new Error("BILL_NOT_FOUND");
      const bill = billSnap.data();
      const sessionRef = db.collection("restaurants").doc(restaurantId).collection("tableSessions").doc(bill.tableId);
      const restaurantRef = db.collection("restaurants").doc(restaurantId);
      const counterRef = restaurantRef.collection("counters").doc("invoices");
      const [sessionSnap, restaurantSnap, invoiceSnap, outboxSnap] = await Promise.all([
        tx.get(sessionRef), tx.get(restaurantRef), tx.get(invoiceRef), tx.get(outboxRef)
      ]);
      if (bill.status === "settled" && invoiceSnap.exists) {
        result = { invoiceId: invoiceRef.id, invoiceNumber: invoiceSnap.data().invoiceNumber, alreadySettled: true };
        return;
      }
      if (bill.status !== "outstanding" || (!bill.detached && (!sessionSnap.exists ||
          sessionSnap.data().status !== "bill_requested" ||
          sessionSnap.data().billId !== billId ||
          sessionSnap.data().sessionId !== bill.tableSessionId))) throw new Error("BILL_STATE_INVALID");
      if (!restaurantSnap.exists || restaurantSnap.data().status !== "active" ||
          (restaurantSnap.data().subscriptionStatus && restaurantSnap.data().subscriptionStatus !== "active")) {
        throw new Error("RESTAURANT_INACTIVE");
      }

      const snapshot = await tx.get(billRef.collection("orders"));
      if (snapshot.empty || snapshot.size !== bill.orderCount) throw new Error("BILL_SNAPSHOT_INVALID");
      const orderRefs = snapshot.docs.map(doc => db.collection("orders").doc(doc.id));
      const liveOrders = await Promise.all(orderRefs.map(ref => tx.get(ref)));
      let reconciledTotal = 0;
      const invoiceOrders = [];
      for (let i = 0; i < snapshot.docs.length; i++) {
        const line = snapshot.docs[i].data();
        const live = liveOrders[i];
        if (!live.exists) throw new Error("ORDER_MISSING");
        const order = live.data();
        if (order.restaurantId !== restaurantId || order.tableSessionId !== bill.tableSessionId ||
            order.paymentStatus !== (bill.detached?"billed":"unpaid") || order.status === "cancelled" ||
            Number(order.total) !== Number(line.total)) throw new Error("ORDER_NOT_SETTLEABLE");
        const lineTotal = (line.items || []).reduce((sum, item) => {
          if (!Number.isSafeInteger(item.quantity) || !Number.isSafeInteger(item.unitPrice) ||
              !Number.isSafeInteger(item.lineTotal) || item.quantity < 1 ||
              item.lineTotal !== item.quantity * item.unitPrice) throw new Error("BILL_SNAPSHOT_INVALID");
          return sum + item.lineTotal;
        }, 0);
        if (lineTotal !== Number(line.total)) throw new Error("BILL_SNAPSHOT_INVALID");
        reconciledTotal += lineTotal;
        invoiceOrders.push({ orderId: line.orderId, items: line.items, total: line.total });
      }
      const priced=require("../../lib/charges").reconcile(bill,reconciledTotal);

      const paid=require("../../lib/visit").payment(bill,req.body,decoded.uid);
      if(paid.paidPaise<priced.totalPaise){
        tx.update(billRef,{...paid,sharesLeft:bill.claim.shares-1});
        result={partial:true,remaining:priced.totalPaise-paid.paidPaise};
        return;
      }
      const method=paid.payments.some(p=>p.method!==paymentMethod)?"mixed":paymentMethod;
      const {showWatermark}=await require("../../lib/menu-presentation").readPresentation(db,restaurantSnap.data(),tx);
      const counterSnap = await tx.get(counterRef);
      const nextNumber = (counterSnap.exists ? Number(counterSnap.data().lastNumber) || 0 : 0) + 1;
      const invoiceNumber = "TR-" + restaurantId.toUpperCase().slice(0, 8) + "-" + String(nextNumber).padStart(6, "0");
      const timestamp = admin.FieldValue.serverTimestamp();
      const restaurant = restaurantSnap.data();

      tx.update(billRef, { ...paid,sharesLeft:0,status: "settled", settledAt: timestamp, paymentMethod:method, settledBy: decoded.uid, invoiceId: billId });
      if(!bill.detached)tx.update(sessionRef, { status: "closed", closedAt: timestamp, updatedAt: timestamp });
      tx.set(counterRef, { lastNumber: nextNumber, updatedAt: timestamp }, { merge: true });
      for (let i = 0; i < orderRefs.length; i++) {
        tx.update(orderRefs[i], { paymentStatus: "paid", paymentMethod:method, paidAt: timestamp, updatedAt: timestamp });
      }
      tx.create(invoiceRef, {
        invoiceId: billId, invoiceNumber, restaurantId, showWatermark, restaurantName: restaurant.name || "Restaurant",
        restaurantEmail: typeof restaurant.email === "string" ? restaurant.email : "",
        tableId: bill.tableId, tableSessionId: bill.tableSessionId,
        currency: "INR", ...priced,
        orderCount: invoiceOrders.length, orders: invoiceOrders,
        deliveryEmailStatus:restaurant.email?"daily_pending":"missing_destination",paymentMethod:method, payments:paid.payments, paymentStatus: "paid", settledAt: timestamp, createdAt: timestamp,
        customerPhone: bill.customerPhone || null, whatsappConsent: bill.whatsappConsent === true,
        documentStatus: "ready_to_generate"
      });
      tx.create(outboxRef, {
        invoiceId: billId, restaurantId, invoiceNumber,
        email: { status: restaurant.email ? "daily_pending" : "missing_destination", destination: restaurant.email || null },
        whatsapp: { status: bill.whatsappConsent === true && bill.customerPhone ? "pending" : "skipped_no_consent", destination: bill.customerPhone || null },
        status: "pending", attempts: 0, createdAt: timestamp, updatedAt: timestamp
      });
      result = { invoiceId: billId, invoiceNumber, alreadySettled: false };
    });
    if(result.partial)return json(res,200,result);
    let delivery = null;
    try { delivery = await dispatchInvoice(db, result.invoiceId); }
    catch (deliveryError) { console.error("invoice_delivery_pipeline_failed", deliveryError); delivery = { status: "failed", error: "Invoice created, but delivery processing needs retry." }; }
    return json(res, 200, { success: true, ...result, delivery });
  } catch (error) {
    if([400,401,403,409].includes(error.status))return json(res,error.status,{error:error.message});
    const map = {
      BILL_NOT_FOUND: [404, "Bill not found for this restaurant."],
      BILL_STATE_INVALID: [409, "This bill is not awaiting settlement."],
      RESTAURANT_INACTIVE: [409, "The restaurant account is not active."],
      BILL_SNAPSHOT_INVALID: [409, "The bill snapshot is invalid. Ask an administrator to review it."],
      ORDER_MISSING: [409, "An order in this bill could not be found."],
      ORDER_NOT_SETTLEABLE: [409, "An order is already paid, cancelled, or belongs to another table visit."],
      BILL_TOTAL_MISMATCH: [409, "The bill total does not reconcile. Settlement was blocked."]
    };
    if (map[error.message]) return json(res, map[error.message][0], { error: map[error.message][1] });
    if (error.code === "auth/argument-error" || error.code === "auth/id-token-expired" || error.code === "auth/invalid-id-token") {
      return json(res, 401, { error: "Your staff session expired. Sign in again." });
    }
    console.error("bill_settlement_failed", error);
    return json(res, 500, { error: "Could not settle this bill. No invoice was issued." });
  }
};
