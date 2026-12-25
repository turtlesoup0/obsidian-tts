/**
 * Regression test: button sweep ordering in integrated-ui/view.js
 *
 * Bug (2026-06): The currently-playing TTS position buttons intermittently
 * vanished in the integrated note and only reappeared after opening a TTS
 * note and returning.
 *
 * Root cause: initUI() unconditionally swept ALL button containers from
 * document.body at its very start, and only THEN checked table readiness
 * (`if (!table) return;`). During PartialUpdate-driven re-renders the table
 * is frequently not yet rendered when a fresh block execution runs initUI,
 * so the sweep wiped the visible buttons and the early-return skipped
 * recreation — no teardown log, buttons gone until the next successful render.
 *
 * Fix invariant: the unconditional sweep MUST run only after the table-readiness
 * guards pass (i.e. right before we actually rebuild the UI), so a re-entry that
 * bails early leaves the existing working buttons intact.
 *
 * This is a pure-source structural test (no jsdom) so it runs in the default
 * Jest node environment and directly guards the real view.js file.
 *
 * Run with: npx jest views/integrated-ui/__tests__/view.button-sweep-ordering.test.js
 */

const fs = require('fs');
const path = require('path');

const SRC_PATH = path.join(__dirname, '..', 'view.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

describe('integrated-ui initUI: button sweep ordering', () => {
    // Index of the unconditional document.body button sweep.
    const sweepIdx = src.indexOf("'.integrated-ui-buttons-container, .in-right-group");

    // Index of the FIRST `const table = ...; if (!table)` block — this is the
    // initUI table-readiness guard (the later occurrences are waitForTable /
    // readyTable at the bottom of the file).
    const guardIdx = src.search(
        /const table = dvRef\.container\.querySelector\('\.table-view-table'\);\s*\n\s*if \(!table\)/
    );

    it('locates both the sweep and the table-readiness guard in view.js', () => {
        expect(sweepIdx).toBeGreaterThan(-1);
        expect(guardIdx).toBeGreaterThan(-1);
    });

    it('runs the unconditional button sweep AFTER the table-readiness guard', () => {
        // If the sweep precedes the guard, a not-ready re-entry destroys the
        // visible buttons without recreating them (the reported regression).
        expect(sweepIdx).toBeGreaterThan(guardIdx);
    });

    it('still keeps the sweep BEFORE the search-container dedup block (dedup intent preserved)', () => {
        // The sweep must precede UI (re)creation so duplicate buttons from a
        // prior execution are cleared right before rebuilding.
        const rebuildIdx = src.indexOf("searchContainer.className = 'in-search-container'");
        expect(rebuildIdx).toBeGreaterThan(-1);
        expect(sweepIdx).toBeLessThan(rebuildIdx);
    });
});
