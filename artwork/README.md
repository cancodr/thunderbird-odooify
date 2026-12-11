# Odooify icon

Paul selected the envelope/arrow/ring design on December 8, 2026. `odooify-push-original.png` is the unmodified selected generated image, with its original transparency. This is a new Odooify graphic, rather than the upstream connector icon.

The selected design was created with the built-in image generation tool. Its initial and final edit prompts are preserved in `concept-prompts.md`, option 1. Other concepts listed there are design history, not packaged runtime icons.

`scripts/export-icons.ps1` exports toolbar assets using Windows System.Drawing. It removes excess transparent margins, preserves the artwork's proportions and transparency, and centers it in 16, 32, 48, 96 and 128 pixel canvases. Normal builds use the committed PNG exports and need only Node.js; they do not run the Windows export script.

The XPI includes only `icons/odooify-*.png`. Upstream icon files remain in the complete source archive for provenance.
