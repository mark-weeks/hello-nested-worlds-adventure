// Behavior tests for the shared composer's outcome polling. The element is a
// plain script with no exports, so the custom-element registry captures it.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let Composer;
beforeAll(async () => {
  class FakeElement {
    attachShadow() { this.shadowRoot = { activeElement: null, querySelector: () => null, replaceChildren() {}, append() {} }; return this.shadowRoot; }
  }
  globalThis.HTMLElement = FakeElement;
  globalThis.customElements = { get: () => undefined, define: (_, cls) => { Composer = cls; } };
  globalThis.document = { createElement: tag => ({ tag, children: [], attrs: {}, style: {},
    append(...nodes) { this.children.push(...nodes); }, setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; }, focus() { globalThis.__focused = this; } }) };
  const stored = new Map();
  globalThis.localStorage = { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) };
  globalThis.EnfoldedClient ||= { displayName: name => name };
  globalThis.EnfoldedIntents = { begin: async () => ({ request_id: "req-1" }), finish() {} };
  await import("../../../static/interventions.js");
});

// Each test is its own page load: nothing was kept by "this page" before it.
afterEach(() => Composer.keptHere.clear());

function composer(responses) {
  const c = new Composer();
  c.isConnected = true;
  c.render = () => {}; c.renderRecent = () => {}; c.renderPending = () => {};
  const changed = vi.fn();
  c.ctx = { key: "invite", seed: 382, node: { name: "Mire-112" }, changed };
  c.request = vi.fn(async () => { const next = responses.shift(); if (next instanceof Error) throw next; return next; });
  return { c, changed };
}

