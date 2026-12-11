// Elkor Odoo Mail Link, added 2026-12-04. GPL-2.0; see LICENSE.
// Thunderbird performs MIME decoding; import the body and real attachments.
// Modified 2026-12-07: reuse headers and omit the automatic original-email.eml.
import { unifyMessageId } from "./odooClient.js";

const MAX_BYTES = 25 * 1024 * 1024;
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
export function bytesToBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export async function fileBytes(file) {
  if (!file || typeof file.arrayBuffer !== "function") throw new Error("Thunderbird did not return the attachment file.");
  if (file.size > MAX_BYTES) throw new Error("This test build supports messages and attachments totalling at most 25 MiB.");
  return new Uint8Array(await file.arrayBuffer());
}
function header(headers, name) { return (headers?.[name] || []).join(", "); }

function contentId(value) { return String(value || "").trim().replace(/^<|>$/g, ""); }
function imageSourceCid(tag) {
  const attributes = /\s+([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
  for (const [, name, value] of tag.matchAll(attributes)) {
    if (name.toLowerCase() !== "src" || !value) continue;
    const raw = (/^["']/.test(value) ? value.slice(1, -1) : value)
      .replace(/&#(x[0-9a-f]+|\d+);|&(amp|colon);/gi, (entity, numeric, named) => {
        if (named) return named.toLowerCase() === "amp" ? "&" : ":";
        const code = /^x/i.test(numeric) ? parseInt(numeric.slice(1), 16) : Number(numeric);
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }).trim();
    if (!/^cid:/i.test(raw)) return null;
    try { return contentId(decodeURIComponent(raw.slice(4))); }
    catch { return contentId(raw.slice(4)); }
  }
  return null;
}
const imageTags = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

// Strip only references to files the user deliberately excluded. The complete
// original message and all selected/remote images remain unchanged.
export function omitExcludedInlineImages(html, allAttachments, selectedAttachments) {
  const selectedIds = new Set(selectedAttachments.map(file => file.contentId).filter(Boolean));
  const omittedIds = new Set(allAttachments.map(file => file.contentId).filter(id => id && !selectedIds.has(id)));
  return html.replace(imageTags, tag => omittedIds.has(imageSourceCid(tag)) ? "" : tag);
}

export function bodyFromParts(part, isRoot = true) {
  if (!part) return null;
  if (part.name || /^attachment\b/i.test(header(part.headers, "content-disposition"))) return null;
  const type = (part.contentType || "").toLowerCase();
  if (type === "message/rfc822" && !isRoot) return null;
  if (type === "text/html" && typeof part.body === "string") return { html: part.body, isHtml: true };
  if (type === "text/plain" && typeof part.body === "string") return { html: `<div style="white-space:pre-wrap">${escapeHtml(part.body)}</div>`, isHtml: false };
  const children = (part.parts || []).map(p => bodyFromParts(p, false)).filter(Boolean);
  if (!children.length) return null;
  if (type === "multipart/alternative") return children.find(p => p.isHtml) || children[0];
  return { html: children.map(p => p.html).join("<br>"), isHtml: children.some(p => p.isHtml) };
}

export async function prepareEmail(tb, id, knownHeader = null) {
  const msg = knownHeader || await tb.messages.get(id);
  if (msg.headersOnly) throw new Error("Download the complete email in Thunderbird before importing it.");
  const full = await tb.messages.getFull(id, { decodeHeaders: true, decodeContent: true, decrypt: true });
  if (["fail", "skipped"].includes(full.decryptionStatus)) throw new Error("Thunderbird could not decrypt the message.");
  const headers = full.headers || {};
  const mid = unifyMessageId(header(headers, "message-id") || msg.headerMessageId);
  if (!mid || /[\r\n<>]/.test(mid)) throw new Error("The message has no usable original Message-ID. It cannot be imported safely.");
  const from = header(headers, "from") || msg.author;
  const replyAddress = header(headers, "reply-to") || from;
  const senders = await tb.messengerUtilities.parseMailboxString(replyAddress, { preserveGroups: false });
  if (senders.length !== 1 || !senders[0].email || /[\r\n]/.test(senders[0].email)) throw new Error("This test build requires one unambiguous sender or Reply-To address.");
  const date = new Date(msg.date);
  if (!Number.isFinite(date.getTime())) throw new Error("The message date is invalid.");
  const body = bodyFromParts(full);
  if (!body) throw new Error("No readable plain text or HTML body was found.");
  let total = new TextEncoder().encode(body.html).byteLength;
  if (total > MAX_BYTES) throw new Error("This test build supports messages and attachments totalling at most 25 MiB.");
  const attachments = [];
  const mimeParts = new Map();
  function indexParts(part) {
    if (!part) return;
    if (part.partName) mimeParts.set(part.partName, part);
    // Attached messages have their own MIME tree, not the selected body's images.
    if (part.contentType === "message/rfc822" && part !== full) return;
    for (const child of part.parts || []) indexParts(child);
  }
  indexParts(full);
  const referencedImages = new Set([...body.html.matchAll(imageTags)].map(([tag]) => imageSourceCid(tag)).filter(Boolean));
  const listed = await tb.messages.listAttachments(id);
  for (const att of listed) {
    if ((att.type && att.type !== "normal") || att.contentType === "text/x-moz-deleted") {
      throw new Error(`Attachment '${att.name}' is linked, detached, or missing. Import a message with its original attachments.`);
    }
    const bytes = await fileBytes(await tb.messages.getAttachmentFile(id, att.partName));
    total += bytes.length;
    if (total > MAX_BYTES) throw new Error("This test build supports messages and attachments totalling at most 25 MiB.");
    const part = mimeParts.get(att.partName);
    const cid = contentId(att.contentId || header(att.headers, "content-id") || header(part?.headers, "content-id"));
    const dispositions = [att.contentDisposition, header(att.headers, "content-disposition"), header(part?.headers, "content-disposition")];
    const inline = /^image\//i.test(att.contentType || "") && (dispositions.some(value => /^inline\b/i.test(value || "")) || referencedImages.has(cid));
    attachments.push({ name: att.name || "attachment", type: att.contentType || "application/octet-stream", size: bytes.length,
      base64: bytesToBase64(bytes), contentId: cid, ...(inline ? {inline:true} : {}) });
  }
  const subject = msg.subject || header(headers, "subject") || "Incoming enquiry";
  return { messageId: mid, subject, from, contactEmail: senders[0].email, contactName: senders[0].name || senders[0].email,
    to: header(headers, "to"), cc: header(headers, "cc"), date: date.toISOString().slice(0, 19).replace("T", " "),
    html: body.html, attachments, totalBytes: total,
    hasReferences: !!(header(headers, "references") || header(headers, "in-reply-to")) };
}

export function rewriteInlineImages(html, files) {
  // Tokenize attributes, including quoted values, so data-src and text are untouched.
  // The original email HTML is never rendered in an extension page.
  return html.replace(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, tag => tag.replace(
    /(\s+)([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g,
    (attribute, space, name, value) => {
      if (name.toLowerCase() !== "src" || !value) return attribute;
      const raw = /^["']/.test(value) ? value.slice(1, -1) : value;
      if (!/^cid:/i.test(raw)) return attribute;
      let cid;
      try { cid = decodeURIComponent(raw.slice(4)); } catch { cid = raw.slice(4); }
      const file = files.find(f => f.contentId === cid);
      const token = file?.accessToken ? `?access_token=${encodeURIComponent(file.accessToken)}` : "";
      return file ? `${space}src="/web/image/${file.id}${token}" data-attachment-id="${file.id}"` : attribute;
    },
  ));
}
