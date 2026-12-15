"use strict";
const admin = require("../../lib/firebase-admin");
const adminApi = require("../admin");
const { PLANS, razorpay, amountFor, getPlanCatalog } = require("../../lib/subscriptions");
const { listFestivals, saveFestival } = require("../../lib/festival-calendar");
const { actions:manualActions,handleManual,manualCatalog,statusOf,renewalQueue,sandboxBillingEnabled } = require("../../lib/manual-subscriptions");
const { subscriptionEntitled } = require("../../lib/pilot-access");
const {cronCredentials,runOwnerDigest,summaryCredentials,readOwnerSummary}=require("../../lib/renewal-notifier");

const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const stamp = () => admin.FieldValue.serverTimestamp();
function jsonSafeDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

module.exports = async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) return adminApi.send(res, 405, { error: "Method not allowed." });
  try {
    const url=new URL(req.url||"/","http://localhost");
    if(url.searchParams.has("renewalSummary")){
      if(req.method!=="GET")return adminApi.send(res,405,{error:"Method not allowed."});
      const access=summaryCredentials(process.env,req.headers?.authorization);
      if(access!==200)return adminApi.send(res,access,{error:"Renewal summary unavailable."});
      return adminApi.send(res,200,await readOwnerSummary(adminApi.db()));
    }
    if(url.searchParams.has("renewalDigest")){
      if(req.method!=="GET")return adminApi.send(res,405,{error:"Method not allowed."});
      const access=cronCredentials(process.env,req.headers?.authorization);
      if(access!==200)return adminApi.send(res,access,{error:access===503?"Renewal email is not configured.":"Renewal job unavailable."});
      const result=await runOwnerDigest(adminApi.db());
      return adminApi.send(res,result.status==="retryable"?503:200,result);
    }
    const token = await adminApi.requireAdmin(req);
    const db = adminApi.db();

    if (req.method === "GET") {
      const [restaurantsSnap, subscriptionsSnap, invoicesSnap, tablesSnap, catalog, manualPlans] = await Promise.all([
        db.collection("restaurants").get(),
        db.collection("subscriptions").get(),
        db.collection("subscriptionInvoices").orderBy("createdAt", "desc").limit(500).get(),
        db.collectionGroup("tables").get(),
        getPlanCatalog(db, { includeArchived: true }), manualCatalog(db)
      ]);
      const restaurants = new Map(restaurantsSnap.docs.map(doc => [doc.id, doc.data()]));
      const subscriptions = subscriptionsSnap.docs.map(doc => {
        const s = doc.data(), restaurant = restaurants.get(doc.id) || {};
        return {
          id: doc.id, restaurantName: restaurant.name || "Unnamed restaurant",
          restaurantEmail: restaurant.email || "", planId: s.planId || restaurant.planId || "",
          planName: s.planName || PLANS[s.planId]?.name || "—", status: s.billingMode==="manual"?statusOf(s):s.status || restaurant.subscriptionStatus || "inactive",
          ...(s.billingMode==="manual"?{billingMode:"manual",revision:s.revision,startOn:s.startOn||null,renewsOn:s.renewsOn||null,
            nextPlanId:s.nextPlanId||null,nextPlanName:s.nextPlanName||null,graceDays:s.graceDays,qrLimit:s.qrLimit,
            paymentStatus:s.paymentStatus||"unpaid"}:{}),
          baseAmount: Number(s.baseAmount || s.baseRupees || 0),
          gstRate: Number(s.gstRate ?? 18), totalAmountPaise: Number(s.totalAmountPaise || 0),
          currentPeriodStart: jsonSafeDate(s.currentPeriodStart), currentPeriodEnd: jsonSafeDate(s.currentPeriodEnd),
          createdAt: jsonSafeDate(s.createdAt), billingPeriod: s.billingPeriod || "monthly", billingInterval: Number(s.billingInterval || 1), razorpaySubscriptionId: s.razorpaySubscriptionId || "",
          razorpayStatus: s.razorpayStatus || "", cancelAtCycleEndRequested: s.cancelAtCycleEndRequested === true
        };
      }).sort((a,b) => String(a.restaurantName).localeCompare(String(b.restaurantName)));
      const invoices = invoicesSnap.docs.map(doc => {
        const x = doc.data();
        return {
          id: doc.id, restaurantId: x.restaurantId || "", restaurantName: restaurants.get(x.restaurantId)?.name || "Unknown restaurant",
          planName: x.planName || x.planId || "", paymentId: x.paymentId || "",
          currency: x.currency || "INR", baseAmountPaise: Number(x.baseAmountPaise || 0),
          gstAmountPaise: Number(x.gstAmountPaise || 0), totalAmountPaise: Number(x.totalAmountPaise || 0),
          status: x.status || "unknown", createdAt: jsonSafeDate(x.createdAt), paidAt: jsonSafeDate(x.paidAt), billingMode: x.billingMode||"legacy"
        };
      });
      const qrCodes = tablesSnap.docs.map(doc => {
        const restaurantId = doc.ref.parent.parent?.id || "";
        const table = doc.data();
        return {
          id: doc.id, restaurantId, restaurantName: restaurants.get(restaurantId)?.name || "Unknown restaurant",
          tableNumber: Number(table.tableNumber || Number(doc.id)), active: table.active === true,
          createdAt: jsonSafeDate(table.createdAt)
        };
      }).sort((a,b) => a.restaurantName.localeCompare(b.restaurantName) || a.tableNumber-b.tableNumber);
      return adminApi.send(res, 200, {
        subscriptions, invoices, qrCodes, manualPlans, sandboxCheckout: sandboxBillingEnabled(),
        renewals:renewalQueue(subscriptionsSnap.docs.map(d=>({id:d.id,...d.data()})),restaurants),
        planCatalog: catalog.map(plan => {
          const amount = amountFor(plan);
          return { id: plan.id, name: plan.name, baseAmount: amount.baseRupees, gstRate: amount.gstRate,
            showWatermark:require("../../lib/menu-presentation").guestPresentation({planId:plan.id,subscriptionStatus:"active"},plan.showWatermark).showWatermark,gstAmount: amount.gstPaise / 100, totalAmount: amount.totalPaise / 100, qrLimit: plan.qrLimit,
            billingPeriod: plan.billingPeriod || "monthly", billingInterval: Number(plan.billingInterval || 1), active: plan.active !== false };
        }),
        totals: {
          subscriptions: subscriptions.length,
          activeSubscriptions: subscriptions.filter(x => x.status === "active").length,
          invoices: invoices.length,
          paidInvoices: invoices.filter(x => x.status === "paid").length,
          activeQrCodes: qrCodes.filter(x => x.active).length,
          inactiveQrCodes: qrCodes.filter(x => !x.active).length
        }
      });
    }

    const body = req.body || {};
    if (manualActions.has(body.action)) return adminApi.send(res,200,await handleManual(db,body,token));
    if (body.action === "list-festivals") return adminApi.send(res,200,{festivals:await listFestivals(db,body.date)});
    if (body.action === "save-festival") return adminApi.send(res,200,{festival:await saveFestival(db,body,token)});
    if (["save-plan","archive-plan","cancel-subscription"].includes(body.action)) {
      if (!sandboxBillingEnabled()) return adminApi.send(res,409,{error:"Legacy gateway changes are disabled. Use manual billing instead."});
    }
    if (body.action === "save-plan") {
      const id = String(body.id || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const base = Number(body.base);
      const rawLimit = body.qrLimit;
      const qrLimit = rawLimit === null || rawLimit === "" || Number(rawLimit) === 0 ? null : Number(rawLimit);
      const billingPeriod = String(body.billingPeriod || "monthly");
      const billingInterval = Number(body.billingInterval || 1);
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) || !name || name.length > 50 || !Number.isFinite(base) || base < 1 || base > 1000000 || (qrLimit !== null && (!Number.isInteger(qrLimit) || qrLimit < 1 || qrLimit > 10000)) || !["daily","weekly","monthly","yearly"].includes(billingPeriod) || !Number.isInteger(billingInterval) || billingInterval < 1 || billingInterval > 12 || (billingPeriod === "daily" && billingInterval < 7)) {
        return adminApi.send(res, 400, { error: "Enter a valid plan ID, name, price, QR allowance and billing frequency (interval 1–12; daily plans require an interval of at least 7)." });
      }
      const ref = db.collection("systemBillingPlans").doc(id), prior = await ref.get();
      const existing = prior.exists ? prior.data() : {};
      const plan = { ...(typeof body.showWatermark==="boolean"?{showWatermark:body.showWatermark}:{}),planId:id, name, base, qrLimit, billingPeriod, billingInterval, active:true,
        version:Number(existing.version || 0)+1, razorpayPlanId:null,
        createdAt:existing.createdAt || stamp(), updatedAt:stamp(), updatedBy:token.email };
      await ref.set(plan, { merge:true });
      await db.collection("adminActivityLogs").add({ action:prior.exists?"plan-updated":"plan-created", planId:id, planName:name, adminEmail:token.email, createdAt:stamp() });
      return adminApi.send(res, 200, { success:true, plan:{id,...plan} });
    }
    if (body.action === "archive-plan") {
      const id = String(body.id || "").trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return adminApi.send(res, 400, { error:"A valid plan ID is required." });
      const ref = db.collection("systemBillingPlans").doc(id), snap = await ref.get();
      if (!snap.exists && !PLANS[id]) return adminApi.send(res, 404, { error:"Plan not found." });
      const activeSubs = await db.collection("subscriptions").get();
      const inUse = activeSubs.docs.some(doc => doc.data().planId === id && ["active","pending","past_due"].includes(doc.data().status));
      if (inUse) return adminApi.send(res, 409, { error:"This plan has active or pending subscriptions. Keep it available until those subscriptions end; create a replacement plan instead." });
      await ref.set({ planId:id, active:false, archivedAt:stamp(), archivedBy:token.email, updatedAt:stamp() }, { merge:true });
      await db.collection("adminActivityLogs").add({ action:"plan-archived", planId:id, adminEmail:token.email, createdAt:stamp() });
      return adminApi.send(res, 200, { success:true, archived:true });
    }
    if (body.action === "set-qr-active") {
      const { restaurantId, tableId, active } = body;
      if (!validId(restaurantId) || typeof tableId !== "string" || !/^\d{2,3}$/.test(tableId) || typeof active !== "boolean") {
        return adminApi.send(res, 400, { error: "Valid restaurant, table and active state are required." });
      }
      const restaurantRef = db.collection("restaurants").doc(restaurantId);
      const tableRef = restaurantRef.collection("tables").doc(tableId);
      const planCatalog = await getPlanCatalog(db, { includeArchived:true });
      const result = await db.runTransaction(async tx => {
        const [restaurantSnap, tableSnap, subSnap] = await Promise.all([
          tx.get(restaurantRef), tx.get(tableRef), tx.get(db.collection("subscriptions").doc(restaurantId))
        ]);
        if (!restaurantSnap.exists || !tableSnap.exists) throw Object.assign(new Error("Restaurant or registered QR table not found."), { status: 404 });
        const restaurant = restaurantSnap.data(), sub = subSnap.exists ? subSnap.data() : {};
        if (active) {
          if (!["active","paused"].includes(restaurant.status) || !subscriptionEntitled(restaurant) || (sub.status && sub.status !== "active")) {
            throw Object.assign(new Error("An approved venue and a current subscription are required to reactivate QR tables."), { status: 409 });
          }
          const planId = sub.planId || restaurant.planId || "starter";
          const plan = planCatalog.find(item => item.id === planId) || PLANS.starter;
          const effectiveQrLimit = sub.qrLimit !== undefined ? sub.qrLimit : plan.qrLimit;
          if (effectiveQrLimit !== null) {
            if(!Number.isSafeInteger(effectiveQrLimit)||effectiveQrLimit<0)throw Object.assign(new Error("Review the plan table limit."),{status:409});
            const activeSnap = await tx.get(restaurantRef.collection("tables").where("active", "==", true));
            if (!tableSnap.data().active && activeSnap.size >= effectiveQrLimit) {
              throw Object.assign(new Error(plan.name + " allows " + effectiveQrLimit + " active QR tables. Deactivate another table or upgrade the plan."), { status: 409 });
            }
          }
        }
        tx.update(tableRef, { active, updatedAt: stamp(), adminUpdatedAt: stamp(), adminUpdatedBy: token.email });
        const logRef = db.collection("adminActivityLogs").doc();
        tx.create(logRef, {
          action: active ? "qr-reactivated" : "qr-deactivated", restaurantId, tableId,
          adminEmail: token.email, createdAt: stamp()
        });
        return { restaurantId, tableId, active };
      });
      return adminApi.send(res, 200, { success: true, ...result });
    }

    if (body.action === "cancel-subscription") {
      const restaurantId = body.restaurantId;
      if (!validId(restaurantId)) return adminApi.send(res, 400, { error: "A valid restaurant ID is required." });
      const ref = db.collection("subscriptions").doc(restaurantId);
      const snap = await ref.get();
      if (!snap.exists) return adminApi.send(res, 404, { error: "Subscription not found." });
      const sub = snap.data();
      if (!sub.razorpaySubscriptionId) return adminApi.send(res, 409, { error: "This subscription has no Razorpay subscription to cancel." });
      if (!["active", "pending", "past_due"].includes(sub.status)) return adminApi.send(res, 409, { error: "Only active, pending or past-due subscriptions can be cancelled." });
      if (sub.cancelAtCycleEndRequested) return adminApi.send(res, 409, { error: "End-of-cycle cancellation has already been requested." });
      await razorpay("/subscriptions/" + encodeURIComponent(sub.razorpaySubscriptionId) + "/cancel", "POST", { cancel_at_cycle_end: true });
      await ref.set({
        cancelAtCycleEndRequested: true, cancellationRequestedAt: stamp(),
        cancellationRequestedBy: token.email, updatedAt: stamp()
      }, { merge: true });
      await db.collection("adminActivityLogs").add({
        action: "subscription-cancel-at-cycle-end", restaurantId,
        planId: sub.planId || "", adminEmail: token.email, createdAt: stamp()
      });
      return adminApi.send(res, 200, { success: true, cancelAtCycleEndRequested: true });
    }

    return adminApi.send(res, 400, { error: "Unsupported management action." });
  } catch (error) {
    console.error("super_admin_management_error", error.message);
    return adminApi.send(res, error.status || 500, { error: error.status ? error.message : "Super Admin management request failed.", ...(error.code === "ADMIN_UNLOCK_REQUIRED" ? {code:error.code} : {}) });
  }
};
