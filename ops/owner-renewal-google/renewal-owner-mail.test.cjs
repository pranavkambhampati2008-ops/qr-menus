'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'RenewalOwnerMail.gs'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'appsscript.json'), 'utf8'));
const url = 'https://qr-menus-private-preview.vercel.app/api/admin/management?renewalSummary=1';
const stateKey = 'TABLE_REACH_RENEWAL_DELIVERY_STATE';
const date = '2026-12-12';
const owner = 'owner+internal@example.invalid';
const token = '29'.repeat(32);
const sample = { date, upcoming: 2, overdue: 1 };

function mock(options = {}) {
  const properties = new Map(Object.entries({
    TABLE_REACH_RENEWAL_URL: options.url || url,
    TABLE_REACH_RENEWAL_TOKEN: token,
    TABLE_REACH_OWNER_EMAIL: options.owner || owner,
    ...(options.properties || {})
  }));
  const logs = [], requests = [], sent = [];
  let locked = false;
  let mockTime = Date.parse('2026-12-11T18:31:00Z');
  class FixtureDate extends Date {
    constructor() { super(mockTime); }
  }
  const sandbox = {
    Date: FixtureDate,
    console: { info(line) { logs.push(line); } },
    Utilities: {
      formatDate(value, tz, pattern) {
        assert.equal(tz, 'Asia/Kolkata');
        assert.equal(pattern, 'yyyy-MM-dd');
        const parts = new Intl.DateTimeFormat('en', {
          timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(value);
        const find = type => parts.find(part => part.type === type).value;
        return [find('year'), find('month'), find('day')].join('-');
      }
    },
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(key) { return properties.has(key) ? properties.get(key) : null; },
          setProperty(key, value) {
            assert(locked);
            const state = JSON.parse(value);
            if (options.failRecord === state.status) throw Error('fixture bookkeeping failure');
            properties.set(key, value);
          }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return {
          tryLock() {
            if (locked) return false;
            locked = true;
            return true;
          },
          releaseLock() { assert(locked); locked = false; }
        };
      }
    },
    UrlFetchApp: {
      fetch(address, config) {
        requests.push({ address, config });
        if (options.fetchFailure) throw new Error('private upstream failure ' + token);
        return {
          getResponseCode: () => options.http || 200,
          getHeaders: () => ({ 'Content-Type': options.contentType || 'application/json; charset=utf-8' }),
          getContentText: () => JSON.stringify(options.response || sample)
        };
      }
    },
    MailApp: {
      getRemainingDailyQuota: () => options.quota ?? 2,
      sendEmail(...args) {
        assert(locked);
        assert.equal(JSON.parse(properties.get(stateKey)).status, 'claimed');
        sent.push(args);
        if (options.reenter) assert.match(sandbox.sendTableReachRenewalDigest(), /holds the lock/);
        if (options.ambiguous) throw new Error('possible provider acceptance ' + token);
      }
    }
  };
  vm.runInNewContext(source, sandbox, { filename: 'RenewalOwnerMail.gs' });
  return {
    run: sandbox.sendTableReachRenewalDigest, check: sandbox.checkTableReachRenewalSetup,
    next: () => { mockTime = Date.parse('2026-12-12T18:31:00Z'); },
    properties, logs, requests, sent
  };
}

test('final Apps Script sends only a fixed owner digest, fails closed and never retries uncertainty', () => {
  assert.equal(manifest.timeZone, 'Asia/Kolkata');
  assert.deepEqual(manifest.oauthScopes, [
    'https://www.googleapis.com/auth/script.external_request',
    'https://www.googleapis.com/auth/script.send_mail'
  ]);
  assert.deepEqual(manifest.urlFetchWhitelist, [url.split('?')[0]]);

  const valid = mock({ reenter: true });
  assert.match(valid.check(), /no email sent/);
  assert.equal(valid.sent.length, 0);
  assert.equal(valid.properties.has(stateKey), false);
  assert.match(valid.run(), /accepted one owner digest/);
  assert.match(valid.run(), /already processed today/);
  assert.equal(valid.sent.length, 1);
  assert.deepEqual(valid.sent[0], [
    owner, 'TableReach renewal summary | 2026-12-12 IST',
    'TableReach renewal summary for 2026-12-12 (India time).\n\nUpcoming: 2\nOverdue: 1\n\nReview renewal details in your private TableReach admin portal.'
  ]);
  assert.equal(valid.requests.length, 2); // Preflight + first digest only.
  for (const call of valid.requests) {
    assert.equal(call.address, url);
    assert.equal(call.config.headers.Authorization, 'Bearer ' + token);
    assert.equal(call.config.method, 'get');
    assert.equal(call.config.followRedirects, false);
    assert.equal(call.config.validateHttpsCertificates, true);
  }
  assert.deepEqual(JSON.parse(valid.properties.get(stateKey)), { date, status: 'sent' });

  for (const scenario of [{ ambiguous: true }, { failRecord: 'sent' }]) {
    const lost = mock(scenario);
    assert.match(lost.run(), /uncertain/);
    assert.match(lost.run(), /outcome unknown/);
    assert.equal(lost.sent.length, 1);
    assert.deepEqual(JSON.parse(lost.properties.get(stateKey)), { date, status: 'claimed' });
    assert.equal(lost.logs.some(line => line.includes(token) || line.includes(owner)), false);
  }

  const empty = mock({ response: { date, upcoming: 0, overdue: 0 } });
  assert.match(empty.run(), /no upcoming or overdue/);
  assert.match(empty.run(), /already processed today/);
  assert.equal(empty.sent.length, 0);
  assert.deepEqual(JSON.parse(empty.properties.get(stateKey)), { date, status: 'empty' });

  const oldState = { [stateKey]: JSON.stringify({ date: '2026-12-11', status: 'claimed' }) };
  const nextDate = mock({ properties: oldState });
  assert.match(nextDate.run(), /accepted one owner digest/);
  assert.equal(nextDate.sent.length, 1);

  const offOrigin = mock({ url: 'https://wrong-host.example.invalid/api/admin/management?renewalSummary=1' });
  const manyRecipients = mock({ owner: owner + ',other@example.invalid' });
  for (const badConfig of [offOrigin, manyRecipients]) {
    assert.throws(badConfig.run, /Check the private renewal URL/);
    assert.equal(badConfig.requests.length, 0);
    assert.equal(badConfig.sent.length, 0);
  }
  for (const bad of [
    mock({ http: 302 }), mock({ fetchFailure: true }), mock({ contentType: 'text/html' }),
    mock({ response: { ...sample, date: '2026-12-11' } }),
    mock({ response: { ...sample, recipient: 'arbitrary@example.invalid' } }),
    mock({ response: { ...sample, upcoming: '2' } }),
    mock({ quota: 0 }), mock({ failRecord: 'claimed' })
  ]) {
    assert.throws(bad.run, /renewal|quota/i);
    assert.equal(bad.sent.length, 0);
    assert.equal(bad.properties.has(stateKey), false);
  }
});
