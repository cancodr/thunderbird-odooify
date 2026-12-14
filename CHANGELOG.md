# Change log

## 0.3.4, December 11, 2026

- Accept multiple Odoo address aliases separated by commas. Normalize and deduplicate addresses, preserve existing single-alias settings, and validate every entry before testing or saving.
- Compact Settings with reduced padding, tighter field spacing, inline version text and side-by-side sales team/stage controls on wider windows. Empty status messages no longer reserve extra space.
- Keep API requests, permissions, saved links and account history tied to the primary address. Retain exact-domain and database checks for every alias.

## 0.3.3, December 11, 2026

- Add an optional Odoo address alias in Settings for another domain serving the same database. Accept internal record links from either the primary address or the saved alias.
- Keep connection permissions, API requests, generated links and account history tied to the primary Odoo address. Apply the existing record and database checks to alias links, and invalidate open reviews when the alias changes.
- Verify alias settings, URL validation and existing-record previews with automated regressions. Live Thunderbird/Odoo validation remains pending.

## 0.3.2, December 11, 2026

- Remove the redundant URL hint beneath the record URL field. Preserve the status panel's reserved height and layout.

## 0.3.1, December 11, 2026

- Organize existing-record selection into underlined URL, Search and Recent desktop tabs, starting on URL with email details expanded and an inline Check button.
- Preserve draft inputs and the shared checked destination when switching tabs. Keep Recent visible with guidance when no recent destinations exist.
- Load record types only when Search is first opened; record searches remain explicit actions. Retain destination checks and import/retry safeguards.

## 0.3.0, December 11, 2026

- Name the extension Odooify, removing the Test suffix, and update the version and release documentation to 0.3.0.
- Build `odooify-0.3.0.xpi` and the matching source archive without a test suffix. Keep the existing add-on ID and local storage keys for in-place upgrades.
- Document the existing purple Pushed to Odoo status tag in the message list's Tags column and the message-toolbar Open in Odoo action, including its picker for multiple linked records.
- Retain the import behavior and known live-validation limits. This naming/version update does not submit the add-on to Thunderbird Add-ons or create a GitHub release automatically.

## 0.2.6 local test build, December 11, 2026

- Search for an existing destination by name or reference inside the attach review. Search common record types together or filter to another persistent chatter model discovered from Odoo.
- Search common CRM, sales, purchase, accounting, inventory, contact, project and task records with bounded results. Show partial failures and result limits, and retain pasted URLs and recent destinations.
- Selecting a match performs the same fresh destination check as a pasted URL. Search and filter edits clear the preview and disable attachment until another destination is checked.
- Keep searches read-only, scoped to the reviewed Odoo account and existing-record session. Preserve request pacing, account/record access rules and retry safeguards.
- Add automated search, session and UI regressions. Live Thunderbird/Odoo search still requires a staging trial.

## 0.2.5 local test build, December 10, 2026

- Add a purple Pushed to Odoo message tag after confirmed success, retaining existing tags.
- Add a message-toolbar Open in Odoo button. One destination opens directly in the default browser; multiple destinations open a record picker.
- Recover record links from earlier completed import journals, with historical tags applied when messages are viewed. Keep links scoped to the configured server/database/user and original Message-ID, independent of Thunderbird's transient message IDs.
- Read saved links locally without automatic Odoo searches or a mailbox scan. Preserve durable links when the short display history is cleared.
- Request tag-management and message-update permissions. Local marker failures warn without replaying or failing an already successful Odoo import.
- Verify the current email and account before opening a saved record, and reject stale selections and malformed stored destinations.

## 0.2.4 local test build, December 8, 2026

- Show selected attachment counts and total bytes, with Select all / Select none and a prominent saved Remove attachments notice.
- Save per-email/account attachment choices; restore and lock unfinished attempts across reopened windows, with content-change detection.
- Identify inline images and exclude them together, removing excluded CID image elements from the imported body.
- Offer the last 10 verified destinations, with a fresh destination check before attaching.
- Show the last 50 local import outcomes with record links and Clear history; keep accounts and servers separate.

## 0.2.3 local test build, December 8, 2026

- Add per-attachment import checkboxes for new opportunities and existing records.
- Remember the Remove attachments preference across review windows.

## 0.2.2 local test build, December 8, 2026

- Keep diagnostics outside the normal push review. A local Settings preference enables separate Review/Debugging tabs; timing updates do not appear/disappear inside the email details. Reserve status space and retain the fixed action footer.
- Use the selected Odooify envelope/arrow/ring icon at 16, 32, 48, 96 and 128 pixels. Preserve the unmodified master and export script in the source archive.
- Rename the extension Odooify and its primary menu action Push to Odoo. Keep the extension ID and stored connection/import history for updates.
- Add purchase orders and requests for quotation, including /odoo/purchase/187. Disable the purchase mark_rfq_as_sent context for imported emails.
- Support other accessible persistent record types with Odoo chatter through runtime model metadata, including custom models. Exclude transient wizards and records without chatter.
- Preview generic record names using an exact-ID row search, with optional contact and translated status fields discovered through read-access-filtered metadata. Reuse metadata only within the same operation; actual rows are fetched on each check.
- Extend known CRM, accounting and inventory support to leads/archived records, credits/journal entries and receipts/internal transfers.
- Show Vendor for purchase records/vendor bills and Contact for generic records. Retain per-destination retry history, multiple-record attachments and no routine duplicate search.

