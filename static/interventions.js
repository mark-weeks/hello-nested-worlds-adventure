// One accessible composer shared by the scene and map. All player/model text is
// inserted as textContent; only the fixed stylesheet below is parsed as markup.
const STYLE = `:host{display:block;color:var(--text);font:1rem/1.5 system-ui}*{box-sizing:border-box;overflow-wrap:anywhere}section{padding:0}.choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));gap:8px;margin:12px 0}.choices button{display:flex;flex-direction:column;gap:8px}.choices small{font-size:.875rem;color:var(--muted);font-weight:normal}.selected{border:2px solid var(--accent)}p{margin:8px 0;color:var(--muted)}button,input,select,textarea{font:inherit;color:var(--text);background:var(--raised);border:1px solid var(--line);border-radius:var(--contour);padding:12px;max-width:100%}button{cursor:pointer;text-align:left;min-height:44px}button:hover{background:var(--canvas)}button:disabled{border-style:dashed;color:var(--muted);cursor:default}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:3px}textarea{width:100%;min-height:100px;resize:vertical}textarea::placeholder{color:var(--muted)}.primary{background:var(--accent);color:var(--on-accent);font-weight:600;width:100%;margin:12px 0}.primary:hover{background:var(--text)}.caption{font-size:.8125rem;color:var(--muted)}.recent{margin-top:12px}.recent article{margin:16px 0;font-size:.875rem}.recent details{font-size:.875rem}.recent .settled summary{color:var(--text)}.recent strong{color:var(--text)}summary{cursor:pointer;min-height:44px;padding:12px 0}.intention{border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin:16px 0}.intention summary{color:var(--accent);font-weight:600}.quiet{font-size:.875rem;color:var(--muted)}.status:not(:empty){border-left:3px solid var(--attention);padding:12px;margin:16px 0;color:var(--text);background:var(--raised)}.combine{font-size:.875rem;background:transparent}@media(max-width:360px){.choices{grid-template-columns:1fr}}`;

function el(tag, text, props = {}) { const n = document.createElement(tag); if (text != null) n.textContent = text; Object.assign(n, props); return n; }
const INTERVENTION_EVENT = 'enfolded:intervention';
// Long enough for the host's own node refresh to start the covering read.
const NOTICE_DEBOUNCE_MS = 1000;
globalThis.EnfoldedInterventions = {
  // Called by both hosts for every intervention_changed broadcast.
  announce(message) { globalThis.dispatchEvent?.(new CustomEvent(INTERVENTION_EVENT, {detail: message})); },
};
const display = name => globalThis.EnfoldedClient.displayName(name || '');
// Examples illustrate a local action, never a translation rule. Only an
// action actually offered by the current place can supply its example.
const EXAMPLES = new Map([
  ['attune', 'Bring the membranes into phase.'],
  ['condense', 'Draw the dark matter closer together.'],
  ['kindle', 'Light up the stars along the dust lanes.'],
  ['incline', 'Tilt the orbital plane.'],
  ['rewild', 'Let the forest grow back.'],
  ['channel', 'Cut waterways through the land.'],
  ['illuminate', 'Please make it brighter here.'],
  ['mend', 'Please repair this object.'],
  ['fold', 'Fold the molecule into a sheet.'],
  ['ionize', 'Remove an electron from the atom.'],
  ['flip', 'Reverse the spin.'],
]);

// Recognize only the literal action notation in v3 parse_score. Don't guess
// from substrings ("do not mend") or strip constraints. The server always
// receives the original intention and remains responsible for interpretation.
function namedActions(text, choices) {
  if (/[^a-zA-Z.,;→ \t\n\r\f\v]/.test(text)) return [];
  const words = text.trim().toLowerCase().replace(/\.+$/, '').split(/\s*(?:,|;|→|\bthen\b)\s*/);
  const labels = words.map(word => choices.find(c => c.op === word)?.label);
  return labels.every(Boolean) ? labels : [];
}

