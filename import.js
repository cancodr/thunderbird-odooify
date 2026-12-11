// Odooify, added 2026-12-04; destination tabs updated 2026-12-11.
// GPL-2.0; see LICENSE.
const el = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const messageId = Number(params.get("message"));
let token;
let pendingWrite = false;
let reimportDeleted = false;
let reattachDeleted = false;
let activeRequestId = null;
let requestCounter = 0;
let targetReady = false;
let reviewedTarget = null;
let debuggingEnabled = false;
let attachmentChoices = [];
let previousAttachments = null;
let selectionLocked = false;
let selectionNotice = "";
let selectionSaves = Promise.resolve();
let recentTargets = [];
let currentServer = "";
let searchVersion = 0;
let recordTypesVersion = 0;
let recordTypesLoading = false;
let recordTypesLoaded = false;
let destinationMethod = "url";
const destinationMethods = ["url", "search", "recent"];
function updateDestinationTabs() {
  for (const method of destinationMethods) el(`${method}Tab`).disabled = !!activeRequestId;
}
function showDestinationMethod(method, focus = false) {
  destinationMethod = method;
  for (const name of destinationMethods) {
    const selected = name === method;
    el(`${name}Tab`).ariaSelected = String(selected);
    el(`${name}Tab`).tabIndex = selected ? 0 : -1;
    el(`${name}Panel`).hidden = !selected;
  }
  if (focus) el(`${method}Tab`).focus?.();
}
async function selectDestinationMethod(method, focus = false) {
  if (activeRequestId || !destinationMethods.includes(method)) return;
  showDestinationMethod(method, focus);
  if (method === "search" && token && isExisting()) await loadRecordTypes();
}
function updateSearchControls() {
  const disabled = !!activeRequestId || recordTypesLoading || !token || !isExisting();
  for (const id of ["recordType", "recordQuery", "searchRecords"]) el(id).disabled = disabled;
  for (const item of el("searchResults").children) item.firstChild.disabled = disabled;
}
function searchStatus(text, error = false) {
  el("searchStatus").textContent = text;
  el("searchStatus").className = error ? "error" : "muted";
}
function clearSearchResults() {
  searchVersion++;
  el("searchResults").textContent = "";
  el("searchResults").hidden = true;
  searchStatus("");
}
function invalidateTarget() {
  targetReady = false;reviewedTarget = null;reattachDeleted = false;
  el("targetPreview").hidden = true;el("targetEmpty").hidden = false;el("add").disabled = true;link(null);
}
function resetRecordTypes() {
  recordTypesVersion++;
  recordTypesLoading = false;
  recordTypesLoaded = false;
  el("recordType").textContent = "";
  const option = document.createElement("option");
  option.value = "";option.textContent = "All common record types";
  el("recordType").appendChild(option);el("recordType").value = "";
}
function searchWarnings(failures) {
  return Array.isArray(failures) ? failures.map(failure => `${failure.label}: ${failure.message}`).join("\n") : "";
}
async function loadRecordTypes() {
  if (!token || !isExisting() || recordTypesLoaded || recordTypesLoading) return;
  const reviewToken = token, version = ++recordTypesVersion;
  recordTypesLoaded = true;
  recordTypesLoading = true;updateSearchControls();
  searchStatus("Loading record types…");
  try {
    const result = await browser.runtime.sendMessage({action:"getRecordSearchTypes",token:reviewToken});
    if (version !== recordTypesVersion || token !== reviewToken || !isExisting()) return;
    if (!result?.ok || !Array.isArray(result.types)) throw new Error(result?.error || "Could not load record types.");
    for (const type of result.types) {
      if (!type || typeof type.model !== "string" || !/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(type.model) || typeof type.label !== "string") continue;
      const option = document.createElement("option");
      option.value = type.model;option.textContent = `${type.label} (${type.model})`;
      el("recordType").appendChild(option);
    }
    searchStatus(searchWarnings(result.failures));
  } catch (err) {
    if (version === recordTypesVersion && token === reviewToken) searchStatus(`${err.message} You can search common types or paste an Odoo link.`, true);
  } finally {
    if (version === recordTypesVersion) { recordTypesLoading = false;updateSearchControls(); }
  }
}
function searchResultUrl(result) {
  if (!result || typeof result.model !== "string" || !/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(result.model) || !Number.isSafeInteger(result.id) || result.id < 1 || typeof result.name !== "string" || typeof result.kind !== "string") return null;
  try {
    const url = `${new URL(currentServer).origin}/odoo/${result.model}/${result.id}`;
    return result.url === url ? url : null;
  } catch { return null; }
}
async function searchRecords() {
  if (activeRequestId || recordTypesLoading || !token || !isExisting()) return;
  const query = el("recordQuery").value.trim(), model = el("recordType").value;
  clearSearchResults();invalidateTarget();
  if (query.length < 2 || query.length > 120) { searchStatus("Enter 2–120 characters of a record name or reference.", true);return; }
  const version = searchVersion, reviewToken = token;
  el("mode").disabled = true;el("check").disabled = true;el("checkTarget").disabled = true;el("targetUrl").disabled = true;
  const requestId = startRequest();let diagnostic;
  searchStatus("Searching Odoo…");
  try {
    const result = await browser.runtime.sendMessage({action:"searchRecordTargets",token:reviewToken,query,model,requestId});
    if (version !== searchVersion || token !== reviewToken || !isExisting() || query !== el("recordQuery").value.trim() || model !== el("recordType").value) return;
    diagnostic = result?.diagnostic;
    if (!result?.ok || !Array.isArray(result.results)) throw new Error(result?.error || "Could not search Odoo records.");
    for (const match of result.results) {
      const url = searchResultUrl(match);
      if (!url) throw new Error("Odoo returned an invalid search result. Search again or paste a record link.");
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button";button.textContent = `${match.kind} · ${match.name} (#${match.id})`;
      button.addEventListener("click", async () => {
        if (activeRequestId || version !== searchVersion || token !== reviewToken) return;
        invalidateTarget();el("targetUrl").value = url;
        await checkTarget();
      });
      item.appendChild(button);el("searchResults").appendChild(item);
    }
    el("searchResults").hidden = result.results.length === 0;
    const warnings = searchWarnings(result.failures);
    const count = result.results.length;
    searchStatus([count ? `${count} match${count === 1 ? "" : "es"}. Choose a record to check its details.` : warnings ? "No matches in the record types that could be searched." : "No matching records. Try another name, reference or record type.",result.truncated ? "Showing the first matches. Refine your search or choose a record type for more." : "",warnings].filter(Boolean).join("\n"));
    status(count ? "Choose a search result and review its destination before attaching this email." : "Choose a destination using URL, Search, or Recent.");
  } catch (err) {
    if (version === searchVersion && token === reviewToken) {
      el("searchResults").textContent = "";el("searchResults").hidden = true;
      searchStatus(err.message, true);
    }
  } finally {
    finishRequest(requestId,diagnostic);el("mode").disabled = false;el("check").disabled = false;el("checkTarget").disabled = !token;el("targetUrl").disabled = false;
  }
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KiB` : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
const checkedAttachments = () => attachmentChoices.filter(choice => choice.input.checked).map(choice => choice.index);
const selectedAttachments = () => el("removeAttachments").checked ? [] : checkedAttachments();
function updateAttachmentChoices() {
  const busy = !!activeRequestId || selectionLocked;
  for (const choice of attachmentChoices) choice.input.disabled = el("removeAttachments").checked || busy;
  el("removeAttachments").disabled = busy;
  for (const id of ["selectAllAttachments", "selectNoAttachments", "excludeInlineAttachments"]) el(id).disabled = busy || el("removeAttachments").checked;
  const selected = el("removeAttachments").checked ? [] : attachmentChoices.filter(choice => choice.input.checked);
  el("attachmentSummary").textContent = `${selected.length} of ${attachmentChoices.length} selected · ${formatBytes(selected.reduce((total, choice) => total + choice.file.size, 0))}`;
  el("attachmentNotice").hidden = !el("removeAttachments").checked;
  el("selectionNotice").textContent = selectionNotice || (selectionLocked ? "The attachment selection is saved and locked while the previous attempt is reconciled." : "Inline images may include signature logos. Excluding them also removes their embedded image from the imported email.");
  el("selectionNotice").hidden = !selectionLocked && !selectionNotice && !attachmentChoices.some(choice => choice.file.inline);
}
function restoreSelection(result) {
  if (typeof result.selectionLocked === "boolean") selectionLocked = result.selectionLocked;
  if (typeof result.removeAttachments === "boolean") el("removeAttachments").checked = result.removeAttachments;
  const checked = Array.isArray(result.checkedAttachments) ? result.checkedAttachments : result.selectedAttachments;
  if (Array.isArray(checked)) {
    for (const choice of attachmentChoices) choice.input.checked = checked.includes(choice.index);
    if (typeof result.removeAttachments !== "boolean") el("removeAttachments").checked = false;
  }
  selectionNotice = result.selectionNotice || "";
  updateAttachmentChoices();
}
function saveSelection() {
  if (!token || selectionLocked) return selectionSaves;
  const request = {action:"saveAttachmentSelection", token, selectedAttachments:selectedAttachments(), checkedAttachments:checkedAttachments(), removeAttachments:el("removeAttachments").checked};
  selectionSaves = selectionSaves.then(async () => {
    try {
      const result = await browser.runtime.sendMessage(request);
      if (result?.selectionLocked) restoreSelection(result);
      if (!result?.ok) throw new Error(result?.error || "Could not save this attachment selection.");
    } catch (err) {
      selectionNotice = `${err.message} Keep this window open; the selection will be saved again when you import.`;
      updateAttachmentChoices();
    }
  });
  return selectionSaves;
}
el("removeAttachments").addEventListener("change", async () => {
  if (selectionLocked || activeRequestId) return;
  updateAttachmentChoices();
  try { await browser.storage.local.set({removeAttachments:el("removeAttachments").checked}); }
  catch { status("Could not remember the attachment preference. Your choice still applies to this import.", true); }
  await saveSelection();
});
for (const [id, include] of [["selectAllAttachments", true], ["selectNoAttachments", false], ["excludeInlineAttachments", null]]) el(id).addEventListener("click", async () => {
  if (selectionLocked || activeRequestId || el("removeAttachments").checked) return;
  for (const choice of attachmentChoices) if (include !== null || choice.file.inline) choice.input.checked = include === true;
  updateAttachmentChoices();
  await saveSelection();
});
function localRecordUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === new URL(currentServer).origin && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function renderActivity(result) {
  if (Array.isArray(result.recentTargets)) {
    recentTargets = result.recentTargets.filter(target => localRecordUrl(target.url));
    el("recentTargets").textContent = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";placeholder.textContent = "Choose a recent record…";el("recentTargets").appendChild(placeholder);
    for (const [index, target] of recentTargets.entries()) {
      const option = document.createElement("option");option.value = String(index);option.textContent = `${target.kind}: ${target.name}`;el("recentTargets").appendChild(option);
    }
    el("recentTargets").value = "";
    el("recentTargetsSection").hidden = recentTargets.length === 0;
    el("recentEmpty").hidden = recentTargets.length > 0;
  }
  if (Array.isArray(result.history)) {
    el("historyList").textContent = "";
    for (const entry of result.history) {
      const li = document.createElement("li");
      const subject = document.createElement("strong");subject.textContent = entry.subject || "Email";li.appendChild(subject);
      const label = document.createElement("span");label.textContent = `${entry.outcome} · ${entry.destination || "Destination unconfirmed"}`;li.appendChild(label);
      const at = document.createElement("time");const date = new Date(entry.at);at.textContent = Number.isFinite(date.getTime()) ? date.toLocaleString() : "Time unavailable";li.appendChild(at);
      const url = localRecordUrl(entry.url);
      if (url) { const a = document.createElement("a");a.href = url;a.target = "_blank";a.rel = "noopener noreferrer";a.textContent = "Open in Odoo";li.appendChild(a); }
      el("historyList").appendChild(li);
    }
    el("historyEmpty").hidden = result.history.length > 0;
    el("clearHistory").hidden = result.history.length === 0;
  }
}
el("clearHistory").addEventListener("click", async () => {
  if (!token || activeRequestId) return;
  el("clearHistory").disabled = true;
  try {
    const result = await browser.runtime.sendMessage({action:"clearImportHistory",token});
    if (!result?.ok) throw new Error(result?.error || "Could not clear import history.");
    renderActivity(result);
  } catch (err) { status(err.message, true); }
  finally { el("clearHistory").disabled = false; }
});
function selectView(debugging) {
  const showDebugging = debuggingEnabled && debugging;
  el("reviewPanel").hidden = showDebugging;
  el("debugPanel").hidden = !showDebugging;
  el("reviewTab").ariaSelected = String(!showDebugging);
  el("debugTab").ariaSelected = String(showDebugging);
  el("reviewTab").tabIndex = showDebugging ? -1 : 0;
  el("debugTab").tabIndex = showDebugging ? 0 : -1;
}
async function configureDebugging() {
  try { debuggingEnabled = (await browser.storage.local.get("enableDebugging")).enableDebugging === true; }
  catch { debuggingEnabled = false; }
  el("debugTabs").hidden = !debuggingEnabled;
  el("diagnostics").hidden = !debuggingEnabled;
  el("timingDetails").textContent = "No timing details yet.";
  selectView(false);
}
const isExisting = () => el("mode").value === "existing";
function modeUi() {
  const existing = isExisting();
  document.title = existing ? "Attach email to Odoo | Odooify" : "Push to Odoo | Odooify";
  el("heading").textContent = existing ? "Attach email to Odoo" : "Push to Odoo";
  el("intro").textContent = existing ? "Choose a record, then review the destination before attaching this email." : "Create an opportunity, then continue the conversation in Odoo.";
  el("targetSection").hidden = !existing;
  el("titleLabel").textContent = existing ? "Email subject" : "Opportunity title";
  el("title").readOnly = existing;
  el("check").textContent = existing ? "Refresh review" : "Recheck status";
  for (const id of ["ownerLabel","owner","teamLabel","team","stageLabel","stage"]) el(id).hidden = existing;
}
const fallbackPrefix = "local-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
function status(text, error = false) { el("status").textContent = text; el("status").className = error ? "error" : ""; }
function link(url) {
  el("open").style.display = url ? "inline" : "none";
  if (url) el("open").href = url;
}
function startRequest() {
  activeRequestId = globalThis.crypto?.randomUUID?.() || `${fallbackPrefix}-${++requestCounter}`;
  updateDestinationTabs();
  el("recentTargets").disabled = true;
  updateSearchControls();
  updateAttachmentChoices();
  if (debuggingEnabled) el("timingDetails").textContent = "Operation in progress. Timing details will appear when it finishes.";
  return activeRequestId;
}
function duration(milliseconds) {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds < 60000) return `${(milliseconds / 1000).toFixed(1)} s`;
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
function validDuration(value) { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function showDiagnostic(diagnostic) {
  if (!debuggingEnabled) return;
  if (!diagnostic || typeof diagnostic !== "object") return;
  const sections = [];
  if (validDuration(diagnostic.elapsedMs)) sections.push("Elapsed: " + duration(diagnostic.elapsedMs));
  if (Array.isArray(diagnostic.steps)) {
    const steps = diagnostic.steps.filter(step => step && typeof step.label === "string" && validDuration(step.durationMs));
    if (steps.length) sections.push("Steps\n" + steps.slice(0, 250).map(step => `${step.label}: ${duration(step.durationMs)}${step.ok === false ? " (failed)" : ""}`).join("\n"));
  }
  if (Array.isArray(diagnostic.requestTimings)) {
    const requests = diagnostic.requestTimings.filter(request => request && validDuration(request.durationMs));
    if (requests.length) sections.push("Odoo requests\n" + requests.slice(0, 250).map(request => {
      // Display method names only, never arbitrary URLs, request data or headers.
      const route = typeof request.route === "string" && /^[a-zA-Z0-9_.]+\/[a-zA-Z0-9_]+$/.test(request.route) ? request.route : "Odoo request";
      return `${route}: ${duration(request.durationMs)}${request.ok === false ? " (failed)" : ""}`;
    }).join("\n"));
  }
  if (sections.length) {
    el("timingDetails").textContent = sections.join("\n\n");
  } else el("timingDetails").textContent = "No timing details were returned for this operation.";
}
function finishRequest(requestId, diagnostic) {
  if (activeRequestId !== requestId) return;
  activeRequestId = null;
  updateDestinationTabs();
  el("recentTargets").disabled = false;
  updateSearchControls();
  updateAttachmentChoices();
  showDiagnostic(diagnostic);
}
browser.runtime.onMessage.addListener(message => {
  if (message?.action === "importProgress" && activeRequestId && message.requestId === activeRequestId && typeof message.label === "string" && message.label.trim()) {
    status(message.label);
  }
});
async function load(checkStatus = false) {
  if (activeRequestId) return;
  await selectionSaves;
  if (activeRequestId) return;
  token = null;
  clearSearchResults();resetRecordTypes();
  reimportDeleted = false;
  reattachDeleted = false;
  targetReady = false;
  reviewedTarget = null;
  el("targetPreview").hidden = true;
  el("targetEmpty").hidden = false;
  el("mode").disabled = true;
  el("checkTarget").disabled = true;
  el("add").disabled = true;
  el("check").disabled = true;
  el("review").hidden = true;
  el("attachmentsSection").hidden = true;
  link(null);
  status("Reading the selected email and checking Odoo…");
  const requestId = startRequest();
  let diagnostic;
  try {
    const result = await browser.runtime.sendMessage({ action: "prepareImport", messageId, requestId, checkStatus, ...(isExisting() ? {mode:"existing"} : {}) });
    diagnostic = result?.diagnostic;
    if (!result?.ok) throw new Error(result?.error || "Could not check the selected email.");
    if (result.selectionMode && result.selectionMode !== el("mode").value) {
      el("mode").value = result.selectionMode;
      finishRequest(requestId, diagnostic);
      await load(checkStatus);
      return;
    }
    token = result.token;
    currentServer = result.server;
    renderActivity(result);
    if (result.targetUrl) {el("targetUrl").value = result.targetUrl;showDestinationMethod("url");}
    el("title").value = result.subject;
    for (const [id, key] of [["from", "from"], ["reply", "replyTo"], ["date", "date"], ["owner", "owner"], ["team", "team"], ["stage", "stage"], ["server", "server"]]) el(id).textContent = result[key];
    el("date").textContent += " UTC";
    el("thread").hidden = !result.hasReferences;
    el("thread").textContent = isExisting() ? "This email is part of a conversation. Review that the selected record is the intended destination." : "This email has earlier thread references. This action creates a new opportunity; it does not attach to an existing conversation.";
    el("files").textContent = "";
    const signature = JSON.stringify(result.attachments);
    const previousChoices = signature === previousAttachments ? attachmentChoices.map(choice => choice.input.checked) : null;
    previousAttachments = signature;
    attachmentChoices = [];
    for (const [index, file] of result.attachments.entries()) {
      const li = document.createElement("li");
      const label = document.createElement("label");
      label.className = "attachment-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = previousChoices ? previousChoices[index] : true;
      input.addEventListener("change", async () => { updateAttachmentChoices();await saveSelection(); });
      label.appendChild(input);
      label.appendChild(document.createTextNode(`${file.name} (${Math.ceil(file.size / 1024)} KiB)${file.inline ? " · Inline image" : ""}`));
      li.appendChild(label);
      attachmentChoices.push({input,index,file});
      el("files").appendChild(li);
    }
    el("excludeInlineAttachments").hidden = !attachmentChoices.some(choice => choice.file.inline);
    restoreSelection(result);
    el("attachmentsSection").hidden = result.attachments.length === 0;
    el("review").hidden = false;
    modeUi();
    if (result.existing && !result.recoverable) {
      status("This email is already in Odoo. Open its record to continue the conversation.");
      link(result.existing.url);
    } else {
      const recovery = pendingWrite || result.recoverable;
      status(isExisting() ? "Choose a destination using URL, Search, or Recent, then check the record." : recovery ? "A previous import needs reconciliation. Continue to verify its record before any new write." : checkStatus ? "Ready to add this enquiry as a new opportunity." : "Review this enquiry. Duplicate status will be checked when you add it.");
      el("add").textContent = isExisting() ? "Attach email" : recovery ? "Continue / reconcile import" : "Push to Odoo";
      el("add").disabled = isExisting();
    }
  } catch (err) { diagnostic = err.diagnostic || diagnostic; status(err.message, true); }
  finally { finishRequest(requestId, diagnostic); el("check").disabled = false; el("mode").disabled = false; el("checkTarget").disabled = !token; }
  if (token && isExisting() && destinationMethod === "search") await loadRecordTypes();
}
el("mode").addEventListener("change", async () => {
  if (activeRequestId) return;
  showDestinationMethod("url");
  modeUi();await load();
});
for (const [index, method] of destinationMethods.entries()) {
  el(`${method}Tab`).addEventListener("click", () => selectDestinationMethod(method));
  el(`${method}Tab`).addEventListener("keydown", event => {
    if (activeRequestId || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? destinationMethods.length - 1 : (index + (event.key === "ArrowRight" ? 1 : destinationMethods.length - 1)) % destinationMethods.length;
    return selectDestinationMethod(destinationMethods[next], true);
  });
}
el("targetUrl").addEventListener("input", () => {
  clearSearchResults();invalidateTarget();
});
for (const [id,event] of [["recordQuery","input"],["recordType","change"]]) el(id).addEventListener(event, () => {
  clearSearchResults();invalidateTarget();
});
el("searchRecords").addEventListener("click", searchRecords);
el("recordQuery").addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  return searchRecords();
});
async function checkTarget() {
  if (activeRequestId || !token || !isExisting()) return;
  await selectionSaves;
  if (activeRequestId || !token || !isExisting()) return;
  const url = el("targetUrl").value.trim();
  invalidateTarget();el("add").textContent = "Attach email";el("checkTarget").disabled = true;el("mode").disabled = true;el("check").disabled = true;
  const requestId = startRequest();let diagnostic;
  try {
    const result = await browser.runtime.sendMessage({action:"checkRecordTarget",token,url,requestId});
    diagnostic = result?.diagnostic;
    if (!result?.ok) throw new Error(result?.error || "Could not read that record.");
    if (url !== el("targetUrl").value.trim()) throw new Error("The URL changed. Check the record again.");
    const target = result.target;
    restoreSelection(result);
    renderActivity(result);
    el("targetPartnerLabel").textContent = target.partnerLabel || "Customer";
    for (const [id,key] of [["targetKind","kind"],["targetName","name"],["targetCustomer","customer"],["targetState","state"]]) el(id).textContent = target[key] || "—";
    reviewedTarget = target;el("targetPreview").hidden = false;el("targetEmpty").hidden = true;targetReady = true;el("add").disabled = false;
    status(`Ready to attach this email to ${target.kind}: ${target.name}.`);
  } catch (err) { el("targetPreview").hidden = true;status(err.message,true); }
  finally {finishRequest(requestId,diagnostic);el("checkTarget").disabled = false;el("mode").disabled = false;el("check").disabled = false;}
}
el("checkTarget").addEventListener("click", checkTarget);
el("recentTargets").addEventListener("change", async () => {
  if (activeRequestId || !isExisting() || el("recentTargets").value === "") return;
  const target = recentTargets[Number(el("recentTargets").value)];
  if (!target) return;
  clearSearchResults();
  el("targetUrl").value = target.url;
  invalidateTarget();
  await checkTarget();
});
el("add").addEventListener("click", async () => {
  if (activeRequestId || !token || (isExisting() && !targetReady)) return;
  await selectionSaves;
  if (activeRequestId || !token || (isExisting() && !targetReady)) return;
  const requestedReimport = reimportDeleted;
  const requestedReattach = reattachDeleted;
  reimportDeleted = false;
  reattachDeleted = false;
  link(null);
  el("add").disabled = true;
  el("check").disabled = true;
  el("title").disabled = true;
  el("mode").disabled = true;el("targetUrl").disabled = true;el("checkTarget").disabled = true;
  const selected = selectedAttachments();
  pendingWrite = true;
  el("removeAttachments").disabled = true;
  updateAttachmentChoices();
  status(isExisting() ? "Attaching the email to the selected record…" : "Importing the opportunity, email and attachments. Keep this window open until a result appears…");
  const requestId = startRequest();
  let diagnostic;
  let receivedOutcome = false;
  try {
    const result = await browser.runtime.sendMessage({ action: "importOpportunity", token, selectedAttachments:selected, checkedAttachments:checkedAttachments(), removeAttachments:el("removeAttachments").checked, title: el("title").value, requestId, ...(requestedReimport ? {reimportDeleted:true} : {}), ...(requestedReattach ? {reattachDeleted:true} : {}), ...(isExisting() ? {targetUrl:el("targetUrl").value.trim()} : {}) });
    receivedOutcome = typeof result?.selectionLocked === "boolean";
    diagnostic = result?.diagnostic;
    if (result) { renderActivity(result);restoreSelection(result); }
    if (!result?.ok) {
      reimportDeleted = result?.canReimportDeleted === true;
      reattachDeleted = isExisting() && result?.canReattachDeleted === true;
      if (reattachDeleted) {
        if (result.url) link(result.url);
        status(result.error);
        el("add").textContent = "Attach again to this record";
        return;
      }
      if (reimportDeleted) {
        link(null);
        status(result.error);
        el("add").textContent = "Re-import as new opportunity";
        return;
      }
      if (result?.url) link(result.url);
      throw new Error(result?.error || "The import outcome is unknown. Recheck status before retrying.");
    }
    if (isExisting()) {
      if (!["attached","existing"].includes(result.status) || !result.target || !result.url || result.target.model !== reviewedTarget?.model || result.target.id !== reviewedTarget?.id || (reviewedTarget.url && result.url !== reviewedTarget.url)) throw new Error("The selected destination could not be verified. No successful attachment was confirmed.");
      const destination = `${result.target.kind}: ${result.target.name}`;
      status(result.status === "existing" ? `This email is already on the selected record, ${destination}.` : `Email attached and verified on the selected record, ${destination}.`);
    } else status(result.status === "existing" ? "This email is already in Odoo." : "Opportunity and incoming email verified in Odoo. Open it to reply.");
    link(result.url);
    if (result.reviewWarning) status(`${el("status").textContent}\n${result.reviewWarning}`);
    pendingWrite = false;
    selectionLocked = false;
    el("removeAttachments").disabled = false;
    updateAttachmentChoices();
  } catch (err) {
    if (!receivedOutcome) {
      selectionLocked = true;
      selectionNotice = "The import outcome is unknown. Your attachment choices are locked until you recheck its status.";
    }
    diagnostic = err.diagnostic || diagnostic;
    status(err.message + (isExisting() ? "\nUse Check, then Attach email to reconcile this import." : "\nUse Recheck status to reconcile this import."), true);
  }
  finally { finishRequest(requestId, diagnostic); el("check").disabled = false; el("title").disabled = false;el("mode").disabled = false;el("targetUrl").disabled = false;el("checkTarget").disabled = false; if(reimportDeleted || reattachDeleted) el("add").disabled = false; }
});
el("check").addEventListener("click", () => load(true));
el("settings").addEventListener("click", () => browser.runtime.sendMessage({ action: "openSettings" }));
el("close").addEventListener("click", () => window.close());
el("reviewTab").addEventListener("click", () => selectView(false));
el("debugTab").addEventListener("click", () => selectView(true));
for (const id of ["reviewTab","debugTab"]) el(id).addEventListener("keydown", event => {
  if (!debuggingEnabled || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
  event.preventDefault();
  const debugging = event.key === "End" || (event.key !== "Home" && id === "reviewTab");
  selectView(debugging);
  el(debugging ? "debugTab" : "reviewTab").focus?.();
});
if (params.get("mode") === "existing") el("mode").value = "existing";
showDestinationMethod("url");
el("emailDetails").open = true;
modeUi();
try { el("removeAttachments").checked = (await browser.storage.local.get("removeAttachments")).removeAttachments === true; }
catch { /* Keep the default when storage is unavailable. */ }
await configureDebugging();
await load(params.get("check") === "1");
