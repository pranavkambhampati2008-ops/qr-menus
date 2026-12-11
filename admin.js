(function () {
"use strict";
const $ = id => document.getElementById(id);
const ADMIN_EMAIL = "pranavkambhampati2008@gmail.com";
const ISSUER = "TableReach Admin";
let auth, user, totpSecret, resolver, latestData, idleTimer, hardTimer, activityBound = false;

if (!window.FIREBASE_CONFIG) {
  $("loginMsg").textContent = "Firebase configuration is missing.";
  return;
}
firebase.initializeApp(window.FIREBASE_CONFIG);
auth = firebase.auth();
const provider = new firebase.auth.GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

function show(id) {
  ["loginPanel", "mfaPanel", "challengePanel", "dashboard"].forEach(
    name => $(name).classList.toggle("hidden", name !== id)
  );
}
function msg(id, text) { $(id).textContent = text || ""; }
function isTotpUser(u) {
  return u.multiFactor.enrolledFactors.some(factor => factor.factorId === "totp");
}

async function signIn() {
  msg("loginMsg", "Opening Google sign-in…");
  try {
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    await auth.signInWithPopup(provider);
  } catch (error) {
    if (error.code === "auth/multi-factor-auth-required") {
      resolver = error.resolver;
      show("challengePanel");
      msg("challengeMsg", "Enter your Google Authenticator code.");
    } else {
      msg("loginMsg", error.message);
    }
  }
}
$("googleSignIn").onclick = signIn;
$("signOut").onclick = () => {
  clearTimeout(idleTimer);
  clearTimeout(hardTimer);
  auth.signOut();
};

auth.onAuthStateChanged(async currentUser => {
  user = currentUser;
  if (!currentUser) {
    clearTimeout(idleTimer);
    clearTimeout(hardTimer);
    sessionStorage.removeItem("tr_admin_last_activity");
    show("loginPanel");
    $("signOut").classList.add("hidden");
    $("adminIdentity").textContent = "Private control centre";
    return;
  }
  $("signOut").classList.remove("hidden");
  if ((currentUser.email || "").toLowerCase() !== ADMIN_EMAIL || !currentUser.emailVerified) {
    msg("loginMsg", "This Google account is not the authorised administrator.");
    await auth.signOut();
    return;
  }
  $("adminIdentity").textContent = currentUser.email;
  if (!isTotpUser(currentUser)) {
    await beginTotpEnrollment(currentUser);
    return;
  }
  try {
    const tokenResult = await currentUser.getIdTokenResult(true);
    if (tokenResult.claims.firebase?.sign_in_second_factor !== "totp") {
      await auth.signOut();
      show("loginPanel");
      msg("loginMsg", "A fresh Google Authenticator verification is required. Sign in again.");
      return;
    }
    startSessionLimits(Number(tokenResult.claims.auth_time || 0));
    await loadDashboard();
  } catch (error) {
    show("loginPanel");
    msg("loginMsg", error.message);
  }
});

async function beginTotpEnrollment(currentUser) {
  show("mfaPanel");
  msg("mfaMsg", "Preparing your authenticator setup…");
  try {
    const session = await currentUser.multiFactor.getSession();
    totpSecret = await firebase.auth.TotpMultiFactorGenerator.generateSecret(session);
    const uri = totpSecret.generateQrCodeUrl(currentUser.email, ISSUER);
    $("totpQr").innerHTML = "";
    new QRCode($("totpQr"), { text: uri, width: 190, height: 190 });
    $("manualKey").textContent = "Manual setup key: " + totpSecret.secretKey;
    msg("mfaMsg", "Scan the QR in Google Authenticator, then enter its current six-digit code.");
  } catch (error) {
    msg("mfaMsg", "Authenticator setup could not start: " + error.message);
  }
}
$("enrolTotp").onclick = async () => {
  try {
    const code = $("totpCode").value.trim();
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code.");
    const assertion = firebase.auth.TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, code);
    await user.multiFactor.enroll(assertion, "Google Authenticator");
    msg("mfaMsg", "Authenticator enrolled. Sign in again to verify the second factor.");
    await auth.signOut();
    show("loginPanel");
    msg("loginMsg", "Authenticator setup is complete. Sign in again and enter your Google Authenticator code.");
  } catch (error) {
    msg("mfaMsg", error.message);
  }
};
$("verifyTotp").onclick = async () => {
  try {
    const code = $("challengeCode").value.trim();
    if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code.");
    const hint = resolver.hints.find(factor => factor.factorId === "totp");
    if (!hint) throw new Error("No enrolled authenticator was found.");
    const assertion = firebase.auth.TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code);
    await resolver.resolveSignIn(assertion);
    resolver = null;
  } catch (error) {
    msg("challengeMsg", error.message);
  }
};

function startSessionLimits(authTime) {
  clearTimeout(idleTimer);
  clearTimeout(hardTimer);
  const now = Date.now();
  const last = Number(sessionStorage.getItem("tr_admin_last_activity") || 0);
  const expire = () => {
    sessionStorage.removeItem("tr_admin_last_activity");
    clearTimeout(idleTimer);
    clearTimeout(hardTimer);
    auth.signOut();
  };
  if (last && now - last > 30 * 60 * 1000) {
    expire();
    return;
  }
  const resetIdle = () => {
    sessionStorage.setItem("tr_admin_last_activity", String(Date.now()));
    clearTimeout(idleTimer);
    idleTimer = setTimeout(expire, 30 * 60 * 1000);
  };
  if (!activityBound) {
    ["pointerdown", "keydown", "touchstart"].forEach(event =>
      window.addEventListener(event, resetIdle, { passive: true })
    );
    activityBound = true;
  }
  resetIdle();
  const remaining = 8 * 60 * 60 * 1000 - Math.max(0, Date.now() / 1000 - authTime) * 1000;
  hardTimer = setTimeout(expire, Math.max(0, remaining));
}

