"use strict";

// Load only the official Admin SDK modules actually used by each function.
// Pure validation and formatting do not need to initialise the SDK.
const { validateAccount } = require("./firebase-target");
function cert(account) {
  if (process.env.VERCEL === "1" || process.env.QR_DEPLOYMENT_MODE) validateAccount(account);
  return require("firebase-admin/app").cert(account);
}
module.exports = {
  cert,
  get getApps(){return require("firebase-admin/app").getApps},
  get getApp(){return require("firebase-admin/app").getApp},
  get initializeApp(){return require("firebase-admin/app").initializeApp},
  get deleteApp(){return require("firebase-admin/app").deleteApp},
  get getFirestore(){return require("firebase-admin/firestore").getFirestore},
  get FieldValue(){return require("firebase-admin/firestore").FieldValue},
  get Timestamp(){return require("firebase-admin/firestore").Timestamp},
  get getAuth(){return require("firebase-admin/auth").getAuth},
  get getStorage(){return require("firebase-admin/storage").getStorage}
};
