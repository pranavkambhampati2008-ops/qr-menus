"use strict";
const publicKeys = ["apiKey","authDomain","projectId","storageBucket","messagingSenderId","appId","measurementId"];
const safeProject = id => typeof id === "string" && /^[a-z][a-z0-9-]{3,35}$/.test(id);
function targetConfig(env = process.env) {
  let input;
  try { input = JSON.parse(env.FIREBASE_WEB_CONFIG || "null"); } catch { throw Error("Invalid Firebase Web App config."); }
  const config = Object.fromEntries(publicKeys.filter(k => typeof input?.[k] === "string").map(k => [k,input[k]]));
  if (!safeProject(config.projectId) || !config.apiKey || !config.authDomain || !config.appId) throw Error("Firebase Web App config is missing.");
  const mode = env.QR_DEPLOYMENT_MODE;
  const liveId = env.QR_LIVE_FIREBASE_PROJECT;
  if (!safeProject(liveId) || !["staging","production"].includes(mode)) throw Error("Set the explicit Firebase release scope.");
  if (mode === "staging" && (config.projectId === liveId || env.VERCEL_ENV === "production")) {
    throw Error("Staging must use an isolated project and a non-production deployment.");
  }
  if (mode === "production" && (config.projectId !== liveId || (env.VERCEL === "1" && env.VERCEL_ENV !== "production"))) {
    throw Error("Firebase config does not match the approved production target.");
  }
  return config;
}
function validateAccount(account, env=process.env) {
  const cfg=targetConfig(env);
  if (!account || account.project_id!==cfg.projectId) throw Error("Firebase service account does not match the selected Web App.");
  return cfg;
}
function printedQrOrigin(env = process.env) {
  if (env.VERCEL_ENV !== "production" || env.QR_DEPLOYMENT_MODE !== "production") return null;
  try {
    const origin = new URL(env.APP_BASE_URL);
    if (origin.protocol !== "https:" || origin.username || origin.password || !origin.hostname.includes(".") ||
      origin.pathname !== "/" || origin.search || origin.hash) return null;
    return origin.origin;
  } catch { return null; }
}
function sandboxBillingEnabled(env=process.env) {
  if (env.QR_DEPLOYMENT_MODE!=="staging" || env.VERCEL_ENV!=="preview" || env.TABLEREACH_BILLING_MODE!=="sandbox" ||
      !/^rzp_test_[A-Za-z0-9_]+$/.test(env.RAZORPAY_KEY_ID||"") ||
      !env.RAZORPAY_KEY_SECRET?.trim() || !env.RAZORPAY_WEBHOOK_SECRET?.trim()) return false;
  try { targetConfig(env); return true; } catch { return false; }
}
module.exports={sandboxBillingEnabled,targetConfig,validateAccount,printedQrOrigin};
