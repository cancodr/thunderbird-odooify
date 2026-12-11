// Elkor fork: CRM connection and opportunity settings, changed 2026-12-04.
// Based on Odoo Email Connector by Joerg Steffens; GPL-2.0 (see LICENSE).

const ui = Object.fromEntries([
  "settings", "url", "db", "apikey", "test", "testStatus", "save", "status",
  "assignedUser", "crmTeamId", "crmStageId", "destinationNote",
  "enableDebugging", "debuggingStatus", "saveHint",
].map((id) => [id, document.getElementById(id)]));

let ready = false;
let busy = false;
let validation = null;
let teams = [];
let stages = [];
let generation = 0;
let restored = {};
let restoredKey = null;
let savingDebugging = false;
let savedDebugging = false;

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function connectionConfig() {
  const value = ui.url.value.trim();
  if (!value || !ui.apikey.value.trim()) throw new Error("Odoo address and API key are required.");
  let parsed;
  try { parsed = new URL(value); }
  catch { throw new Error("Enter a complete Odoo address, such as https://your-database.odoo.com."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) {
    throw new Error("Use an HTTPS Odoo address. HTTP is allowed only for a local development server.");
  }
  if (parsed.username || parsed.password || !["", "/", "/odoo", "/odoo/"].includes(parsed.pathname)) {
    throw new Error("Use the Odoo site's base address, without credentials or a record path.");
  }
  return { url: parsed.origin, db: ui.db.value.trim() || null, apikey: ui.apikey.value.trim() };
}

function key(config) {
  // In-memory comparison only. This value is never logged or persisted.
  return JSON.stringify([config.url, config.db, config.apikey]);
}

function currentKey() {
  try { return key(connectionConfig()); } catch { return null; }
}

function selectionValid() {
  const teamId = positiveId(ui.crmTeamId.value);
  const stageId = positiveId(ui.crmStageId.value);
  return teams.some((team) => team.id === teamId) &&
    availableStages(teamId).some((stage) => stage.id === stageId);
}

function refreshControls() {
  for (const name of ["url", "db", "apikey", "test"]) ui[name].disabled = !ready || busy;
  const validated = validation && validation.key === currentKey();
  ui.crmTeamId.disabled = busy || !validated || !teams.length;
  ui.crmStageId.disabled = busy || !validated || !availableStages(positiveId(ui.crmTeamId.value)).length;
  ui.save.disabled = busy || !validated || !selectionValid();
  ui.saveHint.textContent = !ready ? "Loading settings..."
    : busy ? "Please wait for the current request to finish."
    : !validated ? "Click Test connection above to enable saving. Debugging changes save immediately."
    : !selectionValid() ? "Choose an available sales team and initial stage to enable saving."
    : "Connection checked. You can save your settings.";
  ui.enableDebugging.disabled = !ready || savingDebugging;
}

function showMessage(element, text, failed = false) {
  element.textContent = text;
  element.className = failed ? "error" : "success";
}

function fillSelect(element, rows, wanted, emptyLabel) {
  element.textContent = "";
  if (!rows.length) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = emptyLabel;
    element.appendChild(placeholder);
    element.value = "";
    return;
  }
  for (const row of rows) {
    const option = document.createElement("option");
    option.value = String(row.id);
    option.textContent = row.name;
    element.appendChild(option);
  }
  element.value = String(rows.some((row) => row.id === positiveId(wanted)) ? positiveId(wanted) : rows[0].id);
}

function availableStages(teamId) {
  if (!teamId) return [];
  return stages.filter((stage) => stage.team_ids.length === 0 || stage.team_ids.includes(teamId));
}

function fillStages(wanted = null) {
  const available = availableStages(positiveId(ui.crmTeamId.value));
  const initial = positiveId(wanted) || available.find((stage) => stage.name.toLowerCase() === "new")?.id;
  fillSelect(ui.crmStageId, available, initial, "No available stage for this team");
  ui.destinationNote.textContent = available.length
    ? "Review the sales team and initial stage before saving. Each import will be assigned to the connected Odoo user."
    : "No CRM stage is available for this team. Choose another team or review its stages in Odoo, then test again.";
  refreshControls();
}

function invalidate() {
  generation += 1;
  validation = null;
  teams = [];
  stages = [];
  ui.testStatus.textContent = "";
  ui.status.textContent = "";
  ui.assignedUser.textContent = "Test the connection to identify your Odoo account.";
  fillSelect(ui.crmTeamId, [], null, "Test the connection first");
  fillSelect(ui.crmStageId, [], null, "Test the connection first");
  refreshControls();
}

