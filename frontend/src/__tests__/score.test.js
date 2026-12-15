import {describe,it,expect} from 'vitest';
import '../../../static/clientlogic.js'; // score.js hashes through the shared EnfoldedClient helper
import {existsSync} from 'node:fs';
import {NodeAmbience,scoreDirection,scoreEvents,cueEvents,SCORE_PROFILES,SCORE_SAMPLES,SCORE_RANGES} from '../../../static/score.js';
const place=(name,senses)=>({name,senses});
describe('continuous orchestration',()=>{
  it('shares a tonal family while material, polarity, memory and danger direct the music',()=>{
    const a=scoreDirection(place('Gallery',{family:2,texture:'mineral',polarity:1,tension:.2}));
    const b=scoreDirection(place('Instrument',{family:2,texture:'filament',polarity:-1,tension:.8,memory:'00ff',woven:true}));
    expect(a.root).toBe(b.root);expect(a.third).toBe(4);expect(b.third).toBe(3);
    expect(b.bright).toBe(true);expect(b.woven).toBe(true);expect(b.motif).toBe(3);
  });
  it('updates a pending direction without destroying voices or resetting the musical clock',()=>{
    const score=new NodeAmbience(); score.step=19;score.next=14;score.enabled=true;score.ctx={currentTime:4};score.note=()=>{};
    const voices=score.sources;
    score.setNode(382,place('Instrument',{revision:'a',family:1}));
    score.setNode(382,place('Instrument',{revision:'b',family:1,echo:3}));
    expect(score.step).toBe(19);expect(score.next).toBe(14);expect(score.sources).toBe(voices);expect(score.pending.echo).toBe(3);
  });
  it('adopts the pending harmony on a phrase boundary and skips suspended backlog',()=>{
    const score=new NodeAmbience();score.enabled=true;score.ctx={currentTime:100,state:'running'};score.step=8;score.next=1;
    score.pending=scoreDirection(place('Chain',{family:3,polarity:-1}));score.direction=scoreDirection(place('Orchard',{family:0}));
    const notes=[];score.note=(...args)=>notes.push(args);
    score.schedule();expect(score.step).toBe(9);expect(score.direction).toBe(score.pending);expect(notes.length).toBeLessThan(6);
    expect(notes.every(n=>n[2]>=100)).toBe(true);
  });
});


describe('the score is seeded by the served identity key (ADR-041)',()=>{
  it('a three-word name with its key sounds as the earlier stored name did',()=>{
    const before=scoreDirection({name:'Elder River Instrument-11111111',level:'Object',senses:{family:1}});
    const named=scoreDirection({name:'Elder River Instrument',address:'11111111',key:'Elder River Instrument-11111111',level:'Object',senses:{family:1}});
    expect(named.variant).toBe(before.variant);expect(named.motif).toBe(before.motif);
    expect({...named,name:before.name}).toEqual(before);
  });
  it('the key decides, and the address is never joined to the name',()=>{
    const keys=['Elder River Instrument-11111111','Elder River Instrument-11111112','Elder River Instrument-111','Amber Ember Mechanism-11111112'];
    const variants=keys.map(key=>scoreDirection({name:'Elder River Instrument',key,level:'Object'}).variant);
    expect(new Set(variants).size).toBeGreaterThan(1);
    const bare=scoreDirection({name:'Elder River Instrument',level:'Object'});
    expect(scoreDirection({name:'Elder River Instrument',address:'11111111',level:'Object'})).toEqual(bare);
  });
});

