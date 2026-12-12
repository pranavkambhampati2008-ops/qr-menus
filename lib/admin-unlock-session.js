"use strict";
const crypto = require("node:crypto");

const IDLE_MS = 15 * 60_000;
const ABSOLUTE_MS = 60 * 60_000;
const validSessionToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const validIdentity = identity => typeof identity?.uid === "string" &&
  /^[A-Za-z0-9_-]{1,128}$/.test(identity.uid) && Number.isSafeInteger(identity.auth_time);
const sessionError = () => Object.assign(new Error("Unlock the Super Admin Portal with your PIN."), {
  status: 401, code: "ADMIN_UNLOCK_REQUIRED"
});

function buildSession(identity, raw, now) {
  if (!validIdentity(identity) || !validSessionToken(raw) || !Number.isSafeInteger(now)) throw sessionError();
  return { uid: identity.uid, authTime: identity.auth_time, tokenHash: hash(raw),
    issuedAtMs: now, lastSeenMs: now, expiresAtMs: now + ABSOLUTE_MS };
}

function belongsToSession(session, raw, identity) {
  if (!session || !validIdentity(identity) || !validSessionToken(raw) ||
      session.uid !== identity.uid || session.authTime !== identity.auth_time ||
      typeof session.tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(session.tokenHash)) return false;
  return crypto.timingSafeEqual(Buffer.from(session.tokenHash, "hex"), Buffer.from(hash(raw), "hex"));
}

function sessionAllowed(session, raw, identity, now) {
  if (!belongsToSession(session, raw, identity)) return false;
  const { issuedAtMs, lastSeenMs, expiresAtMs } = session;
  return [issuedAtMs, lastSeenMs, expiresAtMs, now].every(Number.isSafeInteger) &&
    issuedAtMs <= lastSeenMs && lastSeenMs <= now && expiresAtMs === issuedAtMs + ABSOLUTE_MS &&
    now < expiresAtMs && now - lastSeenMs < IDLE_MS;
}
function sessionDoc(store, identity) {
  if (!validIdentity(identity)) throw sessionError();
  return store.collection("adminUnlockSessions").doc(identity.uid);
}

async function issueSession(store, identity) {
  const raw = crypto.randomBytes(32).toString("base64url");
  const session = buildSession(identity, raw, Date.now());
  await sessionDoc(store, identity).set(session);
  return { sessionToken: raw, expiresAtMs: session.expiresAtMs, idleMs: IDLE_MS };
}

async function verifySession(store, identity, raw) {
  if (!validSessionToken(raw)) throw sessionError();
  const ref = sessionDoc(store, identity);
  await store.runTransaction(async tx => {
    const existing = (await tx.get(ref)).data();
    const now = Date.now();
    if (!sessionAllowed(existing, raw, identity, now)) throw sessionError();
    // A one-minute floor limits write costs without extending idle access.
    if (now - existing.lastSeenMs >= 60_000) tx.update(ref, { lastSeenMs: now });
  });
  return identity;
}

async function endSession(store, identity, raw) {
  if (!validSessionToken(raw)) return;
  const ref = sessionDoc(store, identity);
  await store.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (belongsToSession(current, raw, identity)) tx.delete(ref);
  });
}
module.exports = { ABSOLUTE_MS, IDLE_MS, buildSession, sessionAllowed, issueSession, verifySession, endSession };
