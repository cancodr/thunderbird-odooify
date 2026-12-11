// Elkor fork: modified 2026-12-04 for bounded lookups, response validation,
// and diagnostics that do not disclose message content or credentials.
// Modified 2026-12-07: safe per-request timing and outcome diagnostics.
export function unifyMessageId(mid) {
  if (!mid) return mid;
  return mid.trim().replace(/^<|>$/g, "");
}

export function buildHeaders(cfg) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: "bearer " + cfg.apikey,
  };
  if (cfg.db) headers["X-Odoo-Database"] = cfg.db;
  return headers;
}

export function truncateForLog(obj, maxLen = 80) {
  return JSON.stringify(obj, function (key, value) {
    if (
      /^(?:authorization|api_?key|password|token|secret|message|body|rawMail|rawEmail|content|datas|attachments)$/i.test(key)
    ) {
      return "[redacted]";
    }
    return typeof value === "string" && value.length > maxLen
      ? value.slice(0, maxLen) + "…"
      : value;
  });
}

export async function odooCall(cfg, route, params, { timeoutMs = 30000 } = {}) {
  if (cfg.requestScheduler) {
    const retrySafe = /\/(?:read|search_read|search_count|context_get|fields_get)$/.test(route);
    return cfg.requestScheduler.run(() => odooCall({ ...cfg, requestScheduler: null }, route, params, { timeoutMs }), { retrySafe });
  }
  if (cfg.url == null) throw new Error("url not set");
  if (cfg.apikey == null) throw new Error("API key not set");
  const url = normalizeUrl(cfg.url, "json/2", route);
  // Parameters can contain entire emails, attachment bytes, and credentials.
  // Log only the operation, even when a value would fit a truncated snippet.
  console.debug("odooCall: " + route);
  const body = JSON.stringify(params);
  const controller = new AbortController();
  const startedAt = performance.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let ok = false;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: buildHeaders(cfg),
      body: body,
      signal: controller.signal,
    });
    const text = await response.text();
    const result = parseResponse(response, text);
    ok = true;
    return result;
  } finally {
    clearTimeout(timer);
    const timing = {
      route,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ok,
    };
    // Diagnostics must never change a successful write into an uncertain one.
    // Deliberately omit server URLs, request values, and error messages.
    try {
      console.debug(`odooCall completed: ${timing.route} ${timing.durationMs} ms ${timing.ok ? "ok" : "failed"}`);
    } catch { /* A diagnostic logger cannot affect the operation's outcome. */ }
    try {
      if (typeof cfg.onRequestTiming === "function") {
        Promise.resolve(cfg.onRequestTiming({ ...timing })).catch(() => {});
      }
    } catch { /* Synchronous and asynchronous observer failures are isolated. */ }
  }
}

function parseResponse(response, text) {
  if (response.status === 429) {
    const error = responseError(response, "Odoo is limiting API requests (HTTP 429). Wait before rechecking status.", "rate_limited");
    const retry = response.headers?.get?.("Retry-After");
    if (retry) {
      const seconds = Number(retry);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry) - Date.now();
      if (Number.isFinite(delay)) error.retryAfterMs = Math.max(0, delay);
    }
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw responseError(
      response,
      response.ok
        ? "Odoo returned an invalid JSON response."
        : `Odoo request failed (HTTP ${response.status}).`,
      "invalid_response",
    );
  }
  if (!response.ok || data?.error) {
    const msg =
      data?.error?.data?.message || data?.error?.message || data?.message;
    throw responseError(
      response,
      typeof msg === "string" && msg
        ? msg
        : `Odoo request failed (HTTP ${response.status}).`,
      "odoo_error",
    );
  }
  if (data === null) {
    throw responseError(
      response,
      "Odoo returned an unexpected null response.",
      "invalid_response",
    );
  }

  return data;
}

function responseError(response, message, code) {
  const error = new Error(message);
  error.status = response.status;
  error.code = code;
  return error;
}

function validateUserContext(context) {
  if (
    !context ||
    typeof context !== "object" ||
    Array.isArray(context) ||
    !Number.isSafeInteger(context.uid) ||
    context.uid <= 0
  ) {
    throw new Error("Odoo did not return a valid authenticated user.");
  }
  return context;
}

export async function testOdooConnection(cfg) {
  const context = await odooCall(cfg, "res.users/context_get", {});
  return validateUserContext(context);
}

export async function getConnectionInfo(cfg) {
  // context_get returns { uid, lang, tz, ... }
  const context = validateUserContext(
    await odooCall(cfg, "res.users/context_get", {}),
  );
  const uid = context.uid;

  // get the user's login and display name
  let userInfo = null;
  try {
    const users = await odooCall(cfg, "res.users/read", {
      ids: [uid],
      fields: ["login", "name"],
    });
    userInfo = users?.[0] ?? null;
  } catch (err) {
    console.debug("getConnectionInfo: could not read optional user details");
  }

  return { uid, userInfo, context };
}

export function normalizeUrl(base, ...parts) {
  let url = base.replace(/\/+$/, "");
  for (const part of parts) {
    url += "/" + String(part).replace(/^\/+|\/+$/g, "");
  }
  return url;
}

function toOdooDate(d) {
  return d instanceof Date ? d.toISOString().replace("Z", "") : d;
}

