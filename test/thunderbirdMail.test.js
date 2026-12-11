// Elkor fork tests, added 2026-12-04. GPL-2.0; see LICENSE.
// Updated 2026-12-07: import only readable content and actual attachments.
// API-shaped fakes exercise preparation, not Thunderbird's MIME decoder.
// Shape reference: Thunderbird 153 Manifest V2 messages/messengerUtilities docs.
import { File } from "node:buffer";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bodyFromParts,
  bytesToBase64,
  fileBytes,
  omitExcludedInlineImages,
  prepareEmail,
  rewriteInlineImages,
} from "../lib/thunderbirdMail.js";

const TB_MESSAGE_ID = 85;
const ORIGINAL_ID = "enquiry-20261204@client.example";
const encoder = new TextEncoder();
const attachmentBytes = Uint8Array.from([0, 255, 128, 195, 40, 10, 13, 1, 254]);
const tableHtml = '<p>Bonjour Zoë, 日本語 ⚡</p><table><tr><th>Power</th><td>250 µA</td></tr></table><img src="cid:meter@client.example">';

function joinBytes(...chunks) {
  const result = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

// An explicitly attached email is still a real attachment. Its binary MIME
// content must survive, although the selected message's source is not fetched.
const attachedMessageBytes = joinBytes(
  encoder.encode([
    `Message-ID: <${ORIGINAL_ID}>`,
    'From: =?UTF-8?Q?Zo=C3=AB?= <zoe@client.example>',
    'To: Paul <paul@elkor.example>',
    'Subject: =?UTF-8?Q?Mesure_d=E2=80=99=C3=A9nergie?=',
    'Date: Fri, 04 Dec 2026 14:25:00 -0500',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="fixture-boundary"',
    '',
    '--fixture-boundary',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Bonjour Zo=C3=AB',
    '--fixture-boundary',
    'Content-Type: application/octet-stream',
    'Content-Disposition: attachment; filename="meter.bin"',
    'Content-Transfer-Encoding: binary',
    '',
  ].join('\r\n') + '\r\n'),
  attachmentBytes,
  encoder.encode('\r\n--fixture-boundary--\r\n'),
);

function plainPart(body = "Plain alternative", extra = {}) {
  return {
    partName: "1.1.1",
    contentType: "text/plain",
    headers: { "content-type": ["text/plain; charset=utf-8"] },
    size: encoder.encode(body).length,
    body,
    ...extra,
  };
}

function htmlPart(body = tableHtml) {
  return {
    partName: "1.1.2",
    contentType: "text/html",
    headers: { "content-type": ["text/html; charset=utf-8"] },
    size: encoder.encode(body).length,
    body,
  };
}

function rootPart(parts = [{
  partName: "1",
  contentType: "multipart/alternative",
  headers: { "content-type": ['multipart/alternative; boundary="alternative"'] },
  parts: [plainPart(), htmlPart()],
}]) {
  return {
    contentType: "message/rfc822",
    partName: "",
    size: 1024,
    decryptionStatus: "none",
    headers: {
      "message-id": [`<${ORIGINAL_ID}>`],
      from: ["Zoë Énergie <zoe@client.example>"],
      "reply-to": ["Customer service <reply@client.example>"],
      to: ["Paul <paul@elkor.example>"],
      cc: ["Engineering <engineering@client.example>", "Purchasing <buy@client.example>"],
      date: ["Fri, 04 Dec 2026 14:25:00 -0500"],
      subject: ["Mesure d’énergie ⚡"],
    },
    parts,
  };
}

function thunderbird({
  full = rootPart(),
  attachments = [],
  files = {},
  message = {},
  parsed = [{ name: "Customer service", email: "reply@client.example" }],
} = {}) {
  const calls = [];
  return {
    calls,
    messages: {
      async get(id) {
        calls.push(["get", id]);
        assert.equal(id, TB_MESSAGE_ID);
        return {
          id,
          author: "Zoë Énergie <zoe@client.example>",
          subject: "Mesure d’énergie ⚡",
          headerMessageId: ORIGINAL_ID,
          date: new Date("2026-12-04T14:25:00-05:00"),
          headersOnly: false,
          ...message,
        };
      },
      async getFull(id, options) {
        calls.push(["getFull", id, options]);
        return structuredClone(full);
      },
      async getRaw(id, options) {
        calls.push(["getRaw", id, options]);
        throw new Error("getRaw must never be called when preparing this import.");
      },
      async listAttachments(id) {
        calls.push(["listAttachments", id]);
        return structuredClone(attachments);
      },
      async getAttachmentFile(id, partName) {
        calls.push(["getAttachmentFile", id, partName]);
        if (files[partName] instanceof Error) throw files[partName];
        return files[partName];
      },
    },
    messengerUtilities: {
      async parseMailboxString(value, options) {
        calls.push(["parseMailboxString", value, options]);
        return structuredClone(parsed);
      },
    },
  };
}

function listedAttachment(extra = {}) {
  return {
    type: "normal",
    contentDisposition: "attachment",
    contentType: "application/octet-stream",
    headers: { "content-type": ["application/octet-stream"] },
    name: "mesure-电力.bin",
    partName: "1.2",
    size: attachmentBytes.length,
    ...extra,
  };
}

test("preparation traverses the real getFull root and prefers Unicode HTML over its plain alternative", async () => {
  const tb = thunderbird();
  const prepared = await prepareEmail(tb, TB_MESSAGE_ID);
  assert.equal(prepared.html, tableHtml);
  assert.doesNotMatch(prepared.html, /Plain alternative/);
  assert.deepEqual(tb.calls.find(c => c[0] === "getFull"), [
    "getFull", TB_MESSAGE_ID, { decodeHeaders: true, decodeContent: true, decrypt: true },
  ]);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
  assert.deepEqual(prepared.attachments, [], "a body-only email has no synthetic source attachment");
  assert.equal(prepared.totalBytes, encoder.encode(tableHtml).length);
});

test("an already-read MessageHeader avoids a redundant message read", async () => {
  const tb = thunderbird();
  const knownHeader = {
    id: TB_MESSAGE_ID,
    author: "Zoë Énergie <zoe@client.example>",
    subject: "Header already read",
    headerMessageId: ORIGINAL_ID,
    date: new Date("2026-12-04T14:25:00-05:00"),
    headersOnly: false,
  };
  const prepared = await prepareEmail(tb, TB_MESSAGE_ID, knownHeader);
  assert.equal(prepared.subject, "Header already read");
  assert.equal(tb.calls.some(c => c[0] === "get"), false);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
});

test("sender, Reply-To, date, recipients, subject and original Message-ID remain distinct", async () => {
  const tb = thunderbird();
  const prepared = await prepareEmail(tb, TB_MESSAGE_ID);
  assert.equal(prepared.from, "Zoë Énergie <zoe@client.example>");
  assert.equal(prepared.contactEmail, "reply@client.example");
  assert.equal(prepared.contactName, "Customer service");
  assert.equal(prepared.messageId, ORIGINAL_ID);
  assert.equal(prepared.subject, "Mesure d’énergie ⚡");
  assert.equal(prepared.date, "2026-12-04 19:25:00");
  assert.equal(prepared.to, "Paul <paul@elkor.example>");
  assert.equal(prepared.cc, "Engineering <engineering@client.example>, Purchasing <buy@client.example>");
  assert.deepEqual(tb.calls.find(c => c[0] === "parseMailboxString"), [
    "parseMailboxString", "Customer service <reply@client.example>", { preserveGroups: false },
  ]);
});

test("without Reply-To, the sender is parsed as the reply contact", async () => {
  const full = rootPart();
  delete full.headers["reply-to"];
  const tb = thunderbird({ full, parsed: [{ name: "Zoë Énergie", email: "zoe@client.example" }] });
  const prepared = await prepareEmail(tb, TB_MESSAGE_ID);
  assert.equal(prepared.contactEmail, "zoe@client.example");
  assert.equal(tb.calls.find(c => c[0] === "parseMailboxString")[1], full.headers.from[0]);
});

test("plain text is escaped as text and keeps its line breaks", async () => {
  const prepared = await prepareEmail(thunderbird({ full: rootPart([
    plainPart('Zoë <meter> & "power"\n日本語 \'quoted\''),
  ]) }), TB_MESSAGE_ID);
  assert.equal(prepared.html, '<div style="white-space:pre-wrap">Zoë &lt;meter&gt; &amp; &quot;power&quot;\n日本語 &#39;quoted&#39;</div>');
});

test("attached text and nested messages do not leak into the readable body", () => {
  const full = rootPart([{
    contentType: "multipart/mixed",
    partName: "1",
    parts: [
      plainPart("Actual enquiry"),
      plainPart("ATTACHED PRIVATE TEXT", { name: "private.txt", partName: "1.2" }),
      plainPart("UNNAMED ATTACHMENT", {
        partName: "1.3", headers: { "content-disposition": ["attachment"] },
      }),
      {
        contentType: "message/rfc822", partName: "1.4",
        parts: [htmlPart("<p>NESTED MESSAGE SECRET</p>")],
      },
    ],
  }]);
  assert.equal(bodyFromParts(full).html, '<div style="white-space:pre-wrap">Actual enquiry</div>');
});

test("an attachment-only email fails rather than treating its attachment as a body", async () => {
  const tb = thunderbird({ full: rootPart([
    plainPart("ATTACHED PRIVATE TEXT", { name: "private.txt" }),
    { contentType: "message/rfc822", partName: "1.2", parts: [plainPart("Nested body")] },
  ]) });
  await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /No readable plain text or HTML body/);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
});

