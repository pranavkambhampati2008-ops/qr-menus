(function () {
"use strict";
const $ = id => document.getElementById(id);
const ADMIN_EMAIL = "pranavkambhampati2008@gmail.com";
let auth, user, adminSession = "", adminTimer, adminExpires, adminIdle, authEpoch=0, signingOut=false, latestData, managementData;
let festivalEdit=null, festivalRead=0, manualRead=0;

if (!window.FIREBASE_CONFIG) {
  $("loginMsg").textContent = "Firebase configuration is missing.";
  return;
}
// Keep the admin session separate from restaurant and staff logins on this origin.
const adminApp = firebase.initializeApp(window.FIREBASE_CONFIG, "platform-admin");
auth = adminApp.auth();
const provider = new firebase.auth.GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

function show(id) {
  ["loginPanel", "secretPanel", "pinSetupPanel", "dashboard"].forEach(
    name => $(name).classList.toggle("hidden", name !== id)
  );
  $("adminAccess").classList.toggle("hidden", id === "dashboard");
}
function msg(id, text) { $(id).textContent = text || ""; }
async function signIn() {
  msg("loginMsg", "Opening Google sign-in…");
  try {
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    await auth.signInWithPopup(provider);
  } catch (error) {
    msg("loginMsg", error.message);
  }
}
$("googleSignIn").onclick = signIn;
let adminDeadline = 0;
function clearAdminWorkspace() {
  adminSession = "";
  adminDeadline = 0;
  clearTimeout(adminTimer);
  for(const id of ["venuePanel","dishPanel"])if($(id).open)$(id).close();
  $("venueContent").replaceChildren();
  $("venueName").textContent=$("venueSummary").textContent=$("venueNotice").textContent="";
  $("dishForm").reset();
  $("search").value=$("venueFilter").value="";
  latestData = undefined;
  managementData = undefined;
  ["stats","moreStats","syncTime","recentVenues","statusChart", "restaurantRows", "subscriptionRows", "planCatalogRows", "managedSubscriptionRows", "invoiceRows", "qrRows", "orderRows", "activityRows"].forEach(id => $(id).replaceChildren());
  if ($("restaurantEditor").open) $("restaurantEditor").close();
  $("restaurantEditorForm").reset();
  clearFestivalWorkspace();
  clearManualBilling();
  $("adminSecretInput").value = "";
  $("newAdminPin").value = "";
  $("confirmAdminPin").value = "";
}
function lockAdmin(text) {
  clearAdminWorkspace();
  show(auth.currentUser ? "secretPanel" : "loginPanel");
  msg(auth.currentUser ? "secretMsg" : "loginMsg", text);
}
function setSessionTimer() {
  clearTimeout(adminTimer);
  if (!adminSession) return;
  adminDeadline = Math.min(adminExpires, Date.now() + adminIdle);
  adminTimer = setTimeout(() => lockAdmin("Session expired. Enter your PIN to unlock again."),
    Math.max(0, adminDeadline - Date.now()));
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && adminSession && Date.now() >= adminDeadline) lockAdmin("Session expired. Enter your PIN to unlock again.");
});

$("signOut").onclick = async () => {
  const button = $("signOut");
  if(signingOut)return;
  signingOut=true; ++authEpoch; button.disabled = true;
  const account = auth.currentUser, session = adminSession;
  // Clear the browser immediately even if the network is unavailable.
  lockAdmin("Signing out…");
  try {
    if (account && session) {
      try {
        const token = await account.getIdToken();
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), 3000);
        try {
          await fetch("/api/admin", {method:"POST",cache:"no-store",signal:timeout.signal,
            headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Admin-Session":session},
            body:JSON.stringify({action:"end-session"})});
        } finally { clearTimeout(timer); }
      } catch { /* The server's short expiry remains in force. */ }
    }
    await auth.signOut();
  } catch { msg("secretMsg", "Sign-out did not finish. Try again."); }
  finally { signingOut=false; button.disabled = false; }
};

auth.onAuthStateChanged(async currentUser => {
  const epoch = ++authEpoch;
  clearAdminWorkspace();
  user = currentUser;
  const current = () => epoch === authEpoch && auth.currentUser?.uid === currentUser?.uid;
  if (!currentUser) {
    show("loginPanel");
    $("signOut").classList.add("hidden");
    $("adminIdentity").textContent = "Private control centre";
    return;
  }
  $("signOut").classList.remove("hidden");
  if ((currentUser.email || "").toLowerCase() !== ADMIN_EMAIL || !currentUser.emailVerified) {
    msg("loginMsg", "This Google account is not the authorised administrator.");
    if (current()) await auth.signOut();
    return;
  }
  $("adminIdentity").textContent = currentUser.email;
  show("secretPanel");
  try {
    const status = await api("POST", { action: "pin-status" });
    if (!current()) return;
    if (status.configured) {
      show("secretPanel");
      msg("secretMsg", "Google account verified. Enter your administrator PIN.");
    } else {
      show("pinSetupPanel");
      msg("pinSetupMsg", "First-time setup: create your private administrator PIN.");
    }
  } catch (error) {
    if (!current()) return;
    show("secretPanel");
    msg("secretMsg", error.message);
  }
});

async function unlockWithPin(pin) {
  if(signingOut)return;
  const epoch = authEpoch, account = auth.currentUser;
  const result = await api("POST", { action: "unlock-session", pin });
  if (epoch !== authEpoch || auth.currentUser?.uid !== account?.uid) return;
  if (!/^[A-Za-z0-9_-]{43}$/.test(result.sessionToken || "") ||
      !Number.isSafeInteger(result.expiresAtMs) || !Number.isSafeInteger(result.idleMs)) {
    throw new Error("The secure admin session could not be created.");
  }
  adminSession = result.sessionToken;
  adminExpires = result.expiresAtMs;
  adminIdle = result.idleMs;
  setSessionTimer();
  await loadDashboard();
}
$("createAdminPin").onclick = async () => {
  if(signingOut)return;
  const pin = $("newAdminPin").value;
  const confirmPin = $("confirmAdminPin").value;
  if (!/^\d{14}$/.test(pin)) { msg("pinSetupMsg", "Choose a 14-digit numeric PIN."); return; }
  if (pin !== confirmPin) { msg("pinSetupMsg", "The PIN entries do not match."); return; }
  $("newAdminPin").value = ""; $("confirmAdminPin").value = "";
  $("createAdminPin").disabled = true;
  const epoch = authEpoch;
  msg("pinSetupMsg", "Securing your PIN…");
  try {
    await api("POST", { action: "setup-pin", pin });
    if (epoch !== authEpoch) return;
    show("secretPanel");
    await unlockWithPin(pin);
  } catch (error) {
    if (epoch === authEpoch) {
      const panel = $("pinSetupPanel").classList.contains("hidden") ? "secretMsg" : "pinSetupMsg";
      msg(panel, error.message);
    }
  } finally { $("createAdminPin").disabled = false; }
};
$("unlockAdmin").onclick = async () => {
  if(signingOut)return;
  const candidate = $("adminSecretInput").value.trim();
  if (!/^\d{14}$/.test(candidate)) {
    msg("secretMsg", "Enter your 14-digit administrator PIN.");
    return;
  }
  $("adminSecretInput").value = "";
  $("unlockAdmin").disabled = true;
  const epoch = authEpoch;
  msg("secretMsg", "Checking your PIN…");
  try { await unlockWithPin(candidate); }
  catch (error) { if (epoch === authEpoch) lockAdmin(error.message); }
  finally { $("unlockAdmin").disabled = false; }
};
$("adminSecretInput").addEventListener("keydown", event => {
  if (event.key === "Enter") $("unlockAdmin").click();
});

