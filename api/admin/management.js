"use strict";
const admin = require("firebase-admin");
const adminApi = require("../admin");
const { PLANS, razorpay, amountFor } = require("../../lib/subscriptions");

const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
function jsonSafeDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

module.exports = async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) return adminApi.send(res, 405, { error: "Method not allowed." });
  try {
    const token = await adminApi.requireAdmin(req);
    const db = adminApi.db();

    if (req.method === "GET") {
      const [restaurantsSnap, subscriptionsSnap, invoicesSnap, tablesSnap] = await Promise.all([
        db.collection("restaurants").get(),
        db.collection("subscriptions").get(),
        db.collection("subscriptionInvoices").orderBy("createdAt", "desc").limit(500).get(),
        db.collectionGroup("tables").get()
      ]);
      const restaurants = new Map(restaurantsSnap.docs.map(doc => [doc.id, doc.data()]));
      const subscriptions = subscriptionsSnap.docs.map(doc => {
        const s = doc.data(), restaurant = restaurants.get(doc.id) || {};
        return {
          id: doc.id, restaurantName: restaurant.name || "Unnamed restaurant",
          restaurantEmail: restaurant.email || "", planId: s.planId || restaurant.planId || "",
          planName: s.planName || PLANS[s.planId]?.name || "—", status: s.status || restaurant.subscriptionStatus || "inactive",
          baseAmount: Number(s.baseAmount || s.baseRupees || 0),
          gstRate: Number(s.gstRate ?? 18), totalAmountPaise: Number(s.totalAmountPaise || 0),
          currentPeriodStart: jsonSafeDate(s.currentPeriodStart), currentPeriodEnd: jsonSafeDate(s.currentPeriodEnd),
          createdAt: jsonSafeDate(s.createdAt), razorpaySubscriptionId: s.razorpaySubscriptionId || "",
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
          status: x.status || "unknown", createdAt: jsonSafeDate(x.createdAt)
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
        subscriptions, invoices, qrCodes,
        planCatalog: Object.entries(PLANS).map(([id, plan]) => {
          const amount = amountFor(plan);
          return { id, name: plan.name, baseAmount: amount.baseRupees, gstRate: amount.gstRate,
            gstAmount: amount.gstPaise / 100, monthlyTotal: amount.totalPaise / 100, qrLimit: plan.qrLimit };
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
    if (body.action === "set-qr-active") {
      const { restaurantId, tableId, active } = body;
      if (!validId(restaurantId) || typeof tableId !== "string" || !/^\d{2,3}$/.test(tableId) || typeof active !== "boolean") {
        return adminApi.send(res, 400, { error: "Valid restaurant, table and active state are required." });
      }
      const restaurantRef = db.collection("restaurants").doc(restaurantId);
      const tableRef = restaurantRef.collection("tables").doc(tableId);
      const result = await db.runTransaction(async tx => {
        const [restaurantSnap, tableSnap, subSnap] = await Promise.all([
          tx.get(restaurantRef), tx.get(tableRef), tx.get(db.collection("subscriptions").doc(restaurantId))
        ]);
        if (!restaurantSnap.exists || !tableSnap.exists) throw Object.assign(new Error("Restaurant or registered QR table not found."), { status: 404 });
        const restaurant = restaurantSnap.data(), sub = subSnap.exists ? subSnap.data() : {};
        if (active) {
          if ((restaurant.subscriptionStatus || "active") !== "active" || (sub.status && sub.status !== "active")) {
            throw Object.assign(new Error("A paid active subscription is required before reactivating QR tables."), { status: 409 });
          }
          const planId = sub.planId || restaurant.planId || "starter";
          const plan = PLANS[planId] || PLANS.starter;
          if (plan.qrLimit !== null) {
            const activeSnap = await tx.get(restaurantRef.collection("tables").where("active", "==", true));
            if (!tableSnap.data().active && activeSnap.size >= plan.qrLimit) {
              throw Object.assign(new Error(plan.name + " allows " + plan.qrLimit + " active QR tables. Deactivate another table or upgrade the plan."), { status: 409 });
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
    return adminApi.send(res, error.status || 500, { error: error.message || "Super Admin management request failed." });
  }
};