describe('audible scale and node identity',()=>{
  it('writes eleven distinct musical forms, rather than transposing one accompaniment',()=>{
    const signatures=Object.keys(SCORE_PROFILES).map(level=>{
      const d=scoreDirection({name:'Same identity',level,senses:{family:1}});
      return JSON.stringify(Array.from({length:16},(_,step)=>scoreEvents(d,step).map(e=>
        [e.instrument,step,e.length,e.pan,e.wet,e.attack])));
    });
    expect(new Set(signatures).size).toBe(11);
    const identities=['Room','Object','Molecule','Atom'].map(level=>{
      const d=scoreDirection({name:'same',level});
      return Array.from({length:16},(_,i)=>scoreEvents(d,i)).flat();
    });
    expect(identities[0].some(e=>e.instrument==='harp')).toBe(true);
    expect(identities[1].every(e=>e.instrument==='pizzicato')).toBe(true);
    expect(identities[2].some(e=>e.instrument==='marimba')).toBe(true);
    expect(identities[3].some(e=>e.instrument==='sine')).toBe(true);
  });
  it('changes actual notes, timing or articulation when material properties change',()=>{
    for(const [level,a,b] of [
      ['Object',{material:'wood'},{material:'metal'}],
      ['Region',{terrain:'overgrown',danger_level:8},{terrain:'terraced',danger_level:3}],
      ['Molecule',{geometry:'helical',bond_count:3},{geometry:'branched chain',bond_count:9}],
      ['Atom',{ionized:false,resonance_nm:780},{ionized:true,resonance_nm:180}],
      ['Room',{lighting:'bright',ceiling_m:4},{lighting:'dim',ceiling_m:38}],
    ]) {
      const music=properties=>{
        const d=scoreDirection({name:'Same node',level,properties});
        return {beat:d.beat,events:Array.from({length:16},(_,i)=>scoreEvents(d,i))};
      };
      expect(music(a)).not.toEqual(music(b));
    }
  });
  it('changes scales promptly with a fade, retaining the transport counter',()=>{
    const score=new NodeAmbience();score.enabled=true;score.step=19;score.next=14;score.ctx={currentTime:4};
    score.pending=score.direction=scoreDirection({name:'Room',level:'Room'});
    const calls=[];score.voices.add({gain:{gain:{cancelAndHoldAtTime:t=>calls.push(t),setTargetAtTime:(...v)=>calls.push(v)}}});
    score.setNode(382,{name:'Atom',level:'Atom'});
    expect(score.direction.level).toBe('Atom');expect(score.step).toBe(19);expect(score.next).toBe(4.08);expect(calls).toHaveLength(2);
  });
  it('fades voices on a scale change where cancelAndHoldAtTime is missing, as in Firefox',()=>{
    const score=new NodeAmbience();score.enabled=true;score.step=19;score.next=14;score.ctx={currentTime:4};
    score.pending=score.direction=scoreDirection({name:'Room',level:'Room'});
    const calls=[];
    score.voices.add({gain:{gain:{value:.4,cancelScheduledValues:t=>calls.push(['cancel',t]),
      setValueAtTime:(v,t)=>calls.push(['hold',v,t]),setTargetAtTime:(...v)=>calls.push(['target',...v])}}});
    expect(()=>score.setNode(382,{name:'Atom',level:'Atom'})).not.toThrow();
    expect(calls).toEqual([['cancel',4],['hold',.4,4],['target',0,4,.35]]);
    expect(score.direction.level).toBe('Atom');expect(score.next).toBe(4.08);
  });
});

const LEVELS=Object.keys(SCORE_PROFILES);
const phrase=(d,index)=>Array.from({length:16},(_,i)=>scoreEvents(d,index*16+i));
const heard=(d,phrases=8)=>Array.from({length:phrases*16},(_,i)=>scoreEvents(d,i)).flat();
const at=(level,senses={},properties={})=>scoreDirection({name:'One place',key:'One place-1111',level,senses:{family:1,...senses},properties});