describe("recent actions", () => {
  const text = node => [node.textContent || "", ...(node.children || []).map(text)].join(" ");
  function listed(recent) {
    const c = new Composer();
    const root = { children: [], contains: () => false, replaceChildren(...n) { this.children = n; }, append(...n) { this.children.push(...n); }, querySelectorAll: () => [] };
    c.shadowRoot = { activeElement: null, querySelector: sel => sel === ".recent" ? root : null };
    c.data = { recent };
    c.renderRecent();
    return root.children;
  }
  const record = (id, extra = {}) => ({ id, performer: "Ada", summary: `act ${id}`, origin: "Mire-112", pending: 0, lands_in: null, arrivals: [], ...extra });

  it("says when a pending consequence is due", () => {
    const [soon, later] = listed([record("a", { pending: 1, lands_in: 12 }), record("b", { pending: 2, lands_in: 290 })]);
    expect(text(soon)).toContain("Consequences pending, due within a minute.");
    expect(text(later)).toContain("Consequences pending, due in about 5 minutes.");
    expect(soon.tag).toBe("article");
  });

  it("distinguishes due work from observed outcomes and gives the next estimate", () => {
    const [due, partly] = listed([record("a", { pending: 1, lands_in: 0 }),
      record("b", { pending: 1, lands_in: 120, arrivals: [{ node: "Fen-113", event_id: 7, flavor: "The reeds lean." }] })]);
    expect(text(due)).toContain("Consequences pending, due now.");
    expect(text(partly)).toContain("Last observed at Fen-113. More consequences are travelling. The next is due in about 2 minutes.");
    expect(text(partly)).not.toContain("Consequences pending");
  });

  it.each(["receipt", "reload"])("tracks observed places instead of restarting one countdown after a %s", mode => {
    const c = new Composer();
    c.ctx = { node: { name: "Mire" } };
    c.message = mode === "receipt" ? "Ada attempts Kindle. Consequences are pending." : "";
    c.own = mode === "receipt" ? "a" : null;
    const wait = (lands_in, places) => {
      const recent = [record("a", { origin: "Mire", mine: true, summary: "Kindle", pending: 1, lands_in,
        arrivals: places.map((node, i) => ({ node, event_id: 10 + i })) })];
      c.data = { recent };
      return [c.statusText(), text(listed(recent)[0])];
    };
    for (const line of wait(0, [])) {
      expect(line).toContain("due now.");
      expect(line).not.toContain("observed");
    }
    for (const line of wait(12, ["Mire"])) {
      expect(line).toContain("Last observed at Mire. More consequences are travelling. The next is due within a minute.");
      expect(line).not.toContain("Vale");
    }
    for (const line of wait(0, ["Mire"])) {
      expect(line).toContain("Last observed at Mire. More consequences are travelling.");
      expect(line).not.toMatch(/arriving now|due now|settled/i);
    }
    for (const line of wait(12, ["Mire", "Vale"])) {
      expect(line).toContain("Last observed at Vale. More consequences are travelling. The next is due within a minute.");
    }
    c.data = { recent: [record("a", { origin: "Mire", mine: true, summary: "Kindle" })] };
    expect(c.statusText()).toContain("settled");
    expect(c.statusText()).not.toMatch(/pending|due|travelling/);
  });

  it("does not promise a next arrival time from a legacy plan's last due time", () => {
    const [older] = listed([record("a", { pending: 2, lands_in: 120, arrivals: [{ node: "Fen", event_id: 7 }] })]);
    expect(text(older)).toContain("Last observed at Fen. More consequences are travelling.");
    expect(text(older)).not.toContain("The next");
  });

  it("marks an attempt that was written as an intention, for its author and for others", () => {
    const [mine, theirs, pressed] = listed([record("a", { by_intention: true }),
      record("b", { performer: "Bea", by_intention: true }), record("c")]);
    expect(mine.children[0].textContent).toBe("Ada · act a · from an intention · Mire-112 · Settled");
    expect(theirs.children[0].textContent).toBe("Bea · act b · from an intention · Mire-112 · Settled");
    expect(pressed.children[0].textContent).toBe("Ada · act c · Mire-112 · Settled");
  });

  it("distinguishes otherwise identical intentions before opening either row", () => {
    const places = ["Reed Chamber", "Sunlit Stair"];
    const rows = listed(places.map((origin, i) => record(String(i), { origin, summary: "Shade", by_intention: true })));
    expect(rows.map(r => r.children[0].textContent)).toEqual([
      "Ada · Shade · from an intention · Reed Chamber · Settled",
      "Ada · Shade · from an intention · Sunlit Stair · Settled",
    ]);
    expect(rows.every(r => !r.open)).toBe(true);
  });

  it("tells a returning player what they are still waiting for", () => {
    const c = new Composer();
    c.data = { recent: [record("x", { performer: "Bea", pending: 1, lands_in: 30 }),
      record("a", { mine: true, pending: 2, lands_in: 290, summary: "Overgrow" })] };
    c.message = ""; c.ctx = { node: { name: "Mire-112" } };
    expect(c.statusText()).toBe("Your attempt (Overgrow) is accepted. Consequences are pending, due in about 5 minutes.");
    // The attempt it was waiting for lands: the line says so instead of going blank.
    c.data = { recent: [record("x", { performer: "Bea", pending: 1, lands_in: 30 }), record("a", { mine: true, summary: "Overgrow" })] };
    expect(c.statusText()).toBe("Your attempt (Overgrow) has settled. All its consequences have landed.");
    // Nothing of the viewer's was waiting on arrival: the line stays empty.
    const idle = new Composer();
    idle.data = { recent: [record("x", { performer: "Bea", pending: 1, lands_in: 30 }), record("a", { mine: true })] };
    idle.message = ""; idle.ctx = { node: { name: "Mire-112" } };
    expect(idle.statusText()).toBe("");
    // One made at another place is not announced at this one.
    idle.data = { recent: [record("a", { mine: true, pending: 2, lands_in: 290, origin: "Fen-113" })] };
    expect(idle.statusText()).toBe("");
  });

  it("says where the travelling part of a settled attempt is", () => {
    const c = new Composer();
    c.own = "a"; c.data = { recent: [record("a", { mine: true, pending: 1, lands_in: 12 })] };
    c.message = "Ada attempts Kindle. The attempted action takes hold. Kindle: It warms. Its wider consequences are still travelling.";
    expect(c.statusText()).toBe("Ada attempts Kindle. The attempted action takes hold. Kindle: It warms. Beyond this place, its consequences are still travelling, due within a minute.");
    c.data = { recent: [record("a", { mine: true })] };
    expect(c.statusText()).toMatch(/All its consequences have settled\.$/);
  });

  it("folds a settled record to one line that opens to its observed outcomes", () => {
    const [item] = listed([record("a", { arrivals: [{ node: "Fen-113", event_id: 7, flavor: "The reeds lean." }] })]);
    expect(item.tag).toBe("details");
    expect(item.open).toBe(false);
    expect(item.children[0].textContent).toBe("Ada · act a · Mire-112 · Settled");
    expect(text(item)).toContain("All consequences settled.");
    expect(text(item)).toContain("The reeds lean.");
  });

  it("shows the newest three and keeps the rest behind one control", () => {
    const shown = listed(["a", "b", "c", "d", "e"].map(id => record(id)));
    expect(shown).toHaveLength(4);
    const older = shown[3];
    expect(older.children[0].textContent).toBe("Show 2 older");
    expect(older.children.slice(1).map(n => n.children[0].textContent)).toEqual(["Ada · act d · Mire-112 · Settled", "Ada · act e · Mire-112 · Settled"]);
  });

  it("keeps a short list whole", () => {
    expect(listed([record("a"), record("b"), record("c")])).toHaveLength(3);
  });
});

describe("a refused intention", () => {
  it("names what the place offers beside the refusal", async () => {
    const { c } = composer([{ accepted: false, response: "That request does not match any action here." }]);
    c.data = { choices: [{ op: "tend", label: "Tend" }, { op: "engrave", label: "Engrave" }], recent: [] };
    c.storageKey = "k";
    await c.commit({ intention: "fly to the moon", version: 3 });
    expect(c.message).toBe("That request does not match any action here. This place offers: Tend, Engrave.");
    expect(c.intentionOpen).toBe(true);
  });
});