for (const name of ["url", "db", "apikey"]) ui[name].addEventListener("input", invalidate);
ui.crmTeamId.addEventListener("change", () => { ui.status.textContent = ""; fillStages(); });
ui.crmStageId.addEventListener("change", () => { ui.status.textContent = ""; refreshControls(); });
ui.enableDebugging.addEventListener("change", async () => {
  if (!ready || savingDebugging) return;
  savingDebugging = true;
  refreshControls();
  try {
    const enabled = ui.enableDebugging.checked === true;
    await browser.storage.local.set({enableDebugging:enabled});
    savedDebugging = enabled;
    showMessage(ui.debuggingStatus, enabled ? "Debugging enabled for new push windows." : "Debugging disabled for new push windows.");
  } catch (error) {
    ui.enableDebugging.checked = savedDebugging;
    showMessage(ui.debuggingStatus, "Could not save debugging preference: " + (error?.message || "unknown error"), true);
  } finally { savingDebugging = false; refreshControls(); }
});

ui.test.addEventListener("click", async () => {
  if (!ready || busy) return;
  const previousTeam = ui.crmTeamId.value;
  const previousStage = ui.crmStageId.value;
  const previousKey = validation?.key;
  invalidate();
  const requestGeneration = generation;
  busy = true;
  refreshControls();
  showMessage(ui.testStatus, "Connecting to Odoo...");
  try {
    const config = connectionConfig();
    const testedKey = key(config);
    ui.url.value = config.url;
    // Request only this origin, directly from the user's button click.
    const granted = await browser.permissions.request({ origins: [config.url + "/*"] });
    if (!granted) throw new Error("Allow access to this Odoo site to test the connection.");
    const result = await browser.runtime.sendMessage({ action: "testConnection", config });
    if (!result?.ok) throw new Error(result?.error || "Odoo did not return a connection result.");
    if (!positiveId(result.uid) || typeof result.userName !== "string" || !result.userName.trim() ||
        !Array.isArray(result.teams) || !Array.isArray(result.stages)) {
      throw new Error("Odoo returned incomplete account or CRM information.");
    }
    if (requestGeneration !== generation || currentKey() !== testedKey) {
      throw new Error("The connection settings changed. Test the connection again.");
    }
    teams = result.teams.filter((row) => positiveId(row.id) && typeof row.name === "string")
      .map((row) => ({ ...row, id: positiveId(row.id) }));
    stages = result.stages.filter((row) => positiveId(row.id) && typeof row.name === "string" && Array.isArray(row.team_ids))
      .map((row) => ({ ...row, id: positiveId(row.id), team_ids: row.team_ids.map(positiveId).filter(Boolean) }));
    if (!teams.length) throw new Error("No CRM sales teams are available to this account.");
    validation = { key: testedKey, uid: positiveId(result.uid), userName: result.userName };
    const sameConnection = testedKey === restoredKey;
    const wantedTeam = previousKey === testedKey ? previousTeam : sameConnection ? restored.crmTeamId : teams.find((team) => team.recommended)?.id;
    const wantedStage = previousKey === testedKey ? previousStage : sameConnection ? restored.crmStageId : null;
    fillSelect(ui.crmTeamId, teams, wantedTeam, "No CRM sales teams available");
    fillStages(wantedStage);
    ui.assignedUser.textContent = "Assigned to: " + result.userName;
    showMessage(ui.testStatus, "Connected as " + result.userName + ".");
  } catch (error) {
    validation = null;
    showMessage(ui.testStatus, error?.message || "The connection could not be tested.", true);
  } finally {
    busy = false;
    refreshControls();
  }
});

ui.settings.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!ready || busy) return;
  try {
    const config = connectionConfig();
    if (!validation || validation.key !== key(config)) throw new Error("Test the current connection before saving.");
    if (!selectionValid()) throw new Error("Select an available sales team and initial stage.");
    busy = true;
    refreshControls();
    showMessage(ui.status, "Saving settings...");
    const savedConfig = { ...config, crmTeamId: positiveId(ui.crmTeamId.value), crmStageId: positiveId(ui.crmStageId.value) };
    const result = await browser.runtime.sendMessage({ action: "saveConfig", config: savedConfig });
    if (!result?.ok) throw new Error(result?.error || "Settings could not be saved.");
    restored = savedConfig;
    restoredKey = key(savedConfig);
    showMessage(ui.status, "Settings saved. You can now add a selected email to CRM.");
  } catch (error) {
    showMessage(ui.status, error?.message || "Settings could not be saved.", true);
  } finally {
    busy = false;
    refreshControls();
  }
});

(async () => {
  try {
    restored = await browser.storage.local.get([
      "url", "db", "apikey", "crmTeamId", "crmStageId", "connectionUid", "connectionUserName", "enableDebugging",
    ]);
    ui.url.value = restored.url || "";
    ui.db.value = restored.db || "";
    ui.apikey.value = restored.apikey || "";
    savedDebugging = restored.enableDebugging === true;
    ui.enableDebugging.checked = savedDebugging;
    restoredKey = currentKey();
    if (restored.connectionUserName) {
      ui.assignedUser.textContent = "Saved account: " + restored.connectionUserName + ". Test the connection to confirm.";
    }
  } catch (error) {
    showMessage(ui.status, "Could not load saved settings: " + (error?.message || "unknown error"), true);
  } finally {
    ready = true;
    refreshControls();
  }
})();