describe('a generative score',()=>{
  it('plays the same music for every listener of the same place and state',()=>{
    for(const level of LEVELS) {
      const a=at(level,{tension:.3,energy:.4,echo:4}), b=at(level,{tension:.3,energy:.4,echo:4});
      expect(heard(a,6)).toEqual(heard(b,6));
      // Reading a later phrase first does not change an earlier one.
      const late=phrase(at(level),9), early=phrase(at(level),2), again=at(level);
      expect([phrase(again,2),phrase(again,9)]).toEqual([early,late]);
    }
  });
  it('varies every phrase instead of looping one bar',()=>{
    for(const level of LEVELS) {
      const d=at(level,{tension:.3,energy:.1});
      const phrases=Array.from({length:16},(_,i)=>JSON.stringify(phrase(d,i).map(step=>step.map(e=>[e.instrument,e.midi,e.time]))));
      expect(new Set(phrases).size,level).toBeGreaterThanOrEqual(12);
      for(let i=1;i<16;i++) expect(phrases[i],`${level} phrase ${i}`).not.toBe(phrases[i-1]);
    }
  });
  it('gives two places at one scale different motifs in the same form',()=>{
    for(const level of LEVELS) {
      const a=scoreDirection({name:'A',key:'Amber Hall-1111',level,senses:{family:1}});
      const b=scoreDirection({name:'B',key:'Cold Stair-1112',level,senses:{family:1}});
      const pitches=d=>heard(d,4).map(e=>e.midi);
      expect(pitches(a),level).not.toEqual(pitches(b));
      expect(new Set(heard(a,4).map(e=>e.instrument))).toEqual(new Set(heard(b,4).map(e=>e.instrument)));
    }
  });
  it('keeps a sustained layer under every phrase, so no scale falls silent between notes',()=>{
    for(const level of LEVELS.filter(level=>level!=='Object')) {
      const d=at(level,{tension:.2});
      for(let i=0;i<8;i++) expect(phrase(d,i).flat().some(e=>e.bed && e.length*1>=Math.min(3,8*d.beat)),`${level} phrase ${i}`).toBe(true);
    }
    // An object stays close and dry: its ground is a struck note, not a held one.
    expect(heard(at('Object')).every(e=>!e.bed)).toBe(true);
  });
  it('leaves composed space at the end of a calm sentence and none in a tense one',()=>{
    const tail=d=>phrase(d,3).slice(11).flat().filter(e=>!e.bed && !e.steady).length;
    expect(tail(at('Region',{tension:.2}))).toBe(0);
    expect(tail(at('Region',{tension:.8}))).toBeGreaterThan(0);
  });
});

describe('no voice is pushed into a piercing register',()=>{
  const states=[{}, {tension:.9,polarity:-1,energy:.9,echo:8,woven:true}, {scar:6,energy:.6}];
  it('keeps every note inside its instrument\'s compass and under 1.6 kHz',()=>{
    for(const level of LEVELS) for(const senses of states) for(const e of heard(at(level,senses,{ionized:true,spin:'superposed',surface:'mirror smooth',material:'glass'}))) {
      if(e.instrument==='air') continue;
      expect(e.midi,`${level} ${e.instrument}`).toBeLessThanOrEqual(91);
      expect(e.midi,`${level} ${e.instrument}`).toBeGreaterThanOrEqual(34);
      // Every note, grace notes and doublings included, stays inside its own voice's compass.
      const [low,high]=SCORE_RANGES[e.instrument];
      expect(e.midi,`${level} ${e.instrument}`).toBeGreaterThanOrEqual(low);
      expect(e.midi,`${level} ${e.instrument}`).toBeLessThanOrEqual(high);
      if(e.instrument==='sine') expect(e.midi,`${level} sine`).toBeLessThanOrEqual(86);
    }
  });
  it('writes the smallest scales no higher than the old score wrote a Room\'s reflections',()=>{
    for(const level of ['Atom','SubatomicParticle']) {
      const tones=heard(at(level)).filter(e=>e.instrument==='sine' && !e.bed);
      for(const e of tones) expect(440*2**((e.midi-69)/12),level).toBeLessThan(1200);
      expect(SCORE_PROFILES[level].cutoff).toBeLessThanOrEqual(6500);
    }
  });
  it('plays each note from the nearest recorded pitch, never far from where it was performed',()=>{
    const score=new NodeAmbience();
    for(const name of Object.keys(SCORE_SAMPLES)) {
      score.buffers[name]={};
      expect(existsSync(new URL(`../../../static/media/score/${name}.mp3`,import.meta.url)),name).toBe(true);
    }
    expect(score.sample('harp',50)).toBe('harp');expect(score.sample('harp',70)).toBe('harp_high');
    expect(score.sample('harp',88)).toBe('harp_d6');expect(score.sample('glock',85)).toBe('glock_c6');
    for(const level of LEVELS) for(const e of heard(at(level,{energy:.9,woven:true}))) {
      if(e.instrument==='sine' || e.instrument==='air') continue;
      const recorded=SCORE_SAMPLES[score.sample(e.instrument,e.midi)];
      expect(Math.abs(e.midi-recorded),`${level} ${e.instrument} ${e.midi}`).toBeLessThanOrEqual(12);
    }
    // Before every recording has arrived, the nearest one already decoded is used.
    const partial=new NodeAmbience();partial.buffers.harp={};
    expect(partial.sample('harp',88)).toBe('harp');expect(partial.sample('flute',70)).toBeUndefined();
  });
});