describe("outcome polling", () => {
  afterEach(() => vi.useRealTimers());

  it("survives a failed poll, backs off once, and re-arms from the last known pending count", async () => {
    vi.useFakeTimers();
    const { c, changed } = composer([
      { participant: "p", recent: [{ pending: 2 }] },
      Object.assign(new Error("The world keeps its own pace."), {status:429}),
      { participant: "p", recent: [{ pending: 0 }] },
    ]);
    await c.load();
    expect(c.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.message).toBe("The world keeps its own pace.");
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(c.message).toBe("");
    await vi.advanceTimersByTimeAsync(30000);
    expect(c.request).toHaveBeenCalledTimes(3);
  });

  it("restores the viewer's receipt after a failed poll and says when it has settled", async () => {
    vi.useFakeTimers();
    const receipt = "Ada attempts Kindle. Consequences are pending.";
    const { c } = composer([
      { participant: "p", recent: [{ id: "i1", pending: 1, lands_in: 300 }] },
      Object.assign(new Error("The world keeps its own pace."), {status:429}),
      { participant: "p", recent: [{ id: "i1", pending: 0, lands_in: null }] },
    ]);
    c.own = "i1"; c.receipt = receipt; c.message = receipt;
    await c.load();
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences are pending, due in about 5 minutes.");
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.statusText()).toBe("The world keeps its own pace.");
    await vi.advanceTimersByTimeAsync(8000);
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences have settled.");
  });

  it("restores the viewer's receipt when a live update's read beats the retry", async () => {
    vi.useFakeTimers();
    const receipt = "Ada attempts Kindle. Consequences are pending.";
    const { c } = composer([
      { participant: "p", recent: [{ id: "i1", pending: 1, lands_in: 300 }] },
      Object.assign(new Error("The world keeps its own pace."), {status:429}),
      { participant: "p", recent: [{ id: "i1", pending: 0, lands_in: null }] },
    ]);
    c.own = "i1"; c.receipt = receipt; c.message = receipt;
    await c.load();
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.statusText()).toBe("The world keeps its own pace.");
    // The notification's own background read, during the backoff.
    await c.load(false, true);
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences have settled.");
    await vi.advanceTimersByTimeAsync(30000);
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences have settled.");
  });

  it("does not poll without pending arrivals and stops once the element is gone", async () => {
    vi.useFakeTimers();
    const idle = composer([{ participant: "p", recent: [{ pending: 0 }] }, new Error("unreachable")]);
    await idle.c.load();
    await vi.advanceTimersByTimeAsync(30000);
    expect(idle.c.request).toHaveBeenCalledTimes(1);
    const gone = composer([{ participant: "p", recent: [{ pending: 1 }] }, new Error("lost"), { recent: [{ pending: 1 }] }]);
    await gone.c.load();
    await vi.advanceTimersByTimeAsync(4000);
    expect(gone.c.request).toHaveBeenCalledTimes(2);
    gone.c.disconnectedCallback();
    await vi.advanceTimersByTimeAsync(30000);
    expect(gone.c.request).toHaveBeenCalledTimes(2);
  });
});

describe("choices and context", () => {
  it("commits a suggestion directly and composes only when requested", async () => {
    const { c } = composer([{ participant: "p", recent: [] }]);
    await c.load(); c.commit = vi.fn();
    await c.choose({op:"engrave"});
    expect(c.commit).toHaveBeenCalledWith({steps:[{op:"engrave",amount:1}],version:3});
    c.compose=true;
    await c.choose({op:"polish"});
    expect(c.steps).toEqual([{op:"polish",amount:1}]);
    expect(c.commit).toHaveBeenCalledTimes(1);
    expect(c.request).toHaveBeenCalledTimes(1);
  });

  it("hands its acceptance to the host so the host's refresh coalesces with the broadcast", async () => {
    const result = { accepted: true, event_id: 41, node: "Mire-112", flavor: "Ada acts: Engrave.", changed: { surface: "engraved" } };
    const { c, changed } = composer([{ participant: "p", recent: [] }, result, { participant: "p", recent: [] }]);
    c.ctx.ensure = async () => {};
    await c.load();
    await c.commit({steps:[{op:"engrave",amount:1}],version:3});
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0][0]).toBe(result);
    expect(c.message).toBe("Ada acts: Engrave.");
    expect(c.pending).toBeNull();
  });

  it("reloads on a new served revision, never on a fresh node object", () => {
    const c = new Composer();
    c.isConnected = true;
    c.render = () => {}; c.renderRecent = () => {}; c.renderPending = () => {};
    c.request = vi.fn(async () => ({ participant: "p", recent: [] }));
    const at = (name, revision) => ({ key: "invite", seed: 382, node: { name, senses: { revision } } });
    c.context = at("Mire-112", "a");
    expect(c.request).toHaveBeenCalledTimes(1);
    c.context = at("Mire-112", "a");
    c.context = at("Mire-112", "a");
    expect(c.request).toHaveBeenCalledTimes(1);
    c.context = at("Mire-112", "b");
    expect(c.request).toHaveBeenCalledTimes(2);
    c.context = at("Vault-1121", "b");
    expect(c.request).toHaveBeenCalledTimes(3);
  });
});

function walk(node, out = []) {
  if (node && typeof node === "object") { out.push(node); for (const child of node.children || []) walk(child, out); }
  return out;
}

