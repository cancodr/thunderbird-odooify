# Odooify

Odooify is a Thunderbird add-on for importing a selected incoming email into Odoo. Create a new CRM opportunity, or choose an existing record and add the email to its chatter without forwarding it.

**Version: 0.3.4.** Odooify targets Thunderbird 153 ESR and Odoo Online/SaaS 19.3. Broader compatibility testing and Thunderbird Add-ons publication are pending. Evaluate it with harmless messages in a test database first.

Odooify is an independent **GPL-2.0 fork of [Odoo Email Connector](https://github.com/joergsteffens/thunderbird2odoo)** by Joerg Steffens and upstream contributors. The starting point is upstream `v0.7.0`, commit `775902ebc03a346d1cc2d51bbede22411dd703c3`. See [ATTRIBUTIONS.md](ATTRIBUTIONS.md), [NOTICE.txt](NOTICE.txt), and [LICENSE](LICENSE). The original documentation is preserved in [README.upstream.md](README.upstream.md). No upstream endorsement is implied.

Project repository: [cancodr/thunderbird-odooify](https://github.com/cancodr/thunderbird-odooify).

## Features

- **Create an opportunity.** Review the title, sender, reply contact, authenticated Odoo owner, sales team, and initial New stage before importing.
- **Attach to an existing record.** Search by record name/reference, select a recent destination, or paste an internal Odoo URL. Check the destination before attaching.
- **Use alternate Odoo domains.** Configure comma-separated address aliases for the same database so internal record links from any of those domains can be checked.
- **Support more than CRM.** Common destinations include quotations/sales orders, purchase orders/RFQs, invoices/bills/journal entries, inventory transfers, contacts, projects, and tasks. Other accessible persistent models with chatter can be discovered through Odoo metadata, including custom models.
- **Review attachments.** Choose individual files, select all/none, exclude inline images, or remember a Remove attachments preference. See the selected count and total size before importing.
- **Reconcile interrupted imports.** A persistent local journal records known writes and uncertain outcomes. Unfinished attempts keep their destination and attachment selection locked until reconciled.
- **See import status in the message list.** A purple **Pushed to Odoo** Thunderbird tag marks confirmed imports. Show Thunderbird's **Tags** column to see this local status flag alongside your messages; existing tags are preserved.
- **Open imported records.** The email's message-toolbar **Open in Odoo** action opens a saved record link in your default browser, or offers a picker when the email has multiple destinations. Recent destinations and a short local history are also available.

Imports are deliberate, one-email actions. This build does not send mail from Thunderbird, create CRM leads or Helpdesk tickets, ingest the mailbox automatically, or synchronize subsequent conversations. The same email may be deliberately copied to more than one existing record.

## Why this fork exists

Development began after a single-email lookup in Odoo Email Connector `v0.7.0` failed in an Odoo SaaS 19.3 environment with:

> Too many messages to be processed. Please apply additional filters to reduce the number of potential messages.

The observed request searched for one exact Message-ID without a positive result limit. Verify's rejected lookup left its starting notification without a completion result. These observations concern that version and environment; they are not a claim about later upstream releases.

The fork introduced bounded exact-ID lookups and visible error handling, then developed a different import workflow: explicit opportunity creation or posting to a checked record, client-side MIME extraction, attachment selection, and reconciliation of uncertain writes. Upstream's JSON-2 API client remains a foundation, with substantial changes. Legacy upstream modules remain in source for provenance but are excluded from the installed runtime.

## Requirements

| Component | Requirement / validation target |
| --- | --- |
| Thunderbird | Manifest declares 153.0 or later; development target is 153.0esr on Windows 64-bit |
| Odoo | External JSON-2 API access; development target is Online/SaaS 19.3 |
| Account | An API key for the intended Odoo user and normal access to destination records and chatter |
| New opportunities | Accessible opportunity sales team and an initial New stage |
| Build tools | Node.js 22 or later; no installed dependencies are required for checks or packaging |

No custom Odoo server module is required. API availability depends on the Odoo deployment and subscription. Compatibility with every Odoo 19 deployment, later Thunderbird releases, and arbitrary custom model hooks has not been established.

## Installation and connection

Build an XPI as described below, then use Thunderbird's **Add-ons Manager → Install Add-on From File** to select it. The extension is named **Odooify**. Its stable ID, `odoo-mail-link@elkor.net`, is separate from the upstream connector, and the two have separate settings. Existing Odooify profiles keep their settings and import history when updating from earlier versions. Disable the original connector while evaluating Odooify to keep their actions distinct.

In Odooify's Settings, enter the Odoo site's base URL, an optional database name, and the connected user's API key. Enter credentials only in the local settings interface. **Test connection** requests access to that server and identifies the authenticated user. Choose an opportunity sales team and its New stage, then save. Configuration testing and saving make read-only Odoo calls.

**Database name** selects the database through the `X-Odoo-Database` request header when supplied. It can remain blank when the primary Odoo address already selects the intended database. Settings uses compact field spacing, with sales team and initial stage side by side on wider windows and stacked on narrow windows.

If the same Odoo database is available at other domains, enter them in the optional **Odoo address aliases** field, separated by commas. For example, use `https://elkor.odoo.com` as the Odoo address and `https://hub.elkor.net, https://odoo.example.com` as its aliases. Spaces and duplicate addresses are cleaned up; a previously saved single alias remains valid. Pasted internal record links from the primary address or any saved alias are accepted. Requests and generated record links use the primary Odoo address; existing account history stays associated with it. Only configure aliases that point to the same database.

Every alias must be a complete HTTPS base address; HTTP is allowed only for local development. One invalid entry blocks testing and saving the whole list. Clear the field to remove all aliases. Changes to the address, aliases, database or API key require another connection test before saving, and saved connection changes invalidate open import reviews.

The API key is stored in Thunderbird extension `storage.local`, not a separate encrypted password vault. HTTPS is required except for local development. See [PRIVACY.md](PRIVACY.md) for data handling, permissions, and retention.

## Import workflow

Right-click one incoming message and choose **Odooify → Push to Odoo** for a new opportunity, or **Attach to existing record** for an existing destination. Review the email, attachments, and destination before using the final import action. Opening a review can read Odoo account/destination information; the reviewed write begins only when the import button is clicked.

The existing-record review has **URL**, **Search**, and **Recent** destination tabs, with **URL** selected initially and email details expanded by default. Paste an internal Odoo record URL and use the inline **Check** button, search for a record, or choose a recent destination. Switching tabs preserves draft inputs and the shared checked destination. **Recent** remains available even before any destinations have been saved; use URL or Search to choose the first one.

**Search records** accepts at least two characters of a name or reference. Record types load when Search is first opened; record searches run only when explicitly requested. Search common types together or filter to a discovered record type. Selecting a result reads its current details. URL and Recent use the same destination check. Editing the search or URL clears the checked preview. Portal/share links and domains outside the configured primary address and saved aliases are rejected. Alias links retain the same database and record checks as primary-address links.

Common search shows up to six matches per type; a filtered search shows up to 30. Refine the query when a limit is reached. Partial search failures are displayed. Searches follow normal Odoo permissions and active-record filtering; archived records can still be checked by URL.

After success, the email receives the purple **Pushed to Odoo** tag. Show the **Tags** column in Thunderbird's message list to see its import status. Use the resulting link or the message-toolbar **Open in Odoo** action to open the destination in your default browser. When the email has multiple linked records, choose one in the record picker. Saved links are local to the configured server/database/user. Viewing a saved link does not query Odoo. The tag records a past successful import rather than continuously checking that the record still exists.

## Data and import behavior

Thunderbird's MIME parser supplies the readable body and actual attachments. The import preserves the original From, message date, Message-ID, and incoming To/Cc. Reply-To supplies the opportunity's reply contact when present. The new opportunity is assigned to the authenticated Odoo user. Selected attachments are uploaded as binary data and verified by size and checksum; referenced inline images use Odoo attachment links.

The current limit is **25 MiB for the readable body and attachments combined**. A usable original Message-ID and an unambiguous reply contact are required. Missing, detached, remote-only, or deleted attachment content is rejected before remote writes. Excluding an embedded image also removes its image element from the imported body.

This is a readable representation, not a byte-for-byte MIME archive. No original `.eml` is fetched or added automatically, and extra raw MIME/thread headers remain in Thunderbird. A message explicitly attached to the original email is treated as an ordinary attachment. Odoo sanitization may change rendering.

Standard follower notifications are suppressed with stock Odoo context/options. Existing-record imports explicitly post to the selected model and ID; the client does not issue business actions such as confirming orders, sending quotations, validating transfers, or creating invoices. Server hooks and custom automations still run and may have other effects. Test the behavior of the destination model and database before using customer messages.

## Retries, duplicates, and limits

- New-opportunity submission performs one fresh global exact Message-ID lookup before creation. Ordinary review skips that search; explicit status checks remain available. Lookup failures remain errors.
- A first attachment to an existing record skips mail-history duplicate searches. Saved successful attempts are checked by their exact posted-message ID; uncertain posts reconcile against the selected record. Other profiles do not share this local history, so duplicate copies remain possible.
- Odoo JSON-2 calls use separate transactions. A partial import can leave a record or attachments awaiting reconciliation. The journal checks known results and does not blindly replay a timed-out write. An unresolved outcome may require later review; no automatic deletion or rollback is attempted.
- Duplicate checks are not a database uniqueness constraint. Simultaneous imports from separate Thunderbird profiles can race.
- One background import runs at a time per profile. Requests are queued per server with a minimum 250 ms gap after completion. Read-only rate-limited requests may retry with a shared cooldown; writes are not automatically replayed. An absent global Message-ID can still be expensive to search.
- Local history shows the latest 50 attempts and the latest 10 verified destinations. Clearing display history keeps retry records and durable links. Uninstalling removes extension-local data; message tags may remain. Disabling or uninstalling does not remove imported Odoo records.

## Validation status

Automated tests use Thunderbird API objects and a mocked Odoo JSON-2 server. They cover request contracts, identity/permissions, MIME and binary handling, destination checks, lookup failures, timeout reconciliation, UI errors, and concurrent clicks. They do not establish a successful live integration.

Limited manual trials on the development target have confirmed opportunity, invoice, and quotation imports in earlier test builds. The current search feature, broad model support, multiple aliases, compact Settings layout, rendered contents and attachment downloads, notification effects, and end-to-end reply threading still need wider live validation. Deployed SaaS code can differ from the inspected source baseline.

## Build and development

Run checks from the repository root:

```sh
node scripts/check.mjs
```

Build the extension and its corresponding source archive:

```sh
node scripts/build.mjs
```

The build runs checks, then writes `dist/odooify-0.3.4.xpi`, `dist/odooify-0.3.4-source.zip`, and `dist/SHA256SUMS.txt`. Archives use fixed ordering and timestamps so unchanged source produces identical packages. Normal builds use committed PNG icons and do not require Windows graphics tools. `npm test` also runs the active checks.

The active runtime is listed explicitly in `scripts/build.mjs`. Address and alias normalization is shared through `lib/odooAddress.js`. Import logic is in `lib/opportunityImport.js`, MIME handling in `lib/thunderbirdMail.js`, destination validation/search in `lib/recordTargets.js` and `lib/recordSearch.js`, and request pacing in `lib/requestScheduler.js`. Historical UI tests under `test/upstream/` are excluded from the active suite; some legacy helper tests remain active.

See [CHANGELOG.md](CHANGELOG.md) for development changes and [PUBLISHING.md](PUBLISHING.md) for release and Thunderbird Add-ons preparation.

## References and attribution

Implementation was inspected against Odoo `saas-19.3`, commit `295ce7776bd69d12fa4d5d50d8a35450a449e878`, particularly [mail routing/posting](https://github.com/odoo/odoo/blob/295ce7776bd69d12fa4d5d50d8a35450a449e878/addons/mail/models/mail_thread.py), [CRM](https://github.com/odoo/odoo/blob/295ce7776bd69d12fa4d5d50d8a35450a449e878/addons/crm/models/crm_lead.py), and [binary attachments](https://github.com/odoo/odoo/blob/295ce7776bd69d12fa4d5d50d8a35450a449e878/odoo/addons/base/models/ir_attachment.py).

API references: [Odoo External JSON-2 API](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html), [Thunderbird message APIs](https://webextension-api.thunderbird.net/en/esr-mv2/messages.html), and [Thunderbird mailbox parsing](https://webextension-api.thunderbird.net/en/esr-mv2/messengerUtilities.html). Published ESR documentation may advance beyond the tested patch version.

Odooify is independent. Odoo and Thunderbird names identify the systems it integrates with; no affiliation with or endorsement by those projects or the upstream connector is implied. Upstream code, retained assets, and the new generated Odooify icon are documented in [ATTRIBUTIONS.md](ATTRIBUTIONS.md). The software is distributed under [GNU GPL version 2](LICENSE), without warranty.
