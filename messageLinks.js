// Saved successful Odoo destinations for the displayed email. GPL-2.0.
const records = document.getElementById("records");
const status = document.getElementById("status");
const buttons = [];
let opening = false;

function showStatus(message, error = false) {
  status.textContent = message;
  status.className = error ? "error" : "";
}

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function sourceTab() {
  const requested = new URLSearchParams(location.search).get("tab");
  if (requested !== null) {
    const id = /^\d+$/.test(requested) ? Number(requested) : NaN;
    if (!Number.isSafeInteger(id) || id < 0) throw new Error("The source email is no longer available. Reopen Open in Odoo from the email.");
    return id;
  }
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const id = tabs[0]?.id;
  if (!Number.isSafeInteger(id) || id < 0) throw new Error("Select an email, then reopen Open in Odoo.");
  return id;
}

async function openRecord(tabId, messageId, link) {
  if (opening) return;
  opening = true;
  for (const button of buttons) button.disabled = true;
  showStatus("Opening in Odoo…");
  try {
    const result = await browser.runtime.sendMessage({ action: "openMessageLink", tabId, messageId, model: link.model, id: link.id });
    if (!result?.ok) throw new Error(result?.error || "The Odoo record could not be opened. Try again.");
    window.close();
  } catch (error) {
    showStatus(error?.message || "The Odoo record could not be opened. Try again.", true);
  } finally {
    opening = false;
    for (const button of buttons) button.disabled = false;
  }
}

async function load() {
  try {
    const tabId = await sourceTab();
    const result = await browser.runtime.sendMessage({ action: "getMessageLinks", tabId });
    if (!result?.ok) throw new Error(result?.error || "Saved Odoo links could not be loaded. Reopen Open in Odoo to try again.");
    if (!Array.isArray(result.links)) throw new Error("Saved Odoo links could not be loaded. Reopen Open in Odoo to try again.");
    if (!result.links.length) {
      showStatus("No saved Odoo link for this email.");
      return;
    }
    if (!positiveId(result.messageId)) throw new Error("Select an email, then reopen Open in Odoo.");
    for (const link of result.links) {
      const item = document.createElement("li");
      item.className = "record";
      const details = document.createElement("div");
      details.className = "record-details";
      const kind = document.createElement("p");
      kind.className = "kind";
      kind.textContent = link.kind || link.model;
      const name = document.createElement("p");
      name.className = "name";
      name.textContent = link.name || `#${link.id}`;
      details.appendChild(kind);
      details.appendChild(name);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Open";
      button.ariaLabel = `Open ${kind.textContent}: ${name.textContent} in Odoo`;
      button.addEventListener("click", () => openRecord(tabId, result.messageId, link));
      buttons.push(button);
      item.appendChild(details);
      item.appendChild(button);
      records.appendChild(item);
    }
    showStatus("");
  } catch (error) {
    showStatus(error?.message || "Saved Odoo links could not be loaded. Reopen Open in Odoo to try again.", true);
  }
}

await load();
