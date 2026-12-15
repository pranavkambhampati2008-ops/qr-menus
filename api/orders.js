"use strict";
const crypto = require("node:crypto");
const admin = require("../lib/firebase-admin");
const { acceptsGuests } = require("../lib/pilot-access");
const { targetConfig, printedQrOrigin } = require("../lib/firebase-target");
const { protectGuest, logFailure } = require("../lib/guest-controls");
const { readPresentation } = require("../lib/menu-presentation");
const { projectPublicProfile } = require("../lib/public-profile");
const { guestGreeting } = require("../lib/festival-calendar");
const { readVenueReport } = require("../lib/venue-reports");
const {changeMedia,serveMedia}=require("../lib/venue-media");
const RECEIPT_MS = 24 * 60 * 60 * 1000;

let checkedRuntime = false;
function checkProductionRuntime() {
  if (checkedRuntime || process.env.VERCEL_ENV !== "production") return;
  checkedRuntime = true;
  try {
    db();
    admin.getAuth();
    console.info("firebase_runtime_ready");
  } catch (error) {
    console.error("firebase_runtime_failed", error.code === "ERR_REQUIRE_ESM" ? "module" : "initialization");
  }
}
function db() {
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
const safeId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const statusSet = new Set(["new", "accepted", "preparing", "ready", "completed", "cancelled"]);
function publicOrder(order) {
  return {
    status: statusSet.has(order.status) ? order.status : "new",
    paymentStatus: order.paymentStatus === "paid" ? "paid" : "unpaid",
    total: order.total, currency: "INR"
  };
}
function liveReceipt(receipt) {
  return receipt && receipt.expiresAt?.toMillis?.() > Date.now();
}
async function lookup(req, res, store) {
  const { orderId, receiptToken } = req.body || {};
  const unavailable = () => json(res, 404, { error: "This order receipt is unavailable or has expired." });
  if (typeof orderId !== "string" || !/^[a-f0-9]{64}$/.test(orderId) ||
      typeof receiptToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(receiptToken)) return unavailable();
  if (!await protectGuest(store, req, res, json, "status")) return;
  const receipt = (await store.collection("guestOrderReceipts").doc(orderId).get()).data();
  if (!liveReceipt(receipt) || !crypto.timingSafeEqual(Buffer.from(hash(receiptToken)), Buffer.from(hash(receipt.token)))) return unavailable();
  const order = (await store.collection("orders").doc(orderId).get()).data();
  return order ? json(res, 200, { orderId, ...publicOrder(order) }) : unavailable();
}
module.exports = async (req, res) => {
  if (req.method==="GET") {
    const url=new URL(req.url||"/","http://localhost");
    if(url.searchParams.has("media")){
      try{return await serveMedia(db(),req,res,url);}
      catch(error){logFailure("venue_media_unavailable",error);res.status(503).setHeader("Cache-Control","no-store");res.end();return;}
    }
  }
  if (req.method === "GET" && new URL(req.url || "/", "http://localhost").searchParams.has("publicConfig")) {
    checkProductionRuntime();
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    try { res.status(200).end("window.FIREBASE_CONFIG = " + JSON.stringify(targetConfig()) + ";window.TABLE_QR_ORIGIN = " + JSON.stringify(printedQrOrigin()) + ";"); }
    catch { res.status(503).end("window.FIREBASE_CONFIG = null;"); }
    return;
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return json(res, 405, { error: "Method not allowed" });
  }
  try {
    const { action, restaurantId, tableId, items, idempotencyKey } = req.body || {};
    if (action==="photo-put"||action==="photo-remove"){
      try{return json(res,200,await changeMedia(req,req.body));}
      catch(error){
        if(error.status)return json(res,error.status,{error:error.message});
        logFailure("venue_media_write_failed",error);
        return json(res,503,{error:"The photo could not be saved. Try again."});
      }
    }
    if (action === "status") return await lookup(req, res, db());
    if (action === "venue-report") {
      try { return json(res,200,await readVenueReport(req)); }
      catch(error){
        if(error.status)return json(res,error.status,{error:error.message});
        logFailure("venue_report_unavailable",error);
        return json(res,503,{error:"Order totals could not be verified."});
      }
    }
    if (action === "menu-info") {
      if (!safeId(restaurantId) || !safeId(tableId)) return json(res, 404, { error: "This table QR is unavailable." });
      const store = db();
      if (!await protectGuest(store, req, res, json, "menu", restaurantId, tableId)) return;
      const ref = store.collection("restaurants").doc(restaurantId);
      const [rr, tt] = await Promise.all([ref.get(), ref.collection("tables").doc(tableId).get()]);
      const r = rr.data();
      if (!acceptsGuests(r) || tt.data()?.active !== true) return json(res, 404, { error: "This table QR is unavailable." });
      let visitData={};
      if(req.body.visitInfo===true){
        const [s,c]=await store.getAll(ref.collection("tableSessions").doc(tableId),ref.collection("privateSettings").doc("checkout"));
        const policy=require("../lib/charges").policy(!s.exists||s.data().status==="closed"?c.data():s.data());
        visitData={policy,whatsappReady:Boolean(process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_PHONE_NUMBER_ID&&process.env.WHATSAPP_BILL_TEMPLATE_NAME),visit:require("../lib/visit").visit(tableId,s.data()),ad:c.data()?.ad||""};
      }
      const publicProfile=projectPublicProfile(r,restaurantId);
      const label=tt.data()?.displayLabel;
      const tableLabel=typeof label==="string"&&label.length<=60&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label)?label.trim():"";
      let greeting;
      if (req.body.includeGreeting === true) {
        try { greeting=await guestGreeting(store,ref,r); }
        catch { console.warn("venue_greeting_unavailable"); greeting=null; }
      }
      return json(res, 200, {
        ...visitData,
        ...(greeting !== undefined ? {greeting} : {}),
        ...(publicProfile ? {publicProfile} : {}),
        ...(tableLabel?{tableLabel}:{}),
        name: typeof r.name === "string" ? r.name : "Restaurant",
        propertyType: typeof r.propertyType === "string" ? r.propertyType : "Restaurant",
        brandColor: /^#[0-9a-f]{6}$/i.test(r.brandColor || "") ? r.brandColor : "#c9a84c",
        ...await readPresentation(store,r)
      });
    }
    if (action !== undefined && action !== "create") return json(res, 400, { error: "Unsupported order action." });
    if (!safeId(restaurantId) || !safeId(tableId)) {
      return json(res, 400, { error: "Scan the restaurant's table QR code to place an order." });
    }
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
      return json(res, 400, { error: "A valid order request key is required. Refresh the menu and try again." });
    }
    if (!Array.isArray(items) || !items.length || items.length > 30) {
      return json(res, 400, { error: "Your cart is empty or too large." });
    }
    const ids = new Set();
    for (const item of items) {
      if (!item || !safeId(item.id) || ids.has(item.id) || !Number.isInteger(item.quantity) ||
          item.quantity < 1 || item.quantity > 20 || !Number.isInteger(item.expectedUnitPrice) || item.expectedUnitPrice < 1) {
        return json(res, 400, { error: "Refresh your cart and check quantities and displayed prices before ordering." });
      }
      ids.add(item.id);
    }
    // Price confirmation can change while editing an unsubmitted cart, but
    // successful retries always refer to the original cart, not today's prices.
    const requestFingerprint = hash(JSON.stringify({ restaurantId, tableId,
      items: items.map(({ id, quantity }) => ({ id, quantity })).sort((a, b) => a.id.localeCompare(b.id)) }));
    const store = db();
    if (!await protectGuest(store, req, res, json, "order", restaurantId, tableId)) return;
    const restaurantRef = store.collection("restaurants").doc(restaurantId);
    const tableRef = restaurantRef.collection("tables").doc(tableId);
    const sessionRef = restaurantRef.collection("tableSessions").doc(tableId);
    // Scope deduplication to the actual QR and client request, not a mutable table visit.
    const orderId = hash(JSON.stringify([restaurantId, tableId, idempotencyKey]));
    const orderRef = store.collection("orders").doc(orderId);
    const receiptRef = store.collection("guestOrderReceipts").doc(orderId);
    const nextToken = crypto.randomBytes(32).toString("base64url");
    const outcome = await store.runTransaction(async tx => {
      const snap = await tx.get(orderRef);
      if (snap.exists) {
        const order = snap.data();
        if (order.requestFingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_CONFLICT");
        const receipt = (await tx.get(receiptRef)).data();
        return { orderId, sessionId: order.tableSessionId, tableId, ...publicOrder(order),
          receiptToken: liveReceipt(receipt) ? receipt.token : null, alreadySubmitted: true };
      }
      const [restaurant, table, current] = (await Promise.all([tx.get(restaurantRef), tx.get(tableRef), tx.get(sessionRef)]))
        .map(doc => doc.data());
      if (!acceptsGuests(restaurant)) throw new Error("RESTAURANT_UNAVAILABLE");
      if (table?.active !== true) throw new Error("TABLE_INACTIVE");
      const createSession = !current || current.status === "closed";
      const sequence = (current?.sequence || 0) + (createSession ? 1 : 0);
      const sessionId = createSession ? tableId + "-" + sequence : current.sessionId;
      if (current && current.status !== "closed") {
        // Compatibility for a response lost during the release cutover.
        const legacyId = hash(restaurantId + "|" + current.sessionId + "|" + idempotencyKey);
        const legacy = (await tx.get(store.collection("orders").doc(legacyId))).data();
        if (legacy) {
          if (legacy.requestFingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_CONFLICT");
          const legacyReceiptRef = store.collection("guestOrderReceipts").doc(legacyId);
          const receipt = (await tx.get(legacyReceiptRef)).data();
          const token = liveReceipt(receipt) ? receipt.token : null;
          if (!receipt) {
            tx.create(legacyReceiptRef, { token: nextToken, expiresAt: new Date(Date.now() + RECEIPT_MS) });
          }
          return { orderId: legacyId, sessionId: legacy.tableSessionId, tableId, ...publicOrder(legacy),
            receiptToken: receipt ? token : nextToken, alreadySubmitted: true };
        }
      }
      if (!createSession && current.status !== "open") throw new Error("BILL_ALREADY_REQUESTED");
      require("../lib/visit").guard(req.body,current,true);
      const policy=require("../lib/charges").policy(createSession?(await tx.get(restaurantRef.collection("privateSettings").doc("checkout"))).data():current);
      if((req.body.chargeRevision??0)!==policy.revision)throw new Error("CHARGES_CHANGED");
      const menu = await Promise.all(items.map(item => tx.get(restaurantRef.collection("menuItems").doc(item.id))));
      const normalized = items.map((item, i) => {
        const product = menu[i].data();
        if (!product || product.available === false) throw new Error("ITEM_UNAVAILABLE");
        if (!Number.isSafeInteger(product.price) || product.price < 1 || typeof product.name !== "string") throw new Error("ITEM_UNAVAILABLE");
        if (product.price !== item.expectedUnitPrice) throw new Error("PRICE_CHANGED");
        return { id: item.id, name: product.name, unitPrice: product.price, quantity: item.quantity,
          lineTotal: product.price * item.quantity };
      });
      const total = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
      if (!Number.isSafeInteger(total) || total < 1 || total > 200000) throw new Error("TOTAL_INVALID");
      const now = admin.FieldValue.serverTimestamp();
      if (createSession) tx.set(sessionRef, { restaurantId, tableId, sessionId, sequence, chargeRevision:policy.revision,chargeRules:policy.rules,joinCode:req.body.joinCode, status: "open", createdAt: now, updatedAt: now });
      else tx.update(sessionRef,{updatedAt:now,joinCode:current.joinCode||req.body.joinCode});
      const order = { restaurantId, restaurantName: restaurant.name || "Restaurant", tableId, tableSessionId: sessionId,
        items: normalized, subtotal: total, total, currency: "INR", paymentMethod: "unselected",
        paymentStatus: "unpaid", status: "new", requestFingerprint, createdAt: now, updatedAt: now };
      tx.create(orderRef, order);
      // A replay can get the same guest token even if the first response timed
      // out. This record is separate from the staff-readable order and only
      // accessible through the server. The token never appears in a URL.
      tx.create(receiptRef, { token: nextToken, expiresAt: new Date(Date.now() + RECEIPT_MS) });
      return { orderId, sessionId, tableId, ...publicOrder(order), receiptToken: nextToken, alreadySubmitted: false };
    });
    return json(res, outcome.alreadySubmitted ? 200 : 201, outcome);
  } catch (error) {
    if(error.status===409||error.status===403)return json(res,error.status,{error:error.message});
    const errors = {
      CHARGES_CHANGED: [409,"Bill charges changed. Review the updated charges before ordering."],
      TABLE_INACTIVE: [404, "This table QR is inactive."],
      RESTAURANT_UNAVAILABLE: [404, "This restaurant menu is unavailable."],
      BILL_ALREADY_REQUESTED: [409, "The bill has already been requested. Ask staff before adding another order."],
      IDEMPOTENCY_CONFLICT: [409, "This order request key was already used for a different cart."],
      ITEM_UNAVAILABLE: [409, "An item in your cart is no longer available. Review the menu and try again."],
      PRICE_CHANGED: [409, "A price changed. Review the updated cart total before submitting again."],
      TOTAL_INVALID: [400, "Order total is outside the permitted range."]
    };
    if (errors[error.message]) {
      const [status, message] = errors[error.message];
      return json(res, status, { error: message, code: error.message });
    }
    logFailure("order_request_failed", error);
    return json(res, 500, { error: "We could not process your order request. Please try again or ask staff for help." });
  }
};
