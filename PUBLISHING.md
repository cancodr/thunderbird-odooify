# Publishing Odooify

The public source repository is https://github.com/cancodr/thunderbird-odooify. The current version is **Odooify 0.3.4**. A source push does not create a GitHub release or submit an add-on to Thunderbird Add-ons (ATN). ATN submission and acceptance remain pending.

## Attribution and source distribution

Odooify is derived from Odoo Email Connector / thunderbird2odoo v0.7.0 by Joerg Steffens and upstream contributors, baseline commit `775902ebc03a346d1cc2d51bbede22411dd703c3`. Retain the original LICENSE, upstream notices, README.upstream.md, NOTICE.txt and ATTRIBUTIONS.md. Distribute the complete corresponding source and build scripts alongside each XPI under GNU GPL version 2. The build includes license and attribution files in the XPI and creates a source archive and SHA256SUMS.txt.

## Reproducible local build

Use Node.js 22 or later. No npm installation, transpilation, external build service or runtime dependency is required. From the repository root, run `node scripts/build.mjs`. It checks syntax, runs the active tests, and writes `dist/odooify-0.3.4.xpi`, `dist/odooify-0.3.4-source.zip` and `dist/SHA256SUMS.txt`. The archive ordering and timestamps are fixed; rebuilding unchanged source produces the same bytes. The source archive contains the files needed to run this command again.

GitHub Actions runs that same build and retains the XPI, source ZIP and checksums as a build artifact. It does not create a release or upload anything to ATN automatically. See README.md for current live-validation limits.

## Before a public Add-ons listing

ATN's [review policy](https://thunderbird.github.io/atn-review-policy/) requires a distinct name and meaningful differences for forks, a full privacy policy in the listing, and working reviewer test information. Internal/private and distribution-testing builds are not eligible for listed distribution. Odooify has a separate name and add-on ID, and substantial workflow changes. The validation and submission work below is still required before an ATN listing.

Validate the exact candidate build in a supported Thunderbird release against a disposable Odoo test database. Cover new-opportunity creation; URL, Search and Recent destination tabs; preserved drafts and checked destinations across tab switches; rendered sender/date/body; attachment selection/downloads/inline images; duplicate/retry behavior; local tags/links; and replying from Odoo. Confirm Search loads record types on first open and searches only on explicit request. Check followers and outgoing mail with test recipients, including any server-specific automation. Mocked tests do not establish those live results. Do not use customer messages or production credentials for reviewer access.

Check Settings at wide and narrow window sizes. Verify that an existing single alias survives an upgrade, multiple comma-separated aliases normalize and save, and links from each saved alias can be checked while unrelated domains remain blocked. Confirm requests and generated links use the primary address, and that changing the alias list invalidates open reviews. Current-build live alias and Settings layout validation remains pending.

For future releases, update the version consistently in manifest.json and package.json and update the changelog/notices/privacy version and archive names. Keep `odoo-mail-link@elkor.net` and existing storage/reconciliation keys so installed profiles can update without losing settings or import history. Verify the minimum supported Thunderbird version against the APIs actually used.

## ATN submission material

Use the developer hub at https://addons.thunderbird.net/developers/. The `addons.thunderbird.net/` directory contains the summary, description, full privacy-policy text and reviewer notes prepared for Odooify 0.3.4. Review them against the exact submission build. Choose GNU GPL version 2 as the license, credit the upstream project, and link the public repository for source and support. Paste the complete privacy policy into ATN's privacy field. Add screenshots made with synthetic email and records, and supply the matching XPI and source archive when requested.

Provide reviewers with a dedicated, limited test account/database through ATN's private reviewer channel if they require one. Never commit credentials or place them in the public description or repository. Manual review is expected because this add-on requests access to messages. Submission and acceptance have not yet been performed.