let _discussionSubtypeId = null;

async function getDiscussionSubtypeId(cfg) {
  if (_discussionSubtypeId !== null) return _discussionSubtypeId;
  try {
    const subtypes = await odooCall(cfg, "mail.message.subtype/search_read", {
      domain: [["name", "=", "Discussions"]],
      fields: ["id"],
      limit: 1,
    });
    if (subtypes?.[0]?.id) {
      _discussionSubtypeId = subtypes[0].id;
      return _discussionSubtypeId;
    }
  } catch {
    // Lookup failed, retry on next call
  }
  return 1;
}

export function buildMailDomain(since, discussionSubtypeId) {
  const domain = [
    "&",
    "&",
    ["message_id", "!=", false],
    ["is_internal", "=", false],
    "|",
    ["message_type", "!=", "notification"],
    "&",
    ["message_type", "=", "notification"],
    ["subtype_id", "=", discussionSubtypeId],
  ];
  if (since) domain.push(["date", ">=", toOdooDate(since)]);
  return domain;
}

export async function countMailMessages(cfg, since) {
  const discussionSubtypeId = await getDiscussionSubtypeId(cfg);
  return await odooCall(cfg, "mail.message/search_count", {
    domain: buildMailDomain(since, discussionSubtypeId),
  });
}

export async function searchMailMessages(cfg, since, limit = 10000) {
  const discussionSubtypeId = await getDiscussionSubtypeId(cfg);
  const params = {
    domain: buildMailDomain(since, discussionSubtypeId),
    fields: ["message_id", "date", "model", "res_id"],
  };
  if (limit) params.limit = limit;
  const results = await odooCall(cfg, "mail.message/search_read", params);
  return results || [];
}

export async function findMails(cfg, messageIds, target = null) {
  if (target && (typeof target.model !== "string" || !/^[a-zA-Z0-9_.]+$/.test(target.model) || !Number.isSafeInteger(target.id) || target.id <= 0)) {
    throw new Error("A valid Odoo record is required for the email lookup.");
  }
  if (messageIds == null) return {};
  if (!Array.isArray(messageIds)) {
    throw new TypeError("Message identifiers must be an array.");
  }
  const cleanIds = [
    ...new Set(
      messageIds.map((id) => {
        if (typeof id !== "string" || !unifyMessageId(id)) {
          throw new TypeError("A nonempty Message-ID is required.");
        }
        return unifyMessageId(id);
      }),
    ),
  ];
  const byId = {};
  // Odoo 19.3's bounded permission-check path needs a positive limit.
  // Query one unique ID at a time: a single limit on a multi-ID query would
  // silently lose other requested matches. Errors abort the whole lookup.
  for (const cleanId of cleanIds) {
    const results = await odooCall(cfg, "mail.message/search_read", {
      domain: [["message_id", "in", ["<" + cleanId + ">"]], ...(target ? [["model", "=", target.model], ["res_id", "=", target.id]] : [])],
      fields: ["message_id", "model", "res_id"],
      order: "id desc",
      limit: 1,
    });
    if (!Array.isArray(results) || results.length > 1) {
      throw new Error("Odoo returned an invalid message lookup response.");
    }
    if (results.length) {
      const r = results[0];
      if (
        !r ||
        typeof r.message_id !== "string" ||
        unifyMessageId(r.message_id) !== cleanId ||
        !Number.isSafeInteger(r.id) ||
        r.id <= 0 ||
        !(r.model === false || typeof r.model === "string") ||
        (target && (r.model !== target.model || r.res_id !== target.id)) ||
        !(
          r.res_id === false ||
          (Number.isSafeInteger(r.res_id) && r.res_id >= 0)
        )
      ) {
        throw new Error("Odoo returned an invalid message lookup row.");
      }
      // defineProperty also handles identifiers such as '__proto__' safely.
      Object.defineProperty(byId, cleanId, {
        enumerable: true,
        value: {
          status: "found",
          model: r.model || false,
          resId: r.res_id || false,
          odooMessageId: r.id,
        },
      });
    }
  }
  return byId;
}

export async function findMail(cfg, messageId, target = null) {
  const results = await findMails(cfg, [messageId], target);
  const clean = unifyMessageId(messageId);
  return (
    (Object.hasOwn(results, clean) ? results[clean] : null) || {
      status: "not_found",
      model: false,
      resId: false,
      odooMessageId: null,
    }
  );
}

// Existing-record imports are idempotent per destination. The same received
// email may deliberately appear in more than one record's conversation.
export async function findMailOnRecord(cfg, messageId, target) {
  if (!target) throw new Error("A valid Odoo record is required for the email lookup.");
  return findMail(cfg, messageId, target);
}

/**
 * Whether an Odoo model exists, i.e. its app is installed (e.g.
 * "helpdesk.team" for Helpdesk). ir.model is readable by internal users.
 */
export async function isModelInstalled(cfg, model) {
  const count = await odooCall(cfg, "ir.model/search_count", {
    domain: [["model", "=", model]],
  });
  return count > 0;
}

export async function listHelpdeskTeams(cfg) {
  const results = await odooCall(cfg, "helpdesk.team/search_read", {
    domain: [],
    fields: ["id", "name"],
    order: "name",
  });
  return results || [];
}
