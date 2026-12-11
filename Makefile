# Elkor fork, replaced 2026-12-04. GPL-2.0, see LICENSE.
.PHONY: all xpi check test check-js
all: xpi
xpi:
	node scripts/build.mjs
check test check-js:
	node scripts/check.mjs
