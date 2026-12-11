"use strict";

// A single bridge for code shared by the API and emulator tests. Firebase
// Admin 14 removed the legacy namespace; only documented module entry points
// are imported here. Keep SDK initialisation decisions at existing call sites.
const { getApps, getApp, initializeApp, cert: adminCert, deleteApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { getStorage } = require("firebase-admin/storage");

const { validateAccount } = require("./firebase-target");
function cert(account) {
  if (process.env.VERCEL === "1" || process.env.QR_DEPLOYMENT_MODE) validateAccount(account);
  return adminCert(account);
}
module.exports = { getApps, getApp, initializeApp, cert, deleteApp,
  getFirestore, FieldValue, Timestamp, getAuth, getStorage };