describe('the state of a place is heard',()=>{
  it('darkens the mode by degrees as danger rises, and brightens it for a calm crystalline place',()=>{
    const mode=senses=>at('Room',senses).mode.join();
    const calm=mode({tension:.1}), uneasy=mode({tension:.5}), grave=mode({tension:.7}), dire=mode({tension:.9});
    expect(new Set([calm,uneasy,grave,dire]).size).toBe(4);
    expect(at('Room',{tension:.7}).third).toBe(3);expect(at('Room',{tension:.5}).third).toBe(4);
    expect(mode({tension:.1,texture:'crystalline'})).not.toBe(calm);
    expect(mode({tension:.1,polarity:-1})).not.toBe(calm);
  });
  it('clouds the sustained layer and leans on notes when a place is dangerous',()=>{
    for(const level of ['Multiverse','Planet','Room','Atom']) {
      const calm=heard(at(level,{tension:.2})).filter(e=>e.bed).length;
      const tense=heard(at(level,{tension:.9})).filter(e=>e.bed).length;
      expect(tense,level).toBeGreaterThan(calm);
    }
  });
  it('sings in two parts when woven, and returns as echoes what has been done',()=>{
    for(const level of ['Planet','Region','Room','Galaxy']) {
      const plain=heard(at(level)), woven=heard(at(level,{woven:true})), echoing=heard(at(level,{echo:6}));
      expect(woven.length,level).toBeGreaterThan(plain.length);
      expect(woven.every(e=>e.wet>=plain[0].wet)).toBe(true);
      const delayed=events=>events.filter(e=>e.time>=.2 && !e.bed).length;
      expect(delayed(echoing),level).toBeGreaterThan(delayed(plain)+10);
    }
    const lead=heard(at('Room',{echo:6})).filter(e=>e.instrument==='harp');
    const levels=[...new Set(lead.map(e=>e.level))].sort((a,b)=>b-a);
    expect(levels[1]).toBeLessThan(levels[0]); // each return is quieter than the note it repeats
  });
  it('doubles the line and quickens a little when recent acts have charged the place',()=>{
    for(const level of LEVELS) {
      const rest=at(level,{energy:.1}), charged=at(level,{energy:.8});
      expect(charged.beat,level).toBeLessThan(rest.beat);
      expect(heard(charged).length,level).toBeGreaterThan(heard(rest).length);
      expect(Math.max(...heard(charged).map(e=>e.level))).toBeGreaterThan(Math.max(...heard(rest).map(e=>e.level)));
    }
  });
  it('detunes and drops notes where a place is scarred, damaged or fraying',()=>{
    for(const [level,senses,properties] of [['Object',{},{condition:'damaged'}],['Room',{scar:6},{}],['Multiverse',{},{stability:'collapsing'}]]) {
      const whole=heard(at(level)), worn=heard(at(level,senses,properties));
      expect(whole.every(e=>!e.detune),level).toBe(true);
      expect(worn.some(e=>Math.abs(e.detune)>5),level).toBe(true);
      expect(worn.every(e=>Math.abs(e.detune ?? 0)<=40),level).toBe(true);
    }
    const notes=d=>heard(d,16).filter(e=>!e.bed).length;
    expect(notes(at('Object',{},{condition:'corrupted'}))).toBeLessThan(notes(at('Object')));
  });
  it('lets weather into every scale, not only the three that had air',()=>{
    for(const level of LEVELS) {
      expect(heard(at(level,{atmosphere:'still'})).some(e=>e.instrument==='air'),level).toBe(false);
      const rain=heard(at(level,{atmosphere:'rain'})).filter(e=>e.instrument==='air');
      const dust=heard(at(level,{atmosphere:'dust'})).filter(e=>e.instrument==='air');
      expect(rain.length,level).toBeGreaterThan(0);expect(rain[0].cutoff).toBeGreaterThan(dust[0].cutoff);
    }
  });
  it('lets light shape the timbre of every scale',()=>{
    for(const level of LEVELS) {
      expect(at(level,{lighting:'dark'}).cutoff,level).toBeLessThan(at(level,{lighting:'ambient'}).cutoff);
      expect(at(level,{lighting:'bright'}).cutoff,level).toBeGreaterThan(at(level,{lighting:'ambient'}).cutoff);
    }
  });
  it('turns each scale\'s own properties into its own kind of change',()=>{
    const voices=(d,name)=>heard(d).filter(e=>e.instrument===name).length;
    const orbiting=n=>new Set(heard(at('Planetary System',{},{planet_count:n})).filter(e=>e.steady).map(e=>e.pan)).size;
    expect(orbiting(6)).toBeGreaterThan(orbiting(2));
    expect(voices(at('Galaxy',{},{star_density:900}),'glock')).toBeGreaterThan(voices(at('Galaxy',{},{star_density:40}),'glock'));
    expect(voices(at('Region',{},{terrain:'waterways'}),'harp')).toBeGreaterThan(0);
    expect(voices(at('Region',{},{terrain:'overgrown'}),'harp')).toBe(0);
    expect(voices(at('Atom',{},{ionized:true}),'glock')).toBeGreaterThan(voices(at('Atom',{},{ionized:false}),'glock'));
    const ring=bonds=>new Set(heard(at('Molecule',{},{bond_count:bonds}),1).filter(e=>e.lead!==undefined || e.pan).map(e=>e.midi)).size;
    expect(ring(8)).toBeGreaterThan(ring(2));
    const sparks=spin=>heard(at('SubatomicParticle',{},{spin})).filter(e=>e.instrument==='sine' && !e.bed).length;
    expect(sparks('superposed')).toBeGreaterThan(sparks('up'));expect(sparks('up')).toBeGreaterThan(sparks(undefined));
  });
});

