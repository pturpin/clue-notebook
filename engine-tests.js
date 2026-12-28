function runClueTests() {
  const engine = createClueEngine();
  const copy = object => JSON.parse(JSON.stringify(object));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const fixture = () => ({
    version: 1, me: "a", hand: [], events: [],
    players: [{ id: "a", name: "A", count: 2 }, { id: "b", name: "B", count: 2 }, { id: "c", name: "C", count: 2 }],
    cards: ["suspect", "weapon", "room"].flatMap(category => [0, 1, 2].map(i => ({ id: `${category}${i}`, name: `${category}${i}`, category })))
  });
  let counter = 0;
  const reveal = (owner, card, fact = "has") => ({ id: `e${counter++}`, type: "reveal", owner, card, fact, note: "" });
  const suggest = (actor, responder, passes, shown = "") => ({
    id: `e${counter++}`, type: "suggestion", actor, responder, passes, shown,
    response: responder ? "shown" : passes.length === 2 ? "none" : "unknown",
    cards: ["suspect0", "weapon0", "room0"], note: ""
  });
  const accusation = verdict => ({ id: `e${counter++}`, type: "accusation", actor: "a", cards: ["suspect0", "weapon0", "room0"], verdict, note: "" });
  const requested = (card = "suspect0") => ({ id: `e${counter++}`, type: "requested-card", card, note: "" });
  const cell = (result, card, owner) => result.rows.find(r => r.card === card).cells.find(c => c.owner === owner).state;
  const tests = [];
  function test(name, fn) { fn(); tests.push(name); }
  test("Empty game preserves all assignments, no false certainty", () => {
    const result = engine.analyze(fixture());
    assert(result.status === "consistent" && !result.incomplete, "Empty game must be solved completely.");
    assert(result.rows.every(row => row.cells.every(c => c.state === "possible")), "All owners initially possible.");
  });
  test("Known hand fills its capacity without treating a partial hand as complete", () => {
    const g = fixture(); g.hand = ["suspect0"];
    let result = engine.analyze(g);
    assert(cell(result, "suspect0", "a") === "known" && cell(result, "weapon0", "a") === "possible", "Partial hand excluded too much.");
    g.hand.push("weapon0"); result = engine.analyze(g);
    assert(cell(result, "room0", "a") === "no", "Full hand should exclude other cards.");
  });
  test("Unknown disproof is an OR constraint, not ownership of all three", () => {
    const g = fixture(); g.events = [suggest("a", "b", [])];
    let result = engine.analyze(g);
    assert(cell(result, "suspect0", "b") === "possible" && cell(result, "weapon0", "b") === "possible", "Unknown disproof overclaimed.");
    g.events.push(reveal("b", "suspect0", "not"), reveal("b", "weapon0", "not"));
    result = engine.analyze(g);
    assert(cell(result, "room0", "b") === "inferred", "OR singleton must be deduced.");
  });
  test("Specific shown card and preceding non-disprovers", () => {
    const g = fixture(); g.events = [suggest("a", "c", ["b"], "weapon0")];
    const result = engine.analyze(g);
    assert(cell(result, "weapon0", "c") === "known", "Shown card must be known.");
    assert(["suspect0", "weapon0", "room0"].every(id => cell(result, id, "b") === "no"), "Passing player must have none.");
    assert(cell(result, "suspect0", "a") === "possible", "Suggester may hold suggested cards.");
  });
  test("Nobody disproving still allows the suggester's own cards", () => {
    const g = fixture(); g.events = [suggest("a", "", ["b", "c"])];
    const result = engine.analyze(g);
    assert(!result.solved && cell(result, "suspect0", "a") === "possible", "Nobody disproving is not an automatic solution.");
  });
  test("Public reveal excludes envelope and all other holders", () => {
    const g = fixture(); g.events = [reveal("b", "room0")];
    const result = engine.analyze(g);
    assert(cell(result, "room0", "envelope") === "no" && cell(result, "room0", "b") === "known", "Public reveal mishandled.");
  });
  test("Requested card nobody could reveal excludes ALL players and explains the envelope deduction", () => {
    for (let count = 2; count <= 8; count++) {
      const g = fixture();
      g.players = Array.from({ length: count }, (_, i) => ({
        id: i === 0 ? "a" : `player${i}`, name: `Player ${i}`, count: Math.floor(6 / count) + (i < 6 % count ? 1 : 0)
      }));
      g.events = [requested()];
      const result = engine.analyze(g);
      assert(result.status === "consistent" && !result.solved, "One requested card must not solve the other categories.");
      assert(g.players.every(p => cell(result, "suspect0", p.id) === "no"), "Requester or another player was not excluded.");
      assert(cell(result, "suspect0", "envelope") === "inferred", "Requested card must be deduced, not recorded ownership.");
      const reason = result.rows.find(r => r.card === "suspect0").cells.at(-1).reason;
      assert(reason.includes("Evidence 1") && reason.includes("including the requester") && reason.includes("only owner is the envelope"), "Deduction basis missing.");
      assert(["weapon0", "room0"].every(id => cell(result, id, "envelope") === "possible"), "Unrelated categories were excluded.");
    }
  });
  test("Requested-card conflicts preserve known hands, reveals and suggestion facts", () => {
    const g = fixture(); g.hand = ["suspect0"]; g.events = [requested()];
    assert(engine.analyze(g).status === "contradiction" && g.hand[0] === "suspect0", "Known requester hand conflict was overwritten.");
    g.hand = [];
    for (const fact of [reveal("b", "suspect0"), suggest("a", "b", [], "suspect0")]) {
      g.events = [fact, requested()];
      assert(engine.analyze(g).status === "contradiction" && g.events[0] === fact, "Known reveal conflict was overwritten.");
    }
    g.events = [requested(), requested("suspect1")];
    assert(engine.analyze(g).status === "contradiction", "Two requested cards in one category must conflict.");
  });
  test("Requested-card correction, removal and JSON round trips recalculate ownership", () => {
    const g = fixture(); g.events = [requested()];
    const restored = copy(g);
    assert(engine.validate(restored) && cell(engine.analyze(restored), "suspect0", "envelope") === "inferred", "Backup lost requested-card evidence.");
    restored.events[0].card = "weapon0";
    let result = engine.analyze(restored);
    assert(cell(result, "suspect0", "envelope") === "possible" && cell(result, "weapon0", "envelope") === "inferred", "Correction left sticky deductions.");
    restored.events = [];
    result = engine.analyze(restored);
    assert(result.rows.every(row => row.cells.every(c => c.state === "possible")), "Removal or old version-1 backup lost original possibilities.");
  });
  test("Requested-card validation rejects missing and unknown specific cards", () => {
    for (const card of [undefined, "", "missing"]) {
      const g = fixture(); g.events = [requested()]; g.events[0].card = card;
      let rejected = false; try { engine.validate(g); } catch { rejected = true; }
      assert(rejected, "Invalid requested card accepted.");
    }
  });
  test("Exactly one envelope card in every category", () => {
    const g = fixture(); g.events = [reveal("a", "suspect0"), reveal("b", "suspect1")];
    const result = engine.analyze(g);
    assert(cell(result, "suspect2", "envelope") === "inferred", "Last suspect should be in envelope.");
  });
  test("Incorrect accusation means not all three, not none of three", () => {
    const g = fixture(); g.events = [accusation("incorrect")];
    let result = engine.analyze(g);
    assert(cell(result, "suspect0", "envelope") === "possible", "Incorrect accusation excluded each card.");
    g.events.push(reveal("a", "suspect1"), reveal("b", "suspect2"), reveal("a", "weapon1"), reveal("c", "weapon2"));
    result = engine.analyze(g);
    assert(cell(result, "room0", "envelope") === "no", "Two matching categories force third accusation card out.");
  });
  test("Correct accusation solves the envelope; unchecked one adds no facts", () => {
    const g = fixture(); g.events = [accusation("unverified")];
    assert(engine.analyze(g).rows.every(r => r.cells.every(c => c.state === "possible")), "Unchecked accusation must add no inference.");
    g.events = [accusation("correct")];
    assert(engine.analyze(g).solved, "Correct accusation should solve case.");
  });
  test("Conflicts are explicit, including combined OR contradictions", () => {
    const g = fixture(); g.events = [reveal("a", "suspect0"), reveal("b", "suspect0")];
    assert(engine.analyze(g).status === "contradiction", "Multiple owners must conflict.");
    g.events = [suggest("a", "b", []), ...["suspect0", "weapon0", "room0"].map(id => reveal("b", id, "not"))];
    assert(engine.analyze(g).status === "contradiction", "Impossible disproof must conflict.");
  });
  test("Removal recalculates, not sticky inferred ownership", () => {
    const g = fixture(); g.events = [reveal("b", "room0")];
    assert(cell(engine.analyze(g), "room0", "envelope") === "no", "Initial exclusion absent.");
    g.events = [];
    assert(cell(engine.analyze(g), "room0", "envelope") === "possible", "Removed evidence must restore possibility.");
  });
  test("Search timeout never claims unsupported certainty", () => {
    const result = engine.analyze(fixture(), { budgetMs: -1 });
    assert(result.incomplete && result.rows.every(r => r.cells.every(c => c.state !== "inferred")), "Timeout produced a false deduction.");
  });
  test("Invalid deal sizes and out-of-order response data are rejected", () => {
    const g = fixture(); g.players[0].count = 1;
    let rejected = false; try { engine.validate(g); } catch { rejected = true; }
    assert(rejected, "Bad hand totals accepted.");
    const h = fixture(); h.events = [suggest("a", "c", [])];
    rejected = false; try { engine.validate(h); } catch { rejected = true; }
    assert(rejected, "Skipped non-disprover accepted.");
  });
  test("Exact solver agrees with independent brute-force deals", () => {
    const g = fixture();
    g.hand = ["suspect1"];
    g.events = [suggest("a", "b", []), suggest("b", "a", ["c"]), accusation("incorrect")];
    const support = g.cards.map(() => new Set());
    let deals = 0;
    function enumerate(assignment = [], counts = [0, 0, 0], envelope = [0, 0, 0]) {
      const index = assignment.length;
      if (index === g.cards.length) {
        if (counts.some(n => n !== 2) || envelope.some(n => n !== 1)) return;
        const ownerOf = id => ["a", "b", "c", "envelope"][assignment[g.cards.findIndex(c => c.id === id)]];
        if (g.hand.some(id => ownerOf(id) !== "a")) return;
        for (const e of g.events) {
          if (e.type === "suggestion") {
            if (e.passes.some(p => e.cards.some(id => ownerOf(id) === p))) return;
            if (e.responder && !e.cards.some(id => ownerOf(id) === e.responder)) return;
          } else if (e.type === "accusation" && e.verdict === "incorrect" && e.cards.every(id => ownerOf(id) === "envelope")) return;
        }
        deals++; assignment.forEach((owner, i) => support[i].add(owner)); return;
      }
      const category = Math.floor(index / 3);
      for (let owner = 0; owner < 4; owner++) {
        if (owner < 3 ? counts[owner] >= 2 : envelope[category] >= 1) continue;
        const nextCounts = counts.slice(), nextEnv = envelope.slice();
        if (owner < 3) nextCounts[owner]++; else nextEnv[category]++;
        enumerate([...assignment, owner], nextCounts, nextEnv);
      }
    }
    enumerate();
    const result = engine.analyze(copy(g));
    assert(deals > 0 && !result.incomplete, "Oracle fixture invalid.");
    result.rows.forEach((row, i) => row.cells.forEach((c, owner) => {
      assert((c.state !== "no") === support[i].has(owner), `${row.card}/${c.owner} differs from oracle.`);
      assert(["known", "inferred"].includes(c.state) === (support[i].size === 1 && support[i].has(owner)), "False or missed certainty.");
    }));
  });
  return { passed: tests.length, tests };
}