test("only real binary attachments are preserved with exact bytes through JSON", async () => {
  const tb = thunderbird({
    attachments: [listedAttachment()],
    files: { "1.2": new File([attachmentBytes], "mesure-电力.bin", { type: "application/octet-stream" }) },
  });
  const prepared = JSON.parse(JSON.stringify(await prepareEmail(tb, TB_MESSAGE_ID)));
  assert.equal(prepared.attachments.length, 1);
  const [binary] = prepared.attachments;
  assert.equal(binary.name, "mesure-电力.bin");
  assert.equal(binary.type, "application/octet-stream");
  assert.equal(binary.size, attachmentBytes.length);
  assert.deepEqual(Uint8Array.from(Buffer.from(binary.base64, "base64")), attachmentBytes);
  assert.equal(prepared.totalBytes, encoder.encode(prepared.html).length + attachmentBytes.length);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
  assert.deepEqual(tb.calls.find(c => c[0] === "getAttachmentFile"), [
    "getAttachmentFile", TB_MESSAGE_ID, "1.2",
  ]);
});

test("an explicitly attached email remains a real attachment without becoming the body", async () => {
  const full = rootPart([{
    contentType: "multipart/mixed", partName: "1",
    parts: [htmlPart(), {
      name: "earlier-message.eml", contentType: "message/rfc822", partName: "1.3",
      parts: [plainPart("This nested message must not replace the selected enquiry")],
    }],
  }]);
  const tb = thunderbird({
    full,
    attachments: [listedAttachment({
      name: "earlier-message.eml", contentType: "message/rfc822", partName: "1.3",
      size: attachedMessageBytes.length,
    })],
    files: { "1.3": new File([attachedMessageBytes], "earlier-message.eml", { type: "message/rfc822" }) },
  });
  const prepared = JSON.parse(JSON.stringify(await prepareEmail(tb, TB_MESSAGE_ID)));
  assert.equal(prepared.html, tableHtml);
  assert.equal(prepared.attachments.length, 1);
  assert.equal(prepared.attachments[0].name, "earlier-message.eml");
  assert.equal(prepared.attachments[0].type, "message/rfc822");
  assert.deepEqual(Uint8Array.from(Buffer.from(prepared.attachments[0].base64, "base64")), attachedMessageBytes);
  assert.equal(prepared.totalBytes, encoder.encode(prepared.html).length + attachedMessageBytes.length);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
});

