async function runClueUiTests() {
  "use strict";
  const $ = id => document.getElementById(id);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const results = [];
  const key = "casebook.clue.test";
  const originalConfirm = window.confirm;
  window.confirm = () => true;
  const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event("change", { bubbles: true })); };
  async function waitForSolver() {
    const deadline = Date.now() + 12000;
    while ($("deep-search").disabled && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert(!$("deep-search").disabled, "The solver did not finish.");
  }
  async function reset() {
    $("new-game").click(); await waitForSolver();
    assert(!$("solver-status").classList.contains("error"), "Fresh game was inconsistent.");
  }
  function openEvidence() { document.querySelector('[data-tab="evidence"]').click(); }
  async function submit() { $("evidence-form").requestSubmit(); await waitForSolver(); }
  try {
    await waitForSolver();
    await reset();
    openEvidence();
    change("actor", "p0"); change("response", "p1"); $("shown").value = "suspect-0";
    await submit();
    assert($("shown").value === "", "A shown card leaked into the next entry.");
    openEvidence();
    change("actor", "p1"); change("response", "p2");
    assert($("shown").value === "", "A new responder inherited the previous shown card.");
    await submit();
    const entries = JSON.parse(localStorage.getItem(key)).events;
    assert(entries[1].shown === "", "Unknown disproof was saved as a specific-card reveal.");
    assert(!$("solver-status").classList.contains("error"), "Stale shown-card ownership caused a contradiction.");
    results.push("Previous shown card cannot carry into a new suggestion");

    openEvidence();
    change("actor", "p0"); change("response", "p1"); $("shown").value = "weapon-0";
    change("response", "p2");
    assert($("shown").value === "", "Changing the responder retained a shown card.");
    $("shown").value = "weapon-0"; change("actor", "p1");
    assert($("shown").value === "", "Changing the actor retained a shown card.");
    results.push("Actor and responder changes clear the specific-card selection");

    await reset(); openEvidence();
    document.querySelector('[data-kind="accusation"]').click();
    change("actor", "p0");
    change("suspect", "suspect-2"); change("weapon", "weapon-2"); change("room", "room-2");
    await submit();
    openEvidence(); document.querySelector("[data-edit]").click();
    document.querySelector('[data-kind="suggestion"]').click();
    const responders = [...$("response").options].map(option => option.value);
    assert(responders.join() === "unknown,none,p1,p2", "Edited accusation uses the wrong actor's response order.");
    assert([...$("shown").options].map(option => option.value).join() === ",suspect-2,weapon-2,room-2", "Edited accusation has stale shown-card choices.");
    change("response", "p1"); await submit();
    const corrected = JSON.parse(localStorage.getItem(key)).events[0];
    assert(corrected.type === "suggestion" && corrected.responder === "p1", "Converted accusation could not be saved.");
    results.push("Accusation-to-suggestion edits rebuild response order and card choices");

    await reset();
    const savedBefore = localStorage.getItem(key);
    const handCard = document.querySelector("#hand input");
    handCard.checked = true; handCard.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[data-up="2"]').click();
    assert(!$("setup-warning").hidden && $("save-status").textContent === "Unsaved setup changes", "Dirty setup is not visible.");
    openEvidence();
    assert(!$("case").hidden && $("evidence").hidden, "Unsaved setup permitted recording evidence with stale order.");
    document.querySelector('[data-tab="notebook"]').click();
    assert(!$("case").hidden && $("notebook").hidden, "Unsaved hand permitted a stale deduction board.");
    $("export").click();
    assert($("notice").textContent.startsWith("Export paused:") && localStorage.getItem(key) === savedBefore, "Unsaved setup was exported or persisted.");
    $("discard-setup").click();
    assert($("setup-warning").hidden && !document.querySelector("#hand input").checked, "Discard did not restore the saved hand.");
    assert($("player-name-1").value === "Player 2", "Discard did not restore saved response order.");
    results.push("Unsaved setup blocks evidence, deductions, and export; discard restores saved state");

    const selected = document.querySelector("#hand input");
    selected.checked = true; selected.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[data-up="2"]').click();
    $("setup-form").requestSubmit(); await waitForSolver();
    assert($("setup-warning").hidden, "Saving setup did not clear dirty state.");
    let saved = JSON.parse(localStorage.getItem(key));
    assert(saved.players.map(p => p.id).join() === "p0,p2,p1" && saved.hand.join() === "suspect-0", "Saved setup omitted reordered players or known hand.");
    openEvidence(); change("actor", "p0"); change("response", "p2");
    assert(!$("passes").querySelector("input:checked"), "New response order used stale automatic non-disprovers.");
    await submit();
    saved = JSON.parse(localStorage.getItem(key));
    assert(saved.events[0].passes.length === 0, "False non-disprover was recorded after setup save.");
    results.push("Saved reordered setup and hand govern all subsequent evidence");

    await reset(); openEvidence();
    change("actor", "p0"); change("response", "p1"); $("shown").value = "weapon-0";
    await submit(); openEvidence(); document.querySelector("[data-edit]").click();
    assert($("shown").value === "weapon-0", "Editing a suggestion lost its recorded shown card.");
    $("cancel-edit").click();
    document.querySelector('[data-kind="reveal"]').click();
    change("reveal-owner", "p0"); change("reveal-card", "weapon-0"); await submit();
    assert($("solver-status").classList.contains("error") && !$("board").textContent.trim(), "Contradiction did not clear stale deductions.");
    openEvidence(); [...document.querySelectorAll("[data-edit]")].at(-1).click();
    change("reveal-fact", "not"); await submit();
    assert(!$("solver-status").classList.contains("error"), "Correcting evidence did not resolve contradiction.");
    openEvidence(); [...document.querySelectorAll("[data-delete]")].at(-1).click();
    await waitForSolver();
    assert(JSON.parse(localStorage.getItem(key)).events.length === 1, "Removing evidence failed to persist.");
    results.push("Suggestion edits preserve evidence; contradiction corrections and removals recompute");

    await reset(); openEvidence();
    document.querySelector('[data-kind="reveal"]').click();
    change("reveal-fact", "requested-none"); change("reveal-card", "suspect-0");
    $("note").value = "Everyone had to reveal, including the requester.";
    assert($("reveal-owner-field").hidden && $("reveal-help").textContent.includes("INCLUDING the requester"), "All-player rule is unclear.");
    await submit();
    let requestedGame = JSON.parse(localStorage.getItem(key));
    assert(requestedGame.events.length === 1 && requestedGame.events[0].type === "requested-card" &&
      requestedGame.events[0].card === "suspect-0" && !("owner" in requestedGame.events[0]), "Requested card was recorded as a per-player reveal.");
    const envelopeCell = card => document.querySelector(`[data-card="${card}"].cell[data-cell="3"]`);
    assert(envelopeCell("suspect-0").classList.contains("inferred"), "Requested card was not deduced in the envelope.");
    envelopeCell("suspect-0").click();
    assert($("cell-detail").textContent.includes("including the requester") && $("cell-detail").textContent.includes("only owner is the envelope"), "Board omitted requested-card deduction basis.");
    openEvidence();
    assert($("timeline").textContent.includes("nobody could reveal it") && $("timeline").textContent.includes("All players, including the requester"), "Timeline omitted the all-player fact.");
    document.querySelector("[data-edit]").click();
    assert($("reveal-fact").value === "requested-none" && $("reveal-card").value === "suspect-0" && $("note").value === requestedGame.events[0].note, "Editing lost the requested card or note.");
    change("reveal-card", "weapon-0"); await submit();
    assert(envelopeCell("suspect-0").classList.contains("possible") && envelopeCell("weapon-0").classList.contains("inferred"), "Correction left stale requested-card deductions.");
    openEvidence(); document.querySelector("[data-delete]").click(); await waitForSolver();
    assert(envelopeCell("weapon-0").classList.contains("possible") && JSON.parse(localStorage.getItem(key)).events.length === 0, "Removal left stale requested-card evidence.");
    results.push("Requested-card entry explains all-player exclusions and supports correction and removal");

    await reset();
    const known = document.querySelector("#hand input");
    known.checked = true; known.dispatchEvent(new Event("change", { bubbles: true }));
    $("setup-form").requestSubmit(); await waitForSolver(); openEvidence();
    document.querySelector('[data-kind="reveal"]').click();
    change("reveal-fact", "requested-none"); change("reveal-card", "suspect-0"); await submit();
    assert($("solver-status").classList.contains("error") && !$("board").textContent.trim() &&
      JSON.parse(localStorage.getItem(key)).hand.includes("suspect-0"), "Requested card silently overwrote the requester's known hand.");
    openEvidence(); document.querySelector("[data-edit]").click();
    change("reveal-fact", "has");
    assert(!$("reveal-owner-field").hidden, "Converting back to a normal reveal hid the owner.");
    change("reveal-owner", "p0"); await submit();
    assert(!$("solver-status").classList.contains("error") && JSON.parse(localStorage.getItem(key)).events[0].type === "reveal", "Requested-card correction to a reveal did not resolve contradiction.");
    openEvidence(); document.querySelector("[data-edit]").click();
    change("reveal-fact", "requested-none"); await submit();
    assert($("solver-status").classList.contains("error"), "Normal reveal conversion lost the all-player rule.");
    openEvidence(); document.querySelector("[data-delete]").click(); await waitForSolver();
    assert(!$("solver-status").classList.contains("error"), "Removing the conflicting requested-card event did not restore the known hand.");
    results.push("Requested-card conflicts are explicit and conversion preserves normal reveal behavior");

    await reset(); openEvidence();
    document.querySelector('[data-kind="reveal"]').click();
    change("reveal-fact", "requested-none"); change("reveal-card", "room-0"); await submit();
    const originalClick = HTMLAnchorElement.prototype.click;
    let backup;
    try {
      HTMLAnchorElement.prototype.click = function () {
        if (this.download === "casebook-game.json") backup = fetch(this.href).then(response => response.text());
        else originalClick.call(this);
      };
      $("export").click();
      assert(backup, "Export did not create a backup.");
      const json = await backup;
      requestedGame = JSON.parse(json);
      assert(requestedGame.version === 1 && requestedGame.events[0].type === "requested-card", "Export lost requested-card evidence or changed backup version.");
      await reset();
      const importGame = async data => {
        const files = new DataTransfer();
        files.items.add(new File([data], "casebook-game.json", { type: "application/json" }));
        $("import").files = files.files;
        $("import").dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        await waitForSolver();
      };
      await importGame(json);
      assert(envelopeCell("room-0").classList.contains("inferred") && JSON.parse(localStorage.getItem(key)).events[0].type === "requested-card", "Import lost requested-card deduction or persistence.");
      requestedGame.events = [];
      await importGame(JSON.stringify(requestedGame));
      assert(envelopeCell("room-0").classList.contains("possible") && JSON.parse(localStorage.getItem(key)).events.length === 0, "Existing version-1 backup did not restore original possibilities.");
    } finally { HTMLAnchorElement.prototype.click = originalClick; }
    results.push("Requested-card JSON export/import and existing version-1 backups preserve deductions");
    return { passed: results.length, tests: results };
  } finally {
    window.confirm = originalConfirm;
    localStorage.removeItem(key);
  }
}
