# ATN reviewer notes

Current source version: Odooify 0.3.4. No public listing has been submitted. Confirm and update these notes for the exact submission build, including the live-validation results and private reviewer access arrangements.

Odooify is an independent GPLv2 fork of Joerg Steffens' Odoo Email Connector / thunderbird2odoo v0.7.0 (775902ebc03a346d1cc2d51bbede22411dd703c3). The controller, settings and import workflow were replaced; the JSON-2 API foundation was retained and modified. See LICENSE, NOTICE.txt, ATTRIBUTIONS.md and README.upstream.md. Distinct add-on ID: odoo-mail-link@elkor.net. Repository: https://github.com/cancodr/thunderbird-odooify.

Build with Node.js 22+: node scripts/build.mjs. No npm installation or external build dependencies are needed. It runs syntax and automated checks, then writes deterministic odooify-0.3.4.xpi, odooify-0.3.4-source.zip and SHA256SUMS.txt files to dist/. Runtime JavaScript is readable and not transpiled or minified. Legacy upstream UI/import modules retained in the source archive are excluded from the XPI. See scripts/build.mjs for the runtime allowlist.

Permissions:

- menus: selected-message import actions.
- messagesRead: selected email metadata/body/attachments and local Message-ID lookups for saved links.
- messagesUpdate: add the Pushed to Odoo tag after confirmed success, preserving existing tags.
- messagesTags/messagesTagsList: define and find that tag.
- notifications: report deliberate action outcomes.
- storage: account configuration/API key, selection/retry history and saved record links.
- optional host access: granted at connection setup for the configured Odoo origin. Arbitrary Odoo hostnames are supported, so the optional pattern is broad, but the request is scoped to the chosen origin.

Runtime traffic is direct JSON-2 HTTPS requests to the configured Odoo origin. HTTP is accepted only for localhost development. The add-on has no developer backend, telemetry, remote executable code or automatic mailbox sync. Full local data and retention details are in PRIVACY.md and PrivacyPolicy.html.

Settings accepts optional comma-separated aliases for the same database. Each address is validated and normalized; duplicate and empty entries are removed. Existing single-alias settings remain valid. Aliases only identify pasted record links: host permissions, API traffic and generated record links continue to use the primary origin. Check links from each alias and rejection of unrelated domains, and confirm saved alias changes invalidate open import reviews. Review compact Settings at wide and narrow window sizes; current-build live validation of these additions remains pending.

Functional review needs a disposable Odoo 19 test database with External JSON-2 API access, CRM and whichever additional business models are being tested. Supply a dedicated limited test account and its API key privately through ATN's reviewer channel when required. No credentials belong in these public notes.

Suggested reviewer exercise: configure/test/save the connection and CRM team/stage; review one synthetic incoming email; create an opportunity with a chosen attachment; verify the body/attachment and purple Pushed to Odoo tag in the message list's Tags column; use the message-toolbar Open in Odoo action; search and check a known existing test record; attach another synthetic email to that destination. Verify the record picker after deliberately linking one email to multiple records. Check a completed retry and an intentionally rejected operation. Import writes must only follow the explicit Push to Odoo or Attach email action. Opening reviews and searching can perform read-only requests.

For existing records, confirm the URL tab is selected initially and email details start expanded. Use the inline Check action, then switch among URL, Search and Recent: drafts and the shared checked destination should remain intact. Recent stays visible with guidance when empty. Record types load on the first opening of Search; tab switches do not run record searches. Search itself requires an explicit action.

Before submission, record exact Thunderbird/Odoo versions, current-build live test results and dedicated reviewer access arrangements in the private submission. Current latest-feature live validation, rendered body/attachment checks, follower behavior and end-to-end reply checks remain outstanding in the development notes. Do not represent mocked tests as live verification.
