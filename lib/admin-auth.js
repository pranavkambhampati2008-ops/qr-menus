"use strict";

const ADMIN_EMAIL = "pranavkambhampati2008@gmail.com";

function isSuperAdminToken(token) {
  if (!token || token.email !== ADMIN_EMAIL || token.email_verified !== true) return false;
  const firebase = token.firebase || {};
  return firebase.sign_in_provider === "google.com" &&
    firebase.sign_in_second_factor === "totp";
}

module.exports = { ADMIN_EMAIL, isSuperAdminToken };