function rendered(c) {
  const roots = [];
  c.shadowRoot.replaceChildren = (...nodes) => roots.push(...nodes);
  c.shadowRoot.append = (...nodes) => roots.push(...nodes);
  c.shadowRoot.querySelector = () => null;
  c.render();
  return roots.flatMap(r => walk(r));
}

describe("resilience and accessibility", () => {
  it("offers a retry when the first read fails, and recovers on it", async () => {
    const { c } = composer([new Error("Failed to fetch"), { participant: "p", recent: [], choices: [] }]);
    delete c.render;
    await c.load();
    expect(c.data).toBeFalsy();
    const nodes = rendered(c);
    const again = nodes.find(n => n.tag === "button" && n.textContent === "Listen again");
    expect(again).toBeTruthy();
    expect(nodes.some(n => n.textContent === "This place could not be heard. Listen again.")).toBe(true);
    await again.onclick();
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.data).toBeTruthy();
    expect(c.message).toBe("");
  });

  it("offers four directly usable suggestions without predicted availability", async () => {
    const choices = ["engrave", "polish", "mend", "fracture"].map(op => ({op,label:op,description:"Attempt it."}));
    const {c} = composer([{participant:"p",recent:[],choices}]);
    delete c.render;
    await c.load();
    const buttons = rendered(c).filter(n => n.tag === "button" && n.attrs["aria-label"]);
    expect(buttons).toHaveLength(4);
    expect(buttons.every(b => !b.disabled)).toBe(true);
    c.commit=vi.fn();await buttons[0].onclick();
    expect(c.commit).toHaveBeenCalledWith({steps:[{op:"engrave",amount:1}],version:3});
  });

  it("blocks empty intentions before position, receipt or commit requests", async () => {
    const {c} = composer([{participant:"p",recent:[],choices:[]}]);
    c.ctx.ensure=vi.fn();
    await c.load();delete c.render;
    const nodes=rendered(c), input=nodes.find(n=>n.tag==="textarea");
    const button=nodes.find(n=>n.tag==="button" && n.textContent==="Interpret and attempt");
    expect(button.disabled).toBe(true);
    input.value="  ";input.oninput();expect(button.disabled).toBe(true);
    const begin=vi.spyOn(globalThis.EnfoldedIntents,"begin");
    await c.commit({intention:"  ",version:3});
    expect(c.ctx.ensure).not.toHaveBeenCalled();expect(begin).not.toHaveBeenCalled();
    expect(c.request).toHaveBeenCalledTimes(1);
    input.value="engrave";input.oninput();expect(button.disabled).toBe(false);
    begin.mockRestore();
  });

  it("shows only a local example and a matching submit label, with no interpretation calls as you type", async () => {
    const c = new Composer();
    c.request = vi.fn();
    c.commit = vi.fn();
    c.data = { choices: [{ op:"shade", label:"Shade" }, { op:"illuminate", label:"Illuminate" }] };
    const nodes = rendered(c);
    const input = nodes.find(n => n.tag === "textarea");
    const submit = nodes.find(n => n.attrs["data-focus-key"] === "submit-intention");
    const guide = nodes.find(n => n.id === "intention-guide");
    expect(guide.textContent).toContain("Only the actions listed here");
    expect(guide.textContent).toContain("Please make it brighter here.");
    const type = text => { input.value = text; input.oninput(); return submit.textContent; };
    expect(type("Illuminate")).toBe("Attempt Illuminate");
    const chain = " shade, ILLUMINATE then shade → Illuminate.";
    expect(type(chain)).toBe("Attempt Shade → Illuminate → Shade → Illuminate");
    expect(submit.disabled).toBe(false);
    expect(type("shade, shade, shade, shade, illuminate")).toBe("Choose at most four actions");
    expect(submit.disabled).toBe(true);
    for (const text of ["do not shade", "shade, channel", "Mend", "shade the door", "shade,",
      "Please make it brighter here.", "shade\uFEFF"]) {
      expect(type(text)).toBe("Interpret and attempt");
      expect(submit.disabled).toBe(false);
    }
    type(chain);
    expect(c.request).not.toHaveBeenCalled();
    expect(c.commit).not.toHaveBeenCalled();
    await submit.onclick();
    expect(c.commit).toHaveBeenCalledWith({ intention: chain, version: 3 });
    // The same request, at the parent region, is no longer a named action.
    c.data = { choices: [{ op:"channel", label:"Channel" }] };
    const region = rendered(c);
    expect(region.find(n => n.id === "intention-guide").textContent).toContain("Cut waterways");
    expect(region.find(n => n.id === "intention-guide").textContent).not.toContain("Illuminate");
    expect(region.find(n => n.attrs["data-focus-key"] === "submit-intention").textContent).toBe("Interpret and attempt");
  });
});