describe('a change where you stand is heard at once',()=>{
  const room=(senses)=>scoreDirection({name:'Gallery',level:'Room',senses:{family:1,...senses}});
  it('rises in the scale\'s own voice when a place gains energy, and falls when it loses it',()=>{
    const up=cueEvents(room({revision:'a',energy:.1}),room({revision:'b',energy:.6}));
    const down=cueEvents(room({revision:'b',energy:.6}),room({revision:'c',energy:.1}));
    expect(up).toHaveLength(4);expect(up.every(e=>e.instrument==='harp')).toBe(true);
    expect(up[3].midi).toBeGreaterThan(up[0].midi);expect(down[3].midi).toBeLessThan(down[0].midi);
    expect(up[1].time).toBeGreaterThan(up[0].time);
    for(const level of LEVELS) {
      const cue=cueEvents(at(level,{revision:'a'}),at(level,{revision:'b',echo:3}));
      expect(cue.every(e=>e.instrument===SCORE_PROFILES[level].voice && Number.isInteger(e.midi) && e.midi<=91),level).toBe(true);
    }
  });
  it('keeps its direction at every scale and in every tonal family and mode',()=>{
    for(const level of LEVELS) for(const family of [0,1,2,3]) for(const tension of [.1,.5,.7,.9]) {
      const [low,high]=SCORE_RANGES[SCORE_PROFILES[level].voice];
      const d=senses=>scoreDirection({name:'One place',level,senses:{family,tension,...senses}});
      const up=cueEvents(d({revision:'a',energy:.1}),d({revision:'b',energy:.6})).map(e=>e.midi);
      const down=cueEvents(d({revision:'b',energy:.6,echo:4}),d({revision:'c',energy:.6,echo:1})).map(e=>e.midi);
      expect(up).toHaveLength(4);expect(down).toHaveLength(4);
      for(let i=1;i<4;i++) {expect(up[i],`${level} ${family} up`).toBeGreaterThan(up[i-1]);expect(down[i],`${level} ${family} down`).toBeLessThan(down[i-1]);}
      for(const midi of [...up,...down]) {expect(midi).toBeGreaterThanOrEqual(low);expect(midi).toBeLessThanOrEqual(high);}
    }
  });
  it('plays a level two-note figure when neither energy nor echo moved',()=>{
    for(const change of [{lighting:'dark'},{woven:true},{tension:.9}]) {
      const cue=cueEvents(room({revision:'a',energy:.3,echo:2}),room({revision:'b',energy:.3,echo:2,...change}));
      expect(cue,JSON.stringify(change)).toHaveLength(2);
      expect(cue[1].midi-cue[0].midi).toBe(7);
    }
    // A gain in one and a loss in the other still reads as a gain.
    const mixed=cueEvents(room({revision:'a',energy:.6,echo:1}),room({revision:'b',energy:.2,echo:3})).map(e=>e.midi);
    expect(mixed[3]).toBeGreaterThan(mixed[0]);
  });
  it('treats a different place with the same name as an arrival',()=>{
    const one=scoreDirection({name:'Gallery',key:'Gallery-11',level:'Room',senses:{revision:'a'}});
    const other=scoreDirection({name:'Gallery',key:'Gallery-12',level:'Room',senses:{revision:'b'}});
    expect(cueEvents(one,other)).toEqual([]);
  });
  it('stays silent on arrival somewhere else and when nothing changed',()=>{
    expect(cueEvents(undefined,room({revision:'a'}))).toEqual([]);
    expect(cueEvents(room({revision:'a'}),room({revision:'a'}))).toEqual([]);
    expect(cueEvents(room({revision:'a'}),scoreDirection({name:'Stair',level:'Room',senses:{revision:'b'}}))).toEqual([]);
  });
  it('plays the cue through the live score without disturbing the transport',()=>{
    const score=new NodeAmbience();score.enabled=true;score.step=19;score.next=14;score.ctx={currentTime:4};
    const notes=[];score.note=(...args)=>notes.push(args);
    score.setNode(382,{name:'Gallery',level:'Room',senses:{revision:'a',energy:.1}});
    expect(notes).toHaveLength(0);
    score.setNode(382,{name:'Gallery',level:'Room',senses:{revision:'b',energy:.6}});
    expect(notes).toHaveLength(4);expect(notes.every(n=>n[0]==='harp' && n[2]>4)).toBe(true);
    expect(score.step).toBe(19);expect(score.next).toBe(14);
  });
});

