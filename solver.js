/* Pure constraint engine; also serialized into a worker by the notebook. */
function createClueEngine() {
  "use strict";
  const bits = mask => {
    const out = [];
    for (let bit = 1; bit <= mask; bit *= 2) if (mask & bit) out.push(bit);
    return out;
  };
  const single = mask => mask !== 0 && (mask & (mask - 1)) === 0;
  function validate(game) {
    if (!game || !Array.isArray(game.players) || !Array.isArray(game.cards) ||
        !Array.isArray(game.hand) || !Array.isArray(game.events)) {
      throw new Error("The game file is missing players, cards, hand, or evidence.");
    }
    if (game.players.length < 2 || game.players.length > 8) throw new Error("Use 2 to 8 players.");
    const playerIds = new Set(game.players.map(p => p.id));
    const cardIds = new Set(game.cards.map(c => c.id));
    if (playerIds.size !== game.players.length || cardIds.size !== game.cards.length ||
        game.players.some(p => typeof p.id !== "string" || !p.id || !p.name?.trim()) ||
        game.cards.some(c => typeof c.id !== "string" || !c.id || !c.name?.trim())) {
      throw new Error("Players and cards must have unique IDs and nonempty names.");
    }
    if (!playerIds.has(game.me)) throw new Error("Select your player.");
    const groups = ["suspect", "weapon", "room"];
    if (game.cards.length > 60 || groups.some(g => !game.cards.some(c => c.category === g)) ||
        game.cards.some(c => !groups.includes(c.category))) {
      throw new Error("Use 1 to 60 cards, with at least one suspect, weapon, and room.");
    }
    if (game.players.some(p => !Number.isInteger(p.count) || p.count < 0) ||
        game.players.reduce((sum, p) => sum + p.count, 0) !== game.cards.length - 3) {
      throw new Error("Player hand sizes must total the number of cards minus the three envelope cards.");
    }
    if (new Set(game.hand).size !== game.hand.length || game.hand.some(id => !cardIds.has(id)) ||
        game.hand.length > game.players.find(p => p.id === game.me).count) {
      throw new Error("Your known hand contains duplicate, invalid, or too many cards.");
    }
    const eventIds = new Set();
    for (const event of game.events) {
      if (!event || typeof event.id !== "string" || eventIds.has(event.id)) throw new Error("Evidence IDs must be unique.");
      eventIds.add(event.id);
      if (typeof event.note !== "string" || event.note.length > 2000) throw new Error("Evidence notes must be text of at most 2,000 characters.");
      if (event.type === "suggestion" || event.type === "accusation") {
        if (!playerIds.has(event.actor) || !Array.isArray(event.cards) || event.cards.length !== 3 ||
            groups.some((g, i) => game.cards.find(c => c.id === event.cards[i])?.category !== g)) {
          throw new Error("Every suggestion or accusation needs a player, suspect, weapon, and room.");
        }
        if (event.type === "accusation") {
          if (!["incorrect", "correct", "unverified"].includes(event.verdict)) throw new Error("Choose an accusation result.");
        } else {
          if (!Array.isArray(event.passes) || new Set(event.passes).size !== event.passes.length ||
              event.passes.some(id => !playerIds.has(id) || id === event.actor || id === event.responder)) {
            throw new Error("Non-disprovers must be other players, not the responder.");
          }
          if (event.responder !== "" && !playerIds.has(event.responder)) throw new Error("Choose a valid responder.");
          if (event.responder === event.actor) throw new Error("The suggesting player cannot disprove their own suggestion.");
          if (event.shown && (!event.responder || !event.cards.includes(event.shown))) throw new Error("The shown card must belong to this suggestion and have a responder.");
          if (!["unknown", "none", "shown"].includes(event.response) ||
              (event.response === "shown") !== Boolean(event.responder)) throw new Error("The response does not match the responder.");
          if (event.response !== "unknown") {
            const start = game.players.findIndex(p => p.id === event.actor);
            const expected = [];
            for (let step = 1; step < game.players.length; step++) {
              const id = game.players[(start + step) % game.players.length].id;
              if (id === event.responder) break;
              expected.push(id);
            }
            if (expected.length !== event.passes.length || expected.some(id => !event.passes.includes(id))) {
              throw new Error("Non-disprovers must match the response order before the first responder.");
            }
          }
        }
      } else if (event.type === "reveal") {
        if (!playerIds.has(event.owner) || !cardIds.has(event.card) || !["has", "not"].includes(event.fact)) {
          throw new Error("A card reveal needs a valid player, card, and ownership fact.");
        }
      } else if (event.type === "requested-card") {
        if (!cardIds.has(event.card)) {
          throw new Error("A requested-card event needs a valid specific card.");
        }
      } else {
        throw new Error("Unknown evidence type.");
      }
    }
    return true;
  }
  function analyze(game, options = {}) {
    validate(game);
    const started = Date.now();
    const budget = options.budgetMs ?? 6000;
    const deadline = started + budget;
    const timeout = {};
    let nodes = 0;
    const owners = [...game.players.map(p => p.id), "envelope"];
    const env = 2 ** game.players.length;
    const ownerBit = new Map(owners.map((id, i) => [id, 2 ** i]));
    const cardIndex = new Map(game.cards.map((c, i) => [c.id, i]));
    const initial = game.cards.map(() => 2 ** owners.length - 1);
    const direct = game.cards.map(() => ({}));
    const clauses = [];
    const force = (id, owner, yes, source) => {
      const index = cardIndex.get(id), bit = ownerBit.get(owner);
      initial[index] = yes ? initial[index] & bit : initial[index] & ~bit;
      const key = `${owner}:${yes ? "has" : "not"}`;
      (direct[index][key] ||= []).push(source);
    };
    game.hand.forEach(id => force(id, game.me, true, "Your known hand"));
    game.events.forEach((event, i) => {
      const source = `Evidence ${i + 1}`;
      if (event.type === "reveal") force(event.card, event.owner, event.fact === "has", source);
      if (event.type === "requested-card") {
        const reason = `${source}: all players, including the requester, were required to reveal this specific card; nobody could reveal it`;
        game.players.forEach(p => force(event.card, p.id, false, reason));
        (direct[cardIndex.get(event.card)]["envelope:deduced"] ||= []).push(`${reason}. No player holds it, so its only owner is the envelope.`);
      }
      if (event.type === "suggestion") {
        event.passes.forEach(id => event.cards.forEach(card => force(card, id, false, `${source}: could not disprove`)));
        if (event.shown) force(event.shown, event.responder, true, `${source}: specific card shown`);
        else if (event.responder) clauses.push(event.cards.map(id => ({ index: cardIndex.get(id), bit: ownerBit.get(event.responder), yes: true })));
      }
      if (event.type === "accusation") {
        if (event.verdict === "correct") event.cards.forEach(id => force(id, "envelope", true, `${source}: correct accusation`));
        if (event.verdict === "incorrect") clauses.push(event.cards.map(id => ({ index: cardIndex.get(id), bit: env, yes: false })));
      }
    });
    const allIndices = game.cards.map((_, i) => i);
    const cardinalities = game.players.map(p => ({ indices: allIndices, bit: ownerBit.get(p.id), count: p.count }));
    ["suspect", "weapon", "room"].forEach(category => cardinalities.push({
      indices: allIndices.filter(i => game.cards[i].category === category), bit: env, count: 1
    }));
    function propagate(domains) {
      let changed = true;
      while (changed) {
        changed = false;
        if (domains.some(d => d === 0)) return false;
        for (const rule of cardinalities) {
          let fixed = 0;
          const pending = [];
          for (const i of rule.indices) {
            if (domains[i] === rule.bit) fixed++;
            else if (domains[i] & rule.bit) pending.push(i);
          }
          if (fixed > rule.count || fixed + pending.length < rule.count) return false;
          if (fixed === rule.count || fixed + pending.length === rule.count) {
            for (const i of pending) {
              const next = fixed === rule.count ? domains[i] & ~rule.bit : rule.bit;
              if (next !== domains[i]) { domains[i] = next; changed = true; }
            }
          }
        }
        for (const clause of clauses) {
          let satisfied = false;
          const possible = [];
          for (const term of clause) {
            const d = domains[term.index];
            if (term.yes ? d === term.bit : !(d & term.bit)) { satisfied = true; break; }
            if (term.yes ? d & term.bit : d & ~term.bit) possible.push(term);
          }
          if (satisfied) continue;
          if (!possible.length) return false;
          if (possible.length === 1) {
            const term = possible[0], old = domains[term.index];
            const next = term.yes ? term.bit : old & ~term.bit;
            if (next !== old) { domains[term.index] = next; changed = true; }
          }
        }
      }
      return !domains.some(d => d === 0);
    }
    function search(domains) {
      if (++nodes % 64 === 0 && Date.now() > deadline) throw timeout;
      if (!propagate(domains)) return null;
      let index = -1, width = Infinity;
      for (let i = 0; i < domains.length; i++) {
        const size = bits(domains[i]).length;
        if (size > 1 && size < width) { width = size; index = i; }
      }
      if (index === -1) return domains;
      for (const bit of bits(domains[index])) {
        const next = domains.slice();
        next[index] = bit;
        const solution = search(next);
        if (solution) return solution;
      }
      return null;
    }
    const domains = initial.slice();
    if (!propagate(domains)) return { status: "contradiction", message: "No deal matches these facts and hand sizes. Correct or remove evidence; no deductions are being displayed.", nodes };
    const supported = game.cards.map(() => 0);
    let witness = null, incomplete = false;
    const addSolution = solution => {
      solution.forEach((bit, i) => { supported[i] |= bit; });
    };
    try {
      witness = search(domains.slice());
      if (!witness) return { status: "contradiction", message: "No complete deal satisfies the combined evidence. Correct or remove evidence; no deductions are being displayed.", nodes };
      addSolution(witness);
      for (let i = 0; i < domains.length; i++) {
        for (const bit of bits(domains[i])) {
          if (supported[i] & bit) continue;
          if (Date.now() > deadline) throw timeout;
          const trial = domains.slice();
          trial[i] = bit;
          const solution = search(trial);
          if (solution) addSolution(solution);
          else domains[i] &= ~bit;
        }
      }
      propagate(domains);
    } catch (error) {
      if (error !== timeout) throw error;
      incomplete = true;
    }
    const rows = game.cards.map((card, i) => ({
      card: card.id,
      cells: owners.map(owner => {
        const bit = ownerBit.get(owner);
        const has = direct[i][`${owner}:has`];
        const not = direct[i][`${owner}:not`];
        if (!(domains[i] & bit)) return { owner, state: "no", reason: not?.join("; ") || "No consistent deal can assign this card here; category, hand-size, and evidence constraints exclude it." };
        if (single(domains[i]) && witness) return { owner, state: has ? "known" : "inferred", reason: has?.join("; ") || (owner === "envelope" && direct[i]["envelope:deduced"]?.join("; ")) || "Every consistent deal places this card here, using category, hand-size, and evidence constraints." };
        return { owner, state: supported[i] & bit ? "possible" : "unchecked", reason: supported[i] & bit ? "At least one complete consistent deal puts this card here. This is not a probability." : "Not ruled out, but the search limit prevented confirming a complete deal with this assignment." };
      })
    }));
    return {
      status: witness ? "consistent" : "unverified", incomplete, rows, owners, nodes,
      elapsedMs: Date.now() - started,
      envelope: ["suspect", "weapon", "room"].map(category => ({
        category,
        cards: game.cards.filter(c => c.category === category && domains[cardIndex.get(c.id)] & env).map(c => c.id)
      })),
      hypothesis: witness ? game.cards.filter((_, i) => witness[i] === env).map(c => c.id) : [],
      solved: Boolean(witness) && ["suspect", "weapon", "room"].every(category =>
        game.cards.filter(c => c.category === category && domains[cardIndex.get(c.id)] & env).length === 1)
    };
  }
  return { validate, analyze };
}