test("failed or missing attachment retrieval rejects the entire preparation", async () => {
  for (const value of [undefined, new Error("Attachment unavailable")]) {
    const tb = thunderbird({ attachments: [listedAttachment()], files: { "1.2": value } });
    await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /attachment file|Attachment unavailable/);
  }
});

test("linked, detached, cloud and deleted attachments are rejected before trying to retrieve bytes", async () => {
  for (const type of ["linked", "detached", "cloudFile", "deleted"]) {
    const tb = thunderbird({ attachments: [listedAttachment({ type })] });
    await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /linked, detached, or missing/);
    assert.equal(tb.calls.some(c => c[0] === "getAttachmentFile"), false);
  }
  const deleted = thunderbird({
    attachments: [listedAttachment({ contentType: "text/x-moz-deleted" })],
  });
  await assert.rejects(prepareEmail(deleted, TB_MESSAGE_ID), /linked, detached, or missing/);
});

test("header-only messages cannot be imported", async () => {
  const headerOnly = thunderbird({ message: { headersOnly: true } });
  await assert.rejects(prepareEmail(headerOnly, TB_MESSAGE_ID), /Download the complete email/);
  assert.equal(headerOnly.calls.length, 1);
});

test("missing or malformed Message-ID is never replaced by an invented identifier", async () => {
  for (const value of [undefined, "", "<first@example.com>, <second@example.com>", "bad\r\nid"]) {
    const full = rootPart();
    if (value === undefined) delete full.headers["message-id"];
    else full.headers["message-id"] = [value];
    const tb = thunderbird({ full, message: { headerMessageId: "" } });
    await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /no usable original Message-ID/);
    assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
  }
});

