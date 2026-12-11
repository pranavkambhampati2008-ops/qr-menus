"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const manageTeam = require("../api/team");

async function invoke(method, headers = {}, body = {}) {
  const res = {
    statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end(value) { this.body = JSON.parse(value); }
  };
  await manageTeam({ method, headers, body }, res);
  return res;
}

test("team management rejects unauthenticated requests before touching Firebase Admin", async () => {
  const result = await invoke("POST");
  assert.equal(result.statusCode, 401);
  assert.match(result.body.error, /restaurant owner/i);
});

test("team management rejects unsupported HTTP methods", async () => {
  const result = await invoke("GET");
  assert.equal(result.statusCode, 405);
});
