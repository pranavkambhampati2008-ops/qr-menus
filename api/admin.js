"use strict";

const admin = require("../lib/firebase-admin");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);
const { isSuperAdminToken } = require("../lib/admin-auth");
const { lookupVerifiedOwner } = require("../lib/pilot-access");
const { issueSession, verifySession, endSession } = require("../lib/admin-unlock-session");

const isValidRestaurantEmail = value => typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function getStoredPinHash(store) {
  const envHash = process.env.ADMIN_PORTAL_SECRET_HASH || "";
  if (envHash) return envHash;
  const snap = await store.collection("adminConfig").doc("portalSecurity").get();
  const data = snap.exists ? snap.data() : {};
  return data.pinHash || "";
}
async function verifyAdminSecret(candidate, store) {
  const stored = await getStoredPinHash(store);
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !/^[a-f0-9]{128}$/i.test(expectedHex || "") || typeof candidate !== "string" || !/^\d{14}$/.test(candidate)) return false;
  const actual = await scrypt(candidate, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}
async function verifyIdentity(req) {
  db();
  const header = req.headers?.authorization || "";
  if (!header.startsWith("Bearer ")) throw Object.assign(new Error("Sign in with the authorised Google account."), { status: 401 });
  let token;
  try { token = await admin.getAuth().verifyIdToken(header.slice(7), true); }
  catch (error) {
    if (["auth/argument-error","auth/invalid-id-token","auth/id-token-expired","auth/id-token-revoked","auth/user-disabled"].includes(error.code)) {
      throw Object.assign(new Error("Sign in with the authorised Google account again."), { status: 401 });
    }
    throw error;
  }
  if (!isSuperAdminToken(token)) throw Object.assign(new Error("This Google account is not authorised for the Super Admin Portal."), { status: 403 });
  return token;
}
async function handlePinSetup(req, res, store) {
  const { action, pin } = req.body || {};
  const configRef = store.collection("adminConfig").doc("portalSecurity");
  if (action === "pin-status") {
    const configSnap = await configRef.get();
    const configured = Boolean(process.env.ADMIN_PORTAL_SECRET_HASH || configSnap.data()?.pinHash);
    return send(res, 200, { configured });
  }
  if (action !== "setup-pin") return null;
  if (process.env.ADMIN_PORTAL_SECRET_HASH) {
    return send(res, 409, { error: "A server-managed administrator PIN is already configured." });
  }
  if (typeof pin !== "string" || !/^\d{14}$/.test(pin)) {
    return send(res, 400, { error: "PIN must contain exactly 14 digits." });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scrypt(pin, salt, 64);
  const pinHash = salt + ":" + derived.toString("hex");
  const result = await store.runTransaction(async tx => {
    const snap = await tx.get(configRef);
    if (snap.exists && snap.data().pinHash) return false;
    tx.set(configRef, {
      pinHash,
      pinConfiguredAt: admin.FieldValue.serverTimestamp(),
      pinConfiguredBy: req.adminToken.email
    });
    return true;
  });
  if (!result) return send(res, 409, { error: "Administrator PIN has already been set. Use the PIN unlock screen." });
  return send(res, 200, { success: true });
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
function send(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.end(JSON.stringify(body));
}
async function requireAdmin(req, verifiedIdentity) {
  const token = verifiedIdentity || await verifyIdentity(req);
  return verifySession(db(), token, req.headers?.["x-admin-session"]);
}
async function unlockAdmin(store, token, suppliedSecret) {
  const attemptRef = store.collection("adminSecretAttempts").doc(token.uid);
  const nowMs = Date.now();
  const attemptSnap = await attemptRef.get();
  const attemptData = attemptSnap.exists ? attemptSnap.data() : {};
  const blockedUntil = attemptData.blockedUntil?.toMillis?.() || 0;
  if (blockedUntil > nowMs) throw Object.assign(new Error("Too many incorrect PIN attempts. Try again later."), { status: 429 });
  const secretValid = await verifyAdminSecret(suppliedSecret, store);
  const outcome = await store.runTransaction(async tx => {
    const snap = await tx.get(attemptRef), data = snap.data() || {}, now = Date.now();
    if ((data.blockedUntil?.toMillis?.() || 0) > now) return "locked";
    if (secretValid) {
      if (snap.exists) tx.delete(attemptRef);
      return "ok";
    }
    const windowStart = data.windowStartedAt?.toMillis?.() || 0;
    const inWindow = windowStart > 0 && now - windowStart < 15 * 60_000;
    const failures = (inWindow ? Number(data.failures || 0) : 0) + 1;
    tx.set(attemptRef, {
      failures,
      windowStartedAt: inWindow ? data.windowStartedAt : admin.Timestamp.fromMillis(now),
      blockedUntil: failures >= 5 ? admin.Timestamp.fromMillis(now + 15 * 60_000) : null,
      updatedAt: stamp()
    });
    return failures >= 5 ? "locked" : "failed";
  });
  if (outcome === "locked") throw Object.assign(new Error("Too many incorrect PIN attempts. Try again later."), { status: 429 });
  if (outcome !== "ok") throw Object.assign(new Error("Administrator PIN is missing or incorrect."), { status: 403 });
  return issueSession(store, token);
}
const stamp = () => admin.FieldValue.serverTimestamp();
async function snapshotRows(query) {
  const snap = await query.get();
  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}
module.exports = async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) return send(res, 405, { error: "Method not allowed" });
  try {
    const identityToken = await verifyIdentity(req);
    const store = db();
    if (req.method === "POST" && ["pin-status", "setup-pin"].includes(req.body?.action)) {
      req.adminToken = identityToken;
      return await handlePinSetup(req, res, store);
    }
    if (req.method === "POST" && req.body?.action === "unlock-session") {
      return send(res, 200, await unlockAdmin(store, identityToken, req.body.pin));
    }
    if (req.method === "POST" && req.body?.action === "end-session") {
      await endSession(store, identityToken, req.headers?.["x-admin-session"]);
      return send(res, 200, { success: true });
    }
    const token = await requireAdmin(req, identityToken);
    if (req.method === "GET") {
      const [restaurants, subscriptions, invoices, orders, tables, activityLogs] = await Promise.all([
        snapshotRows(store.collection("restaurants")),
        snapshotRows(store.collection("subscriptions")),
        snapshotRows(store.collection("subscriptionInvoices")),
        snapshotRows(store.collection("orders").orderBy("createdAt", "desc").limit(100)),
        store.collectionGroup("tables").get(),
        snapshotRows(store.collection("adminActivityLogs").orderBy("createdAt", "desc").limit(100))
      ]);
      const counts = { total: restaurants.length, pending: 0, active: 0, rejected: 0, suspended: 0 };
      restaurants.forEach(r => {
        if (r.status === "pending") counts.pending++;
        else if (r.status === "active") counts.active++;
        else if (r.status === "rejected") counts.rejected++;
        else if (["paused", "suspended"].includes(r.status)) counts.suspended++;
      });
      const paid = subscriptions.filter(s => s.status === "active");
      const mrr = paid.reduce((sum, s) => sum + Number(s.baseAmount || s.baseAmountRupees || s.baseRupees || s.amountRupees || 0), 0);
      const paidInvoices = invoices.filter(i => i.status === "paid");
      const revenuePaise = paidInvoices.reduce((sum, i) => sum + Number(i.totalAmountPaise || 0), 0);
      return send(res, 200, {
        admin: { email: token.email },
        stats: {
          ...counts, paidSubscriptions: paid.length,
          expiredSubscriptions: subscriptions.filter(s => ["expired", "completed", "cancelled", "suspended"].includes(s.status)).length,
          mrr, totalQrCodes: tables.docs.filter(doc => doc.data().active === true).length, totalOrders: orders.length,
          recordedRevenueRupees: Math.round(revenuePaise) / 100
        },
        restaurants: restaurants.map(r => ({
          id: r.id, name: r.name || "Unnamed restaurant", city: r.city || "",
          state: r.state || "", email: r.email || "", phone: r.phone || "",
          contactName: r.contactName || "", status: r.status || "unknown",
          subscriptionStatus: r.subscriptionStatus || "inactive",
          planId: r.planId || "", createdAt: r.createdAt || null,
          adminDecisionReason: r.adminDecisionReason || "", ownerVerified: Boolean(r.ownerVerifiedAt)
        })).sort((a,b) => String(b.createdAt?.seconds || 0).localeCompare(String(a.createdAt?.seconds || 0))),
        subscriptions: subscriptions.map(s => ({
          id: s.id, planId: s.planId || "", planName: s.planName || "",
          status: s.status || "unknown", currentPeriodEnd: s.currentPeriodEnd || null
        })),
        activityLogs: activityLogs.map(log => ({
          id: log.id, action: log.action || "activity", restaurantId: log.restaurantId || "",
          restaurantName: log.restaurantName || "", planId: log.planId || "", planName: log.planName || "",
          previousStatus: log.previousStatus || "", newStatus: log.newStatus || "",
          reason: log.reason || "", tableId: log.tableId || "", adminEmail: log.adminEmail || "",
          createdAt: log.createdAt || null
        })),
        recentOrders: orders.slice(0, 20).map(o => ({
          id: o.id, restaurantName: o.restaurantName || "Restaurant",
          total: o.total || 0, status: o.status || "unknown", createdAt: o.createdAt || null
        }))
      });
    }

    const { action, restaurantId, reason, fields, ownershipConfirmed } = req.body || {};
    if (action === "add-restaurant") {
      const f=fields||{}, name=String(f.name||"").trim(), email=String(f.email||"").trim().toLowerCase();
      if(!name||name.length>120||!isValidRestaurantEmail(email)||email.length>254) return send(res,400,{error:"A valid restaurant name and email are required."});
      const ref=store.collection("restaurants").doc();
      await ref.create({name,email,contactName:String(f.contactName||"").trim().slice(0,120),phone:String(f.phone||"").trim().slice(0,30),city:String(f.city||"").trim().slice(0,100),state:String(f.state||"").trim().slice(0,100),status:"pending",subscriptionStatus:"inactive",createdAt:stamp(),createdBy:token.email,adminUpdatedAt:stamp(),adminUpdatedBy:token.email});
      await store.collection("adminActivityLogs").add({action:"restaurant-created",restaurantId:ref.id,restaurantName:name,adminEmail:token.email,createdAt:stamp()});
      return send(res,201,{success:true,restaurantId:ref.id,status:"pending"});
    }
    if (typeof restaurantId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(restaurantId)) return send(res, 400, { error: "A valid restaurant ID is required." });
    if (action === "edit-restaurant") {
      const f=fields||{}, update={};
      for(const key of ["name","contactName","email","phone","city","state"]) if(f[key]!==undefined) {
        const value=String(f[key]||"").trim();
        if(value.length>(key==="name"?120:key==="email"?254:120)) return send(res,400,{error:"A restaurant field exceeds its allowed length."});
        update[key]=key==="email"?value.toLowerCase():value;
      }
      if(!update.name||!isValidRestaurantEmail(update.email)) return send(res,400,{error:"Restaurant name and a valid email are required."});
      const ref=store.collection("restaurants").doc(restaurantId), snap=await ref.get();
      if(!snap.exists) return send(res,404,{error:"Restaurant not found."});
      await ref.update({...update,updatedAt:stamp(),adminUpdatedAt:stamp(),adminUpdatedBy:token.email});
      await store.collection("adminActivityLogs").add({action:"restaurant-updated",restaurantId,restaurantName:update.name,adminEmail:token.email,createdAt:stamp()});
      return send(res,200,{success:true,restaurantId});
    }
    if (action === "remove-restaurant") {
      if(typeof reason!=="string"||reason.trim().length<3||reason.trim().length>500) return send(res,400,{error:"A removal reason between 3 and 500 characters is required."});
      const ref=store.collection("restaurants").doc(restaurantId), subRef=store.collection("subscriptions").doc(restaurantId);
      const result=await store.runTransaction(async tx=>{
        const [r,s]=await Promise.all([tx.get(ref),tx.get(subRef)]);
        if(!r.exists) throw Object.assign(new Error("Restaurant not found."),{status:404});
        if(s.exists&&["active","pending","past_due"].includes(s.data().status)) throw Object.assign(new Error("This restaurant has an active or pending subscription. Resolve it before removal."),{status:409});
        const current=r.data();
        tx.update(ref,{status:"removed",removedAt:stamp(),removedBy:token.email,removalReason:reason.trim(),adminUpdatedAt:stamp(),adminUpdatedBy:token.email,updatedAt:stamp()});
        tx.create(store.collection("adminActivityLogs").doc(),{action:"restaurant-removed",restaurantId,restaurantName:current.name||"",reason:reason.trim(),adminEmail:token.email,createdAt:stamp()});
        return {restaurantId,status:"removed"};
      });
      return send(res,200,{success:true,...result});
    }
    if (!["approve", "reject", "suspend", "reactivate", "verify-owner"].includes(action)) return send(res, 400, { error: "Unsupported restaurant action." });
    if (["reject", "suspend"].includes(action) && (typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 500)) return send(res, 400, { error: "Enter a reason between 3 and 500 characters." });

    const restaurantRef = store.collection("restaurants").doc(restaurantId);
    const approval = ["approve", "reactivate", "verify-owner"].includes(action);
    let approvedOwner;
    let ownerCheck;
    if (approval) {
      if (ownershipConfirmed !== true || typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 500) {
        return send(res, 400, { error: "Confirm business ownership and include a short approval evidence reference." });
      }
      ownerCheck = (await restaurantRef.get()).data();
      if (!ownerCheck) return send(res, 404, { error: "Restaurant not found." });
      approvedOwner = await lookupVerifiedOwner(admin.getAuth(), ownerCheck);
    }
    const outcome = await store.runTransaction(async tx => {
      const snap = await tx.get(restaurantRef);
      if (!snap.exists) throw Object.assign(new Error("Restaurant not found."), { status: 404 });
      const current = snap.data();
      let nextStatus;
      if (action === "approve") {
        if (current.status !== "pending") throw Object.assign(new Error("Only pending restaurants can be approved."), { status: 409 });
        nextStatus = "active";
      } else if (action === "reject") {
        if (current.status !== "pending") throw Object.assign(new Error("Only pending restaurants can be rejected."), { status: 409 });
        nextStatus = "rejected";
      } else if (action === "suspend") {
        if (current.status !== "active") throw Object.assign(new Error("Only active restaurants can be suspended."), { status: 409 });
        nextStatus = "suspended";
      } else if (action === "reactivate") {
        if (!["paused", "suspended"].includes(current.status)) throw Object.assign(new Error("Only suspended restaurants can be reactivated."), { status: 409 });
        nextStatus = "active";
      } else {
        if (current.status !== "active") throw Object.assign(new Error("Use the ordinary approval flow for a non-active restaurant."), { status: 409 });
        nextStatus = current.status;
      }
      if (approvedOwner) {
        if (current.ownerUid !== ownerCheck.ownerUid || (!current.ownerUid && current.email !== ownerCheck.email)) {
          throw Object.assign(new Error("Restaurant owner changed. Review ownership again."), { status: 409 });
        }
        const profileRef = store.collection("userProfiles").doc(approvedOwner.uid);
        const memberRef = restaurantRef.collection("members").doc(approvedOwner.uid);
        const [profile, member] = await Promise.all([tx.get(profileRef), tx.get(memberRef)]);
        if ((profile.exists && profile.data().restaurantId !== restaurantId) ||
            (member.exists && member.data().role !== "owner")) {
          throw Object.assign(new Error("This account is already linked elsewhere or has a different role."), { status: 409 });
        }
        if (!profile.exists) tx.create(profileRef, { restaurantId, createdAt: stamp() });
        if (!member.exists) tx.create(memberRef, { uid: approvedOwner.uid, email: approvedOwner.email,
          displayName: current.contactName || "Owner", role: "owner", createdAt: stamp() });
      }
      tx.update(restaurantRef, {
        status: nextStatus,
        ...(approval ? { ownerUid: approvedOwner.uid, ownerVerifiedAt: stamp() } : {}),
        adminDecisionReason: "", // private review references remain in the server-only activity log
        adminUpdatedAt: stamp(), adminUpdatedBy: token.email, updatedAt: stamp()
      });
      const logRef = store.collection("adminActivityLogs").doc();
      tx.create(logRef, {
        action, restaurantId, restaurantName: current.name || "",
        previousStatus: current.status, newStatus: nextStatus,
        reason: reason?.trim() || "", adminEmail: token.email, createdAt: stamp()
      });
      return { restaurantId, status: nextStatus };
    });
    return send(res, 200, { success: true, ...outcome });
  } catch (error) {
    console.error("super_admin_api_error", error.message);
    return send(res, error.status || (error.code === "auth/id-token-revoked" ? 401 : 500), { error: error.status ? error.message : "Super Admin request failed.", ...(error.code === "ADMIN_UNLOCK_REQUIRED" ? { code: error.code } : {}) });
  }
};

// Shared, server-side helpers for additional protected Super Admin endpoints.
module.exports.db = db;
module.exports.requireAdmin = requireAdmin;
module.exports.send = send;
module.exports.stamp = stamp;
module.exports.isValidRestaurantEmail = isValidRestaurantEmail;
