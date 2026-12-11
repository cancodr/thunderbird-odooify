// Local Thunderbird markers for confirmed Odoo imports. GPL-2.0.
import { unifyMessageId } from "./odooClient.js";
import { accountScope } from "./crmConfig.js";

export const PUSHED_TAG = "odooify-pushed";
const normalizedId = value => {
  if (typeof value !== "string") return null;
  const id = unifyMessageId(value);
  return id && !/[\s<>]/.test(id) ? id : null;
};
const validId = value => Number.isSafeInteger(value) && value > 0;
const validTabId = value => Number.isSafeInteger(value) && value >= 0;
const neutral = { label: "Odooify", title: "No saved Odoo link for this email", badge: "", popup: "messageLinks.html", enabled: false };

export function createMessageIndicators({ browser, links, readConfig }) {
  const versions = new Map(), paints = new Map(), marks = new Map();
  let tagWork = null, started = false;
  const supported = () => browser.messageDisplayAction && browser.messageDisplay?.getDisplayedMessage;
  const report = () => console.warn("Odooify could not update a local message indicator.");
  const guard = promise => Promise.resolve(promise).catch(report);
  function scope(cfg) {
    if (!validId(cfg?.connectionUid)) throw new Error("No saved Odoo account.");
    return accountScope(cfg, cfg.connectionUid);
  }
  function paint(tabId, token, state) {
    const previous = paints.get(tabId) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const action = browser.messageDisplayAction;
      const current = () => versions.get(tabId) === token;
      if (!current()) return;
      // Disable while changing the target, so an old label is never actionable.
      await action.disable(tabId);
      for (const [method, property, value] of [
        ["setLabel", "label", state.label], ["setTitle", "title", state.title],
        ["setBadgeText", "text", state.badge], ["setPopup", "popup", state.popup],
      ]) {
        if (!current()) return;
        await action[method]({ tabId, [property]: value });
      }
      if (current() && state.enabled) await action.enable(tabId);
    });
    paints.set(tabId, next);
    next.finally(() => { if (paints.get(tabId) === next) paints.delete(tabId); }).catch(() => {});
    return next;
  }
  async function ensureTag() {
    if (!tagWork) {
      tagWork = (async () => {
        if ((await browser.messages.tags.list()).some(tag => tag.key === PUSHED_TAG)) return;
        try { await browser.messages.tags.create(PUSHED_TAG, "Pushed to Odoo", "#71639E"); }
        catch (error) {
          // Another extension instance may have created the same tag meanwhile.
          if (!(await browser.messages.tags.list()).some(tag => tag.key === PUSHED_TAG)) throw error;
        }
      })();
      tagWork.finally(() => { tagWork = null; }).catch(() => {});
    }
    return tagWork;
  }
  function markMessage(messageId, expectedHeaderMessageId) {
    const expected = normalizedId(expectedHeaderMessageId);
    if (!validId(messageId) || !expected || !browser.messages?.get || !browser.messages?.update || !browser.messages?.tags?.list || !browser.messages?.tags?.create) return Promise.resolve(false);
    const previous = marks.get(messageId) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      let header = await browser.messages.get(messageId);
      if (header.external || normalizedId(header.headerMessageId) !== expected) return false;
      if (header.tags?.includes(PUSHED_TAG)) return true;
      await ensureTag();
      // Re-read after tag creation to retain the latest tags and reject reused IDs.
      header = await browser.messages.get(messageId);
      if (header.external || normalizedId(header.headerMessageId) !== expected) return false;
      if (header.tags?.includes(PUSHED_TAG)) return true;
      await browser.messages.update(messageId, { tags: [...(header.tags || []), PUSHED_TAG] });
      return true;
    });
    marks.set(messageId, next);
    next.finally(() => { if (marks.get(messageId) === next) marks.delete(messageId); }).catch(() => {});
    return next;
  }
  async function refreshTab(tabId) {
    if (!supported() || !validTabId(tabId)) return;
    const token = {};
    versions.set(tabId, token);
    await paint(tabId, token, neutral);
    const header = await browser.messageDisplay.getDisplayedMessage(tabId);
    const mid = normalizedId(header?.headerMessageId);
    if (!header || !mid || versions.get(tabId) !== token) return;
    const cfg = await readConfig(), initialScope = scope(cfg);
    const saved = await links.list(cfg, cfg.connectionUid, mid);
    if (!saved.length || versions.get(tabId) !== token) return;
    const [current, currentCfg] = await Promise.all([
      browser.messageDisplay.getDisplayedMessage(tabId), readConfig(),
    ]);
    if (versions.get(tabId) !== token) return;
    if (current?.id !== header.id || normalizedId(current?.headerMessageId) !== mid || scope(currentCfg) !== initialScope) {
      return refreshTab(tabId);
    }
    const count = saved.length;
    await paint(tabId, token, {
      label: count === 1 ? "Open in Odoo" : `Open in Odoo (${count})`,
      title: count === 1 ? `Open ${saved[0].kind}: ${saved[0].name} in Odoo` : `Choose from ${count} linked Odoo records`,
      badge: count === 1 ? "✓" : String(count),
      popup: count === 1 ? "" : "messageLinks.html", enabled: true,
    });
    // Historical success markers are restored lazily, only for the viewed email.
    // A mailbox/tag failure must not remove the usable record link.
    if (versions.get(tabId) === token) await markMessage(header.id, mid).catch(report);
    return saved;
  }
  async function refreshAll() {
    if (!supported() || !browser.tabs?.query) return;
    const tabs = await browser.tabs.query({});
    const results = await Promise.allSettled(tabs.map(tab => refreshTab(tab.id)));
    const rejected = results.find(result => result.status === "rejected");
    if (rejected) throw rejected.reason;
  }
  async function start() {
    if (started || !supported()) return;
    started = true;
    browser.messageDisplay.onMessagesDisplayed?.addListener(tab => guard(refreshTab(tab.id)));
    browser.storage?.onChanged?.addListener((changes, area) => {
      if (area === "local" && ["url", "db", "apikey", "connectionUid", "elkorImportJournal", "odooifyMessageLinks"].some(key => key in changes)) return guard(refreshAll());
    });
    browser.tabs?.onRemoved?.addListener(tabId => { versions.delete(tabId); paints.delete(tabId); });
    // Unconfigured first installs and non-mail tabs must not stop background startup.
    await refreshAll().catch(report);
  }
  return { refreshTab, refreshAll, markMessage, start };
}
