# Odooify privacy policy

Updated December 11, 2026. Applies to Odooify 0.3.4.

## Purpose and data access

Odooify lets you deliberately import one selected Thunderbird email into your configured Odoo server, either as a new CRM opportunity or as a message on an existing record. Preparing an import reads the selected email's subject, sender, reply contact, recipients, date, Message-ID, readable body, attachment metadata and attachment contents. Thunderbird may decrypt readable content when preparing the selected message. The review lets you choose which attachments to send.

When an email is displayed, the add-on reads its local message identifier and tags to show saved Odoo links and, for previously successful imports, restore the Pushed to Odoo tag. It also refreshes links for open message tabs when relevant local settings or saved imports change. These local lookups do not contact Odoo or scan the whole mailbox.

## Transmission to Odoo

Connection tests, destination previews, searches, status checks and imports make requests directly to the Odoo server you configure. Requests use your API key and, when configured, database name. Depending on the action, they include record search terms, record identifiers, the original Message-ID, and information needed to verify the destination and import status. Committing an import sends the selected email's readable body, subject, original sender, recipients, date, Message-ID, reply-contact information and selected attachment names, types and contents. It may create a CRM opportunity and upload attachments before posting the email.

The add-on requests access to the configured server origin. HTTPS is required except for a local development server. Your Odoo administrator and hosting provider control the server's access rules, retention and any automation triggered by an import. Imported content may include links or remote image references from the original email; viewing it in Odoo follows that server's content and remote-resource handling.

## Local storage and retention

Thunderbird extension storage keeps your Odoo URL, optional address aliases and database name, API key, connected account identity, sales-team/stage choices and local preferences. Aliases are used to recognize pasted record links; requests use the primary Odoo URL. The API key is stored in storage.local, without a separate password vault.

The add-on also stores account-scoped original Message-IDs, content fingerprints, attachment selections, destination URLs, record and attachment identifiers, opportunity titles, timestamps and import/retry state. Fingerprints are hashes calculated from email content; the email body and attachment payloads are not saved in this local history. The display history contains up to 50 import attempts, including subjects and outcomes; recent destinations contain up to 10 records. Saved record links and reconciliation journals persist independently of the display history so updates and interrupted imports can be reconciled.

Clearing Import history removes the short display history. It does not clear credentials, recent destinations, saved links or retry journals. Normal add-on updates retain local settings and history. Uninstalling removes the add-on's extension storage; Thunderbird tags and records already imported into Odoo may remain. Removing an imported Odoo record is a separate action governed by Odoo permissions and retention.

## Diagnostics and other services

The add-on logs API operation names, durations and outcomes locally in Thunderbird's console. Optional Debugging shows timing details in the import window. These diagnostics omit email bodies, attachment contents, credentials and Message-IDs. No analytics, advertising, tracking or developer telemetry service is included, and the add-on does not send your email data to the project maintainer.

Opening a saved Odoo link opens that record in your default browser. Visiting the project's website or submitting a GitHub issue uses those services separately. Do not include API keys, customer messages or other private information in public issue reports. Thunderbird's own add-on installation and update services are governed by Thunderbird's policies.

## User control

You configure the server, grant host access and explicitly start server actions. Opening a review can make read-only destination/account checks; importing requires clicking Push to Odoo or Attach email after reviewing the destination. You can exclude attachments, disable Debugging, clear display history, or disable/uninstall the add-on. A successful import can add a Pushed to Odoo tag while preserving existing tags. Tagging does not rewrite message content.

Questions about this policy can be raised through the repository's issue tracker at https://github.com/cancodr/thunderbird-odooify/issues without including private data.