describe("receipt and observed-history recovery", () => {
  it("recovers an older saved preview-shaped commitment without previewing or moving again", async () => {
    const preview={steps:[{op:"engrave",amount:1}],expected:"e".repeat(24),version:2};
    const intent={key:"old-key",request_id:"old-accepted"};
    localStorage.setItem("nw_arrangement:p:382:Mire-112",JSON.stringify({intent,preview}));
    const receipt={accepted:true,event_id:12,node:"Mire-112",flavor:"Ada acts: Engrave."};
    const {c}=composer([{participant:"p",recent:[]},receipt,{participant:"p",recent:[]}]);
    c.ctx.ensure=vi.fn();
    await c.load();
    expect(c.pending).toEqual(intent);
    await c.commit();
    expect(c.request.mock.calls[1]).toEqual(["/interventions/commit",{...preview,request_id:"old-accepted"}]);
    expect(c.ctx.ensure).not.toHaveBeenCalled();
    expect(c.pending).toBeNull();
    expect(localStorage.getItem("nw_arrangement:p:382:Mire-112")).toBeNull();
  });

  it("asks for the receipt by itself when a reload interrupted the attempt moments ago", async () => {
    const payload={steps:[{op:"engrave",amount:1}],version:3};
    const intent={key:"k",request_id:"interrupted"};
    localStorage.setItem("nw_arrangement:p:382:Mire-112",JSON.stringify({intent,payload,at:Date.now()-4000}));
    const receipt={accepted:true,phase:"observed",id:"a1",flavor:"Ada acts: Engrave."};
    const {c,changed}=composer([{participant:"p",recent:[]},receipt,{participant:"p",recent:[]}]);
    c.ctx.ensure=vi.fn();
    await c.load();
    await vi.waitFor(() => expect(c.pending).toBeNull());
    expect(c.request.mock.calls[1]).toEqual(["/interventions/commit",{...payload,request_id:"interrupted"}]);
    expect(c.request.mock.calls.filter(call => call[0]==="/interventions/commit")).toHaveLength(1);
    expect(c.ctx.ensure).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledWith(receipt);
    expect(localStorage.getItem("nw_arrangement:p:382:Mire-112")).toBeNull();
    expect(c.message).toBe("Ada acts: Engrave. Nothing further is travelling.");
    c.disconnectedCallback();
  });

  it("leaves an old or undated recovery copy for the player to recover", async () => {
    const payload={steps:[{op:"engrave",amount:1}],version:3};
    for (const at of [Date.now()-3600000, undefined, Date.now()+60000, "soon"]) {
      localStorage.setItem("nw_arrangement:p:382:Mire-112",JSON.stringify({intent:{key:"k",request_id:"old"},payload,at}));
      const {c}=composer([{participant:"p",recent:[]}]);
      await c.load();
      await Promise.resolve();
      expect(c.request).toHaveBeenCalledTimes(1);
      expect(c.pending).toEqual({key:"k",request_id:"old"});
      expect(c.message).toBe("An earlier attempt is awaiting its receipt. Recover it safely before acting again.");
      c.disconnectedCallback();
    }
    localStorage.removeItem("nw_arrangement:p:382:Mire-112");
  });

  it("keeps the attempt's first time when a replay loses its reply, so a later load waits for the player", async () => {
    vi.useFakeTimers();
    try {
      const payload={steps:[{op:"engrave",amount:1}],version:3};
      const key="nw_arrangement:p:382:Mire-112";
      const first=Date.now();
      localStorage.setItem(key,JSON.stringify({intent:{key:"k",request_id:"late"},payload,at:first}));
      // Minute 9: the automatic replay loses its reply too.
      vi.setSystemTime(first+9*60000);
      const one=composer([{participant:"p",recent:[]},new Error("network")]);
      await one.c.load();
      await vi.waitFor(() => expect(one.c.busy).toBe(false));
      expect(one.c.request).toHaveBeenCalledTimes(2);
      expect(JSON.parse(localStorage.getItem(key)).at).toBe(first);
      one.c.disconnectedCallback();
      Composer.keptHere.clear();   // the page is loaded again
      // Minute 11: past the window, so nothing is sent without a press.
      vi.setSystemTime(first+11*60000);
      const two=composer([{participant:"p",recent:[]}]);
      await two.c.load();
      await Promise.resolve();
      expect(two.c.request).toHaveBeenCalledTimes(1);
      expect(two.c.message).toBe("An earlier attempt is awaiting its receipt. Recover it safely before acting again.");
      two.c.disconnectedCallback();
      localStorage.removeItem(key);
    } finally { vi.useRealTimers(); }
  });

  it("leaves a copy this page wrote itself for the player to recover", async () => {
    // Looking away from Act and coming back mounts a new composer; no reload
    // interrupted the attempt, so it is not sent again by itself.
    const payload={steps:[{op:"engrave",amount:1}],version:3};
    const key="nw_arrangement:p:382:Mire-112";
    localStorage.setItem(key,JSON.stringify({intent:{key:"k",request_id:"here"},payload,at:Date.now()}));
    Composer.keptHere.add(key);
    const {c}=composer([{participant:"p",recent:[]}]);
    await c.load();
    await Promise.resolve();
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.pending).toEqual({key:"k",request_id:"here"});
    expect(c.message).toBe("An earlier attempt is awaiting its receipt. Recover it safely before acting again.");
    c.disconnectedCallback();
    Composer.keptHere.delete(key);
    localStorage.removeItem(key);
  });

  it("keeps the manual recovery when the automatic one loses its reply too", async () => {
    const payload={steps:[{op:"engrave",amount:1}],version:3};
    localStorage.setItem("nw_arrangement:p:382:Mire-112",JSON.stringify({intent:{key:"k",request_id:"lost"},payload,at:Date.now()}));
    const {c}=composer([{participant:"p",recent:[]},new Error("network")]);
    await c.load();
    await vi.waitFor(() => expect(c.busy).toBe(false));
    expect(c.pending).toEqual({key:"k",request_id:"lost"});
    expect(c.message).toBe("The reply was lost. Recover this attempt to learn whether it was accepted.");
    expect(localStorage.getItem("nw_arrangement:p:382:Mire-112")).not.toBeNull();
    localStorage.removeItem("nw_arrangement:p:382:Mire-112");
    c.disconnectedCallback();
  });

  it("refreshes the place when a read started by a notice finds an outcome", async () => {
    const {c,changed}=composer([
      {participant:"p",recent:[{pending:1,event_id:1,arrivals:[]}]},
      {participant:"p",recent:[{pending:0,event_id:1,arrivals:[{event_id:2}]}]},
      {participant:"p",recent:[{pending:0,event_id:1,arrivals:[{event_id:2}]}]},
    ]);
    await c.load();
    await c.load(false, true);
    expect(changed).toHaveBeenCalledTimes(1);
    // Nothing new on the next one: no second refresh.
    await c.load(false, true);
    expect(changed).toHaveBeenCalledTimes(1);
    c.disconnectedCallback();
  });

  it("refreshes missed observations even when one pending hop replaces another", async () => {
    const {c,changed}=composer([
      {participant:"p",recent:[{pending:1,event_id:1,arrivals:[]}]},
      {participant:"p",recent:[{pending:1,event_id:1,arrivals:[{event_id:2}]}]},
    ]);
    await c.load(); await c.load(true); c.disconnectedCallback();
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe("the viewer's own status line", () => {
  it("shows when the consequences are due and says when they have settled", () => {
    const { c } = composer([]);
    c.message = "Ada attempts Kindle. Consequences are pending.";
    c.own = "i1";
    c.data = { recent: [{ id: "i1", pending: 1, lands_in: 300 }] };
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences are pending, due in about 5 minutes.");
    c.data = { recent: [{ id: "i1", pending: 0, lands_in: null }] };
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences have settled.");
    // Someone else's attempt, or a line that is not a pending receipt, is left alone.
    c.own = null;
    expect(c.statusText()).toBe("Ada attempts Kindle. Consequences are pending.");
    c.own = "i1"; c.message = "This place could not be heard. Listen again.";
    expect(c.statusText()).toBe(c.message);
  });
});

describe("another player's accepted action", () => {
  // Node has no window: give the module the global event target hosts use.
  const target = new EventTarget();
  beforeAll(() => {
    globalThis.addEventListener = target.addEventListener.bind(target);
    globalThis.removeEventListener = target.removeEventListener.bind(target);
    globalThis.dispatchEvent = target.dispatchEvent.bind(target);
  });
  afterAll(() => { delete globalThis.addEventListener; delete globalThis.removeEventListener; delete globalThis.dispatchEvent; });

  it("re-reads outcomes for this place only, without asking the host for the node again", async () => {
    vi.useFakeTimers();
    const { c, changed } = composer([
      { participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] },
      { participant: "p", recent: [] },
    ]);
    c.connectedCallback();
    // A delayed acceptance leaves the served revision unchanged: only the
    // announcement can tell this viewer that new work is pending here.
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Elsewhere-9", id: "x" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).not.toHaveBeenCalled();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "a" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.data?.recent?.[0]?.performer).toBe("Ada");
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.request).toHaveBeenCalledWith("/interventions");
    expect(changed).not.toHaveBeenCalled();
    c.disconnectedCallback();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "b" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.request).toHaveBeenCalledTimes(1);
  });

  it("owes each notice until a read that began after it succeeds, and reads once for a burst", async () => {
    vi.useFakeTimers();
    const { c } = composer([{ participant: "p", recent: [] }, { participant: "p", recent: [] }, { participant: "p", recent: [] }]);
    c.connectedCallback();
    const announce = notice => globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", changed: {}, ...notice });
    // Two opposite material changes can leave the served revision where it
    // was: both notices still get one history read between them.
    announce({ id: "a", changed: { star_density: 438 } });
    announce({ id: "b", changed: { star_density: 418 } });
    await vi.advanceTimersByTimeAsync(999);
    expect(c.request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.request).toHaveBeenCalledTimes(1);
    // A read that starts after the notice (the host's node-revision reload)
    // covers it, so no second read follows.
    announce({ id: "c" });
    await c.load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.request).toHaveBeenCalledTimes(2);
    c.disconnectedCallback();
  });

  it("reads again for a notice that arrived while an earlier read was in flight", async () => {
    vi.useFakeTimers();
    let release;
    const { c } = composer([]);
    c.request = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ participant: "p", recent: [] }); }))
      .mockResolvedValue({ participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] });
    c.connectedCallback();
    const inFlight = c.load();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "a", changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1); // waits for the read in flight
    release(); await inFlight;
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.data.recent[0].performer).toBe("Ada");
    c.disconnectedCallback();
  });

  it("keeps a notice received during a submission that is not accepted", async () => {
    vi.useFakeTimers();
    let reply;
    const { c } = composer([]);
    c.request = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
      .mockResolvedValue({ participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] });
    c.data = { participant: "p", recent: [], choices: [] };
    c.storageKey = "nw_arrangement:test";
    c.connectedCallback();
    const submitting = c.commit({ intention: "kindle what", version: 3 });
    await vi.advanceTimersByTimeAsync(0);
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "peer", changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1); // the submission is still open
    reply({ accepted: false, response: "Which stars do you mean?" });
    await submitting;
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.request.mock.calls[1][0]).toBe("/interventions");
    expect(c.message).toBe("Which stars do you mean?");
    c.disconnectedCallback();
  });

  it("still reads for its own echo and later arrivals after its own history read failed", async () => {
    vi.useFakeTimers();
    const { c } = composer([
      { id: "mine", accepted: true, flavor: "Bea begins Kindle." },                 // commit reply
      Object.assign(new Error("The world keeps its own pace."), { status: 429 }),  // its history read
      { participant: "p", recent: [{ performer: "Bea", summary: "Kindle", pending: 1, arrivals: [] }] },
      { participant: "p", recent: [{ performer: "Bea", summary: "Kindle", pending: 0, arrivals: [{ event_id: 9 }] }] },
    ]);
    c.data = { participant: "p", recent: [], choices: [] };
    c.storageKey = "nw_arrangement:test";
    c.connectedCallback();
    await c.commit({ steps: [{ op: "kindle", amount: 1 }], version: 3 });
    expect(c.request).toHaveBeenCalledTimes(2);
    // The socket echo reuses the intervention id; nothing is skipped by id.
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "mine", event_id: 7, changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(c.data.recent[0].performer).toBe("Bea");
    clearTimeout(c.poll);
    // A later arrival under the same id that changes nothing is read too.
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "mine", event_id: 8, changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(4);
    expect(c.data.recent[0].arrivals).toHaveLength(1);
    c.disconnectedCallback();
  });

  it("does not retry a background read the server refuses, and reads again on the next notice", async () => {
    vi.useFakeTimers();
    const refused = () => Object.assign(new Error("The seal still guards this place."), { status: 403 });
    const { c } = composer([refused(), refused()]);
    c.message = "Bea acts: the stars kindle.";
    c.connectedCallback();
    const announce = id => globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id, changed: {} });
    announce("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);   // no retry loop
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.message).toBe("Bea acts: the stars kindle.");
    announce("b");                                       // the notice is still owed
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(2);
    c.disconnectedCallback();
  });

  it("reads within one window of the first notice under a steady stream", async () => {
    vi.useFakeTimers();
    const { c } = composer(Array.from({ length: 30 }, () => ({ participant: "p", recent: [] })));
    c.connectedCallback();
    const announce = id => globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id, changed: {} });
    announce("0");
    for (let i = 1; i <= 20; i++) { await vi.advanceTimersByTimeAsync(900); announce(String(i)); } // 18 s of notices
    // A restarting debounce gave 0 reads here; one read per window is expected.
    expect(c.request.mock.calls.length).toBeGreaterThanOrEqual(9);
    expect(c.request.mock.calls.length).toBeLessThanOrEqual(19);
    const during = c.request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);             // the last notice is covered once
    expect(c.request.mock.calls.length).toBe(during + 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.request.mock.calls.length).toBe(during + 1);
    c.disconnectedCallback();
  });

  it("reads for a notice once a superseded read for the previous place settles", async () => {
    vi.useFakeTimers();
    let releaseOld;
    const { c } = composer([]);
    c.request = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { releaseOld = () => resolve({ participant: "p", recent: [] }); }))
      .mockResolvedValue({ participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] });
    c.connectedCallback();
    const old = c.load();                 // the previous place's history, delayed
    c.generation++;                       // the viewer moves to the galaxy
    await c.load();                       // the galaxy's history loads
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "peer", changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(2); // waits on the old read
    releaseOld(); await old;
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(c.data.recent[0].performer).toBe("Ada");
    c.disconnectedCallback();
  });

  it("reads for a notice after a foreground read it waited on fails transiently", async () => {
    vi.useFakeTimers();
    let fail;
    const { c } = composer([]);
    c.request = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(Object.assign(new Error("Unavailable"), { status: 503 })); }))
      .mockResolvedValue({ participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] });
    c.connectedCallback();
    const foreground = c.load();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "peer", changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1);
    fail(); await foreground;
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.data.recent[0].performer).toBe("Ada");
    c.disconnectedCallback();
  });

  it("keeps the receipt through polls that an announced read started", async () => {
    vi.useFakeTimers();
    const { c } = composer([
      { participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1 }] },
      Object.assign(new Error("This place could not be heard."), { status: 503 }),
      { participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 0 }] },
    ]);
    c.message = "Bea acts: the stars kindle.";
    c.connectedCallback();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "a", changed: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);   // the pending poll fails
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(c.message).toBe("Bea acts: the stars kindle.");
    await vi.advanceTimersByTimeAsync(8000);   // and recovers
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(c.message).toBe("Bea acts: the stars kindle.");
    c.disconnectedCallback();
  });

  it("keeps this viewer's own receipt when an announced read fails, and retries with backoff", async () => {
    vi.useFakeTimers();
    const { c } = composer([
      Object.assign(new Error("The world keeps its own pace."), {status:429}),
      Object.assign(new Error("The world keeps its own pace."), {status:429}),
      { participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 0 }] },
    ]);
    c.message = "Bea acts: the stars kindle.";
    c.connectedCallback();
    globalThis.EnfoldedInterventions.announce({ type: "intervention_changed", node: "Mire-112", id: "a" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.request).toHaveBeenCalledTimes(1);
    expect(c.message).toBe("Bea acts: the stars kindle.");
    // Nothing was pending before, yet the failed announced read is retried: 8 s, then 16 s.
    await vi.advanceTimersByTimeAsync(8000);
    expect(c.request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15999);
    expect(c.request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.request).toHaveBeenCalledTimes(3);
    expect(c.data.recent[0].performer).toBe("Ada");
    expect(c.message).toBe("Bea acts: the stars kindle.");
    await vi.advanceTimersByTimeAsync(120000);
    expect(c.request).toHaveBeenCalledTimes(3);
    c.disconnectedCallback();
  });

  it("keeps keyboard focus on the same observed arrival when history refreshes", () => {
    const { c } = composer([]);
    delete c.renderRecent;
    globalThis.EnfoldedClient = { displayName: name => name };
    const root = { children: [], replaceChildren(...nodes) { this.children = nodes; }, append(...nodes) { this.children.push(...nodes); },
      contains: node => node === focusedBefore,
      querySelectorAll() { return this.children.flatMap(n => n.children || []).filter(n => n.tag === "button"); } };
    const focusedBefore = { getAttribute: k => k === "data-focus-key" ? "observed:41" : null };
    c.shadowRoot.activeElement = focusedBefore;
    c.shadowRoot.querySelector = selector => selector === ".recent" ? root : null;
    c.data = { recent: [{ performer: "Ada", summary: "Kindle", pending: 1, origin: "Mire-112",
      arrivals: [{ node: "Mire-112", event_id: 40 }, { node: "Mire-1", event_id: 41 }] }] };
    globalThis.__focused = null;
    c.renderRecent();
    expect(globalThis.__focused?.getAttribute("data-focus-key")).toBe("observed:41");
    expect(globalThis.__focused).not.toBe(focusedBefore);
  });

  it("adds the first record's disclosure in place while a control keeps focus", async () => {
    const { c } = composer([{ participant: "p", recent: [{ performer: "Ada", summary: "Kindle", pending: 1, arrivals: [] }] }]);
    const section = { append: vi.fn() };
    let recent = null;
    c.shadowRoot.activeElement = { tag: "button" };
    c.shadowRoot.querySelector = selector => selector === ".choices" ? {} : selector === "section" ? section : selector === ".recent" ? recent : null;
    c.render = vi.fn();
    c.renderRecent = vi.fn();
    await c.load(false, true);
    clearTimeout(c.poll);
    expect(c.render).not.toHaveBeenCalled();
    expect(section.append).toHaveBeenCalledTimes(1);
    expect(section.append.mock.calls[0][0].tag).toBe("details");
    expect(c.renderRecent).toHaveBeenCalledTimes(1);
    // Once the disclosure exists, a later read only refreshes its rows.
    recent = {};
    c.ensureHistory();
    expect(section.append).toHaveBeenCalledTimes(1);
  });
});