async function adminRequest(path, method, body) {
  const account = auth.currentUser, session = adminSession, epoch = authEpoch;
  if (!account) throw new Error("Sign in with Google first.");
  const token = await account.getIdToken();
  if (epoch !== authEpoch || auth.currentUser?.uid !== account.uid) throw new Error("The signed-in account changed.");
  const response = await fetch(path, {
    method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json",
      ...(session ? {"X-Admin-Session": session} : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });
  const data = await response.json().catch(() => null);
  if (epoch !== authEpoch || auth.currentUser?.uid !== account.uid || session !== adminSession) throw new Error("The admin session changed.");
  if(!data||typeof data!=="object"||Array.isArray(data))throw new Error("The server response could not be confirmed. Refresh before retrying.");
  if (!response.ok) {
    if (data.code === "ADMIN_UNLOCK_REQUIRED" || (session && response.status === 401)) {
      lockAdmin(data.error || "Session expired. Enter your PIN to unlock again.");
    }
    throw new Error(data.error || "Admin request failed.");
  }
  if (session) setSessionTimer();
  return data;
}
function api(method = "GET", body) {
  return adminRequest("/api/admin", method, body);
}
function date(value) {
  if (!value) return "—";
  const parsed = (value.seconds??value._seconds)!=null ? new Date((value.seconds??value._seconds) * 1000) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" :
    parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function money(value) {
  return "₹" + Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
function badge(status) {
  const element = document.createElement("span");
  element.className = "badge " + String(status).toLowerCase();
  element.textContent = status || "unknown";
  return element;
}
function cell(row, value) {
  const td = document.createElement("td");
  if (value instanceof Node) td.append(value);
  else td.textContent = value ?? "—";
  row.append(td);
  return td;
}
function emptyRow(body, description) {
  const tr = document.createElement("tr");
  const caption = document.createElement("span");
  caption.textContent = description;
  const td = cell(tr, caption);
  td.className = "empty-state";
  td.colSpan = body.closest("table").tHead.rows[0].cells.length;
  body.append(tr);
}
async function loadDashboard() {
  const session = auth.currentUser;
  msg("restaurantMsg", "Loading platform data…");
  const data = await api();
  if (!session || auth.currentUser?.uid !== session.uid || !adminSession) return;
  latestData = data;
  renderStats(latestData.stats);
  renderRestaurants();
  renderSubscriptions();
  renderOrders();
  renderActivityLogs();
  msg("restaurantMsg", "");
  show("dashboard");
  try { await loadManagement(); } catch (error) { msg("subscriptionMsg", "Core dashboard loaded. Billing/QR data: " + error.message); }
}
function renderStats(stats) {
  const chart=$("statusChart"), recent=$("recentVenues");
  chart.replaceChildren();recent.replaceChildren();
  for(const key of ["active","pending","paused","suspended","rejected","archived"]){
    const label=document.createElement("label"),bar=document.createElement("progress");
    bar.max=stats.total||1;bar.value=stats[key]||0;
    label.append(key,bar,String(bar.value)); chart.append(label);
  }
  const registrations=latestData.restaurants.filter(r=>r.createdAt).slice(0,5);
  if(!registrations.length)recent.textContent="No dated registrations.";
  for(const r of registrations){
    const btn=document.createElement("button");
    btn.className="secondary";btn.textContent=r.name+" · "+date(r.createdAt);
    btn.onclick=()=>openVenue(r);recent.append(btn);
  }
  const items = [
    ["Restaurants",stats.total],["Active",stats.active],["Pending approval",stats.pending],
    ["Orders today (IST)",stats.today],["Total orders",stats.totalOrders],
    ["Inactive",stats.total-stats.active],["Rejected",stats.rejected],["Suspended",stats.suspended],
    ["Archived",stats.archived],["Active subscriptions",stats.paidSubscriptions],
    ["Registered tables",stats.totalTables],["Active QR codes",stats.totalQrCodes],
    ["Renewals in 7 days",stats.upcomingRenewals],["Overdue subscriptions",stats.overdueSubscriptions]
  ];
  if(stats.recordedRevenueRupees>0)items.push(
    ["Paid subscriptions this month (IST)",money(stats.monthSubscriptionRevenueRupees)],
    ["Recorded revenue to date",money(stats.recordedRevenueRupees)]);
  msg("syncTime","Updated "+new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})+" IST");
  $("stats").replaceChildren();$("moreStats").replaceChildren();
  items.forEach(([label, value],index) => {
    const box = document.createElement("div");
    box.className = "stat";
    const number = document.createElement("b");
    number.textContent = value==null||Number.isNaN(value)?"—":value.toLocaleString("en-IN");
    const caption = document.createElement("span");
    caption.textContent = label;
    box.append(number, caption);
    $(index<5?"stats":"moreStats").append(box);
  });
}
$("venueFilter").onchange=()=>{if(latestData)renderRestaurants()};
function renderRestaurants() {
  const query = $("search").value.trim().toLowerCase();
  const rows = latestData.restaurants.filter(restaurant =>
    (!$("venueFilter").value||restaurant.status===$("venueFilter").value)&&[restaurant.id,restaurant.name, restaurant.city, restaurant.state, restaurant.email,
      restaurant.contactName, restaurant.status].join(" ").toLowerCase().includes(query)
  );
  $("restaurantRows").innerHTML = "";
  rows.forEach(restaurant => {
    const tr = document.createElement("tr");
    cell(tr, restaurant.name + "\n" + restaurant.id);
    cell(tr, [restaurant.city, restaurant.state].filter(Boolean).join(", "));
    cell(tr, [restaurant.contactName, restaurant.email, restaurant.phone].filter(Boolean).join("\n"));
    cell(tr, badge(restaurant.status==="removed"?"archived":restaurant.status));
    cell(tr, restaurant.subscriptionStatus + (restaurant.planId ? " · " + restaurant.planId : ""));
    cell(tr, date(restaurant.createdAt));
    const actionsCell = cell(tr, "");
    const actions = document.createElement("div");
    actions.className = "actions";
    const addAction = (label, action, cssClass) => {
      const button = document.createElement("button");
      button.textContent = label;
      if (cssClass) button.className = cssClass;
      button.onclick = () => performAction(restaurant, action);
      actions.append(button);
    };
    addAction("Details","details","secondary");
    addAction("Edit", "edit", "secondary");
    if (restaurant.status !== "removed") addAction("Archive", "remove", "danger");
    else addAction("Restore to suspended", "restore", "secondary");
    if (restaurant.status === "pending") {
      if (restaurant.ownerAssigned) addAction("Approve", "approve", "good");
      addAction("Reject", "reject", "danger");
    }
    if (String(restaurant.status).trim().toLowerCase() === "active") {
      if ((!restaurant.ownerVerified || restaurant.status!=="active") && restaurant.ownerAssigned) addAction("Verify owner", "verify-owner", "good");
    }
    if (["active", "paused"].includes(restaurant.status)) addAction("Suspend", "suspend", "danger");
    if (["paused", "suspended"].includes(restaurant.status)&&restaurant.ownerAssigned) addAction("Reactivate", "reactivate", "good");
    if (["pending","suspended"].includes(restaurant.status)&&!restaurant.ownerAssigned) addAction("Assign first owner","assign-owner","secondary");
    if (restaurant.status!=="removed"&&restaurant.ownerAssigned) addAction("Require owner sign-in","reset-owner-access","secondary");
    const primary=document.createElement("div");
    primary.className="actions";
    primary.append(actions.children[0],actions.children[1]);
    if(!["removed","rejected"].includes(restaurant.status)){
      const change=document.createElement("button");change.type="button";change.textContent="Change plan";
      change.onclick=()=>openPlanEditor(restaurant.id);primary.append(change);
    }
    const more=document.createElement("details"),toggle=document.createElement("summary");
    toggle.textContent="Account actions";
    more.append(toggle,actions);
    actionsCell.append(primary,more);
    [...tr.cells].forEach((td,i)=>td.dataset.label=["Restaurant","Location","Contact","Status","Plan","Registered","Actions"][i]);
    $("restaurantRows").append(tr);
  });
  if (!rows.length) emptyRow($("restaurantRows"), query || $("venueFilter").value ? "No restaurants match this search." : "No restaurant accounts yet.");
}
let selectedVenue,selectedDish,detailEpoch=0;
$("closeVenue").onclick=()=>$("venuePanel").close();
$("venuePanel").onclose=()=>{++detailEpoch;selectedVenue=null;$("venueContent").replaceChildren()};
$("editVenue").onclick=()=>{const r=selectedVenue;$("venuePanel").close();openRestaurantEditor(r)};
$("newDish").onclick=()=>editDish();
function editDish(dish){
  selectedDish=dish;
  const f=$("dishForm").elements;
  f.dish.value=dish?.name||""; f.category.value=dish?.category||"";
  f.price.value=dish?.price||""; f.description.value=dish?.description||"";
  f.available.value=String(dish?.available!==false);
  msg("dishError","");$("dishPanel").showModal();
}
$("dishCancel").onclick=()=>$("dishPanel").close();
$("dishPanel").oncancel=e=>{if($("dishSave").disabled)e.preventDefault()};
$("dishPanel").onclose=()=>{selectedDish=null;$("dishForm").reset()};
$("dishForm").onsubmit=async e=>{
  e.preventDefault();
  const f=e.target.elements, venue=selectedVenue, epoch=detailEpoch;
  $("dishSave").disabled=$("dishCancel").disabled=true;
  try{
    await api("POST",{action:"save-dish",restaurantId:venue.id,itemId:selectedDish?.id,version:selectedDish?.version,
      fields:{name:f.dish.value,category:f.category.value,price:Number(f.price.value),
        description:f.description.value,available:f.available.value==="true"}});
    if(epoch!==detailEpoch||!adminSession)return;
    $("dishPanel").close();await openVenue(venue);
  }catch(err){if(epoch===detailEpoch)msg("dishError",err.message)}
  finally{$("dishSave").disabled=$("dishCancel").disabled=false}
};
async function openVenue(r){
  const epoch=++detailEpoch,root=$("venueContent");
  selectedVenue=r;root.replaceChildren();msg("venueName",r.name);
  msg("venueSummary",[r.status,r.propertyType,r.address||r.city,r.hours,r.email,r.phone].filter(Boolean).join(" · "));
  $("newDish").disabled=r.status==="removed";
  if(!$("venuePanel").open)$("venuePanel").showModal();
  msg("venueNotice","Loading restaurant…");
  try{
    const d=await api("POST",{action:"venue-detail",restaurantId:r.id});
    if(epoch!==detailEpoch||!adminSession)return;
    msg("venueNotice",d.menu.length+" dishes · "+d.tables.length+" tables · "+d.staff.length+" team members");
    function section(title,rows,format,action){
      const block=document.createElement("details"),heading=document.createElement("summary");
      heading.textContent=title+" ("+rows.length+")";block.append(heading);root.append(block);
      block.open=rows===d.menu;
      if(rows===d.tables)block.ontoggle=()=>{
        if(!block.open||block.querySelector(".codeGrid"))return;
        const grid=document.createElement("div");grid.className="codeGrid";
        for(const t of rows){
          const card=document.createElement("article");
          card.append("Table "+t.id+" · "+(t.active?"Active":"Inactive"));
          appendTableCode(card,{...t,restaurantId:r.id,restaurantName:r.name});grid.append(card);
        }
        block.append(grid);
      };
      if(!rows.length)block.append("No records yet.");
      for(const row of rows){
        const line=document.createElement("div");line.className="venueLine";
        line.append(document.createTextNode(format(row)));
        if(action){const b=document.createElement("button");b.className="secondary";
          b.textContent=action[0](row);b.onclick=()=>action[1](row,b);line.append(b)}
        block.append(line);
      }
    }
    section("Menu",d.menu,x=>[x.category,x.name,money(x.price),x.available?"Available":"Unavailable"].join(" · "),
      r.status==="removed"?null:[()=>"Edit",editDish]);
    section("Tables & QR codes",d.tables,t=>"Table "+t.tableNumber+" · "+(t.active?"Active":"Inactive"),
      [t=>t.active?"Deactivate":"Activate",async(t,b)=>{
        if(!confirm("Change access for table "+t.tableNumber+" at "+r.name+"?"))return;
        b.disabled=true;
        try{await managementApi({action:"set-qr-active",restaurantId:r.id,tableId:t.id,active:!t.active});
          if(epoch===detailEpoch&&adminSession){await openVenue(r);await loadDashboard()}}
        catch(e){if(epoch===detailEpoch)msg("venueNotice",e.message)}finally{b.disabled=false}
      }]);
    section("Staff",d.staff,m=>[m.displayName||m.email||m.id,m.role].join(" · "));
    section("Latest 20 orders",d.orders,o=>[date(o.createdAt),o.id,o.status,money(o.total)].join(" · "));
    section("Latest 30 admin actions",d.activity,a=>date(a.createdAt)+" · "+a.action);
  }catch(e){if(epoch===detailEpoch)msg("venueNotice",e.message)}
}
const restaurantEditor = $("restaurantEditor");
const restaurantEditorForm = $("restaurantEditorForm");
const restaurantFieldNames = ["name", "email", "contactName", "phone", "city", "state","propertyType","hours","address","description","logoUrl","coverUrl"];
let editingRestaurantId,editingVersion;
function openRestaurantEditor(restaurant) {
  restaurantEditorForm.reset();
  editingRestaurantId = restaurant?.id; editingVersion=restaurant?.version;
  msg("restaurantEditorError", "");
  $("restaurantEditorTitle").textContent = restaurant ? "Edit restaurant" : "Add restaurant";
  $("restaurantEditorHint").textContent = restaurant
    ? "Update the property profile. Its approval and subscription status stay unchanged."
    : "This creates a pending application. The owner must sign in and link their account before using the portal.";
  $("saveRestaurantEditor").textContent = restaurant ? "Save changes" : "Add pending application";
  for (const key of restaurantFieldNames) restaurantEditorForm.elements.namedItem(key).value = restaurant?.[key] || "";
  restaurantEditor.showModal();
}
$("addRestaurant").onclick = () => openRestaurantEditor();
$("closeRestaurantEditor").onclick = $("cancelRestaurantEditor").onclick = () => restaurantEditor.close();
restaurantEditor.addEventListener("close", () => restaurantEditorForm.reset());
restaurantEditor.addEventListener("cancel", event => { if ($("saveRestaurantEditor").disabled) event.preventDefault(); });
restaurantEditorForm.addEventListener("submit", async event => {
  event.preventDefault();
  const fields = Object.fromEntries(restaurantFieldNames.map(key => [key, restaurantEditorForm.elements.namedItem(key).value.trim()]));
  if (!fields.name || !fields.email) { msg("restaurantEditorError", "Enter a restaurant name and business email."); return; }
  const editing = editingRestaurantId;
  const action = editing ? { action: "edit-restaurant", restaurantId: editing, version:editingVersion, fields } : { action: "add-restaurant", fields };
  const editorButtons = [$("saveRestaurantEditor"), $("cancelRestaurantEditor"), $("closeRestaurantEditor")];
  editorButtons.forEach(button => { button.disabled = true; });
  msg("restaurantEditorError", "");
  try {
    const result=await api("POST", action);
    if(result.success!==true||!result.restaurantId)throw Error("Could not confirm the save. Refresh before retrying.");
    restaurantEditor.close();
    const note = editing ? "Restaurant details updated." : "Restaurant added as pending approval.";
    try { await loadDashboard(); msg("restaurantMsg", note); }
    catch { msg("restaurantMsg", note + " Use Refresh data to reload the list."); }
  } catch (error) { msg("restaurantEditorError", error.message); }
  finally { editorButtons.forEach(button => { button.disabled = false; }); }
});
async function performAction(restaurant, action) {
  if(action==="details")return openVenue(restaurant);
  if (action === "edit") {
    openRestaurantEditor(restaurant);
    return;
  }
  if (action === "assign-owner") {
    if(!confirm("Confirm you verified who is authorised to operate "+restaurant.name+
      ". This links an existing account only. It does not open the restaurant or change billing."))return;
    const ownerEmail=prompt("Enter the existing owner's verified Firebase sign-in email:");
    if(!ownerEmail?.trim())return;
    const reason=prompt("Enter a short internal ownership review reference. Do not include identity documents.");
    if(!reason||reason.trim().length<3||reason.trim().length>500)return;
    try{
      await api("POST",{action:"assign-first-owner",restaurantId:restaurant.id,ownerEmail:ownerEmail.trim(),
       reason:reason.trim(),ownershipConfirmed:true});
      await loadDashboard();msg("restaurantMsg","Owner linked. No change to activation or billing.");
    }catch(error){msg("restaurantMsg",error.message);}
    return;
  }
  if(action==="reset-owner-access"){
    const confirmationName=prompt("Require the linked owner to sign in again for this restaurant only. This does not change passwords or send an email. Type the exact restaurant name: "+restaurant.name);
    if(confirmationName?.trim()!==restaurant.name)return;
    const reason=prompt("Short internal reason for the access reset (3–500 characters):");
    if(!reason||reason.trim().length<3||reason.trim().length>500)return;
    try{
      await api("POST",{action:"reset-owner-access",restaurantId:restaurant.id,confirmationName:confirmationName.trim(),reason:reason.trim()});
      msg("restaurantMsg","The linked owner must sign out and sign back in before they can use this restaurant.");
    }catch(error){msg("restaurantMsg",error.message);}
    return;
  }
  if (action === "remove" || action === "restore") {
    const restore=action==="restore";
    const confirmText=prompt((restore?"Restore to suspended without activating: ":"Archive without deleting records: ")+restaurant.name+
      ". Type the exact restaurant name to continue.");
    if(confirmText?.trim()!==restaurant.name)return;
    const reason=prompt("Short internal reason (3–500 characters; no sensitive documents):");
    if(!reason||reason.trim().length<3||reason.trim().length>500)return;
    try{
      await api("POST",{action:restore?"restore-restaurant":"remove-restaurant",restaurantId:restaurant.id,
       confirmationName:confirmText.trim(),reason:reason.trim()});
      await loadDashboard();msg("restaurantMsg",restore?"Restaurant restored to suspended. Review it before reactivation.":"Restaurant archived. Historical records preserved.");
    }catch(error){msg("restaurantMsg",error.message);}
    return;
  }
  let reason = "";
  const ownershipConfirmed = ["approve", "reactivate", "verify-owner"].includes(action);
  if (ownershipConfirmed) {
    if (!confirm("Have you independently verified the legal business and this person's authority to operate " + restaurant.name + "?")) return;
    reason = prompt("Enter a short internal verification reference. Do not include identity documents or personal data:");
    if (!reason || reason.trim().length < 3 || reason.trim().length > 500) return;
  }
  if (["reject", "suspend"].includes(action)) {
    reason = prompt("Enter the reason for " + action + "ing " + restaurant.name + ":");
    if (reason === null) return;
    if (reason.trim().length < 3) {
      alert("A reason of at least 3 characters is required.");
      return;
    }
  }
  if (!confirm("Confirm " + action + " for " + restaurant.name + "?")) return;
  try {
    await api("POST", { action, restaurantId: restaurant.id, reason: reason.trim(), ownershipConfirmed });
    await loadDashboard();
  } catch (error) {
    msg("restaurantMsg", error.message);
  }
}
function renderSubscriptions() {
  $("subscriptionRows").innerHTML = "";
  latestData.subscriptions.forEach(subscription => {
    const tr = document.createElement("tr");
    cell(tr, subscription.id);
    cell(tr, subscription.planName || subscription.planId || "—");
    cell(tr, badge(subscription.status));
    cell(tr, date(subscription.currentPeriodEnd));
    $("subscriptionRows").append(tr);
  });
  if (!latestData.subscriptions.length) emptyRow($("subscriptionRows"), "No subscription records yet.");
}
function managementApi(body) {
  return adminRequest("/api/admin/management", body ? "POST" : "GET", body);
}
function showFestivalScope() {
  const scope=$("festivalScope").value;
  $("festivalStateWrap").hidden=!["state","region","local"].includes(scope);
  $("festivalRegionWrap").hidden=scope!=="region";
  $("festivalLocalWrap").hidden=scope!=="local";
  $("festivalRestaurantWrap").hidden=scope!=="restaurant";
}
function resetFestivalForm(entry) {
  festivalEdit=entry||null;
  $("festivalForm").reset();
  $("festivalDate").value=entry?.date||$("festivalListDate").value;
  if(entry){
    $("festivalName").value=entry.name;
    $("festivalGreeting").value=entry.message;
    $("festivalScope").value=entry.scope;
    $("festivalStates").value=(entry.stateCodes||[]).join(", ");
    $("festivalRegions").value=(entry.regions||[]).join(", ");
    $("festivalLocalities").value=(entry.localities||[]).join(", ");
    $("festivalRestaurants").value=(entry.restaurantIds||[]).join(", ");
    $("festivalPriority").value=entry.priority;
    $("festivalActive").value=String(entry.active);
    $("festivalSource").value=entry.source||"";
  }
  showFestivalScope();
}
function clearFestivalWorkspace() {
  ++festivalRead;
  $("festivalRows").replaceChildren();
  $("festivalListDate").value=new Date(Date.now()+19800000).toISOString().slice(0,10);
  resetFestivalForm();
  msg("festivalMsg","");
}
async function loadFestivalDate(){
  const date=$("festivalListDate").value, read=++festivalRead;
  if(!$("festivalListDate").checkValidity()||!date){msg("festivalMsg","Select a date to view.");return;}
  msg("festivalMsg","Loading festival entries…");
  try {
    const {festivals}=await managementApi({action:"list-festivals",date});
    if(read!==festivalRead||!adminSession)return;
    const root=$("festivalRows");root.replaceChildren();
    for(const f of festivals){
      const tr=document.createElement("tr");
      cell(tr,f.name);
      cell(tr,[f.scope,...(f.stateCodes||[]),...(f.regions||[]),...(f.localities||[]),...(f.restaurantIds||[])].join(" · "));
      cell(tr,f.active?"Active":"Draft / inactive");cell(tr,String(f.priority));
      const button=document.createElement("button");button.type="button";button.className="secondary";button.textContent="Edit";
      button.onclick=()=>{resetFestivalForm(f);msg("festivalMsg","Editing "+f.name+".");$("festivalName").focus();};
      cell(tr,button);root.append(tr);
    }
    if(!festivals.length)emptyRow(root,"No festival entries for this date.");
    msg("festivalMsg","");
    return true;
  } catch(error) {if(read===festivalRead&&adminSession)msg("festivalMsg",error.message);}
}
$("festivalScope").onchange=showFestivalScope;
$("loadFestivalDate").onclick=()=>{resetFestivalForm();void loadFestivalDate();};
$("festivalListDate").onchange=()=>{resetFestivalForm();void loadFestivalDate();};
$("resetFestival").onclick=()=>{resetFestivalForm();msg("festivalMsg","");$("festivalName").focus();};
$("festivalForm").onsubmit=async event=>{
  event.preventDefault();
  const session=adminSession;
  function split(id){return $(id).value.split(",").map(x=>x.trim()).filter(Boolean);}
  const scope=$("festivalScope").value,button=$("saveFestival");
  if(button.disabled||!session)return;
  button.disabled=true;msg("festivalMsg","Saving festival…");
  try{
    const payload={action:"save-festival",id:festivalEdit?.id||crypto.randomUUID(),
      version:festivalEdit?.version||0,previousDate:festivalEdit?.date,date:$("festivalDate").value,
      name:$("festivalName").value,message:$("festivalGreeting").value,scope,
      priority:Number($("festivalPriority").value),active:$("festivalActive").value==="true",source:$("festivalSource").value};
    if(["state","region","local"].includes(scope))payload.stateCodes=split("festivalStates");
    if(scope==="region")payload.regions=split("festivalRegions");
    if(scope==="local")payload.localities=split("festivalLocalities");
    if(scope==="restaurant")payload.restaurantIds=split("festivalRestaurants");
    const {festival}=await managementApi(payload);
    if(session!==adminSession)return;
    $("festivalListDate").value=festival.date;
    resetFestivalForm(festival);
    if(await loadFestivalDate())msg("festivalMsg",festival.active?"Active festival saved.":"Inactive festival saved.");
  }catch(error){if(session===adminSession)msg("festivalMsg",error.message);}
  finally{button.disabled=false;}
};
function manualToday(){return new Date(Date.now()+19800000).toISOString().slice(0,10);}
function clearManualBilling(){
  ++manualRead;
  for(const id of ["manualVenue","manualTier","manualConfigTier","manualHistoryRows","manualRenewalRows"])$(id).replaceChildren();
  $("manualBillingForm").reset();$("manualPlanForm").reset();
  for(const id of ["manualSummary","manualBillingMsg","manualPlanMsg"])msg(id,"");
}
function manualSubscription(){
  return managementData?.subscriptions.find(s=>s.id===$("manualVenue").value);
}
function openPlanEditor(id){
  if(!managementData){msg("restaurantMsg","Refresh the billing details before changing plans.");return;}
  $("manualVenue").value=id;
  if($("manualVenue").value!==id){msg("restaurantMsg","Refresh the dashboard before changing this restaurant.");return;}
  $("manualVenue").onchange();
  const sub=manualSubscription();
  $("manualAction").value=!sub||["pending","expired"].includes(sub.status)?"manual-complimentary":sub.status==="active"?"manual-change-now":"manual-assign";
  $("manualTier").value=sub?.planId||"premium";
  showManualAction();
  location.hash="manualBilling";$("manualBilling").scrollIntoView({block:"start"});$("manualAction").focus({preventScroll:true});
}
function showManualAction(){
  const action=$("manualAction").value,sub=manualSubscription();
  const grant=action==="manual-complimentary",change=action==="manual-change-now";
  $("manualTierWrap").hidden=!grant&&!change&&action!=="manual-assign";
  $("manualNote").required=grant||change;
  msg("planEffect",grant?"Starts today for one calendar month. No payment or invoice is recorded. Guest ordering still requires restaurant approval and a verified owner.":change?"Applies immediately. Current expiry and payment history stay unchanged. Any queued plan is cleared.":"");
  $("manualStartWrap").hidden=action!=="manual-assign"||(sub?.billingMode==="manual"&&sub.status!=="pending");
  $("manualRenewWrap").hidden=action!=="manual-extend";
  $("manualPaymentFields").hidden=action!=="manual-payment";
  $("saveManualBilling").textContent=action==="manual-payment"?"Record payment already received":"Save subscription change";
  const copy=sub?.billingMode==="manual"?[sub.planName,sub.status,sub.renewsOn?"Renews "+sub.renewsOn:"No paid renewal date",
    sub.nextPlanName?"Next plan: "+sub.nextPlanName:""].filter(Boolean).join(" · "):
    sub?"This restaurant has legacy terms. Manual billing will not overwrite them.":"No manual plan assigned yet.";
  msg("manualSummary",copy+(sub?.paymentStatus==="complimentary"?" · Complimentary access":""));
  if(grant||change)$("saveManualBilling").textContent=grant?"Grant complimentary month":"Change plan now";
}
function planCycle({billingPeriod,billingInterval=1}){
 const unit={daily:'day',weekly:'week',monthly:'month',yearly:'year'}[billingPeriod]||'month';
 return billingInterval===1?unit:billingInterval+' '+unit+'s';
}
function fillManualCatalog(){
  const selected=$("manualConfigTier").value, venue=$("manualVenue").value, tier=$("manualTier").value, plans=managementData.manualPlans||[];
  $("manualVenue").replaceChildren(new Option("Select a restaurant",""));
  for(const r of (latestData?.restaurants||[]).filter(r=>!["removed","rejected"].includes(r.status)).sort((a,b)=>a.name.localeCompare(b.name))){
    $("manualVenue").add(new Option(r.name+" ("+r.id+")",r.id));
  }
  $("manualVenue").value=venue;$("manualVenue").selectedIndex=Math.max(0,$("manualVenue").selectedIndex);
  for(const [id,value] of [["manualTier",tier],["manualConfigTier",selected]]){
    const field=$(id);field.replaceChildren();
    for(const p of plans)field.add(new Option(p.name+" · "+(p.qrLimit===null?"Unlimited":p.qrLimit)+" QRs · "+money(p.amountPaise/100)+" / "+planCycle(p),p.id));
    field.value=value;field.selectedIndex=Math.max(0,field.selectedIndex);
  }
  for(const id of ["manualStart","manualPaidOn"])if(!$(id).value)$(id).value=manualToday();
  const root=$("manualRenewalRows");root.replaceChildren();
  for(const note of managementData.renewals||[]){
    const tr=document.createElement("tr");cell(tr,note.name);cell(tr,note.planName);
    cell(tr,note.nextRenewal);cell(tr,note.kind==="overdue"?"Overdue · "+note.subscriptionStatus:"Upcoming within 7 days");root.append(tr);
  }
  if(!root.children.length)emptyRow(root,"No upcoming or overdue manual renewals.");
  for(const id of ["savePlan","resetPlan"])$(id).disabled=managementData.sandboxCheckout!==true;
  $("planForm").hidden=managementData.sandboxCheckout!==true;
  showManualAction();showManualPlanDefaults();
}
function showManualPlanDefaults(){
  const current=managementData?.manualPlans?.find(p=>p.id===$("manualConfigTier").value);
  $("manualWatermark").value=current?.showWatermark===false?"no":"yes";
  $("manualConfigLimit").value=current?.qrLimit??"";$("manualConfigGrace").value=current?.graceDays??0;
}
$("manualVenue").onchange=()=>{
  ++manualRead;$("manualNote").value="";$("manualHistoryRows").replaceChildren();msg("manualBillingMsg","");showManualAction();
};
$("manualAction").onchange=showManualAction;
$("manualConfigTier").onchange=showManualPlanDefaults;
$("manualBillingForm").onsubmit=async event=>{
  event.preventDefault();
  const action=$("manualAction").value,restaurantId=$("manualVenue").value,session=adminSession,sub=manualSubscription();
  if(!restaurantId||!session)return;
  const payload={action,restaurantId,revision:sub?.revision||0,note:$("manualNote").value};
  if(["manual-complimentary","manual-change-now"].includes(action)){
    const planId=$("manualTier").value,p=managementData.manualPlans.find(p=>p.id===planId);
    if(!p||!payload.note.trim()){msg("manualBillingMsg","Select a plan and enter a reason.");return;}
    const target=$("manualVenue").selectedOptions[0].textContent;
    if(!confirm((action==="manual-complimentary"?"Grant one complimentary month of ":"Switch immediately to ")+p.name+" for "+target+"? Any queued change will be cleared. No payment will be recorded."))return;
    Object.assign(payload,{planId,confirmed:true});
  }
  if(action==="manual-assign")Object.assign(payload,{planId:$("manualTier").value,startOn:$("manualStart").value});
  if(action==="manual-extend")payload.renewsOn=$("manualRenew").value;
  if(action==="manual-payment")Object.assign(payload,{amountPaise:Math.round(Number($("manualAmount").value)*100),
    method:$("manualMethod").value,reference:$("manualReference").value,paidOn:$("manualPaidOn").value,confirmed:$("manualConfirmed").checked});
  $("saveManualBilling").disabled=true;msg("manualBillingMsg","Saving subscription change…");
  try{
    const data=await managementApi(payload);
    if(session!==adminSession)return;
    $("manualNote").value="";$("manualReference").value="";$("manualAmount").value="";$("manualConfirmed").checked=false;
    msg("manualBillingMsg",data.duplicate?"That receipt is already recorded. No second payment was added.":
      action==="manual-payment"?"Payment recorded. No charge was attempted.":"Subscription updated.");
    try{await loadDashboard();}catch(error){if(session===adminSession)msg("manualBillingMsg","Saved, but refresh failed: "+error.message);}
  }catch(error){if(session===adminSession)msg("manualBillingMsg",error.message);}
  finally{$("saveManualBilling").disabled=false;}
};
$("manualPlanForm").onsubmit=async event=>{
  event.preventDefault();
  if(!adminSession)return;
  const session=adminSession,limit=$("manualConfigLimit").value,button=$("saveManualPlan");
  button.disabled=true;
  try{
    await managementApi({action:"manual-plan",showWatermark:$("manualWatermark").value==="yes",planId:$("manualConfigTier").value,qrLimit:limit===""?null:Number(limit),graceDays:Number($("manualConfigGrace").value)});
    await loadManagement();if(session===adminSession)msg("manualPlanMsg","Settings saved. The watermark applies to menus and new receipts on this plan.");
  }catch(error){if(session===adminSession)msg("manualPlanMsg",error.message);}
  finally{button.disabled=false;}
};
$("manualHistory").onclick=async()=>{
  const restaurantId=$("manualVenue").value,read=++manualRead,root=$("manualHistoryRows");
  if(!restaurantId){msg("manualBillingMsg","Select a restaurant first.");return;}
  root.replaceChildren();msg("manualBillingMsg","Loading private history…");
  try{
    const {history}=await managementApi({action:"manual-history",restaurantId});
    if(read!==manualRead||!adminSession)return;
    for(const v of history){
      const li=document.createElement("li");
      li.textContent=[date(v.createdAt),v.action.replace(/^manual-/,""),v.planName,
        v.amountPaise?money(v.amountPaise/100):"",v.paidOn,v.reference,v.note].filter(Boolean).join(" · ");
      root.append(li);
    }
    msg("manualBillingMsg",history.length?"":"No manual subscription history yet.");
  }catch(error){if(read===manualRead&&adminSession)msg("manualBillingMsg",error.message);}
};
async function loadManagement() {
  const session = auth.currentUser;
  const data = await managementApi();
  if (!session || auth.currentUser?.uid !== session.uid || !adminSession) return;
  managementData = data;
  fillManualCatalog();
  renderPlanCatalog();
  renderManagedSubscriptions();
  renderInvoices();
  renderQrCodes();
}
function renderPlanCatalog() {
  const root = $("planCatalogRows"); root.innerHTML = "";
  (managementData.planCatalog || []).forEach(plan => {
    const tr = document.createElement("tr");
    cell(tr, plan.name + " (" + plan.id + ")");
    cell(tr, plan.qrLimit === null ? "Unlimited" : plan.qrLimit + " QR codes");
    cell(tr, money(plan.baseAmount));
    cell(tr, (plan.billingInterval || 1) + " " + plan.billingPeriod);
    cell(tr, plan.gstRate + "% · " + money(plan.gstAmount));
    cell(tr, money(plan.totalAmount));
    cell(tr, badge(plan.active ? "active" : "archived"));
    const actions = document.createElement("div"); actions.className = "actions";
    if(managementData.sandboxCheckout===true){
      const edit = document.createElement("button"); edit.className = "secondary"; edit.textContent = "Edit"; edit.onclick = () => editPlan(plan); actions.append(edit);
    }else actions.textContent="Legacy reference";
    if (managementData.sandboxCheckout===true&&plan.active) { const archive = document.createElement("button"); archive.className = "danger"; archive.textContent = "Archive"; archive.onclick = () => archivePlan(plan); actions.append(archive); }
    cell(tr, actions);
    root.append(tr);
  });
  if (!(managementData.planCatalog || []).length) emptyRow(root, "No plans are available.");
}
function editPlan(plan) {
  $("planId").value = plan.id; $("planIdInput").value = plan.id; $("planIdInput").readOnly = true;
  $("planWatermark").value=plan.showWatermark===false?"no":"yes";
  $("planName").value = plan.name || ""; $("planBase").value = plan.baseAmount;
  $("planQrLimit").value = plan.qrLimit === null ? 0 : plan.qrLimit;
  $("planPeriod").value = plan.billingPeriod || "monthly"; $("planInterval").value = plan.billingInterval || 1; syncPlanIntervalConstraints();
  msg("planMsg", "Editing " + plan.name + ". Saving updates future subscriptions; existing subscriptions are unchanged.");
  $("planForm").scrollIntoView({behavior:"smooth",block:"center"});
}
function syncPlanIntervalConstraints() {
  const daily = $("planPeriod").value === "daily";
  $("planInterval").min = daily ? "7" : "1";
  $("planIntervalHint").textContent = daily ? "Daily plans require at least 7 days per Razorpay." : "Set the number of periods between charges (1–12).";
  if (daily && Number($("planInterval").value) < 7) $("planInterval").value = 7;
}
$("planPeriod").addEventListener("change", syncPlanIntervalConstraints);
function resetPlanForm() { $("planForm").reset(); $("planId").value = ""; $("planIdInput").readOnly = false; $("planQrLimit").value = 7; $("planInterval").value = 1; syncPlanIntervalConstraints(); }
$("resetPlan").onclick = resetPlanForm;
syncPlanIntervalConstraints();
$("planForm").onsubmit = async event => {
  event.preventDefault();
  const payload = { action:"save-plan",showWatermark:$("planWatermark").value==="yes", id:$("planIdInput").value.trim().toLowerCase(), name:$("planName").value.trim(), base:Number($("planBase").value), qrLimit:Number($("planQrLimit").value), billingPeriod:$("planPeriod").value, billingInterval:Number($("planInterval").value) };
  if (!confirm("Save this plan? New subscriptions will use these terms. Existing subscriptions will not be changed.")) return;
  $("savePlan").disabled = true;
  try { await managementApi(payload); msg("planMsg", "Plan saved. Its next Razorpay plan will be generated using these terms."); resetPlanForm(); await loadManagement(); }
  catch(error) { msg("planMsg", error.message); }
  finally { $("savePlan").disabled = false; }
};
async function archivePlan(plan) {
  if (!confirm("Archive " + plan.name + "? It will disappear from new customer sign-ups but its historical records remain. Plans with active or pending subscriptions cannot be archived.")) return;
  try { await managementApi({action:"archive-plan",id:plan.id}); msg("planMsg", plan.name + " archived."); await loadManagement(); }
  catch(error) { msg("planMsg", error.message); }
}
function renderManagedSubscriptions() {
  const root = $("managedSubscriptionRows");
  root.innerHTML = "";
  managementData.subscriptions.forEach(sub => {
    const tr = document.createElement("tr");
    cell(tr, sub.restaurantName + "\n" + sub.id + (sub.restaurantEmail ? "\n" + sub.restaurantEmail : ""));
    cell(tr, sub.planName);
    cell(tr, money(sub.baseAmount) + (sub.billingMode==="manual"?" / ":" + GST / ") + (sub.billingInterval || 1) + " " + (sub.billingPeriod || "monthly"));
    cell(tr, badge(sub.status));
    cell(tr, sub.renewsOn||date(sub.currentPeriodEnd));
    cell(tr, sub.billingMode==="manual"?(sub.paymentStatus==="paid"?"Manual · payment recorded":"Manual · awaiting payment"):
      sub.razorpayStatus || (sub.razorpaySubscriptionId ? "Razorpay linked" : "Legacy"));
    const actionCell = cell(tr, "");
    if (managementData.sandboxCheckout===true && sub.razorpaySubscriptionId && ["active", "pending", "past_due"].includes(sub.status) && !sub.cancelAtCycleEndRequested) {
      const button = document.createElement("button");
      button.className = "danger";
      button.textContent = "Cancel at period end";
      button.onclick = () => cancelSubscription(sub);
      actionCell.append(button);
    } else if (sub.cancelAtCycleEndRequested) {
      actionCell.textContent = "Cancellation scheduled";
    } else {
      actionCell.textContent = "—";
    }
    root.append(tr);
  });
  if (!managementData.subscriptions.length) emptyRow(root, "No subscription records.");
}
async function cancelSubscription(sub) {
  const period = sub.currentPeriodEnd ? date(sub.currentPeriodEnd) : "the end of the current billing period";
  if (!confirm("Schedule cancellation for " + sub.restaurantName + " at " + period + "? Service remains active until Razorpay confirms the cancellation.")) return;
  try {
    await managementApi({ action: "cancel-subscription", restaurantId: sub.id });
    msg("subscriptionMsg", "End-of-cycle cancellation requested. Razorpay will confirm the final status by webhook.");
    await loadManagement();
  } catch (error) { msg("subscriptionMsg", error.message); }
}
function renderInvoices() {
  const root = $("invoiceRows"); root.innerHTML = "";
  managementData.invoices.forEach(invoice => {
    const tr = document.createElement("tr");
    cell(tr, date(invoice.paidAt||invoice.createdAt));
    cell(tr, invoice.restaurantName);
    cell(tr, invoice.planName);
    cell(tr, money(invoice.baseAmountPaise / 100));
    cell(tr, money(invoice.gstAmountPaise / 100));
    cell(tr, money(invoice.totalAmountPaise / 100));
    cell(tr, invoice.paymentId || "—");
    cell(tr, badge(invoice.status));
    root.append(tr);
  });
  if (!managementData.invoices.length) emptyRow(root, "No invoices yet. Payment records appear after a payment is verified and recorded.");
}
function appendTableCode(card,qr){
  const published=typeof window.TABLE_QR_ORIGIN==="string"&&window.TABLE_QR_ORIGIN.startsWith("https://");
  const url=new URL("/restaurant-menu.html",published?window.TABLE_QR_ORIGIN:location.origin);
  url.searchParams.set("restaurant",qr.restaurantId);
  url.searchParams.set("table",qr.id);
  const link=document.createElement("a");
  link.href=url.href;link.target="_blank";link.rel="noopener";
  link.textContent=published?"Open table menu":"Preview only · Open test menu";
  try{
    const source=document.createElement("div");
    new QRCode(source,{text:url.href,width:400,height:400,correctLevel:QRCode.CorrectLevel.M});
    const rendered=source.querySelector("canvas");
    if(!rendered?.width)throw Error();
    const canvas=document.createElement("canvas");
    canvas.width=rendered.width;canvas.height=rendered.height;
    canvas.getContext("2d").drawImage(rendered,0,0);
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label","QR for "+qr.restaurantName+" table "+qr.id);
    card.append(canvas);
  }catch{card.append("QR image unavailable.")}
  card.append(link);
}
function renderQrCodes(){
  const root=$("qrRows");
  const expanded=root.querySelector("details[open]")?.dataset.restaurant;
  root.replaceChildren();
  const groups=new Map();
  for(const r of latestData.restaurants)groups.set(r.id,{name:r.name,tables:[]});
  for(const qr of managementData.qrCodes){
    if(!groups.has(qr.restaurantId))groups.set(qr.restaurantId,{name:qr.restaurantName,tables:[]});
    groups.get(qr.restaurantId).tables.push(qr);
  }
  if(!groups.size)root.textContent="No restaurants registered.";
  for(const [rid,group] of [...groups].sort((a,b)=>String(a[1].name).localeCompare(String(b[1].name)))){
    const block=document.createElement("details"),title=document.createElement("summary");
    block.dataset.restaurant=rid;
    const name=document.createElement("strong"),id=document.createElement("small"),count=document.createElement("span");
    name.textContent=group.name;id.textContent=rid;
    const tables=group.tables.sort((a,b)=>a.tableNumber-b.tableNumber);
    count.textContent=tables.length+" QR"+(tables.length===1?"":"s")+" · "+tables.filter(t=>t.active).length+" active";
    title.append(name,id,count);
    const grid=document.createElement("div");grid.className="codeGrid";
    block.append(title,grid);root.append(block);
    block.ontoggle=()=>{
      grid.replaceChildren();
      if(!block.open||!root.contains(block))return;
      for(const other of root.querySelectorAll("details[open]"))if(other!==block)other.open=false;
      if(!tables.length)grid.textContent="No QR tables registered for this restaurant.";
      for(const qr of tables){
        const card=document.createElement("article"),label=document.createElement("strong"),created=document.createElement("small");
        label.textContent="Table "+String(qr.tableNumber||qr.id).padStart(2,"0");
        created.textContent="Registered "+date(qr.createdAt);
        card.append(label,badge(qr.active?"active":"inactive"));
        appendTableCode(card,qr);
        const button=document.createElement("button");
        button.className=qr.active?"danger":"good";
        button.textContent=qr.active?"Deactivate":"Reactivate";
        button.onclick=async()=>{button.disabled=true;try{await setQrActive(qr,!qr.active)}finally{button.disabled=false}};
        card.append(created,button);grid.append(card);
      }
    };
    if(expanded===rid)block.open=true;
  }
}
async function setQrActive(qr, active) {
  const table = String(qr.tableNumber).padStart(2, "0");
  const action = active ? "reactivate" : "deactivate";
  if (!confirm(action.charAt(0).toUpperCase() + action.slice(1) + " permanent QR for " + qr.restaurantName + " · Table " + table + "? The QR identity and printed URL will not change.")) return;
  try {
    await managementApi({ action: "set-qr-active", restaurantId: qr.restaurantId, tableId: qr.id, active });
    msg("qrMsg", "QR " + table + " " + (active ? "reactivated." : "deactivated; its permanent URL is preserved."));
    await loadManagement();
  } catch (error) { msg("qrMsg", error.message); }
}
function exportInvoices() {
  const rows = [["Date","Restaurant","Restaurant ID","Plan","Base INR","GST INR","Total INR","Payment ID","Status"]];
  managementData.invoices.forEach(x => rows.push([
    x.createdAt || "", x.restaurantName, x.restaurantId, x.planName,
    (x.baseAmountPaise / 100).toFixed(2), (x.gstAmountPaise / 100).toFixed(2),
    (x.totalAmountPaise / 100).toFixed(2), x.paymentId, x.status
  ]));
  const csv = rows.map(row => row.map(value => '"' + String(value ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "tablereach-subscription-invoices.csv"; link.click();
  URL.revokeObjectURL(url);
}
$("refreshManagement").onclick = async () => {
  try { await loadManagement(); msg("subscriptionMsg", "Subscription, payment and QR data refreshed."); }
  catch (error) { msg("subscriptionMsg", error.message); }
};
$("exportInvoices").onclick = () => { if (managementData) exportInvoices(); };
function renderOrders() {
  $("orderRows").innerHTML = "";
  latestData.recentOrders.forEach(order => {
    const tr = document.createElement("tr");
    cell(tr, order.id);
    cell(tr, order.restaurantName);
    cell(tr, money(order.total));
    cell(tr, badge(order.status));
    cell(tr, date(order.createdAt));
    $("orderRows").append(tr);
  });
  if (!latestData.recentOrders.length) emptyRow($("orderRows"), "No orders recorded yet.");
}
function renderActivityLogs() {
  const root = $("activityRows");
  root.innerHTML = "";
  const rows = latestData.activityLogs || [];
  rows.forEach(log => {
    const tr = document.createElement("tr");
    cell(tr, date(log.createdAt));
    cell(tr, String(log.action || "activity").replace(/-/g, " "));
    cell(tr, log.restaurantName || log.planName || log.restaurantId || log.planId || "—");
    cell(tr, log.reason || (log.previousStatus || log.newStatus ? String(log.previousStatus || "—") + " → " + String(log.newStatus || "—") : log.tableId ? "Table " + log.tableId : log.planId ? "Plan " + log.planId : "—"));
    cell(tr, log.adminEmail || "—");
    root.append(tr);
  });
  if (!rows.length) emptyRow(root, "No administrator actions recorded yet.");
}
$("search").addEventListener("input", () => { if (latestData) renderRestaurants(); });
$("refresh").onclick = async () => {
  try { await loadDashboard(); }
  catch (error) { if(adminSession)msg("restaurantMsg", error.message); }
};
const navLinks = Array.from(document.querySelectorAll(".nav-links a"));
function syncDashboardNavigation() {
  const locationHash = location.hash || "#overview";
  const current = navLinks.find(link => link.hash === locationHash) || navLinks[0];
  for (const link of navLinks) {
    if (link === current) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", syncDashboardNavigation);
syncDashboardNavigation();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/admin-sw.js").catch(() => {});
}
})();

