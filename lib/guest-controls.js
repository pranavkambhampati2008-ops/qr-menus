"use strict";
const crypto = require("node:crypto");
const { isIP } = require("node:net");

const WINDOWS = {
  order: { ip: 45, table: 12 },
  service: { ip: 60, table: 12 },
  status: { ip: 120 },
  menu: { ip: 120 }
};
const WINDOW_MS = 60_000;
const PRIVATE_COLLECTION = "guestRateLimits";

function clientAddress(req, env = process.env) {
  const addr = env.VERCEL === "1" ? req.headers?.["x-forwarded-for"] : req.socket?.remoteAddress;
  // Trust the single value supplied by Vercel, or the direct socket outside Vercel.
  if (typeof addr !== "string" || !isIP(addr.trim())) return null;
  return addr.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
}
function limiterKey(env = process.env) {
  if (env.FIRESTORE_EMULATOR_HOST && !env.VERCEL) return "qr-menus-nonproduction-emulator-key";
  return /^[a-f0-9]{64}$/i.test(env.GUEST_RATE_LIMIT_KEY || "") ? env.GUEST_RATE_LIMIT_KEY : null;
}
function actorHash(key, value) {
  return crypto.createHmac("sha256", key).update(value).digest("hex");
}
async function checkGuestLimit(store, req, scope, restaurantId, tableId, time = Date.now()) {
  const key = limiterKey(), client = clientAddress(req);
  if (!key || !client) return { allowed: false, unavailable: true };
  const policies = WINDOWS[scope];
  const bucket = Math.floor(time / WINDOW_MS);
  const subjects = [{ scope: "ip", id: client, max: policies.ip }];
  if (policies.table) subjects.push({ scope: "table", id: restaurantId + "|" + tableId, max: policies.table });
  const windows = subjects.map(subject => ({ ...subject, ref: store.collection(PRIVATE_COLLECTION)
    .doc(actorHash(key, [scope, subject.scope, subject.id].join("|"))) }));
  const allowed = await store.runTransaction(async tx => {
    const reads = await Promise.all(windows.map(w => tx.get(w.ref)));
    const prior = reads.map(s => s.data());
    if (prior.some(x => x?.bucket > bucket)) return false;
    const counts = prior.map(x => x?.bucket === bucket ? x.count : 0);
    if (counts.some((n, i) => n >= windows[i].max)) return false;
    windows.forEach((w, i) => tx.set(w.ref, { bucket, count: counts[i] + 1, expiresAt: new Date((bucket + 10) * WINDOW_MS) }));
    return true;
  });
  return { allowed, retryAfter: Math.max(1, Math.ceil(((bucket + 1) * WINDOW_MS - time) / 1000)) };
}
async function protectGuest(store, req, res, json, scope, restaurantId, tableId) {
  const limit = await checkGuestLimit(store, req, scope, restaurantId, tableId);
  if (limit.unavailable) {
    json(res, 503, { error: "Online table service is temporarily unavailable. Please ask staff." });
    return false;
  }
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    json(res, 429, { error: "Too many requests. Please wait a moment or ask staff." });
    return false;
  }
  return true;
}
function logFailure(name, error) {
  // Do not serialize prompts, credentials, guest input, IPs, tokens or phone numbers.
  const code = String(error?.code || "unknown");
  console.error(JSON.stringify({ event: name, code: /^[a-z0-9_/-]{1,48}$/i.test(code) ? code : "unknown" }));
}
module.exports = { actorHash, clientAddress, checkGuestLimit, limiterKey, protectGuest, logFailure };