async function api(method = "GET", body) {
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/admin", {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Admin request failed.");
  return data;
}
function date(value) {
  if (!value) return "—";
  const parsed = value.seconds ? new Date(value.seconds * 1000) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" :
    parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function money(value) {
  return "₹" + Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
function badge(status) {
  const element = document.createElement("span");
  element.className = "badge " + String(status).toLowerCase();
  element.textContent = status || "unknown";
  return element;
}
function cell(row, value) {
  const td = document.createElement("td");
  if (value instanceof Node) td.append(value);
  else td.textContent = value ?? "—";
  row.append(td);
  return td;
}
async function loadDashboard() {
  show("dashboard");
  msg("restaurantMsg", "Loading platform data…");
  latestData = await api();
  renderStats(latestData.stats);
  renderRestaurants();
  renderSubscriptions();
  renderOrders();
  msg("restaurantMsg", "");
}
function renderStats(stats) {
  const items = [
    ["Restaurants", stats.total], ["Active", stats.active],
    ["Pending approval", stats.pending], ["Rejected", stats.rejected],
    ["Suspended", stats.suspended], ["Paid subscriptions", stats.paidSubscriptions],
    ["Active QR codes", stats.totalQrCodes], ["Orders (latest 100)", stats.totalOrders],
    ["Estimated MRR", money(stats.mrr)], ["Recorded invoice revenue", money(stats.recordedRevenueRupees)]
  ];
  $("stats").innerHTML = "";
  items.forEach(([label, value]) => {
    const box = document.createElement("div");
    box.className = "stat";
    const number = document.createElement("b");
    number.textContent = value ?? 0;
    const caption = document.createElement("span");
    caption.textContent = label;
    box.append(number, caption);
    $("stats").append(box);
  });
}
function renderRestaurants() {
  const query = $("search").value.trim().toLowerCase();
  const rows = latestData.restaurants.filter(restaurant =>
    [restaurant.name, restaurant.city, restaurant.state, restaurant.email,
      restaurant.contactName, restaurant.status].join(" ").toLowerCase().includes(query)
  );
  $("restaurantRows").innerHTML = "";
  rows.forEach(restaurant => {
    const tr = document.createElement("tr");
    cell(tr, restaurant.name + "\n" + restaurant.id);
    cell(tr, [restaurant.city, restaurant.state].filter(Boolean).join(", "));
    cell(tr, [restaurant.contactName, restaurant.email, restaurant.phone].filter(Boolean).join("\n"));
    cell(tr, badge(restaurant.status));
    cell(tr, restaurant.subscriptionStatus + (restaurant.planId ? " · " + restaurant.planId : ""));
    cell(tr, date(restaurant.createdAt));
    const actionsCell = cell(tr, "");
    const actions = document.createElement("div");
    actions.className = "actions";
    const addAction = (label, action, cssClass) => {
      const button = document.createElement("button");
      button.textContent = label;
      if (cssClass) button.className = cssClass;
      button.onclick = () => performAction(restaurant, action);
      actions.append(button);
    };
    if (restaurant.status === "pending") {
      addAction("Approve", "approve", "good");
      addAction("Reject", "reject", "danger");
    }
    if (restaurant.status === "active") addAction("Suspend", "suspend", "danger");
    if (["paused", "suspended"].includes(restaurant.status)) addAction("Reactivate", "reactivate", "good");
    actionsCell.append(actions);
    $("restaurantRows").append(tr);
  });
  if (!rows.length) {
    const tr = document.createElement("tr");
    cell(tr, "No matching restaurants.");
    $("restaurantRows").append(tr);
  }
}
async function performAction(restaurant, action) {
  let reason = "";
  if (["reject", "suspend"].includes(action)) {
    reason = prompt("Enter the reason for " + action + "ing " + restaurant.name + ":");
    if (reason === null) return;
    if (reason.trim().length < 3) {
      alert("A reason of at least 3 characters is required.");
      return;
    }
  }
  if (!confirm("Confirm " + action + " for " + restaurant.name + "?")) return;
  try {
    await api("POST", { action, restaurantId: restaurant.id, reason });
    await loadDashboard();
  } catch (error) {
    msg("restaurantMsg", error.message);
  }
}
function renderSubscriptions() {
  $("subscriptionRows").innerHTML = "";
  latestData.subscriptions.forEach(subscription => {
    const tr = document.createElement("tr");
    cell(tr, subscription.id);
    cell(tr, subscription.planName || subscription.planId || "—");
    cell(tr, badge(subscription.status));
    cell(tr, date(subscription.currentPeriodEnd));
    $("subscriptionRows").append(tr);
  });
  if (!latestData.subscriptions.length) {
    const tr = document.createElement("tr");
    cell(tr, "No subscription records yet.");
    $("subscriptionRows").append(tr);
  }
}
function renderOrders() {
  $("orderRows").innerHTML = "";
  latestData.recentOrders.forEach(order => {
    const tr = document.createElement("tr");
    cell(tr, order.id);
    cell(tr, order.restaurantName);
    cell(tr, money(order.total));
    cell(tr, badge(order.status));
    cell(tr, date(order.createdAt));
    $("orderRows").append(tr);
  });
  if (!latestData.recentOrders.length) {
    const tr = document.createElement("tr");
    cell(tr, "No orders recorded yet.");
    $("orderRows").append(tr);
  }
}
$("search").addEventListener("input", () => { if (latestData) renderRestaurants(); });
$("refresh").onclick = async () => {
  try { await loadDashboard(); }
  catch (error) { msg("restaurantMsg", error.message); }
};
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/admin-sw.js").catch(() => {});
}
})();