describe('loading',()=>{
  const fake=score=>{
    const fetched=[];
    score.ctx={decodeAudioData:async()=>({numberOfChannels:0})};
    const original=globalThis.fetch;
    globalThis.fetch=async url=>{fetched.push(url.replace('/media/score/','').replace('.mp3',''));return {ok:true,arrayBuffer:async()=>new ArrayBuffer(0)};};
    return {fetched,restore:()=>{globalThis.fetch=original;}};
  };
  it('fetches the scale being heard first, each recording once',async()=>{
    const score=new NodeAmbience(), {fetched,restore}=fake(score);
    try {
      const first=score.load('Room');score.load('Room');await first;
      expect(fetched.sort()).toEqual(['cello','cello_f2','harp','harp_d6','harp_f4','harp_high']);
    } finally {restore();}
  });
  it('keeps only the scale being heard decoded, and holds the rest as compressed bytes',async()=>{
    const score=new NodeAmbience(), {fetched,restore}=fake(score);
    try {
      await score.load('Room');await score.warm();
      expect(Object.keys(score.buffers).sort()).toEqual(['cello','cello_f2','harp','harp_d6','harp_f4','harp_high']);
      expect(fetched).toHaveLength(Object.keys(SCORE_SAMPLES).length);expect(new Set(fetched).size).toBe(fetched.length);
      // Arriving at another scale decodes from the held bytes: no further download.
      score.pending={level:'Universe'};await score.load('Universe');
      expect(Object.keys(score.buffers).sort()).toEqual(['bassoon','bassoon_c2','bassoon_c4','cello','cello_f2','horn']);
      expect(fetched).toHaveLength(Object.keys(SCORE_SAMPLES).length);
      for(const level of LEVELS) {score.pending={level};await score.load(level);expect(Object.keys(score.buffers).length,level).toBeLessThanOrEqual(15);}
      // A load for a scale the listener has left neither evicts the new scale nor keeps its own recordings.
      score.pending={level:'Atom'};await score.load('Atom');const atom=Object.keys(score.buffers).sort();
      await score.load('Room');
      expect(Object.keys(score.buffers).sort()).toEqual(atom);
    } finally {restore();}
  });
  it('ends with exactly the current scale decoded when slow loads for earlier scales finish late',async()=>{
    const score=new NodeAmbience(), release=[], original=globalThis.fetch;
    score.ctx={decodeAudioData:async()=>({numberOfChannels:0})};
    // Every download waits until released, except marimba and glockenspiel, as in the reviewer's run.
    globalThis.fetch=url=>new Promise(resolve=>{
      const answer=()=>resolve({ok:true,arrayBuffer:async()=>new ArrayBuffer(0)});
      if(/marimba|glock/.test(url)) answer(); else release.push(answer);
    });
    try {
      const loads=[];
      for(const level of ['Galaxy','Region','Universe','SubatomicParticle']) {score.pending={level};loads.push(score.load(level));}
      await Promise.resolve();release.forEach(answer=>answer());await Promise.all(loads);
      expect(Object.keys(score.buffers).sort()).toEqual(['glock','glock_c6','glock_g4','marimba','marimba_f5','marimba_g2']);
      // A recording shared with the current scale is kept even though an earlier load began its decode.
      const shared=new NodeAmbience();shared.ctx=score.ctx;release.length=0;
      shared.pending={level:'Planet'};const planet=shared.load('Planet');
      shared.pending={level:'Room'};const room=shared.load('Room');
      await Promise.resolve();release.forEach(answer=>answer());await Promise.all([planet,room]);
      expect(Object.keys(shared.buffers).sort()).toEqual(['cello','cello_f2','harp','harp_d6','harp_f4','harp_high']);
    } finally {globalThis.fetch=original;}
  });
  it('tries a recording again after a failed download',async()=>{
    const score=new NodeAmbience();score.ctx={decodeAudioData:async()=>({numberOfChannels:0})};
    const original=globalThis.fetch;let ok=false;
    globalThis.fetch=async()=>({ok,arrayBuffer:async()=>new ArrayBuffer(0)});
    try {
      await score.load('Room');expect(Object.keys(score.buffers)).toHaveLength(0);
      ok=true;await score.load('Room');expect(Object.keys(score.buffers)).toHaveLength(6);
    } finally {globalThis.fetch=original;}
  });
  it('holds a budget of simultaneous voices: echoes and doublings go first, the sustained layer never',()=>{
    const made=[];
    const node=()=>({connect(){},disconnect(){},gain:{value:0,setValueAtTime(){},linearRampToValueAtTime(){},setTargetAtTime(){}},
      frequency:{},Q:{},pan:{},start(){},stop(){}});
    const score=new NodeAmbience();score.enabled=true;score.master=node();score.room=node();
    score.ctx={currentTime:9,sampleRate:44100,createOscillator:()=>{made.push('voice');return node();},createGain:node,createBiquadFilter:node,createStereoPanner:node};
    const play=(options={})=>score.note('sine',60,10,5,.1,options);
    for(let i=0;i<14;i++) play();
    play({extra:true});expect(made).toHaveLength(14);
    for(let i=0;i<10;i++) play();
    play();expect(made).toHaveLength(24);
    play({bed:true});expect(made).toHaveLength(25);
    // Once the earlier notes have ended by the written clock, there is room again.
    score.note('sine',60,16,5,.1,{extra:true});expect(made).toHaveLength(26);
  });
  it('still counts notes that are sounding when an echo was written ahead of them',()=>{
    const made=[];
    const node=()=>({connect(){},disconnect(){},gain:{value:0,setValueAtTime(){},linearRampToValueAtTime(){},setTargetAtTime(){}},
      frequency:{},Q:{},pan:{},start(){},stop(){}});
    const score=new NodeAmbience();score.enabled=true;score.master=node();score.room=node();
    score.ctx={currentTime:9,sampleRate:44100,createOscillator:()=>{made.push('voice');return node();},createGain:node,createBiquadFilter:node,createStereoPanner:node};
    for(let i=0;i<14;i++) score.note('sine',60,10,5,.1);         // fourteen notes sound from 10 to 15
    score.note('sine',60,16,1,.1,{extra:true});                   // an echo written ahead, after they end
    expect(made).toHaveLength(15);
    score.note('sine',60,11,1,.1,{extra:true});                   // an earlier start: the fourteen still overlap it
    expect(made).toHaveLength(15);
    score.note('sine',60,15.5,1,.1,{extra:true});expect(made).toHaveLength(16);
    // Intervals are forgotten only when the transport itself has passed them.
    score.ctx.currentTime=15.2;score.note('sine',60,15.3,1,.1,{extra:true});
    expect(score.sounding.every(([,end])=>end>15.2)).toBe(true);expect(made).toHaveLength(17);
  });
});

