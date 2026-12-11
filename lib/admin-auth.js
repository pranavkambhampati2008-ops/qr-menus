"use strict";

const ADMIN_EMAIL = "pranavkambhampati2008@gmail.com";

function isSuperAdminToken(token) {
  if (!token || token.email !== ADMIN_EMAIL || token.email_verified !== true) return false;
  return token.firebase?.sign_in_provider === "google.com";
}

module.exports = { ADMIN_EMAIL, isSuperAdminToken };