class InterventionComposer extends HTMLElement {
  constructor() { super(); this.attachShadow({mode:'open'}); this.steps = []; this.generation = 0; this.loadSequence = 0; }
  set context(value) {
    const changed = this.ctx?.node?.name !== value.node.name || this.ctx?.seed !== value.seed || this.ctx?.key !== value.key;
    // Hosts hand over fresh node objects on every refresh; only a changed
    // served revision means the choices may differ. Outcomes are polled.
    const revised = this.revision !== value.node.senses?.revision;
    this.ctx = value;
    if (changed) {
      this.generation++; this.busy=false; this.data = null; this.submission = null; this.pending = null; this.own = null; this.receipt = ''; this.message = ''; this.steps = []; this.compose = false; this.intention = ''; this.intentionOpen = false; this.restored = false; this.waited = null;
      this.render(); this.load();
    } else if (revised) this.load();
    this.renderPending();
    this.revision = value.node.senses?.revision;
  }
  // A delayed action changes no served property until it lands, so a node
  // revision cannot reveal another player's new pending work. Hosts announce
  // each accepted action; a co-viewer re-reads outcomes for its own place.
  connectedCallback() {
    // Each notice stays owed until a read that began after it succeeds. Any
    // later read covers it (a node-revision reload, a commit's reload); one
    // background read runs only if none did.
    this.onIntervention ||= event => {
      if (!this.ctx?.node || event.detail?.node !== this.ctx.node.name) return;
      this.noticeSeq = (this.noticeSeq || 0) + 1;
      this.scheduleNoticeRead();
    };
    globalThis.addEventListener?.(INTERVENTION_EVENT, this.onIntervention);
  }
  disconnectedCallback() { this.generation++; clearTimeout(this.poll); clearTimeout(this.noticeTimer); this.noticeTimer = null; globalThis.removeEventListener?.(INTERVENTION_EVENT, this.onIntervention); }
  noticesOwed() { return (this.noticeSeq || 0) > (this.coveredNotice || 0); }
  scheduleNoticeRead() {
    // An armed timer is not restarted: a steady stream of notices still gets
    // a read within one window of the first, rather than none until it stops.
    if (this.noticeTimer) return;
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      // A read in flight or a submission settles first; each re-checks on settling.
      if (this.isConnected && this.noticesOwed() && !this.busy && !this.loading) this.load(false, true);
    }, NOTICE_DEBOUNCE_MS);
  }
  async request(path, body) {
    const ctx = this.ctx;
    const response = await fetch(path + (body ? '' : '?' + new URLSearchParams({seed:ctx.seed,node:ctx.node.name})), {
      method:body ? 'POST':'GET', cache:'no-store', headers:{'Content-Type':'application/json','X-Beta-Key':ctx.key || ''},
      ...(body ? {body:JSON.stringify({seed:ctx.seed,node:ctx.node.name,...body})} : {}),
    });
    const data = await response.json();
    if (!response.ok || data.error) { const error = new Error(data.error || 'The arrangement could not be heard.'); error.status = response.status; throw error; }
    return data;
  }
  // A background read (another player's announced action), and every poll it
  // starts, never replaces this viewer's own status line; a failed one retries
  // with backoff on its own.
  async load(fromPoll = false, background = false) {
    if (!this.ctx.key) { this.message='Enter with an invite to compose lasting changes.'; this.render(); return; }
    const generation = this.generation, sequence = ++this.loadSequence, startNotice = this.noticeSeq || 0;
    this.loading = (this.loading || 0) + 1;
    // Outcome polling must survive a failed poll: keep the last known pending
    // count so the timer is re-armed from it, and slow down after a failure.
    let pending = this.data?.recent?.reduce((n,r) => n+r.pending,0) || 0, failed = false, failedStatus = null;
    try {
      const data = await this.request('/interventions');
      if (generation !== this.generation || sequence !== this.loadSequence || !this.isConnected) return;
      const had = this.data?.recent?.reduce((n,r) => n+r.pending,0);
      const observed = recent => JSON.stringify((recent || []).map(r=>[r.event_id,(r.arrivals || []).map(a=>a.event_id)]));
      const priorObserved = observed(this.data?.recent);
      this.data = data;
      // A failed poll may have covered the viewer's receipt; any good read
      // restores it, since a live update can arrive before the retry does.
      if (this.message && this.message === this.pollError && (fromPoll || this.own)) this.message = this.own ? this.receipt : '';
      this.storageKey = `nw_arrangement:${data.participant}:${this.ctx.seed}:${this.ctx.node.name}`;
      let recover = false;
      if (!this.restored) {
        this.restored = true;
        try { const saved = JSON.parse(localStorage.getItem(this.storageKey)); if (saved) { this.submission=saved.payload || {steps:saved.preview.steps,expected:saved.preview.expected,version:saved.preview.version || 1,...(saved.preview.delegate ? {delegate:saved.preview.delegate} : {})}; this.pending=saved.intent; this.keptAt=saved.at; this.steps=this.submission.steps || []; this.intention=this.submission.intention || ''; this.message='An earlier attempt is awaiting its receipt. Recover it safely before acting again.'; recover=InterventionComposer.fresh(saved.at) && !InterventionComposer.keptHere.has(this.storageKey); } } catch (_) { /* no stored draft */ }
      }
      // Poll outcomes without replacing focused controls or an in-progress draft.
      if (!this.busy && (!this.shadowRoot.activeElement || !this.shadowRoot.querySelector('.choices'))) this.render();
      else { this.ensureHistory(); this.renderRecent(); }
      this.backgroundRetry = 0;
      this.coveredNotice = Math.max(this.coveredNotice || 0, startNotice);
      pending = data.recent.reduce((n,r) => n+r.pending,0);
      // A node-triggered read already has fresh properties; only polling must
      // request them when it discovers a missed outcome notification.
      // A read started by a notice is in the same position: the place it
      // shows was served before the outcome the notice announced.
      if ((fromPoll || background) && had != null && (had !== pending || priorObserved !== observed(data.recent))) this.ctx.changed?.();
      // A reload interrupted this attempt moments ago: ask for its receipt
      // now, with the same request id, so it is neither lost nor made twice.
      // An older copy waits for the player to press Recover.
      if (recover && !this.busy) this.commit();
    } catch (error) {
      failed = true; failedStatus = error.status || null;
      if (generation === this.generation && sequence === this.loadSequence && !background) { this.message=this.pollError=error.status ? error.message : 'This place could not be heard. Listen again.'; this.render(); }
    } finally {
      this.loading--;
      const current = generation === this.generation && sequence === this.loadSequence;
      if (current && this.isConnected) {
        clearTimeout(this.poll);
        if (failed && background) {
          // Only a transient failure is retried. A refusal (a guarded place, a
          // revoked key) leaves the notice owed for the next notice or action.
          if (!failedStatus || failedStatus === 429 || failedStatus >= 500) {
            this.backgroundRetry = (this.backgroundRetry || 0) + 1;
            this.poll=setTimeout(() => this.load(fromPoll, true), Math.min(8000 * 2 ** (this.backgroundRetry - 1), 60000));
          }
        } else if (pending) this.poll=setTimeout(() => this.load(true, background), failed ? 8000 : 4000);
      }
      // The notice timer waits while any read is in flight, superseded ones
      // included. When the last one settles, a notice no successful read has
      // covered gets its read, unless this was a current background read that
      // failed: that one already retries with backoff, or stopped on a refusal.
      if (this.isConnected && !this.loading && !(current && failed && background) && this.noticesOwed()) this.scheduleNoticeRead();
    }
  }
  // A refused intention says what this place can do, so the player has a next step.
  static withOffers(message, choices) {
    const labels=(choices || []).map(c=>c.label).filter(Boolean);
    return labels.length ? `${message || ''} This place offers: ${labels.join(', ')}.`.trim() : message;
  }
  retry() { this.message=''; this.render(); return this.load(); }
  choose(choice) {
    if (this.busy || this.pending) return;
    if (this.compose) {
      this.steps=[...this.steps,{op:choice.op,amount:1}].slice(0,4); this.render(); return;
    }
    return this.commit({steps:[{op:choice.op,amount:1}],version:3});
  }
  async commit(submission) {
    if(this.busy || (!submission && !this.pending)) return;
    if(!this.pending && submission?.intention != null && !submission.intention.trim()) return;
    const generation=this.generation, ctx=this.ctx, storage=this.storageKey;
    const payload=this.pending ? this.submission : submission;
    this.busy=true; this.message=this.pending ? 'Checking on your earlier attempt…' : 'Setting your attempt in motion…'; this.render();
    try {
      if (!this.pending) await ctx.ensure?.(ctx.node.name);
      if(generation!==this.generation) return;
      const intent=this.pending || await globalThis.EnfoldedIntents.begin('intervention',ctx.seed,{node:ctx.node.name,...payload},ctx.key);
      if(generation!==this.generation) return;
      if(!intent) throw new Error('Enter with your invite to leave a lasting intervention.');
      // A replay keeps the time the attempt was first made: retrying does not
      // renew the window in which a later load sends it again by itself.
      if (!this.pending) this.keptAt=Date.now();
      const saved=JSON.stringify({intent,payload,at:this.keptAt});
      try {
        localStorage.setItem(storage,saved);
        InterventionComposer.keptHere.add(storage);
        if(localStorage.getItem(storage)!==saved) throw new Error('storage unavailable');
      } catch (_) { throw new Error('Your browser could not keep a recovery copy. Nothing was submitted. Allow local storage, then try again.'); }
      this.pending=intent; this.submission=payload;
      const result=await this.request('/interventions/commit',{...payload,request_id:intent.request_id});
      globalThis.EnfoldedIntents.finish(intent);
      try { localStorage.removeItem(storage); } catch (_) { /* unavailable storage */ }
      if(generation!==this.generation) return;
      this.pending=null; this.submission=null; this.message=result.flavor || result.response;
      if(result.accepted) {
        // An attempt with nothing left on its way says so, as a pending one says when it is due.
        if(result.phase==='observed' && this.message) this.message+=' Nothing further is travelling.';
        this.own=result.phase==='pending' ? result.id : null; this.receipt=this.own ? this.message : '';
        this.steps=[]; this.compose=false; this.intention='';
        ctx.changed?.(result); await this.load();
      } else {
        this.intentionOpen=true;
        this.message=InterventionComposer.withOffers(this.message,this.data?.choices);
        // Only restore focus if it stayed in Act through the request.
        this.focusKey='Your intention';
      }
    } catch(error) {
      if(generation!==this.generation) return;
      if([400,409,403].includes(error.status)) {
        globalThis.EnfoldedIntents.finish(this.pending); this.pending=null; this.submission=null;
        try { localStorage.removeItem(storage); } catch (_) { /* unavailable storage */ }
      }
      this.message=this.pending && !error.status ? 'The reply was lost. Recover this attempt to learn whether it was accepted.' : error.message;
    } finally { if(generation===this.generation) { this.busy=false; this.render(); if(this.noticesOwed()) this.scheduleNoticeRead(); } }
  }
  renderPending() {
    const target=this.shadowRoot.querySelector('.pending');
    if(target) target.textContent=(this.ctx?.node?.pending_actions || []).map(p=>`${p.count} ${p.verb} ${p.count===1?'change is':'changes are'} still traveling.`).join(' ');
  }
  async jumpToObserved(name, address) {
    // Hand focus to a stable landmark before the host can replace this composer.
    const focused=!!this.shadowRoot.activeElement;
    if(focused)document.getElementById('node-name')?.focus();
    await this.ctx.jump?.(name, address);
    if(focused)requestAnimationFrame(()=>document.getElementById('node-name')?.focus());
  }
  historyElement() {
    const history=el('details',null,{open:!!this.historyOpen});history.ontoggle=()=>this.historyOpen=history.open;
    history.append(el('summary','Recent actions'),el('div',null,{className:'recent'}));
    return history;
  }
  // The first record can arrive while a control is focused: add the disclosure
  // in place rather than re-rendering over the focused control or a draft.
  ensureHistory() {
    if(!this.data?.recent?.length || this.shadowRoot.querySelector('.recent')) return;
    this.shadowRoot.querySelector('section')?.append(this.historyElement());
  }
  // The viewer's own last attempt, kept current where they are looking: the
  // due time while its consequences travel, and a plain word once they land.
  statusText() {
    const tail=/(Consequences are pending|Its wider consequences are still travelling)\.$/;
    const mine=this.own && this.data?.recent?.find(r=>r.id===this.own);
    if(!this.message) {
      // After a reload the receipt is gone, but the viewer's newest unsettled
      // attempt made at this place is still theirs to wait for: say what it is
      // and when it is due. One made elsewhere is listed below, not announced here.
      const waiting=!this.busy && !this.pending && this.data?.recent?.find(r=>r.mine && r.pending && r.origin===this.ctx?.node?.name);
      if(waiting) {
        this.waited=waiting.id;
        return `Your attempt (${waiting.summary}) is accepted. ${InterventionComposer.progress(waiting)}`;
      }
      // The attempt this line was waiting for has landed: say so, rather than going blank.
      const landed=!this.busy && !this.pending && this.waited && this.data?.recent?.find(r=>r.id===this.waited && !r.pending);
      return landed ? `Your attempt (${landed.summary}) has settled. All its consequences have landed.` : '';
    }
    if(!mine || !tail.test(this.message)) return this.message;
    return this.message.replace(tail,(_all,words)=>{
      if(mine.pending) return InterventionComposer.progress(mine, words.startsWith('Its') ? 'Beyond this place, its consequences are still travelling' : words);
      return words.startsWith('Its') ? 'All its consequences have settled.' : 'Consequences have settled.';
    });
  }
  // A recovery copy written within the last ten minutes belongs to the visit
  // a reload just interrupted. An older one, or one with no time, may be from
  // another day: that one is recovered only when the player asks. So is a
  // copy this page wrote itself: no reload interrupted that attempt, the
  // player only looked away from Act and came back.
  static keptHere = new Set();
  static fresh(at) { const age=Date.now()-at; return typeof at === 'number' && age >= 0 && age < 600000; }
  // Each observed result can start a fresh wait. Name only a place already
  // reached, and bind the new estimate to the next consequence, not the
  // whole attempt. Older plans can queue several at once with a single ETA
  // for the last of them, so don't present that time as the next arrival.
  static progress(record, initial='Consequences are pending') {
    const last=record.arrivals?.at(-1);
    const due=InterventionComposer.due(record.lands_in);
    if(!last) return initial + (due ? ', '+due : '') + '.';
    const next=record.pending===1 && record.lands_in>0 ? ` The next is ${due}.` : '';
    return `Last observed at ${display(last.node)}. More consequences are travelling.${next}`;
  }
  // Zero means due, not proof that a delivery or retry has succeeded.
  static due(seconds) {
    if(seconds == null) return '';
    if(seconds <= 0) return 'due now';
    if(seconds < 45) return 'due within a minute';
    const minutes=Math.max(1,Math.round(seconds/60));
    return `due in about ${minutes} minute${minutes===1?'':'s'}`;
  }
  // Pending work is shown in full. Settled work folds to one line, and only
  // the newest few records show until the player asks for the rest.
  recentItem(r) {
    // An attempt that began as a written intention says so. The words are not kept.
    const title=`${r.performer} · ${r.summary}${r.by_intention ? ' · from an intention' : ''}`;
    const arrivals=parent=>{ for(const a of r.arrivals || []) { const b=el('button',`Observed · ${display(a.node)}`); b.setAttribute('data-focus-key',`observed:${a.event_id}`); b.onclick=()=>this.jumpToObserved(a.node,this.data?.addresses?.[a.node]); parent.append(b,el('p',a.flavor || 'A consequence was observed.')); } };
    if(r.pending) {
      const item=el('article'); item.append(el('strong',title),el('p',`${display(r.origin)} · Attempt accepted. ${InterventionComposer.progress(r,'Consequences pending')}`));
      arrivals(item); return item;
    }
    this.openRecent ||= new Set();
    const item=el('details',null,{open:this.openRecent.has(r.id),className:'settled'});
    item.ontoggle=()=>{ if(item.open) this.openRecent.add(r.id); else this.openRecent.delete(r.id); };
    const summary=el('summary',`${title} · ${display(r.origin)} · Settled`); summary.setAttribute('data-focus-key',`settled:${r.id}`);
    item.append(summary,el('p',`${display(r.origin)} · Attempt accepted. All consequences settled.`));
    arrivals(item); return item;
  }
  renderRecent() {
    const line=this.shadowRoot.querySelector('.status'), text=this.statusText();
    if(line && line.textContent!==text) line.textContent=text;
    const root=this.shadowRoot.querySelector('.recent'); if(!root) return;
    const active=this.shadowRoot.activeElement, focusKey=root.contains?.(active) ? active.getAttribute('data-focus-key') : null;
    const recent=this.data?.recent || [], shown=3;
    root.replaceChildren(...recent.slice(0,shown).map(r=>this.recentItem(r)));
    if(recent.length>shown) {
      const older=el('details',null,{open:!!this.olderOpen,className:'older'}); older.ontoggle=()=>this.olderOpen=older.open;
      const summary=el('summary',`Show ${recent.length-shown} older`); summary.setAttribute('data-focus-key','older');
      older.append(summary,...recent.slice(shown).map(r=>this.recentItem(r))); root.append(older);
    }
    if(!recent.length) root.append(el('p','What you set in motion will remain here when you return.'));
    // Keep keyboard focus on the same control across a history refresh.
    if(focusKey) [...root.querySelectorAll('button,summary')].find(b=>b.getAttribute('data-focus-key')===focusKey)?.focus({preventScroll:true});
  }
  render() {
    const active=this.shadowRoot.activeElement;
    const key=active?.getAttribute('data-focus-key') || active?.getAttribute('aria-label') || active?.textContent;
    if(active && !active.classList.contains('status')) this.focusKey=key;
    const selection=active?.tagName==='TEXTAREA' ? [active.selectionStart,active.selectionEnd] : null;
    this.renderContent();
    if(active) {
      const target=this.busy ? null : [...this.shadowRoot.querySelectorAll('button,textarea,summary')].find(e=>(e.getAttribute('data-focus-key') || e.getAttribute('aria-label') || e.textContent)===this.focusKey && !e.disabled);
      (target || this.shadowRoot.querySelector('.status') || this.shadowRoot.querySelector('section'))?.focus({preventScroll:true});
      if(selection && target?.tagName==='TEXTAREA')target.setSelectionRange(...selection);
    }
  }
  intentionEditor(blocked) {
    const {choices} = this.data;
    const natural = el('details', null, {open:!!this.intentionOpen, className:'intention'});
    natural.ontoggle = () => this.intentionOpen = natural.open;
    const sample = choices.find(c => EXAMPLES.has(c.op));
    const example = sample ? ` Try “${sample.label}” or “${EXAMPLES.get(sample.op)}”` : '';
    const guide = el('p', 'Only the actions listed here are possible. Name up to four in order, separated by commas.' + example,
      {className:'quiet', id:'intention-guide'});
    const input = el('textarea', null, {value:this.intention || '', maxLength:600, disabled:blocked,
      placeholder:'Name an action or describe it in your own words.'});
    input.setAttribute('aria-label','Your intention');
    input.setAttribute('aria-describedby','intention-guide intention-help');
    const help = el('p', 'AI can interpret other wording when enabled. Submitting starts the attempt if the actions match.',
      {className:'quiet', id:'intention-help'});
    const act = el('button');
    act.setAttribute('data-focus-key','submit-intention');
    act.onclick = () => this.commit({intention:this.intention, version:3});
    const update = () => {
      const names = namedActions(input.value, choices);
      const tooMany = names.length > 4;
      act.disabled = blocked || !input.value.trim() || tooMany;
      act.textContent = tooMany ? 'Choose at most four actions'
        : names.length ? `Attempt ${names.join(' → ')}` : 'Interpret and attempt';
      input.setAttribute('aria-invalid', String(tooMany));
    };
    input.oninput = () => { this.intention = input.value; update(); };
    update();
    natural.append(el('summary','Describe an intention'), guide, input, help, act);
    return natural;
  }
  renderContent() {
    const root=this.shadowRoot; root.replaceChildren(el('style',STYLE));
    const section=el('section'); section.setAttribute('aria-label','Act here'); section.tabIndex=-1; root.append(section);
    section.append(el('p',null,{className:'pending quiet'}));this.renderPending();
    if(!this.data) {
      section.append(el('p',this.message || 'Listening to this place…'));
      // A failed first read must not close the Act surface for the visit.
      if(this.message && this.ctx?.key) { const again=el('button','Listen again'); again.onclick=()=>this.retry(); section.append(again); }
      return;
    }
    const blocked=this.busy || !!this.pending;
    section.append(el('p','Choose an action to attempt it. Discover what follows.'));
    const combine=el('button',this.compose?'Cancel chain':'Chain several actions',{disabled:blocked});
    combine.onclick=()=>{this.compose=!this.compose;this.steps=[];this.render();};
    combine.className='combine';
    combine.setAttribute('data-focus-key','combination');
    combine.setAttribute('aria-pressed',String(!!this.compose));
    const choices=el('div',null,{className:'choices'});
    for(const choice of this.data.choices) {
      const chosen=this.steps.some(s=>s.op===choice.op);
      const button=el('button',null,{disabled:blocked || (this.compose && this.steps.length>=4),className:chosen?'selected':''});
      button.setAttribute('aria-label',choice.label);
      // No aria-pressed: combination APPENDS a step rather than toggling one, so a
      // pressed state would promise a release that activating never performs. The
      // chosen set is announced by the step sequence below, and the accessible name
      // stays `choice.label` because render() matches retained focus by that string.
      button.append(el('strong',choice.label),el('small',choice.description));
      button.onclick=()=>this.choose(choice); choices.append(button);
    }
    if(this.compose) section.append(el('p','Pick up to four actions in order, then attempt them together.',{className:'quiet chain-hint'}));
    section.append(choices);
    if(this.compose && this.steps.length) {
      section.append(el('p',this.steps.map(s=>this.data.operators[s.op]?.label || s.op).join(' → ')));
      const act=el('button','Attempt chain',{disabled:blocked,className:'primary'});
      act.onclick=()=>this.commit({steps:this.steps,version:3});
      const reset=el('button','Start over',{disabled:blocked});reset.onclick=()=>{this.steps=[];this.render();};
      section.append(act,reset);
    }
    section.append(this.intentionEditor(blocked), combine);
    if(this.pending) {
      const recover=el('button','Recover earlier attempt',{className:'primary',disabled:this.busy});
      recover.onclick=()=>this.commit();section.append(recover);
    }
    const status=el('p',this.statusText(),{className:'status',tabIndex:-1});status.setAttribute('role','status');status.setAttribute('aria-live','polite');section.append(status);
    if(this.data.recent?.length) { section.append(this.historyElement()); this.renderRecent(); }
  }
}
if(!customElements.get('enfolded-interventions')) customElements.define('enfolded-interventions',InterventionComposer);
