"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const entry = /<script id="legacyQrEntry">([\s\S]*?)<\/script>/.exec(html);
assert.ok(entry, "The entry script must be present in the actual HTML");

function visit(search) {
  const replaced = [];
  const elements = { portalEntry: { hidden: false }, legacyQrError: { hidden: true } };
  const document = { title: "TableReach · Restaurant Management", getElementById: id => elements[id] };
  vm.runInNewContext(entry[1], {
    URLSearchParams, document, location: { search, replace: value => replaced.push(value) }
  });
  return { replaced, elements, title: document.title };
}
function expectInvalid(search) {
  const result = visit(search);
  assert.deepEqual(result.replaced, [], search);
  assert.equal(result.elements.portalEntry.hidden, true, search);
  assert.equal(result.elements.legacyQrError.hidden, false, search);
  assert.match(result.title, /Table QR link unavailable/);
}
test("plain and campaign roots keep the public homepage", () => {
  for (const search of ["", "?", "?utm_source=website"]) {
    assert.deepEqual(visit(search).replaced, [], search);
  }
});
test("legacy QR query order and campaign tags do not change table identity", () => {
  for (const search of ["?restaurant=Hotel_One-01&table=007", "?table=007&restaurant=Hotel_One-01&utm_source=print"]) {
    assert.deepEqual(visit(search).replaced, ["/restaurant-menu.html?restaurant=Hotel_One-01&table=007"]);
  }
});
test("partial, empty or ambiguous printed table parameters show a visible error", () => {
  for (const search of [
    "?restaurant=hotel-one", "?table=01", "?restaurant=&table=01", "?restaurant=hotel-one&table=",
    "?restaurant=hotel-one&table=01&table=02", "?restaurant=hotel-one&table=01%20",
    "?restaurant=hotel-one&table=" + "a".repeat(41)
  ]) expectInvalid(search);
});
test("the validation UI has no competing meta redirect", () => {
  assert.doesNotMatch(html, /http-equiv\s*=\s*["']refresh/i);
  assert.match(html, /id="legacyQrError"[^>]*\bhidden\b/);
  assert.match(html, /Scan the QR code on your table again, or ask restaurant staff for help/);
});

test("public discovery and support links are available without signing in",()=>{
 assert.doesNotMatch(html,/noindex/i);
 assert.match(html,/href="\/restaurant-portal.html#signup"/);
 assert.match(html,/href="tel:\+917569164715"/);
 assert.match(html,/href="mailto:pranavkambhampati2008@gmail.com"/);
 const base=path.resolve(__dirname,"..");
 const canonical=html.match(/rel="canonical" href="([^"]+)"/)[1];
 assert.ok(fs.readFileSync(path.join(base,"sitemap.xml"),"utf8").includes("<loc>"+canonical+"</loc>"));
 assert.ok(fs.readFileSync(path.join(base,"robots.txt"),"utf8").includes(canonical+"sitemap.xml"));
});