describe("observed arrivals", () => {
  it("jumps to an arrival with the address the server sent beside its name", async () => {
    await import("../../../static/clientlogic.js");
    const c = new Composer();
    const jump = vi.fn();
    c.ctx = { key: "invite", seed: 382, node: { name: "Mire" }, jump };
    c.data = {
      recent: [{ performer: "Ada", summary: "kindle", origin: "Mire", pending: 0,
        arrivals: [{ node: "Far Reed Atom", flavor: "A glow arrived." }, { node: "Lost Reed Atom" }] }],
      addresses: { Mire: "112", "Far Reed Atom": "1121111111" },
    };
    const recent = { children: [], replaceChildren(...nodes) { this.children = nodes; }, append(...nodes) { this.children.push(...nodes); } };
    c.shadowRoot.querySelector = selector => (selector === ".recent" ? recent : null);
    c.renderRecent();
    const buttons = recent.children.flatMap(node => node.children || []).filter(node => node.tag === "button");
    expect(buttons.map(b => b.textContent)).toEqual(["Observed · Far Reed Atom", "Observed · Lost Reed Atom"]);
    await buttons[0].onclick();
    expect(jump).toHaveBeenLastCalledWith("Far Reed Atom", "1121111111");
    // A place the server sent no address for is still named, never guessed at.
    await buttons[1].onclick();
    expect(jump).toHaveBeenLastCalledWith("Lost Reed Atom", undefined);
  });
});
