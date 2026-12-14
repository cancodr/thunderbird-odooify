// Odoo connection addresses and explicitly trusted record-link aliases. GPL-2.0.
export function normalizeOdooAddress(value, label = "Odoo address") {
  let url;
  try {
    if (typeof value !== "string" || !value.trim()) throw new Error();
    url = new URL(value.trim());
  } catch {
    throw new Error(`Enter a complete ${label}, such as https://your-database.odoo.com.`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error(`Use an HTTPS ${label}. HTTP is allowed only for a local development server.`);
  }
  if (url.username || url.password || url.search || url.hash || !["", "/", "/odoo", "/odoo/"].includes(url.pathname)) {
    throw new Error(`Use the ${label}'s base address, without credentials, a record path, query, or fragment.`);
  }
  return url.origin;
}

export function normalizeOdooAlias(value) {
  if (value == null || (typeof value === "string" && !value.trim())) return "";
  if (typeof value !== "string") throw new Error("Enter Odoo address aliases separated by commas.");
  const origins = value.split(",").map(alias => alias.trim()).filter(Boolean)
    .map(alias => normalizeOdooAddress(alias, "Odoo address alias"));
  return [...new Set(origins)].join(", ");
}
