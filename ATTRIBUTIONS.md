# Attribution and provenance

Odooify is an independent derivative of **Odoo Email Connector / thunderbird2odoo**, created by **Joerg Steffens and upstream contributors**. Their work provided the project's starting point and API-client foundation.

- Upstream repository: [joergsteffens/thunderbird2odoo](https://github.com/joergsteffens/thunderbird2odoo)
- Fork baseline: [`v0.7.0`, commit `775902ebc03a346d1cc2d51bbede22411dd703c3`](https://github.com/joergsteffens/thunderbird2odoo/tree/775902ebc03a346d1cc2d51bbede22411dd703c3)
- Original documentation: [README.upstream.md](README.upstream.md)
- License: [GNU General Public License, version 2](LICENSE)
- Distribution notice: [NOTICE.txt](NOTICE.txt)

Upstream attribution and applicable notices are retained. This fork is not an upstream release, and credit does not imply review, affiliation, or endorsement by the upstream contributors.

## Code and documentation

| Material | Origin and changes |
| --- | --- |
| `lib/odooClient.js` | Derived from upstream. Retains authentication/JSON-2 request and identity/Message-ID helpers, with changes for bounded lookups, validation, safe diagnostics, request pacing, and target-specific reconciliation. |
| `background.js`, `options.html`, `options.js` | Derived from upstream files and substantially replaced for the reviewed opportunity/existing-record workflow. |
| `manifest.json`, `package.json`, `Makefile`, `README.md`, `CHANGELOG.md` | Derived project metadata, build configuration, and documentation, modified for Odooify. The original README is preserved separately. |
| Legacy `dialog.*`, `displayScript.js`, `lib/domUtils.js`, `lib/importChoice.js`, `lib/mailCache.js`, `lib/odooMailUpload.js`, and `lib/predecessor.js` | Retained upstream source. These legacy runtime modules are excluded from the current XPI. |
| Retained upstream tests and helpers | Preserved in `test/`, with obsolete background/options/display tests under `test/upstream/`. Some legacy helper tests still run; historical tests under `test/upstream/` do not. |
| New import/review/message-link UI, CRM/MIME/import services, destination search/validation, scheduler, history/link/tag services, tests, and portable build scripts | Added for this fork beginning December 4, 2026, with modifications through December 11, 2026. The project was formerly named Elkor Odoo Mail Link. |

Odooify is distributed under GNU GPL version 2. See [LICENSE](LICENSE) for the complete terms and warranty disclaimer. This attribution file supplements the license and source notices; it does not replace them or reassign ownership of upstream work.

## Artwork

The source retains the upstream connector's `thunderbird2odoo.svg`, `icons/odoo-*.png`, and screenshots under `images/` as part of the original project. Credit for those retained project assets remains with their upstream creators. They are not the current Odooify runtime icon.

The new Odooify envelope/arrow/ring icon was generated using OpenAI's built-in image generation tool in December 2026. Its unmodified transparent master is [artwork/odooify-push-original.png](artwork/odooify-push-original.png). Design prompts are preserved in [artwork/concept-prompts.md](artwork/concept-prompts.md), and the export process is described in [artwork/README.md](artwork/README.md). The XPI uses the resulting `icons/odooify-16.png`, `-32.png`, `-48.png`, `-96.png`, and `-128.png` exports. This generated asset is distinct from the upstream connector artwork.

## Reference implementations and API documentation

Development used Odoo's public source and documentation to understand API contracts, routing, permissions, and model hooks. The inspected source baseline was Odoo `saas-19.3`, commit [`295ce7776bd69d12fa4d5d50d8a35450a449e878`](https://github.com/odoo/odoo/tree/295ce7776bd69d12fa4d5d50d8a35450a449e878). Odoo server code is not bundled as an Odooify runtime dependency.

Thunderbird's [WebExtension API documentation](https://webextension-api.thunderbird.net/en/esr-mv2/) informed use of its message, MIME, storage, menu, permission, and tag APIs. Thunderbird is required to run the add-on and is not bundled with it.

Odoo and Thunderbird names identify the products with which Odooify integrates. No affiliation with or endorsement by those projects is implied.