describe('the mix',()=>{
  it('trims every form toward one loudness and carries the trim into each note and cue',()=>{
    for(const level of LEVELS) {
      expect(SCORE_PROFILES[level].gain,level).toBeGreaterThan(.5);expect(SCORE_PROFILES[level].gain,level).toBeLessThan(2);
      const d=at(level), louder={...d,gain:d.gain*2};
      const sum=x=>heard(x,2).reduce((total,e)=>total+e.level,0);
      expect(sum(louder)/sum(d),level).toBeCloseTo(2,5);
    }
    const cue=gain=>cueEvents({...at('Atom',{revision:'a'})},{...at('Atom',{revision:'b'}),gain})[0].level;
    expect(cue(2)/cue(1)).toBeCloseTo(2,5);
  });
  it('never strikes a repeated note quite the same way twice, and leaves held notes alone',()=>{
    for(const level of LEVELS) {
      const struck=heard(at(level)).filter(e=>!e.bed);
      expect(new Set(struck.map(e=>e.cutoff)).size,level).toBeGreaterThan(struck.length/2);
      expect(struck.every(e=>Math.abs(e.drift)<=4),level).toBe(true);
      expect(struck.some(e=>Math.abs(e.drift)>1),level).toBe(true);
      const held=heard(at(level)).filter(e=>e.bed);
      expect(held.every(e=>e.drift===undefined && e.cutoff===at(level).cutoff),level).toBe(true);
    }
    // The variation is part of the composition: every listener hears the same one.
    expect(heard(at('Molecule'),3)).toEqual(heard(at('Molecule'),3));
  });
});