test("MessageHeader's original Message-ID is a valid fallback when the full header is absent", async () => {
  const full = rootPart();
  delete full.headers["message-id"];
  const prepared = await prepareEmail(thunderbird({ full }), TB_MESSAGE_ID);
  assert.equal(prepared.messageId, ORIGINAL_ID);
});

test("failed or skipped decryption rejects preparation without fetching attachments", async () => {
  for (const decryptionStatus of ["fail", "skipped"]) {
    const full = { ...rootPart(), decryptionStatus, parts: [] };
    const tb = thunderbird({ full });
    await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /could not decrypt/);
    assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
    assert.equal(tb.calls.some(c => c[0] === "getAttachmentFile"), false);
  }
});

test("ambiguous or missing reply addresses and invalid dates fail before reading payloads", async () => {
  for (const parsed of [[], [{ name: "No email" }], [
    { email: "one@example.com" }, { email: "two@example.com" },
  ], [{ email: "bad\r\naddress@example.com" }]]) {
    const tb = thunderbird({ parsed });
    await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /one unambiguous sender/);
    assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
  }
  const badDate = thunderbird({ message: { date: new Date("invalid") } });
  await assert.rejects(prepareEmail(badDate, TB_MESSAGE_ID), /message date is invalid/);
});

test("per-file and combined payload size limits fail without returning a partial preparation", async () => {
  let readOversizedFile = false;
  await assert.rejects(fileBytes({
    size: 25 * 1024 * 1024 + 1,
    async arrayBuffer() { readOversizedFile = true; return new ArrayBuffer(0); },
  }), /at most 25 MiB/);
  assert.equal(readOversizedFile, false);
  const tb = thunderbird({
    attachments: [listedAttachment({ size: 25 * 1024 * 1024 })],
    files: { "1.2": new File([new Uint8Array(25 * 1024 * 1024)], "large.bin") },
  });
  await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /at most 25 MiB/);
});

test("an oversized UTF8 body is rejected even when the message has no attachments", async () => {
  // Twenty-six MiB in UTF8, although its JavaScript character count is smaller.
  const body = "é".repeat(13 * 1024 * 1024);
  const tb = thunderbird({ full: rootPart([htmlPart(body)]) });
  await assert.rejects(prepareEmail(tb, TB_MESSAGE_ID), /at most 25 MiB/);
  assert.equal(tb.calls.some(c => c[0] === "getRaw"), false);
  assert.equal(tb.calls.some(c => c[0] === "getAttachmentFile"), false);
});

test("original thread identifiers remain detectable without generating a source attachment", async () => {
  for (const header of ["in-reply-to", "references"]) {
    const full = rootPart();
    full.headers[header] = ["<prior-message@client.example>"];
    const prepared = await prepareEmail(thunderbird({ full }), TB_MESSAGE_ID);
    assert.equal(prepared.hasReferences, true);
    assert.equal(prepared.messageId, ORIGINAL_ID);
    assert.deepEqual(prepared.attachments, []);
  }
  assert.equal((await prepareEmail(thunderbird(), TB_MESSAGE_ID)).hasReferences, false);
});

test("inline image content IDs are retained for a later Odoo attachment link", async () => {
  for (const extra of [
    { contentId: "<meter@client.example>" },
    { headers: { "content-id": ["<meter@client.example>"] } },
  ]) {
    const tb = thunderbird({
      attachments: [listedAttachment({
        contentType: "image/png", contentDisposition: "inline", name: "meter.png", ...extra,
      })],
      files: { "1.2": new File([attachmentBytes], "meter.png", { type: "image/png" }) },
    });
    const prepared = await prepareEmail(tb, TB_MESSAGE_ID);
    assert.equal(prepared.attachments[0].contentId, "meter@client.example");
    assert.equal(prepared.attachments[0].inline, true);
    assert.equal(prepared.html, tableHtml, "preparation keeps CID HTML until an Odoo ID exists");
  }
});