## 0.2.1 local test build, December 8, 2026

- Allow the same received email to be deliberately attached to multiple existing records.
- Scope existing-record import history by account, email, model and record ID; a completed CRM import, including a deleted opportunity, no longer redirects or blocks an attachment.
- Remove routine server duplicate searches from fresh existing-record attachments. Saved successful imports use a direct message read; uncertain posts reconcile against the selected record only.
- Retain checks against replaying interrupted writes or redirecting an unfinished import into another record or a new opportunity. Migrate matching 0.2.0 history without discarding uncertainty.
- Offer explicit reattachment after deletion of a previously completed chatter email.
- Name the exact destination in the success message, clear stale links when changing the URL, and retain the review session for attaching to another record.

## 0.2.0 local test build, December 7, 2026

- Added Attach to existing record with a pasted browser URL and reference/customer/status preview.
- Resolve named Odoo action links, including /odoo/sales/703, through action metadata.
- Support CRM opportunities, quotations/sales orders, invoices/vendor bills and outgoing delivery orders.
- Bind the checked URL and selected record to the review session; revalidate the user and destination before writing.
- Post to the selected model/ID directly, retaining sender/date/body, real attachments, one global duplicate check and durable retry reconciliation.
- Disable core invoice attachment-import processing and quotation sent-status context.
- Link already-imported email on another record instead of silently copying or moving it.

## 0.1.5 local test build, December 7, 2026

- Fixed deleted-opportunity detection: reading only the virtual id field is not proof that a stored record exists.
- Fetch the stored opportunity name and validate the response before deciding the old opportunity exists.
- Model Odoo's phantom ID-only read in tests, covering the failure seen on staging and confirming explicit re-import succeeds.
- Retain permission-error handling and the single global duplicate check only on confirmed re-import.

## 0.1.4 local test build, December 7, 2026

- Recognize missing saved email records separately from malformed or failed reads.
- Offer explicit re-import for a completed import whose entire opportunity is no longer available.
- Confirm absence with ordinary read permissions and perform one fresh global duplicate check before creating a replacement.
- Retain completed/uncertain history on permission errors, lookup failures, surviving or archived opportunities; do not delete existing records.
- Add regression coverage for deleted-opportunity confirmation and the UI's re-import button.

## 0.1.3 local test build, December 7, 2026

- Removed the automatic global email lookup from ordinary review.
- Consolidated normal import to one fresh global Message-ID check before creation.
- Kept explicit Check Odoo status/Recheck status searches available separately.
- Used saved posted-message IDs for retry/duplicate confirmation without global scans.
- Retained unknown-write reconciliation, exact-ID readback, request pacing and attachment checks.

## 0.1.2 local test build, December 7, 2026

- Queued requests one at a time per server after 0.1.1 encountered HTTP 429 during review.
- Added shared pacing/cooldown and bounded read-only retries honoring Retry-After.
- Kept write retries manual and protected by the existing reconciliation journal.
- Retained the compact layout and omission of the automatic source-email attachment.

## 0.1.1 local test build, December 7, 2026

- Ran independent destination, identity, email and duplicate reads concurrently.
- Revalidated only the selected CRM team/stage instead of reloading every choice and user display name for each review/import.
- Confirmed a successful email post by the message ID Odoo returns, retaining both pre-write global duplicate checks and uncertain-outcome safeguards.
- Removed the initial attachment search on an opportunity just created by the current operation; resumed imports still reconcile existing attachments before writing.
- Added scoped live progress and collapsed, content-free request/step timing details on success and failure.
- Stopped fetching and attaching an automatic `original-email.eml`; imported the readable email and its real attachments only. Body-only messages skip every attachment API request.
- Tightened the review layout and kept its action buttons visible in a footer, with the content area scrolling when needed.
- Retained the add-on identity, stored settings and import journal format for in-place updates.

Version 0.1.0 completed a user-run staging import, but both stages were reported slow. The performance changes still require a timed staging trial.

## 0.1.0 local test build, December 4, 2026

- Established an independent Elkor add-on identity for Thunderbird 153 ESR.
- Replaced general import/sync controls with a reviewed new-opportunity workflow.
- Assigned opportunities to the authenticated Odoo user, with chosen CRM team and initial stage.
- Bounded exact Message-ID lookups and made status errors visible.
- Added explicit CRM creation, original-email preservation, attachment checksums, and inline-image links.
- Added durable write reconciliation, account isolation, and guarded retries.
- Added portable checked XPI/source packaging and focused automated tests.

Actual Thunderbird installation and Odoo test-database behavior remain unverified for this build.
