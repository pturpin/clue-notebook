(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clone = value => JSON.parse(JSON.stringify(value));
  const engine = createClueEngine();
  const storageKey = "casebook.clue.v1";
  const categories = ["suspect", "weapon", "room"];
  const categoryLabels = { suspect: "Suspects", weapon: "Weapons", room: "Rooms" };
  const deckFields = { suspect: "suspects", weapon: "weapons", room: "rooms" };
  const defaults = {
    suspect: ["Miss Scarlet", "Colonel Mustard", "Mrs. White", "Mr. Green", "Mrs. Peacock", "Professor Plum"],
    weapon: ["Candlestick", "Dagger", "Lead Pipe", "Revolver", "Rope", "Wrench"],
    room: ["Kitchen", "Ballroom", "Conservatory", "Dining Room", "Billiard Room", "Library", "Lounge", "Hall", "Study"]
  };
  function newGame() {
    return {
      version: 1, me: "p0", hand: [], events: [],
      players: [
        { id: "p0", name: "You", character: "Miss Scarlet", count: 6 },
        { id: "p1", name: "Player 2", character: "Colonel Mustard", count: 6 },
        { id: "p2", name: "Player 3", character: "Mrs. White", count: 6 }
      ],
      cards: categories.flatMap(category => defaults[category].map((name, i) => ({ id: `${category}-${i}`, name, category })))
    };
  }
  let game = newGame(), draftPlayers = [], draftMe = game.me;
  let setupSnapshot = "", savedStatus = "Local & private";
  let kind = "suggestion", editing = null, worker = null, lastResult = null, generation = 0;
  function notice(message) { $("notice").textContent = message; $("notice").hidden = !message; }
  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(game));
      savedStatus = "Saved on this device";
    } catch (error) {
      savedStatus = "Not saved - export a backup";
      notice(`Browser storage is unavailable (${error.message}). The game remains open, but export it to keep a backup.`);
    }
    updateSetupDirty();
  }
  function readStored() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.version !== 1) throw new Error("Unsupported game version.");
        engine.validate(parsed);
        game = parsed;
        savedStatus = "Restored from this device";
      }
    } catch (error) {
      notice(`Could not restore the saved game: ${error.message}. The saved data has not been overwritten. Import a backup or save a new setup.`);
    }
  }
  function switchTab(tab) {
    if (tab !== "case" && setupIsDirty()) {
      notice("Save or discard your unsaved setup changes before opening another section. Evidence must use the saved players, play order, deck, and hand.");
      tab = "case";
    }
    for (const id of ["case", "evidence", "notebook"]) $(id).hidden = id !== tab;
    document.querySelectorAll("[data-tab]").forEach(button => {
      button.classList.toggle("active", button.dataset.tab === tab);
      button.setAttribute("aria-current", button.dataset.tab === tab ? "page" : "false");
    });
  }
  const playerName = id => game.players.find(p => p.id === id)?.name ?? "Envelope";
  const cardName = id => game.cards.find(c => c.id === id)?.name ?? "Unknown card";
  function playerOptions(selected, exclude = "") {
    return game.players.filter(p => p.id !== exclude).map(p => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${esc(p.name)}${p.character ? ` (${esc(p.character)})` : ""}</option>`).join("");
  }
  function cardOptions(list, selected) {
    return list.map(c => `<option value="${esc(c.id)}"${c.id === selected ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  }
  function capturePlayers() {
    draftPlayers = draftPlayers.map((p, i) => ({
      id: p.id, name: $(`player-name-${i}`).value.trim(), character: $(`player-character-${i}`).value.trim(), count: Number($(`player-count-${i}`).value)
    }));
  }
  function renderPlayers() {
    $("players").innerHTML = `<div class="player-labels"><span>#</span><span>Name</span><span>Character</span><span>Cards</span><span>Order</span></div>` + draftPlayers.map((p, i) =>
      `<div class="player-row"><span class="order">${i + 1}</span><input id="player-name-${i}" aria-label="Player ${i + 1} name" value="${esc(p.name)}" required maxlength="80"><input id="player-character-${i}" aria-label="Player ${i + 1} character" value="${esc(p.character)}" maxlength="80"><input id="player-count-${i}" aria-label="Player ${i + 1} card count" type="number" min="0" max="57" step="1" value="${p.count}" required><div class="row-tools"><button type="button" data-up="${i}" aria-label="Move player ${i + 1} earlier"${i === 0 ? " disabled" : ""}>&uarr;</button><button type="button" data-remove="${i}" aria-label="Remove player ${i + 1}"${draftPlayers.length <= 2 ? " disabled" : ""}>&times;</button></div></div>`).join("");
    $("me").innerHTML = draftPlayers.map(p => `<option value="${esc(p.id)}"${p.id === draftMe ? " selected" : ""}>${esc(p.name || "Unnamed player")}</option>`).join("");
    $("add-player").disabled = draftPlayers.length >= 8;
    updateCounts();
  }
  function draftCards() {
    const oldIds = new Map(game.cards.map(c => [`${c.category}\0${c.name}`, c.id]));
    const usedIds = new Set(game.cards.map(c => c.id));
    return categories.flatMap(category => $(deckFields[category]).value.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(name => {
      const key = `${category}\0${name}`;
      let id = oldIds.get(key);
      if (!id) {
        do { id = `card-${crypto.randomUUID()}`; } while (usedIds.has(id));
      }
      usedIds.add(id);
      return { id, name, category };
    }));
  }
  function selectedHandNames() {
    return [...$("hand").querySelectorAll("input:checked")].map(input => input.dataset.key);
  }
  function renderHand(selected = []) {
    const selectedKeys = new Set(selected);
    $("hand").innerHTML = `<div class="hand-groups">${categories.map(category => {
      const names = $(deckFields[category]).value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      return `<div><h4 class="hand-category">${categoryLabels[category]}</h4><div class="hand-options">${names.map(name => {
        const key = `${category}:${name}`;
        return `<label class="check-chip"><input type="checkbox" data-key="${esc(key)}"${selectedKeys.has(key) ? " checked" : ""}>${esc(name)}</label>`;
      }).join("")}</div></div>`;
    }).join("")}</div>`;
    updateCounts();
  }
  function updateCounts() {
    const total = categories.reduce((sum, category) => sum + $(deckFields[category]).value.split(/\r?\n/).filter(s => s.trim()).length, 0);
    const counts = draftPlayers.map((p, i) => Number($(`player-count-${i}`)?.value ?? p.count));
    const sum = counts.reduce((a, b) => a + b, 0);
    $("deal-count").textContent = `${total} cards - 3 in the envelope = ${total - 3} to deal. Player hand sizes total ${sum}${sum === total - 3 ? " (balanced)." : " (adjust the counts)."}`;
    const index = draftPlayers.findIndex(p => p.id === draftMe);
    const selected = $("hand").querySelectorAll("input:checked").length;
    $("hand-count").textContent = `${selected} / ${counts[index] ?? 0} known`;
    updateSetupDirty();
  }
  function currentSetupSnapshot() {
    return JSON.stringify({
      players: draftPlayers.map((p, i) => ({
        id: p.id, name: $(`player-name-${i}`)?.value, character: $(`player-character-${i}`)?.value,
        count: $(`player-count-${i}`)?.value
      })),
      me: $("me").value,
      deck: categories.map(category => $(deckFields[category]).value),
      hand: selectedHandNames().sort()
    });
  }
  function setupIsDirty() {
    return Boolean(setupSnapshot) && currentSetupSnapshot() !== setupSnapshot;
  }
  function updateSetupDirty() {
    const dirty = setupIsDirty();
    $("setup-warning").hidden = !dirty;
    $("discard-setup").hidden = !dirty;
    $("save-status").textContent = dirty ? "Unsaved setup changes" : savedStatus;
  }
  function renderSetup() {
    draftPlayers = clone(game.players);
    draftMe = game.me;
    categories.forEach(category => { $(deckFields[category]).value = game.cards.filter(c => c.category === category).map(c => c.name).join("\n"); });
    renderPlayers();
    renderHand(game.hand.map(id => { const c = game.cards.find(c => c.id === id); return `${c.category}:${c.name}`; }));
    setupSnapshot = currentSetupSnapshot();
    updateSetupDirty();
  }
  function setupIdentity(value) {
    return JSON.stringify({ players: value.players.map(p => ({ id: p.id, count: p.count })), cards: value.cards.map(c => ({ id: c.id, category: c.category })), me: value.me });
  }
  $("setup-form").addEventListener("submit", event => {
    event.preventDefault();
    notice("");
    try {
      capturePlayers();
      const cards = draftCards();
      if (new Set(cards.map(c => c.name.toLowerCase())).size !== cards.length) throw new Error("Give every card a unique name across all three categories.");
      const keys = new Set(selectedHandNames());
      const candidate = {
        version: 1, players: clone(draftPlayers), cards, me: draftMe,
        hand: cards.filter(c => keys.has(`${c.category}:${c.name}`)).map(c => c.id), events: []
      };
      engine.validate(candidate);
      const changed = setupIdentity(candidate) !== setupIdentity(game);
      if (changed && game.events.length && !confirm("Changing players, response order, hand sizes, your identity, or the deck clears existing evidence. Continue?")) return;
      if (!changed) candidate.events = clone(game.events);
      engine.validate(candidate);
      game = candidate;
      editing = null;
      persist();
      renderSetup();
      renderEvidence();
      runSolver();
      switchTab("notebook");
    } catch (error) { notice(error.message); }
  });
  $("players").addEventListener("input", updateCounts);
  $("setup-form").addEventListener("input", updateCounts);
  $("setup-form").addEventListener("change", updateSetupDirty);
  $("players").addEventListener("change", () => {
    const old = $("me").value;
    capturePlayers();
    $("me").innerHTML = draftPlayers.map(p => `<option value="${esc(p.id)}"${p.id === old ? " selected" : ""}>${esc(p.name || "Unnamed player")}</option>`).join("");
  });
  $("players").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    capturePlayers();
    if (button.dataset.up !== undefined) {
      const i = Number(button.dataset.up);
      [draftPlayers[i - 1], draftPlayers[i]] = [draftPlayers[i], draftPlayers[i - 1]];
    } else if (button.dataset.remove !== undefined) {
      const i = Number(button.dataset.remove);
      const removed = draftPlayers.splice(i, 1)[0];
      if (removed.id === draftMe) { draftMe = draftPlayers[0].id; renderHand(); }
    }
    renderPlayers();
  });
  $("add-player").addEventListener("click", () => {
    capturePlayers();
    draftPlayers.push({ id: `player-${crypto.randomUUID()}`, name: `Player ${draftPlayers.length + 1}`, character: "", count: 0 });
    renderPlayers();
  });
  $("me").addEventListener("change", () => {
    if (selectedHandNames().length && !confirm("Changing your player clears the selected known hand. Continue?")) { $("me").value = draftMe; return; }
    draftMe = $("me").value;
    renderHand();
  });
  categories.forEach(category => $(deckFields[category]).addEventListener("change", () => { renderHand(selectedHandNames()); }));
  $("hand").addEventListener("change", updateCounts);
  $("discard-setup").addEventListener("click", () => {
    if (!confirm("Discard the unsaved setup changes and restore the saved game setup?")) return;
    notice(""); renderSetup();
  });
  $("new-game").addEventListener("click", () => {
    if (!confirm("Start a new case? This replaces the current game. Export it first if you want a backup.")) return;
    notice(""); game = newGame(); editing = null;
    persist(); renderSetup(); renderEvidence(); runSolver();
  });
  function nextActor() {
    const last = [...game.events].reverse().find(e => e.type === "suggestion" || e.type === "accusation");
    if (!last) return game.players[0].id;
    const index = game.players.findIndex(p => p.id === last.actor);
    return game.players[(index + 1) % game.players.length].id;
  }
  function setKind(value) {
    kind = value;
    document.querySelectorAll("[data-kind]").forEach(button => button.classList.toggle("selected", button.dataset.kind === value));
    $("turn-fields").hidden = value === "reveal";
    $("suggestion-fields").hidden = value !== "suggestion";
    $("reveal-fields").hidden = value !== "reveal";
    $("accusation-fields").hidden = value !== "accusation";
    $("kind-help").textContent = {
      suggestion: "A normal suspect + weapon + room suggestion. Responses stop at the first person who can show a card; later players tell you nothing.",
      reveal: "Use this for question-mark events, public reveals, or other specific ownership facts you actually learned.",
      accusation: "A final accusation checks the envelope. It is not a suggestion and does not use disproof responses."
    }[value];
  }
  function updateReveal() {
    const requested = $("reveal-fact").value === "requested-none";
    $("reveal-owner-field").hidden = requested;
    $("reveal-help").textContent = requested
      ? "Use only when ALL players, INCLUDING the requester, were required to reveal this specific card and nobody could. Every player is excluded, so the card must be in the envelope. Conflicting evidence will be reported."
      : "A publicly shown card still belongs to its holder. If another player privately saw an unknown card, do not record a specific reveal.";
  }
  function updateResponse(preferred = $("response").value, observedPasses = []) {
    const actor = $("actor").value;
    const start = game.players.findIndex(p => p.id === actor);
    const ordered = Array.from({ length: game.players.length - 1 }, (_, i) => game.players[(start + i + 1) % game.players.length]);
    $("response").innerHTML = `<option value="unknown">Not observed / incomplete information</option><option value="none">Nobody could disprove</option>` + ordered.map(p => `<option value="${esc(p.id)}">${esc(p.name)} showed a card</option>`).join("");
    if ([...$("response").options].some(option => option.value === preferred)) $("response").value = preferred;
    const response = $("response").value;
    const passed = [];
    if (response !== "unknown") {
      for (const p of ordered) { if (p.id === response) break; passed.push(p.id); }
    }
    $("passes").innerHTML = ordered.map(p => `<label class="check-chip"><input type="checkbox" value="${esc(p.id)}"${(response === "unknown" ? observedPasses.includes(p.id) : passed.includes(p.id)) ? " checked" : ""}${response !== "unknown" ? " disabled" : ""}>${esc(p.name)} could not disprove</label>`).join("");
    $("response-help").textContent = response === "unknown"
      ? "Check only players you actually observed failing to disprove. Unchecked players provide no evidence."
      : response === "none"
        ? "All other players are excluded from these cards. The suggesting player's hand is not excluded."
        : "Earlier players are automatically excluded from all three cards. Players after the responder provide no evidence.";
    $("shown-field").hidden = response === "unknown" || response === "none";
    updateShown("");
  }
  function updateShown(preferred = $("shown").value) {
    const trio = [$("suspect").value, $("weapon").value, $("room").value];
    $("shown").innerHTML = `<option value="">Unknown card / I did not see it</option>` + cardOptions(game.cards.filter(c => trio.includes(c.id)), preferred);
  }
  function renderEvidence() {
    $("actor").innerHTML = playerOptions(nextActor());
    categories.forEach(category => { $(category).innerHTML = cardOptions(game.cards.filter(c => c.category === category)); });
    $("reveal-owner").innerHTML = playerOptions(game.me);
    $("reveal-card").innerHTML = categories.map(category => `<optgroup label="${categoryLabels[category]}">${cardOptions(game.cards.filter(c => c.category === category))}</optgroup>`).join("");
    $("reveal-fact").value = "has";
    updateReveal();
    $("verdict").value = "unverified"; $("note").value = "";
    updateResponse("unknown"); setKind("suggestion");
    $("record-button").textContent = "Record evidence"; $("cancel-edit").hidden = true;
    $("event-count").textContent = game.events.length;
    $("timeline-count").textContent = `${game.events.length} ${game.events.length === 1 ? "entry" : "entries"}`;
    $("next-turn").textContent = `Suggested next turn: ${playerName(nextActor())} (editable)`;
    $("timeline").innerHTML = game.events.length ? game.events.map((e, i) => {
      let title, description;
      if (e.type === "reveal") {
        title = `${playerName(e.owner)} ${e.fact === "has" ? "has" : "does not have"} ${cardName(e.card)}`;
        description = "Specific ownership fact / question-mark reveal.";
      } else if (e.type === "requested-card") {
        title = `Requested card: ${cardName(e.card)} — nobody could reveal it`;
        description = "All players, including the requester, were required to reveal this specific card. Every player is excluded; the card must be in the envelope unless evidence conflicts.";
      } else {
        title = `${playerName(e.actor)}: ${e.cards.map(cardName).join(" + ")}`;
        if (e.type === "accusation") description = `Accusation ${e.verdict === "unverified" ? "result unknown (no inference)" : e.verdict}.`;
        else {
          const passes = e.passes.map(playerName).join(", ");
          description = e.responder
            ? `${playerName(e.responder)} showed ${e.shown ? cardName(e.shown) : "one of these cards (identity unknown)"}.`
            : e.response === "none" ? "Nobody could disprove." : "Response incomplete / unknown.";
          description += passes ? ` Could not disprove: ${passes}.` : " No observed non-disprovers.";
        }
      }
      return `<li class="history-entry"><div class="entry-top"><span class="entry-label">Evidence ${i + 1} &middot; ${esc(e.type)}</span><div class="actions"><button type="button" class="quiet small" data-edit="${esc(e.id)}">Edit</button><button type="button" class="quiet small danger" data-delete="${esc(e.id)}">Remove</button></div></div><h4>${esc(title)}</h4><p>${esc(description)}</p>${e.note ? `<p class="note">${esc(e.note)}</p>` : ""}</li>`;
    }).join("") : `<li class="empty">The case is still quiet.<br>Record a suggestion or a card reveal to begin.</li>`;
  }
  document.querySelectorAll("[data-kind]").forEach(button => button.addEventListener("click", () => setKind(button.dataset.kind)));
  $("actor").addEventListener("change", () => updateResponse("unknown"));
  $("response").addEventListener("change", () => updateResponse($("response").value));
  $("reveal-fact").addEventListener("change", updateReveal);
  categories.forEach(category => $(category).addEventListener("change", () => updateShown()));
  $("evidence-form").addEventListener("submit", event => {
    event.preventDefault(); notice("");
    try {
      const entry = { id: editing ?? crypto.randomUUID(), type: kind, note: $("note").value.trim() };
      if (kind === "reveal") {
        entry.card = $("reveal-card").value;
        if ($("reveal-fact").value === "requested-none") entry.type = "requested-card";
        else Object.assign(entry, { owner: $("reveal-owner").value, fact: $("reveal-fact").value });
      }
      else {
        Object.assign(entry, { actor: $("actor").value, cards: categories.map(category => $(category).value) });
        if (kind === "accusation") entry.verdict = $("verdict").value;
        else {
          const response = $("response").value;
          Object.assign(entry, {
            response: response === "unknown" || response === "none" ? response : "shown",
            responder: response === "unknown" || response === "none" ? "" : response,
            shown: response === "unknown" || response === "none" ? "" : $("shown").value,
            passes: [...$("passes").querySelectorAll("input:checked")].map(input => input.value)
          });
        }
      }
      const candidate = clone(game);
      if (editing) candidate.events[candidate.events.findIndex(e => e.id === editing)] = entry;
      else candidate.events.push(entry);
      engine.validate(candidate);
      game = candidate; editing = null;
      persist(); renderEvidence(); runSolver(); switchTab("notebook");
    } catch (error) { notice(error.message); }
  });
  $("timeline").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.delete) {
      if (!confirm("Remove this evidence and recalculate all deductions?")) return;
      game.events = game.events.filter(e => e.id !== button.dataset.delete);
      editing = null; notice(""); persist(); renderEvidence(); runSolver();
    } else if (button.dataset.edit) {
      const entry = game.events.find(e => e.id === button.dataset.edit);
      renderEvidence(); editing = entry.id; setKind(entry.type === "requested-card" ? "reveal" : entry.type);
      $("note").value = entry.note;
      if (entry.type === "reveal") {
        $("reveal-owner").value = entry.owner; $("reveal-card").value = entry.card; $("reveal-fact").value = entry.fact;
        updateReveal();
      } else if (entry.type === "requested-card") {
        $("reveal-card").value = entry.card; $("reveal-fact").value = "requested-none";
        updateReveal();
      } else {
        $("actor").value = entry.actor;
        categories.forEach((category, i) => { $(category).value = entry.cards[i]; });
        if (entry.type === "accusation") { updateResponse("unknown"); $("verdict").value = entry.verdict; }
        else { updateResponse(entry.responder || entry.response, entry.passes); updateShown(entry.shown); }
      }
      $("record-button").textContent = "Save corrected evidence"; $("cancel-edit").hidden = false;
      $("evidence-form").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  $("cancel-edit").addEventListener("click", () => { editing = null; renderEvidence(); });
  function clearResults(message, error = false) {
    lastResult = null; $("solver-status").textContent = message;
    $("solver-status").className = `solver-status ${error ? "error" : "working"}`;
    $("envelope").innerHTML = ""; $("board").innerHTML = ""; $("hypothesis").hidden = true;
    $("cell-detail").textContent = "Select a cell to inspect it.";
  }
  function showResult(result) {
    lastResult = result;
    $("deep-search").disabled = false;
    if (result.status === "contradiction") { clearResults(result.message, true); return; }
    if (result.status === "unverified") {
      $("solver-status").textContent = "Search limit reached before finding a complete deal. The board shows only provisional possibilities, not validated deductions. Try Search longer.";
      $("solver-status").className = "solver-status working";
    } else {
      $("solver-status").textContent = result.solved ? "Case solved by deduction: every consistent deal has this envelope."
        : result.incomplete ? "A consistent deal exists. Some searches hit the time limit; unchecked possibilities stay marked ?. All K and D cells are still supported."
          : "Consistent case. Every possible cell is supported by at least one complete deal; all exclusions and deductions are proven.";
      $("solver-status").className = `solver-status${result.incomplete ? " working" : ""}`;
    }
    $("envelope").innerHTML = result.envelope.map(group => {
      const row = result.rows.find(r => r.card === group.cards[0]);
      const certain = group.cards.length === 1 && row && ["known", "inferred"].includes(row.cells.at(-1).state);
      return `<article class="envelope-card"><h3>${group.category} &middot; envelope</h3>${certain ? `<p class="answer">${esc(cardName(group.cards[0]))}</p>` : group.cards.map(id => `<span class="candidate">${esc(cardName(id))}</span>`).join("")}<p class="hint">${certain ? "Proven. Not a hunch." : `${group.cards.length} remaining ${group.cards.length === 1 ? "candidate" : "candidates"}${result.incomplete ? " (may include unchecked assignments)" : ""}.`}</p></article>`;
    }).join("");
    $("hypothesis").hidden = result.solved || !result.hypothesis.length;
    $("hypothesis").innerHTML = `<strong>One feasible envelope:</strong> ${esc(result.hypothesis.map(cardName).join(" + "))}<p>A working hypothesis only. Other envelopes may fit equally well; there is no justified likelihood ranking. Candidate cards across categories are not necessarily feasible in every combination.</p>`;
    const symbols = { known: "K", inferred: "D", possible: "&middot;", no: "&times;", unchecked: "?" };
    const labels = { known: "recorded ownership", inferred: "deduced ownership", possible: "possible owner", no: "excluded owner", unchecked: "unchecked possibility" };
    $("board").innerHTML = `<table><thead><tr><th scope="col">Card</th>${result.owners.map(owner => `<th scope="col"${owner === "envelope" ? ' class="envelope-col"' : ""}>${esc(playerName(owner))}${owner === "envelope" ? "<small>1 per category</small>" : `<small>${game.players.find(p => p.id === owner).count} cards${owner === game.me ? " / you" : ""}</small>`}</th>`).join("")}</tr></thead><tbody>${categories.map(category =>
      `<tr class="category-row"><th colspan="${result.owners.length + 1}">${categoryLabels[category]}</th></tr>` + game.cards.filter(c => c.category === category).map(card => {
        const row = result.rows.find(r => r.card === card.id);
        return `<tr><th scope="row">${esc(card.name)}</th>${row.cells.map((cell, index) => `<td${cell.owner === "envelope" ? ' class="envelope-col"' : ""}><button class="cell ${cell.state}" data-card="${esc(card.id)}" data-cell="${index}" title="${esc(cell.reason)}" aria-label="${esc(`${card.name}, ${playerName(cell.owner)}: ${labels[cell.state]}`)}">${symbols[cell.state]}</button></td>`).join("")}</tr>`;
      }).join("")).join("")}</tbody></table>`;
  }
  function runSolver(budgetMs = 6000) {
    const current = ++generation;
    if (worker) { worker.terminate(); worker = null; }
    clearResults("Investigating complete deals in the background...");
    $("deep-search").disabled = true;
    try {
      const source = `const engine = (${createClueEngine.toString()})(); self.onmessage = e => { try { self.postMessage({result:engine.analyze(e.data.game,{budgetMs:e.data.budgetMs})}); } catch(error) { self.postMessage({error:error.message}); } };`;
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onmessage = event => {
        if (current !== generation) return;
        worker.terminate(); worker = null;
        if (event.data.error) { clearResults(`Solver error: ${event.data.error}`, true); $("deep-search").disabled = false; }
        else showResult(event.data.result);
      };
      worker.onerror = event => {
        if (current !== generation) return;
        worker.terminate(); worker = null; $("deep-search").disabled = false;
        clearResults(`The solver worker failed: ${event.message || "background scripts are blocked by this browser"}. Try a browser that allows local HTML workers. Your game has not been changed.`, true);
      };
      worker.postMessage({ game: clone(game), budgetMs });
    } catch (error) {
      $("deep-search").disabled = false;
      clearResults(`Cannot start the solver: ${error.message}. Open the HTML in a modern browser that supports local background workers. Your game remains available for export.`, true);
    }
  }
  $("board").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !lastResult) return;
    const cell = lastResult.rows.find(r => r.card === button.dataset.card).cells[Number(button.dataset.cell)];
    $("cell-detail").textContent = `${cardName(button.dataset.card)} / ${playerName(cell.owner)}: ${cell.reason}`;
  });
  $("deep-search").addEventListener("click", () => runSolver(30000));
  $("add-evidence").addEventListener("click", () => switchTab("evidence"));
  document.querySelectorAll("[data-tab]").forEach(button => button.addEventListener("click", () => switchTab(button.dataset.tab)));
  $("export").addEventListener("click", () => {
    if (setupIsDirty()) {
      notice("Export paused: save or discard your setup changes first, so the backup matches the setup on screen.");
      switchTab("case");
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(game, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "casebook-game.json";
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("import").addEventListener("change", async event => {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (file.size > 2000000) throw new Error("Game backups must be smaller than 2 MB.");
      const parsed = JSON.parse(await file.text());
      if (parsed.version !== 1) throw new Error("Unsupported game version.");
      engine.validate(parsed);
      if (!confirm("Import this game and replace the current case? Export the current game first if needed.")) return;
      notice(""); game = parsed; editing = null;
      persist(); renderSetup(); renderEvidence(); runSolver(); switchTab("notebook");
    } catch (error) { notice(`Could not import game: ${error.message}. The current game has not been replaced.`); }
    finally { event.target.value = ""; }
  });
  readStored(); renderSetup(); renderEvidence(); runSolver();
})();