test("inline images are identified by body CID references without guessing from filenames", async () => {
  const attachments = [
    listedAttachment({partName:"1.2", name:"logo.png", contentType:"image/png", contentId:"<meter@client.example>"}),
    listedAttachment({partName:"1.3", name:"logo-copy.png", contentType:"image/png", contentId:"<unused@client.example>"}),
    listedAttachment({partName:"1.4", name:"spec.pdf", contentType:"application/pdf", contentDisposition:"inline"}),
  ];
  const files = Object.fromEntries(attachments.map(file => [file.partName, new File([attachmentBytes], file.name)]));
  const prepared = await prepareEmail(thunderbird({attachments, files}), TB_MESSAGE_ID);
  assert.equal(prepared.attachments[0].inline, true);
  assert.notEqual(prepared.attachments[1].inline, true);
  assert.notEqual(prepared.attachments[2].inline, true);
});

test("MIME-part inline disposition and content ID supplement attachment metadata", async () => {
  const full = rootPart([htmlPart("<p>Enquiry</p>"), {
    partName:"1.2", name:"signature.png", contentType:"image/png",
    headers:{"content-disposition":["inline; filename=signature.png"], "content-id":["<signature@client.example>"]},
  }]);
  const prepared = await prepareEmail(thunderbird({full,
    attachments:[listedAttachment({name:"signature.png",contentType:"image/png"})],
    files:{"1.2":new File([attachmentBytes], "signature.png")},
  }), TB_MESSAGE_ID);
  assert.equal(prepared.attachments[0].contentId, "signature@client.example");
  assert.equal(prepared.attachments[0].inline, true);
});

test("excluding embedded images removes their CID img tags and preserves selected and remote images", () => {
  const selected = {contentId:"diagram@client.example"};
  const all = [selected,{contentId:"logo@client.example"}];
  const html = '<p>Enquiry</p><img alt="Logo >" src="cid:logo%40client.example"><IMG SRC=cid:logo@client.example><img src="cid:diagram@client.example"><img src="https://example.com/remote.png"><a href="cid:logo@client.example">Logo file</a><img src="cid:unknown"><img data-src="cid:logo@client.example" src="https://example.com/pixel">';
  assert.equal(omitExcludedInlineImages(html,all,[selected]), '<p>Enquiry</p><img src="cid:diagram@client.example"><img src="https://example.com/remote.png"><a href="cid:logo@client.example">Logo file</a><img src="cid:unknown"><img data-src="cid:logo@client.example" src="https://example.com/pixel">');
  assert.equal(omitExcludedInlineImages(html,all,all), html);
});

test("HTML-encoded CID image references can be omitted without matching data-src or alt text", () => {
  const html = '<img src="cid&colon;logo&#64;client.example"><img alt="src=cid:logo@client.example" src="https://example.com/pixel"><img data-src="cid:logo@client.example">';
  assert.equal(omitExcludedInlineImages(html,[{contentId:"logo@client.example"}],[]), '<img alt="src=cid:logo@client.example" src="https://example.com/pixel"><img data-src="cid:logo@client.example">');
});

test("inline CID images are linked with encoded Odoo access tokens", () => {
  const html = '<img src="cid:meter%40client.example"><img SRC=\'cid:meter@client.example\'><a href="cid:meter@client.example">cid:meter@client.example</a><img src="cid:missing">';
  const result = rewriteInlineImages(html, [{
    id: 17, contentId: "meter@client.example", accessToken: "token+/=&",
  }]);
  assert.equal(result,
    '<img src="/web/image/17?access_token=token%2B%2F%3D%26" data-attachment-id="17"><img src="/web/image/17?access_token=token%2B%2F%3D%26" data-attachment-id="17"><a href="cid:meter@client.example">cid:meter@client.example</a><img src="cid:missing">',
  );
});

test("valid unquoted CID source attributes are linked too", () => {
  assert.equal(
    rewriteInlineImages('<img src=cid:meter@client.example alt="meter">', [
      { id: 17, contentId: "meter@client.example" },
    ]),
    '<img src="/web/image/17" data-attachment-id="17" alt="meter">',
  );
});

test("a data-src attribute is not mistaken for an image source", () => {
  const html = '<img data-src="cid:meter@client.example" src="https://example.com/pixel.png">';
  assert.equal(rewriteInlineImages(html, [
    { id: 17, contentId: "meter@client.example" },
  ]), html);
});

test("chunked base64 handles byte ranges larger than the JavaScript spread limit", () => {
  const bytes = Uint8Array.from({ length: 200000 }, (_, i) => i % 256);
  const serialized = JSON.parse(JSON.stringify({ data: bytesToBase64(bytes) }));
  assert.deepEqual(Uint8Array.from(Buffer.from(serialized.data, "base64")), bytes);
});
