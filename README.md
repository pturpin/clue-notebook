# The Casebook

A static, offline-capable Clue / Cluedo notebook and deduction solver.

## Use the notebook

Open `index.html` in a modern browser, or use the repository's GitHub Pages site.

1. Set players in response order, characters, exact hand sizes, and your known cards.
2. Save the setup. The card lists are editable for different editions.
3. Record suggestions, failed disprovers, and the first player who showed a card.
   Specify the shown card only when you actually saw it.
4. Record specific ownership facts from public reveals or question-mark events.
5. Inspect the deduction board and remaining envelope candidates. Every cell can
   explain its evidence or deduction basis.

Final accusations are separate from suggestions. An incorrect accusation rules
out the complete three-card combination, not each of its cards individually.
Evidence entries can be edited or removed, and all deductions are recalculated.

When a question-mark card requests a specific card and **every player, including
the requester**, must reveal it but nobody can, open **Record evidence > Card
reveal / ?**. Under **What did you learn?**, choose **Requested card — nobody
could reveal it (all players required)**, select that card, and record the entry.
This single event excludes all players and deduces that the card is in the
envelope. It does not exclude unrelated cards or act as a three-card suggestion.
The timeline and board explain the deduction. Conflicting known hands or reveals
show an explicit contradiction; correcting or removing the entry recalculates
the case. Requested-card entries save and export/import with the rest of the
game; existing version-1 JSON backups remain supported.

## Privacy and deductions

The repository and GitHub Pages site are public. Each game stays in the browser's
local storage on that device; the app does not upload game data. Export JSON
backups before switching browsers, devices, or URLs. Imported backups replace
the current game only after confirmation.

The solver assigns each card to exactly one player or the envelope, enforces
exact hand sizes, and puts exactly one suspect, weapon, and room in the envelope.
All remaining cards must be dealt: shared or undealt cards are not supported.
Unknown disproofs mean the responder holds at least one of the suggested cards.

Ownership is labeled recorded, deduced, possible, excluded, or unchecked. A
search time limit never turns an unchecked assignment into a proven fact.
The displayed working hypothesis is one feasible envelope, not a probability
ranking. Inconsistent evidence is reported explicitly.

## Development and checks

There are no runtime dependencies, server, or build requirements for the site.
Edit `index.html`, `styles.css`, `app.js`, and `solver.js` directly.

To generate the single-file offline notebook and browser test runners:

```sh
python build.py
```

This creates `Clue notebook.html` in the parent directory, plus ignored
`tests.html` and `ui-tests.html` in the repository. Open the test pages in a
browser to run the 18 engine checks and 9 UI regression scenarios. UI tests use
a separate storage key and do not modify the notebook's saved game.

The engine checks include an independent exhaustive legal-deal comparison.
The UI regressions cover shown-card resets, accusation-to-suggestion edits,
unsaved setup protection, reordered players, corrected evidence, and requested
cards (all-player exclusions, contradictions, editing/removal, and JSON backups).

## Hosting

GitHub Pages uses `.github/workflows/pages.yml`. Pushes to `main` and manual
workflow runs deploy only the four runtime files, not development/test files.
In repository Settings > Pages, the source is **GitHub Actions**.

This is an unofficial companion. Clue / Cluedo and their character names are
trademarks of their respective owners.
