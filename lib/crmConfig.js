// Elkor Odoo Mail Link, added 2026-12-04. GPL-2.0; see LICENSE.
// Modified 2026-12-07: parallel independent reads and focused import validation.
import { getConnectionInfo, odooCall, testOdooConnection } from "./odooClient.js";

async function settleReads(reads) {
  const results = await Promise.allSettled(reads);
  const failures = results.filter(result => result.status === "rejected");
  if (failures.length) throw failures[0].reason;
  return results.map(result => result.value);
}

export function validateConfig(config, requireDestination = true) {
  const cfg = { ...config };
  const url = new URL(cfg.url);
  if (url.username || url.password || !["", "/", "/odoo", "/odoo/"].includes(url.pathname)) {
    throw new Error("Use the Odoo server address, without a record path or embedded credentials.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Use an HTTPS Odoo address.");
  }
  cfg.url = url.origin;
  cfg.db = String(cfg.db || "").trim();
  if (!cfg.apikey || typeof cfg.apikey !== "string") throw new Error("Enter an API key in the add-on settings.");
  if (requireDestination && (!Number.isSafeInteger(cfg.crmTeamId) || cfg.crmTeamId <= 0 || !Number.isSafeInteger(cfg.crmStageId) || cfg.crmStageId <= 0)) {
    throw new Error("Choose a sales team and its New stage in the add-on settings.");
  }
  return cfg;
}

export async function connectionDetails(cfg) {
  const [{ uid, userInfo }, teams, stages] = await settleReads([
    getConnectionInfo(cfg),
    odooCall(cfg, "crm.team/search_read", {
      domain: [["use_opportunities", "=", true]], fields: ["id", "name"], order: "name, id", limit: 501,
    }),
    odooCall(cfg, "crm.stage/search_read", {
      domain: [], fields: ["id", "name", "team_ids"], order: "sequence, id", limit: 501,
    }),
  ]);
  if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error("Odoo did not identify the connected user.");
  if (!Array.isArray(teams) || !Array.isArray(stages)) throw new Error("Odoo returned an invalid CRM configuration.");
  if (teams.length > 500 || stages.length > 500) throw new Error("Too many CRM teams or stages to load. Contact support to narrow the selection.");
  if (!teams.length || !stages.length) throw new Error("No accessible opportunity sales team or stage was found.");
  return { uid, userName: userInfo?.name || userInfo?.login || `Odoo user ${uid}`, teams, stages };
}

// Revalidate the saved account and selected destination without loading every
// team/stage or rereading a display name on each review and commit.
export async function currentDestination(config) {
  const cfg = validateConfig(config);
  if (!Number.isSafeInteger(cfg.connectionUid) || cfg.connectionUid <= 0) {
    throw new Error("Test and save the connection settings to identify your Odoo account.");
  }
  const [context, teams, stages] = await settleReads([
    testOdooConnection(cfg),
    odooCall(cfg, "crm.team/read", {
      ids: [cfg.crmTeamId], fields: ["id", "name", "use_opportunities", "active"],
    }),
    odooCall(cfg, "crm.stage/read", {
      ids: [cfg.crmStageId], fields: ["id", "name", "team_ids"],
    }),
  ]);
  if (context.uid !== cfg.connectionUid) {
    throw new Error("The connected Odoo user changed. Test and save the settings again.");
  }
  if (
    !Array.isArray(teams) || teams.length !== 1 || !teams[0] ||
    teams[0].id !== cfg.crmTeamId || typeof teams[0].name !== "string" ||
    teams[0].use_opportunities !== true || teams[0].active !== true
  ) {
    throw new Error("The selected CRM team is no longer available for opportunities. Test and save the settings again.");
  }
  if (
    !Array.isArray(stages) || stages.length !== 1 || !stages[0] ||
    stages[0].id !== cfg.crmStageId || typeof stages[0].name !== "string" ||
    !Array.isArray(stages[0].team_ids) ||
    stages[0].team_ids.some(id => !Number.isSafeInteger(id) || id <= 0)
  ) {
    throw new Error("The selected CRM stage is no longer available. Test and save the settings again.");
  }
  const userName = typeof cfg.connectionUserName === "string" && cfg.connectionUserName.trim()
    ? cfg.connectionUserName
    : `Odoo user ${context.uid}`;
  return destinationFromDetails(cfg, { uid: context.uid, userName, teams, stages });
}

export function destinationFromDetails(cfg, details) {
  const team = details.teams.find(t => t.id === cfg.crmTeamId);
  const stage = details.stages.find(s => s.id === cfg.crmStageId);
  if (!team || !stage || !Array.isArray(stage.team_ids) || (stage.team_ids.length && !stage.team_ids.includes(team.id))) {
    throw new Error("The selected CRM team or stage is no longer available. Test and save the settings again.");
  }
  return { team, stage, uid: details.uid, userName: details.userName };
}

export function accountScope(cfg, uid) {
  return JSON.stringify([new URL(cfg.url).origin, cfg.db || "", uid]);
}
