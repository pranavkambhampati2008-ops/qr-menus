/* Standalone Google Apps Script V8. Keep the project private to its owner. */

const TR_RENEWAL_TZ = 'Asia/Kolkata';
const TR_RENEWAL_URL = 'https://qr-menus-private-preview.vercel.app/api/admin/management?renewalSummary=1';
const TR_RENEWAL_STATE = 'TABLE_REACH_RENEWAL_DELIVERY_STATE';
const TR_RENEWAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TR_RENEWAL_FAILURES = Object.freeze({
  configuration: 'Check the private renewal URL, owner mailbox and renewal-only token Script Properties.',
  state: 'Renewal delivery state is invalid or ahead of the current date. No email was attempted.',
  fetch: 'The renewal summary could not be fetched securely. No email was attempted.',
  response: 'The renewal summary did not return the expected current-day count-only response.',
  quota: 'No MailApp recipient quota is available for this execution. No email was attempted.',
  unexpected: 'The renewal check stopped. Check Apps Script Executions and leave the delivery claim intact.'
});

// Safe to run by hand for setup; authenticates one read and checks quota, never sends.
function checkTableReachRenewalSetup() {
  return trRenewalReport_(function () {
    const config = trRenewalConfig_(PropertiesService.getScriptProperties());
    trRenewalFetch_(config, trRenewalDate_());
    trRenewalRequireQuota_();
    return 'configuration verified; no email sent';
  });
}

// Set up exactly one owner-created, time-driven Day timer for this entry point.
function sendTableReachRenewalDigest() {
  return trRenewalReport_(function () {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return 'another run holds the lock; no email sent';
    try {
      const props = PropertiesService.getScriptProperties();
      const date = trRenewalDate_();
      const stored = props.getProperty(TR_RENEWAL_STATE);
      if (stored !== null) {
        let state;
        try { state = JSON.parse(stored); } catch (_) { trRenewalFail_('state'); }
        if (!state || Object.keys(state).sort().join(',') !== 'date,status' ||
            typeof state.date !== 'string' || !TR_RENEWAL_DATE.test(state.date) || state.date > date ||
            !['claimed', 'sent', 'empty'].includes(state.status)) trRenewalFail_('state');
        if (state.date === date) return state.status === 'claimed'
          ? 'earlier send outcome unknown; automatic resending suppressed'
          : 'already processed today; no email sent';
      }

      const config = trRenewalConfig_(props);
      const summary = trRenewalFetch_(config, date);
      if (trRenewalDate_() !== date) return 'IST date changed during the check; no email sent';
      if (summary.upcoming === 0 && summary.overdue === 0) {
        trRenewalMark_(props, date, 'empty');
        return 'no upcoming or overdue renewals; no email sent';
      }
      trRenewalRequireQuota_();
      const subject = 'TableReach renewal summary | ' + date + ' IST';
      const body = [
        'TableReach renewal summary for ' + date + ' (India time).',
        '',
        'Upcoming: ' + summary.upcoming,
        'Overdue: ' + summary.overdue,
        '',
        'Review renewal details in your private TableReach admin portal.'
      ].join('\n');

      // Claim BEFORE calling MailApp. A successful send with a lost acknowledgement
      // and a crash before sending are intentionally treated the same on a rerun.
      if (trRenewalDate_() !== date) return 'IST date changed before claiming; no email sent';
      trRenewalMark_(props, date, 'claimed');
      try {
        MailApp.sendEmail(config.ownerEmail, subject, body);
        trRenewalMark_(props, date, 'sent');
      } catch (_) {
        return 'send or acknowledgement uncertain; automatic resending suppressed';
      }
      return 'MailApp accepted one owner digest';
    } finally {
      lock.releaseLock();
    }
  });
}

function trRenewalDate_() {
  return Utilities.formatDate(new Date(), TR_RENEWAL_TZ, 'yyyy-MM-dd');
}

function trRenewalMark_(properties, date, status) {
  properties.setProperty(TR_RENEWAL_STATE, JSON.stringify({ date: date, status: status }));
}

function trRenewalConfig_(properties) {
  const url = properties.getProperty('TABLE_REACH_RENEWAL_URL');
  const token = properties.getProperty('TABLE_REACH_RENEWAL_TOKEN');
  const ownerEmail = properties.getProperty('TABLE_REACH_OWNER_EMAIL');
  // MailApp also supports comma-separated recipients. Reject those explicitly
  // by accepting only a single, ordinary mailbox address.
  if (url !== TR_RENEWAL_URL ||
      typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token) ||
      typeof ownerEmail !== 'string' || ownerEmail.length > 254 ||
      !/^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(ownerEmail)) {
    trRenewalFail_('configuration');
  }
  return { url: url, token: token, ownerEmail: ownerEmail };
}

function trRenewalFetch_(config, date) {
  let response, text, summary;
  try {
    response = UrlFetchApp.fetch(config.url, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
      followRedirects: false,
      validateHttpsCertificates: true,
      muteHttpExceptions: true
    });
  } catch (_) { trRenewalFail_('fetch'); }
  if (response.getResponseCode() !== 200) trRenewalFail_('fetch');
  const headers = response.getHeaders();
  const contentType = Object.keys(headers).find(function (key) { return key.toLowerCase() === 'content-type'; });
  if (!contentType || !/^application\/json(?:\s*;|$)/i.test(String(headers[contentType]))) trRenewalFail_('response');
  text = response.getContentText('UTF-8');
  if (text.length > 1024) trRenewalFail_('response');
  try { summary = JSON.parse(text); } catch (_) { trRenewalFail_('response'); }
  if (!summary || Object.keys(summary).sort().join(',') !== 'date,overdue,upcoming' ||
      summary.date !== date || !Number.isSafeInteger(summary.upcoming) || summary.upcoming < 0 ||
      !Number.isSafeInteger(summary.overdue) || summary.overdue < 0) trRenewalFail_('response');
  return summary;
}

function trRenewalRequireQuota_() {
  const remaining = MailApp.getRemainingDailyQuota();
  if (!Number.isSafeInteger(remaining) || remaining < 1) trRenewalFail_('quota');
}

function trRenewalFail_(code) {
  const safe = new Error(TR_RENEWAL_FAILURES[code]);
  safe.renewalCode = code;
  throw safe;
}

function trRenewalReport_(run) {
  try {
    const status = run();
    console.info('TableReach renewal digest: ' + status);
    return status;
  } catch (error) {
    // No raw service failures, URLs, bearer tokens, addresses or bodies in logs.
    const code = error && error.renewalCode;
    throw new Error(Object.prototype.hasOwnProperty.call(TR_RENEWAL_FAILURES, code)
      ? TR_RENEWAL_FAILURES[code] : TR_RENEWAL_FAILURES.unexpected);
  }
}
