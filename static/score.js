// Scale is an audible identity, not a transposition of one backing track.
// The family motif connects places; each scale supplies its own musical form.
// The score is generative: a place owns a motif, and every phrase is a new
// variation of it, composed from the place's identity, its served state and
// the phrase counter. Nothing here reads a clock or entropy, so the same place
// in the same state plays the same music for every listener.
// One FNV-1a for every surface: the shared helper is read lazily because the
// explorer evaluates this module before clientlogic.js, but calls it after.
const hash = text => globalThis.EnfoldedClient.entryHash(String(text));
const clamp = (n,a,b) => Math.max(a,Math.min(b,Number(n)||0));
// Every musical choice is a pure function of the integers it is given.
const mix = (...values) => {
  let h=0x811c9dc5;
  for(const value of values) {h=Math.imul(h^(value>>>0),0x01000193);h^=h>>>15;h=Math.imul(h,0x2c1b3c6d);h^=h>>>12;}
  return h>>>0;
};
const unit = (...values) => mix(...values)/4294967296;
// `gain` trims each form to the same perceived loudness (measured on rendered audio, see
// docs/media/expressive-world.md), so travelling between scales does not jump in volume.
export const SCORE_PROFILES = {
  Multiverse: {voice:'cello', beat:2.1, register:-12, wet:.85, cutoff:900, gain:.97, title:'Membrane tides'},
  Universe: {voice:'bassoon', beat:1.5, register:-5, wet:.7, cutoff:2300, gain:.77, title:'Vacuum chorale'},
  Galaxy: {voice:'tremolo', beat:.65, register:0, wet:.65, cutoff:5200, gain:1, title:'Stellar procession'},
  'Planetary System': {voice:'marimba', beat:.48, register:0, wet:.28, cutoff:6000, gain:1.2, title:'Orbital clockwork'},
  Planet: {voice:'horn', beat:1.2, register:0, wet:.5, cutoff:4300, gain:.8, title:'Horizon song'},
  Region: {voice:'flute', beat:.72, register:12, wet:.18, cutoff:5500, gain:1.06, title:'Open-air call and answer'},
  Room: {voice:'harp', beat:1.1, register:0, wet:.75, cutoff:4300, gain:.91, title:'Resonant enclosure'},
  Object: {voice:'pizzicato', beat:.55, register:12, wet:.06, cutoff:5200, gain:1.23, title:'Close material gestures'},
  Molecule: {voice:'marimba', beat:.29, register:12, wet:.12, cutoff:7000, gain:1.11, title:'Bond hockets'},
  Atom: {voice:'glock', beat:.82, register:12, wet:.45, cutoff:6500, gain:1.62, title:'Spectral bells'},
  SubatomicParticle: {voice:'sine', beat:.19, register:24, wet:.03, cutoff:5200, gain:1.07, title:'Discrete sparks'},
};
// Brightest to darkest within each family. The family itself (major or minor)
// follows polarity and danger, which the place's own voice also reports.
const MAJOR=[[0,2,4,6,7,9,11],[0,2,4,5,7,9,11],[0,2,4,5,7,9,10]];
const MINOR=[[0,2,3,5,7,9,10],[0,2,3,5,7,8,10],[0,1,3,5,7,8,10]];
const WEAR={worn:.3,damaged:.6,corrupted:1,fraying:.5,collapsing:1};
export function scoreDirection(node) {
  const s=node?.senses || {}, p=node?.properties || {}, level=node?.level || 'Room';
  const profile=SCORE_PROFILES[level] || SCORE_PROFILES.Room;
  const identity=hash(node?.key || node?.name || 'place'); // the served identity key (ADR-041)
  const memory=s.memory ? parseInt(s.memory.slice(0,4),16)||0 : identity;
  const tension=clamp(s.tension,0,1), energy=clamp(s.energy,0,1);
  const minor=s.polarity<0 || tension>.6;
  const bright=s.texture==='filament'||s.texture==='crystalline';
  const mode=minor ? MINOR[tension>.8?2:tension>.4?1:0] : MAJOR[tension>.4?2:bright&&tension<.2?0:1];
  const lighting=String(p.lighting || s.lighting || 'ambient');
  let tempo=1, color=1, density=.5;
  if(level==='Multiverse') tempo=1.35-clamp(p.hum_period_years,0,1000)/1200;
  if(level==='Universe') {tempo=.8+clamp(p.vacuum_hum_hz,0,100)/150;color=.6+clamp(p.dark_matter_ratio,0,1);}
  if(level==='Galaxy') {density=clamp(p.star_density ?? 250,1,999)/999;tempo=.8+clamp(p.drift_kmps,0,1000)/1300;}
  if(level==='Planetary System') {tempo=.85+clamp(p.planet_count ?? 5,1,12)/25;density=p.asteroid_belt?.8:.3;}
  if(level==='Planet') {tempo=1.4-clamp(p.day_length_hours ?? 24,2,240)/250;color=p.biome==='forest'?.75:1;}
  if(level==='Region') {tempo=p.terrain==='waterways'?.8:p.terrain==='terraced'?1:1.15;density=clamp(p.danger_level ?? 3,1,10)/10;}
  if(level==='Room') {color=lighting==='bright'?1.6:lighting==='dim'?.7:lighting==='dark'?.4:1;density=p.air==='cool and mineral'?.25:.5;}
  if(level==='Object') {color=p.surface==='mirror smooth'?1.7:p.surface==='engraved'?1.25:.8;density=p.fractured?.9:.45;}
  if(level==='Molecule') {tempo=p.reactive?1.25:.8;density=clamp(p.bond_count ?? 4,1,12)/12;}
  if(level==='Atom') {color=1.8-clamp(p.resonance_nm ?? 500,180,780)/780;density=p.ionized?.85:.3;}
  if(level==='SubatomicParticle') {tempo=.75+clamp(p.coherence ?? .5,0,1);density=p.spin==='superposed'?.8:.35;}
  // Light reaches every scale's timbre; a Room already reads its own lighting above.
  if(level!=='Room') color*=lighting==='bright'?1.2:lighting==='dim'?.8:lighting==='dark'?.6:1;
  const condition=String(p.condition || s.condition || '');
  const worn=clamp(Math.max(WEAR[condition]||0,WEAR[p.stability]||0,clamp(s.scar,0,8)/8)+(p.fractured?.25:0),0,1);
  return {...profile, level, root:[48,50,53,55][s.family ?? 0] || 48, third:minor?3:4, mode,
    tension,energy,echo:s.echo||0,woven:!!s.woven,worn,seed:identity,
    motif:memory%4,variant:identity%7,atmosphere:s.atmosphere || 'still',
    bright,material:p.material || s.texture || '',lighting,surface:p.surface || '',
    geometry:p.geometry || '',spin:p.spin,ceiling:clamp(p.ceiling_m ?? 12,2,40),
    terrain:p.terrain || '',shape:p.shape || '',weight:clamp(p.dark_matter_ratio,0,1),
    orbits:clamp(p.planet_count ?? 5,2,7),bonds:clamp(p.bond_count ?? 4,2,8),
    coherence:clamp(p.coherence ?? .5,0,1),reactive:!!p.reactive,ionized:!!p.ionized,
    // Recent acts push the pace a little; the scale's own property still sets it.
    beat:profile.beat/tempo/(1+energy*.12),cutoff:profile.cutoff*color,density,
    revision:s.revision || hash(JSON.stringify(p)).toString(),name:node?.name};
}
// Each instrument is recorded at several pitches, so no recording is played far
// from where it was performed. A note uses the nearest recording.
export const SCORE_SAMPLES = {cello:48,cello_f2:41,violin:60,violin_d5:74,harp:48,harp_f4:65,harp_high:72,harp_d6:86,
  flute:60,flute_c5:72,flute_a5:81,tremolo:60,tremolo_g4:67,horn:48,bassoon:48,bassoon_c2:36,bassoon_c4:60,
  marimba:60,marimba_g2:43,marimba_f5:77,glock:72,glock_g4:67,glock_c6:84,pizzicato:60,pizzicato_d3:50,pizzicato_d5:74};
const ZONES = {cello:['cello','cello_f2'],violin:['violin','violin_d5'],harp:['harp','harp_f4','harp_high','harp_d6'],
  flute:['flute','flute_c5','flute_a5'],tremolo:['tremolo','tremolo_g4'],horn:['horn'],bassoon:['bassoon','bassoon_c2','bassoon_c4'],
  marimba:['marimba','marimba_g2','marimba_f5'],glock:['glock','glock_g4','glock_c6'],pizzicato:['pizzicato','pizzicato_d3','pizzicato_d5']};
// The compass each voice is written in. Notes outside it are moved by octaves,
// so no voice is pushed into a register where it turns thin or piercing.
export const SCORE_RANGES = {cello:[36,62],horn:[41,60],bassoon:[34,65],tremolo:[55,79],violin:[55,86],flute:[60,88],harp:[43,91],
  marimba:[41,86],glock:[65,91],pizzicato:[48,84],sine:[45,84]};
const FORM_VOICES = {Multiverse:['cello','horn'],Universe:['bassoon','horn','cello'],Galaxy:['tremolo','horn','violin','glock'],
  'Planetary System':['marimba','harp','pizzicato','glock','cello'],Planet:['horn','flute','cello'],
  Region:['flute','marimba','pizzicato','harp','horn'],Room:['harp','cello'],Object:['pizzicato','glock','marimba'],
  Molecule:['glock','marimba','pizzicato','violin'],Atom:['glock','harp'],SubatomicParticle:['marimba','glock']};
const PROGRESSIONS=[[0,3,4,0],[0,5,3,4],[0,2,3,0],[0,4,5,3],[0,3,0,4],[0,5,3,0]];
const PARTIALS=[0,12,19,24,28,31,34,36,38];
const ORBITS=[[3,'marimba',0,0],[4,'harp',4,1],[5,'marimba',2,0],[7,'pizzicato',7,0],[8,'harp',9,1],[11,'glock',4,1],[13,'marimba',0,-1]];
const AIR={rain:3300,electric:1700,dust:900,heat:380};
const fit = (instrument,midi) => {
  const [low,high]=SCORE_RANGES[instrument] || [0,127];
  while(midi<low) midi+=12;
  while(midi>high) midi-=12;
  return midi;
};
const pitch = (d,degree,octave=0) => d.root+12*(Math.floor(degree/7)+octave)+d.mode[((degree%7)+7)%7];
const euclid = (hits,length,turn=0) => Array.from({length},(_,i)=>((i+turn)*hits)%length<hits);
// The motif is the place's own: it comes from identity alone, so it survives
// every change of state and can be recognised on return.
function motifOf(d) {
  const count=5+mix(d.seed,1)%2, walk=[-2,-1,-1,1,1,2,2,-3,3,4];
  let degree=[0,2,4][mix(d.seed,2)%3];
  const degrees=[degree];
  for(let i=1;i<count;i++) {degree=clamp(degree+walk[mix(d.seed,3,i)%walk.length],-3,8);degrees.push(degree);}
  const slots=euclid(count,12,mix(d.seed,4)%12).flatMap((on,i)=>on?[i]:[]);
  return degrees.map((deg,i)=>({deg,at:slots[i]-slots[0]}));
}
// Four phrases make a sentence: statement, answer, development, return. What
// has been done to a place (its memory) chooses how it answers itself.
function lineOf(d,phrase) {
  const role=phrase%4, section=Math.floor(phrase/4), base=motifOf(d), turn=(d.motif+section)%4;
  let notes=base.map(n=>({...n}));
  if(role===1) {
    if(turn===0) notes.forEach(n=>{n.deg+=1;});
    if(turn===1) notes.forEach(n=>{n.deg=2*base[0].deg-n.deg;});
    if(turn===2) notes.forEach((n,i)=>{n.deg=base[base.length-1-i].deg;});
    if(turn===3) notes.forEach(n=>{n.at+=2;});
  }
  if(role===2) {
    const development=mix(d.seed,phrase,5)%3, half=Math.ceil(base.length/2);
    if(development===0) notes=[...base.slice(0,half),...base.slice(0,half).map(n=>({deg:n.deg+2,at:n.at+6}))];
    if(development===1) notes=base.filter((_,i)=>i%2===0);
    if(development===2) notes.forEach(n=>{n.deg=2*base[0].deg-n.deg+1;});
  }
  // A calm place closes its sentence and leaves room; a tense one does not rest.
  if(role===3 && d.tension<.6) {notes=notes.filter(n=>n.at<=8);notes[notes.length-1].deg=0;}
  if(d.shape==='spiral') notes.forEach(n=>{n.deg+=role;});
  // Only the opening statement is plain. Later phrases lose or gain a note.
  if(phrase>0) notes=notes.flatMap((n,i)=>{
    const chance=unit(d.seed,phrase,6,i);
    if(i && chance<.08+d.worn*.12) return [];
    if(chance>.9-d.energy*.25) return [n,{deg:n.deg+(chance>.95?1:-1),at:n.at+1}];
    return [n];
  });
  notes=notes.filter((n,i)=>n.at<16 && notes.findIndex(other=>other.at===n.at)===i).sort((a,b)=>a.at-b.at);
  notes.forEach((n,i)=>{n.len=(notes[i+1]?.at ?? n.at+4)-n.at;});
  return notes;
}
const FORMS = {
  // Slow overlapping swells: each tide begins before the last has gone.
  Multiverse({d,phrase,role,line,put,at}) {
    const tide=[0,4,2,4], swell=[.8,1,1.15,.9][role];
    for(const beat of [0,4,8,12]) {
      const turn=beat/4, degree=tide[(turn+phrase)%4];
      put(beat,'cello',at(degree,-1),9,.3*swell,{attack:2,pan:-.45,bed:true});
      if(turn%2===0) put(beat,'cello',at(degree+4,-1),8,.15*swell,{attack:2.4,pan:.3,delay:.6,bed:true});
      put(beat,'sine',at(degree+4,0),8,.03,{attack:2,pan:.45,delay:.3,bed:true});
    }
    for(const n of line.slice(0,3)) put(n.at,'horn',at(n.deg,0),6,.09,{attack:1.6,lead:n.deg});
    // A membrane slipping out of phase beats against itself.
    if(d.worn>.4) put(6,'cello',at(0,-1)+1,7,.07*d.worn,{attack:2.2,pan:.1,bed:true});
  },
  // Three voices, one chord to a breath; the horn enters between breaths so the chord never empties.
  Universe({d,phrase,line,put,at}) {
    const upper=degree=>at(degree,at(degree,0)<55?1:0); // the singing register of the bassoon
    for(const beat of [0,4,8,12]) {
      const turn=beat/4, top=turn?line[turn%line.length].deg:[0,2,4][mix(d.seed,phrase,7)%3];
      const bass=top-[0,2,4][turn?mix(d.seed,phrase,8,turn)%3:top/2];
      put(beat,'bassoon',at(bass,-1),7,.22,{attack:.8,bed:true});
      put(beat+2,'horn',at(bass+2,0),6,.13,{attack:1.4,pan:-.4,bed:true});
      put(beat,'bassoon',upper(top),6,.15,{attack:.7,pan:.4,lead:top});
      if(d.weight>.5) put(beat,'cello',at(bass,-1),6,.1,{attack:1.4,pan:.2,bed:true});
      if(d.energy>.3) put(beat+2,'bassoon',upper(top+1),2,.08,{attack:.5,pan:.4});
    }
  },
  // A march under shimmering strings; denser star fields throw more glints.
  Galaxy({d,phrase,role,line,put,at}) {
    for(const beat of [0,4,8,12]) {
      put(beat,'tremolo',at(beat%8?2:0,1),3.4,.14,{attack:.45,pan:.2,bed:true});
      put(beat,'tremolo',at(4,1),3.4,.09,{attack:.6,pan:-.2,bed:true});
      put(beat,'horn',at(beat===12&&role===3?2:beat%8?4:0,0),2.4,.18,{pan:-.5,attack:.3,bed:true});
    }
    for(const n of line) put(n.at,'violin',at(n.deg,1),Math.max(1,n.len*d.beat*1.1),.13,{attack:.09,pan:.45,lead:n.deg});
    for(let beat=0;beat<16;beat++) if(unit(d.seed,phrase,9,beat)<d.density*.35)
      put(beat,'glock',at([0,2,4,7,9][mix(d.seed,phrase,10,beat)%5],2),1.2,.05,{attack:.002,pan:unit(d.seed,phrase,11,beat)*1.6-.8,wet:.8,steady:true});
  },
  // Each planet is a voice with its own period. The pattern they make together
  // only repeats when every orbit realigns.
  'Planetary System'({d,step,put,at}) {
    for(let beat=0;beat<16;beat++) {
      const time=step+beat;
      for(let i=0;i<d.orbits;i++) {
        const [period,voice,degree,octave]=ORBITS[i], phase=mix(d.seed,12,i)%period;
        if((time+phase)%period) continue;
        const year=Math.floor((time+phase)/period);
        put(beat,voice,at(degree+[0,2,0,-1][(year+i)%4],octave),1.4,.3/(1+i*.3),
          {attack:.005,pan:d.orbits>1?i/(d.orbits-1)*1.4-.7:0,steady:true,lead:i?undefined:degree});
      }
      if(d.density>.6 && unit(d.seed,time,13)<.3)
        put(beat,'pizzicato',at([0,4,7,9][mix(d.seed,time,14)%4],1),.3,.08,{attack:.002,pan:unit(d.seed,time,15)*1.6-.8,steady:true});
    }
    for(const beat of [0,8]) put(beat,'cello',at(0,-1),5,.1,{attack:1.2,bed:true});
  },
  // A long horn line over open fifths, answered from far off.
  Planet({d,line,put,at}) {
    for(const beat of [0,8]) {
      put(beat,'cello',at(0,-1),9.5,.13,{attack:1.5,pan:-.2,bed:true});
      put(beat,'cello',at(4,-1),9.5,.09,{attack:1.8,pan:.3,delay:.4,bed:true});
    }
    for(const n of line.slice(0,4)) put(n.at,'horn',at(n.deg,0),Math.max(2.4,n.len*d.beat*1.2),.26,{attack:.4,pan:-.25,lead:n.deg});
    for(const [i,n] of line.slice(0,2).entries()) put(10+i*2+d.variant%2,'flute',at(n.deg,1),2.2,.15,{attack:.18,pan:.5});
  },
  // The flute calls in the first half of the phrase; the marimba answers in the second.
  Region({d,phrase,line,put,at}) {
    const call=line.filter(n=>n.at<8), reply=(phrase+d.motif)%3;
    for(const n of call) put(n.at,'flute',at(n.deg,1),Math.max(.7,n.len*d.beat*.9),.24,{attack:.08,pan:.3,lead:n.deg});
    for(const [i,n] of call.entries()) {
      const degree=reply===0?n.deg:reply===1?n.deg-2:call[call.length-1-i].deg;
      put(8+n.at,'marimba',at(degree,0),1,.25,{attack:.005,pan:-.5});
    }
    for(const beat of [0,8]) put(beat,'horn',at(0,-1),5,.07,{attack:1,pan:-.1,bed:true});
    if(d.density>.4) for(const beat of d.density>.7?[0,6,8,14]:[0,8]) put(beat,'pizzicato',at(beat%8?4:0,0),.5,.17,{attack:.003});
    if(d.terrain==='waterways') for(let beat=1;beat<16;beat+=2) put(beat,'harp',at([0,2,4,7][(beat>>1)%4],1),1.6,.08,{attack:.005,pan:.6,wet:.6});
    if(d.terrain==='terraced') for(const beat of [2,6,10,14]) put(beat,'marimba',at(4,0),.6,.11,{attack:.005,pan:.1});
  },
  // Plucked figures and what the walls give back: a higher ceiling returns them later.
  Room({d,line,put,at}) {
    const dark=d.lighting==='dark';
    for(const n of line) {
      put(n.at,'harp',at(n.deg,dark?-1:0),3.6,.36,{attack:.008,pan:-.3,lead:n.deg});
      put(n.at,'harp',at(n.deg,1),2.4,.13,{attack:.008,pan:.6,wet:.85,delay:.14+d.ceiling/95});
      if(d.lighting==='bright') put(n.at,'harp',at(n.deg,2),1.5,.06,{attack:.005,pan:.2,delay:.05});
    }
    for(const beat of [2,6,10,14]) if(!line.some(n=>n.at===beat)) put(beat,'harp',at([0,4,2,4][beat>>2],0),3,.14,{attack:.01,pan:.1});
    put(0,'cello',at(0,-1),9,dark?.13:.09,{attack:1.8,pan:-.2,wet:.9,bed:true});
    put(8,'cello',at(4,-1),9,dark?.11:.08,{attack:1.8,pan:.2,wet:.9,bed:true});
  },
  // Short dry gestures in the object's own material, with silence between them.
  Object({d,phrase,line,put,at}) {
    const voice=/metal|crystal|glass|filament|light/.test(d.material)?'glock':/wood|bone|chitin/.test(d.material)?'marimba':'pizzicato';
    // Struck metal and glass stay in the warm lower octave of the glockenspiel.
    const close=(degree,octave)=>{const midi=fit(voice,at(degree,octave));return voice==='glock'&&midi>79?midi-12:midi;};
    const starts=[0,5+mix(d.seed,phrase,16)%2,10+mix(d.seed,phrase,30)%2]; if(d.density>.6) starts.push(14);
    put(0,voice,at(0,-1),2.2,.3,{attack:.004,pan:0,wet:.2});
    for(const [gesture,start] of starts.entries()) {
      const steps=[[0,1,3],[0,1,2,4],[0,2,3]][mix(d.seed,phrase,17,gesture)%3];
      for(const [i,offset] of steps.entries()) {
        const n=line[(gesture*2+phrase+i)%line.length], pan=(gesture-1)*.35;
        put(start+offset,voice,close(n.deg,0),.9,.46*(1-i*.12),{attack:.002,pan,lead:n.deg});
        if(d.surface==='mirror smooth') put(start+offset,voice,close(n.deg,1),.5,.1,{attack:.002,pan:-pan});
        if(d.surface==='engraved' && i===steps.length-1) put(start+offset+1,voice,close(n.deg,0),.5,.24,{attack:.002,pan});
      }
      if(d.density>.7) put(start+2,voice,close(line[0].deg,0)+1,.15,.16,{attack:.001,pan:-.4,delay:.09});
    }
  },
  // A ring of bonds passed note by note between two players. One bond changes each time round.
  Molecule({d,step,line,put,at}) {
    const period=d.geometry.includes('branch')?3:d.geometry.includes('sheet')?4:5;
    for(let beat=0;beat<16;beat++) {
      const time=step+beat;
      if(time%period===period-1) continue;
      const index=time-Math.floor(time/period), place=index%d.bonds, round=Math.floor(index/d.bonds);
      // A small ring holds its shape for several turns; a long one changes every time round.
      const n=line[place%line.length], changed=round%Math.ceil(8/d.bonds)===0 && mix(d.seed,round,18)%d.bonds===place;
      const degree=n.deg+(place>=line.length?2:0)+(changed?[1,-1,2][mix(d.seed,round,19)%3]:0);
      const voice=index%2?'glock':'marimba';
      put(beat,voice,at(degree,voice==='glock'?1:0),.45,voice==='glock'?.18:.27,{attack:.002,pan:index%2?.7:-.7,lead:place?undefined:degree});
      if(d.reactive && time%period===0) put(beat,'pizzicato',at(4,0),.2,.13,{attack:.001,pan:0,delay:.11});
    }
    put(0,'marimba',at(0,-1),1.2,.2,{attack:.004,pan:0,steady:true});
    put(0,'violin',at(0,0),16*d.beat+1,.04,{attack:1,pan:-.3,wet:.6,bed:true});
    put(0,'violin',at(4,0),16*d.beat+1,.03,{attack:1.2,pan:.3,wet:.6,bed:true});
  },
  // Bells struck on the overtones of one low hum. A shorter resonance reaches higher overtones.
  Atom({d,phrase,section,chord,put}) {
    const hum=fit('sine',pitch(d,chord,-1)), reach=3+Math.round(clamp((d.cutoff/6500-.8)*5,0,4));
    const struck=euclid(d.ionized?7:5,16,(d.variant+section)%16);
    for(let beat=0;beat<16;beat++) if(struck[beat]) {
      const partial=2+mix(d.seed,phrase,20,beat)%reach, pan=unit(d.seed,phrase,21,beat)*1.2-.6;
      put(beat,'glock',hum+PARTIALS[partial],2.5,.32,{attack:.002,pan,lead:0});
      if(d.ionized) put(beat,'glock',hum+PARTIALS[Math.min(8,partial+1)],1.6,.12,{attack:.002,pan:-pan,delay:.09});
    }
    put(0,'harp',hum+12,3,.2,{attack:.008,pan:-.2,steady:true});
    for(const beat of [0,8]) {
      put(beat,'sine',hum+12,8*d.beat+1.5,.06,{attack:1.2,bed:true});
      put(beat,'sine',hum+19,8*d.beat+1.5,.022,{attack:1.6,pan:.3,bed:true});
    }
  },
  // Brief points of tone. A coherent particle keeps a pattern; an incoherent one scatters.
  SubatomicParticle({d,phrase,line,put,at}) {
    const pattern=euclid(5,16,(d.variant+(d.coherence<.5?mix(d.seed,phrase,22):0))%16);
    let count=0;
    for(let beat=0;beat<16;beat++) {
      const coherent=unit(d.seed,phrase,23,beat)<d.coherence;
      if(!(coherent?pattern[beat]:unit(d.seed,phrase,24,beat)<.22)) continue;
      const n=line[count++%line.length], spark=67+(((at(n.deg,0)-67)%19)+19)%19, pan=beat%2?-.8:.8;
      const blip=(midi,side,delay=0)=>put(beat,'sine',midi,.08,.15,{attack:.003,pan:side,wet:.05,delay,lead:delay?undefined:n.deg});
      blip(spark,pan);
      if(d.spin==='up') blip(spark+2,pan,.06);
      if(d.spin==='down') blip(spark-2,pan,.06);
      if(d.spin==='superposed') {blip(spark+4,-pan);blip(spark-3,-pan,.05);}
    }
    for(const [beat,on] of euclid(3,16,d.variant).entries()) if(on) put(beat,'marimba',at(0,0),.25,.2,{attack:.002,pan:0,steady:true});
    if(d.density>.6) for(const beat of [0,4,8,12]) put(beat,'glock',at(4,0),.1,.06,{attack:.001,delay:.045});
    put(0,'sine',at(0,-1),16*d.beat+.4,.022,{attack:.8,bed:true});
  },
};
const composed=new WeakMap();
function compose(d,phrase) {
  const cached=composed.get(d);
  if(cached?.phrase===phrase) return cached.steps;
  const steps=Array.from({length:16},()=>[]), role=phrase%4, section=Math.floor(phrase/4);
  const progression=PROGRESSIONS[(section?mix(d.seed,section,25):d.variant)%PROGRESSIONS.length], chord=progression[role];
  const at=(degree,octave=0)=>pitch(d,chord+degree,octave);
  const put=(beat,instrument,midi,length,level,options={})=>{
    if(beat<0 || beat>15) return;
    steps[beat].push({instrument,midi:fit(instrument,midi),time:options.delay||0,length,level,pan:0,wet:d.wet,cutoff:d.cutoff,...options});
  };
  (FORMS[d.level] || FORMS.SubatomicParticle)({d,phrase,role,section,chord,step:phrase*16,line:lineOf(d,phrase),put,at});
  const echoes=Math.min(3,Math.floor(Math.max(0,d.echo)/2)), gap=clamp(d.beat*1.5,.22,.9);
  for(const [beat,events] of steps.entries()) {
    const written=events.splice(0);
    for(const [index,e] of written.entries()) {
      // Space at the end of a calm sentence is composed, never an accidental gap.
      if(role===3 && beat>10 && d.tension<.6 && !e.bed && !e.steady) continue;
      // Damage: a worn place drops notes and no longer holds its tuning.
      if(d.worn && !e.bed && unit(d.seed,phrase,26,beat,index)<d.worn*.18) continue;
      if(d.worn) e.detune=(unit(d.seed,phrase,27,beat,index)-.5)*80*d.worn;
      if(d.lighting==='flickering') e.cutoff*=.7+.6*unit(d.seed,phrase,28,beat,index);
      // History alters articulation and dynamics within the scale's own language.
      e.level*=d.gain*clamp(1+d.energy*.35+d.echo*.018,.65,1.6);
      // No player strikes a note the same way twice: each one differs slightly in
      // weight, brightness and tuning, so a repeated recording never sounds stamped.
      if(!e.bed) {
        e.level*=.88+.24*unit(d.seed,phrase,31,beat,index);
        e.cutoff*=.92+.16*unit(d.seed,phrase,32,beat,index);
        e.drift=(unit(d.seed,phrase,33,beat,index)-.5)*8;
      }
      if(d.woven) e.wet=Math.min(.95,e.wet+.12);
      events.push(e);
      // Danger clouds the ground: the sustained layer gains a close neighbour note.
      if(e.bed && e.instrument!=='air' && d.tension>.5 && !written.slice(0,index).some(other=>other.bed))
        events.push({...e,midi:fit(e.instrument,e.midi+d.mode[1]),level:e.level*.4*d.tension,pan:-e.pan,time:e.time+.3});
      if(e.lead===undefined) continue;
      const interval=degrees=>pitch(d,chord+e.lead+degrees)-pitch(d,chord+e.lead);
      // Danger leans on a note from below before it sounds.
      if(unit(d.seed,phrase,29,beat,index)<d.tension*.3) {
        events.push({...e,midi:fit(e.instrument,e.midi-1),length:Math.min(e.length,.18),level:e.level*.6,lead:undefined,extra:true});
        e.time+=Math.min(.09,d.beat*.4);
      }
      // A woven place sings in two parts; a charged one doubles its line above.
      if(d.woven) events.push({...e,midi:fit(e.instrument,e.midi+interval(2)),level:e.level*.5,pan:-e.pan,lead:undefined,extra:true});
      if(d.energy>.5) events.push({...e,midi:fit(e.instrument,e.midi+12),level:e.level*.3,lead:undefined,extra:true});
      // What has been done here comes back: each echo is quieter and further away.
      for(let i=1;i<=echoes;i++) events.push({...e,time:e.time+i*gap,level:e.level*.5**i,wet:Math.min(.95,e.wet+.2),pan:-e.pan,lead:undefined,extra:true});
    }
    if(d.atmosphere!=='still' && beat%4===0)
      events.push({instrument:'air',midi:0,time:0,length:Math.min(d.beat*4,3),level:.03,pan:0,wet:.2,cutoff:AIR[d.atmosphere] || 380,bed:true});
  }
  composed.set(d,{phrase,steps});
  return steps;
}
// This pure score is also used by render/listening evaluations. Timing, ranges,
// articulations, silence and spatial placement are testable before audio begins.
export function scoreEvents(d,step) {
  return compose(d,Math.floor(step/16))[step%16].map(e=>({...e}));
}
const SLOW=new Set(['cello','bassoon','horn','tremolo']);
// A change at the place you are in is heard at once, in that scale's own voice:
// rising when the place gains energy or echo, falling when it loses them, and a
// level two-note figure for any other change (light, weave, danger alone).
export function cueEvents(previous,next) {
  if(!previous || previous.name!==next.name || previous.seed!==next.seed || previous.revision===next.revision) return [];
  const gained=next.energy>previous.energy || next.echo>previous.echo;
  const lost=next.energy<previous.energy || next.echo<previous.echo;
  const voice=next.voice, slow=SLOW.has(voice), [low,high]=SCORE_RANGES[voice];
  // The figure is moved by octaves as a whole, so its direction always survives.
  // Where an octave-wide figure cannot sit inside the voice, a narrower one is used.
  const place=degrees=>{
    let pitches=degrees.map(degree=>pitch(next,degree,Math.round(next.register/12)));
    while(Math.max(...pitches)>high) pitches=pitches.map(midi=>midi-12);
    while(Math.min(...pitches)<low) pitches=pitches.map(midi=>midi+12);
    return Math.max(...pitches)>high?null:pitches;
  };
  const rise=place([0,2,4,7]) || place([0,1,2,4]);
  const pitches=gained?rise:lost?[...rise].reverse():place([0,4]);
  return pitches.map((midi,i)=>({instrument:voice,midi,
    time:.03+i*(slow?.5:.14),length:slow?3:1.6,level:.16*next.gain*(1-i*.1),pan:(i-1.5)*.3,
    wet:Math.min(.9,next.wet+.2),cutoff:next.cutoff,attack:slow?.3:.005}));
}
// A phone has a budget of simultaneous voices. Past the first limit the score
// drops doublings and echoes; past the second it keeps only the sustained layer.
const VOICE_LIMITS={extra:14,all:24};
export class NodeAmbience {
  constructor() { this.enabled = false; this.buffers = {}; this.volume = .55; this.sources = new Set(); this.voices = new Set(); this.decoding = new Set(); this.encoded = {}; this.sounding = []; }
  enable(seed, node) {
    if (this.enabled) { this.setNode(seed, node); return true; }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    this.ctx ||= new AC();
    this.ctx.resume().catch(() => {});
    if (!this.master) {
      const ctx = this.ctx;
      this.master = ctx.createGain(); this.master.gain.value = this.volume;
      // A gentle shelf keeps the top of the mix soft at any volume.
      const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 4200; shelf.gain.value = -3;
      const limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -14; limit.knee.value = 10; limit.ratio.value = 8;
      this.master.connect(shelf); shelf.connect(limit); limit.connect(ctx.destination);
      this.room = ctx.createConvolver();
      const impulse = ctx.createBuffer(2, ctx.sampleRate * 2.8, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const data = impulse.getChannelData(c);
        let state=27183+c*901, smooth=0;
        for(let i=0;i<data.length;i++) {
          state=(Math.imul(1664525,state)+1013904223)>>>0;
          smooth=.7*smooth+.3*(state/2147483648-1);
          data[i]=smooth*Math.pow(1-i/data.length,3)*.14;
        }
        // Early reflections establish space before a diffuse, non-tonal tail.
        for(const [j,delay] of [.031,.047,.073,.109,.163].entries())
          data[Math.floor((delay+c*.003)*ctx.sampleRate)]+=.35/(j+1);
      }
      this.room.buffer = impulse;
      const wet = ctx.createGain(); wet.gain.value = .32;
      this.room.connect(wet); wet.connect(this.master);
    }
    this.enabled = true;
    this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, .2);
    this.pending = this.direction = scoreDirection(node); this.phase = 0;
    this.step = 0; this.next = this.ctx.currentTime + .1;
    // The scale being heard loads first; the bytes of the rest follow so travel is not silent.
    this.loading = this.load(this.direction.level);
    this.loading.then(() => this.warm());
    this.timer = setInterval(() => this.schedule(), 80);
    return true;
  }
  // Decoded audio is large (about 2.5 MB of memory per recording), so only the
  // scale being heard stays decoded. Every recording's compressed bytes (2.9 MB in
  // all) are held instead, so arriving at another scale decodes without a download.
  async load(level) {
    // What should be decoded is always judged against the scale being heard now, so a
    // slow load for a scale the listener has already left stores nothing and evicts nothing.
    const files = name => new Set((FORM_VOICES[name] || []).flatMap(voice => ZONES[voice] || []));
    const current = () => files(this.pending?.level ?? level);
    await Promise.all([...files(level)].map(async name => {
      if(this.buffers[name] || this.decoding.has(name)) return;
      this.decoding.add(name);
      try {
        const bytes = await this.bytes(name);
        const buffer = await this.ctx.decodeAudioData(bytes.slice(0));
        let peak=0;for(let c=0;c<buffer.numberOfChannels;c++) for(const x of buffer.getChannelData(c)) peak=Math.max(peak,Math.abs(x));
        const scale=peak>.001?.8/peak:1;
        for(let c=0;c<buffer.numberOfChannels;c++) { const data=buffer.getChannelData(c); for(let i=0;i<data.length;i++) data[i]*=scale; }
        if (current().has(name)) this.buffers[name] = buffer;
      } catch (_) { /* The score remains silent until actual instruments are available. */ }
      this.decoding.delete(name);
    }));
    // Release what the scale now being heard does not play. Notes still sounding keep their own reference.
    const wanted = current();
    for (const name of Object.keys(this.buffers)) if (!wanted.has(name)) delete this.buffers[name];
  }
  bytes(name) {
    return this.encoded[name] ||= fetch(`/media/score/${name}.mp3`).then(response => {
      if (!response.ok) throw new Error('sample unavailable');
      return response.arrayBuffer();
    }).catch(error => { delete this.encoded[name]; throw error; });
  }
  // Fetch, without decoding, what the other scales will need.
  warm() {
    return Promise.all(Object.keys(SCORE_SAMPLES).map(name => this.bytes(name).catch(() => {})));
  }
  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (this.master && this.enabled) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, .2);
  }
  setNode(seed, node) {
    const next = scoreDirection(node);
    if (this.pending?.revision === next.revision && this.pending?.name === next.name) return;
    const previous = this.pending;
    this.pending = next;
    if (this.enabled && previous && previous.level !== next.level) {
      // Hear the new scale on arrival, not after an old seven-second phrase.
      // Release old instruments gracefully; preserve the continuous transport.
      const t=this.ctx.currentTime;
      for(const voice of this.voices) {
        const g=voice.gain.gain;
        // Firefox has no cancelAndHoldAtTime; hold the current value explicitly there.
        if (typeof g.cancelAndHoldAtTime==='function') g.cancelAndHoldAtTime(t); else {g.cancelScheduledValues(t);g.setValueAtTime(g.value,t);}
        g.setTargetAtTime(0,t,.35);
      }
      this.direction=next; this.phase=this.step; this.next=t+.08;
      if (this.ctx.decodeAudioData) this.load(next.level);
    }
    // The change is heard immediately; harmony and the longer phrase stay intact.
    if (this.enabled) for(const event of cueEvents(previous,next))
      this.note(event.instrument,event.midi,this.ctx.currentTime+event.time,event.length,event.level,event);
  }
  schedule() {
    if (!this.enabled || this.ctx.state !== 'running') return;
    // Returning from a suspended/background tab must not emit a backlog of notes.
    if (this.next < this.ctx.currentTime - .2) this.next = this.ctx.currentTime + .05;
    while (this.next < this.ctx.currentTime + .25) {
      if (this.step % 8 === 0) this.direction = this.pending;
      const d=this.direction, t=this.next;
      for(const event of scoreEvents(d,this.step-(this.phase || 0))) {
        this.note(event.instrument,event.midi,t+event.time,event.length,event.level,event);
      }
      this.step++; this.next+=d.beat;
    }
  }
  sample(instrument, midi) {
    let best;
    for(const name of ZONES[instrument] || [])
      if(this.buffers[name] && (!best || Math.abs(SCORE_SAMPLES[name]-midi)<Math.abs(SCORE_SAMPLES[best]-midi))) best=name;
    return best;
  }
  note(instrument, midi, time, length, level, options={}) {
    if (!this.enabled) return;
    const ctx=this.ctx, synthetic=instrument==='sine', air=instrument==='air';
    const recording=synthetic||air?null:this.sample(instrument,midi);
    if (!synthetic && !air && !recording) return;
    const tuning=2**(((options.detune || 0)+(options.drift || 0))/1200);
    const rate=recording?2**((midi-SCORE_SAMPLES[recording])/12)*tuning:1;
    const duration=recording?Math.min(length,this.buffers[recording].duration/rate):length;
    // Counted from the written score, not from playback callbacks, so the same
    // notes are kept on every device and in an offline render.
    // Echoes are written ahead of notes that start before them, so an interval is
    // forgotten only once the transport has passed it, and the count is of the
    // notes that overlap this one's start.
    const now=ctx.currentTime ?? 0;
    this.sounding=this.sounding.filter(([,end])=>end>now);
    const overlapping=this.sounding.filter(([start,end])=>start<=time && end>time).length;
    if (!options.bed && overlapping>=(options.extra?VOICE_LIMITS.extra:VOICE_LIMITS.all)) return;
    this.sounding.push([time,time+duration]);
    const source=synthetic?ctx.createOscillator():ctx.createBufferSource();
    if(synthetic) {source.type='sine';source.frequency.value=440*2**((midi-69)/12)*tuning;}
    else if(air) {source.buffer=this.breath();source.loop=true;}
    else {source.buffer=this.buffers[recording];source.playbackRate.value=rate;}
    const envelope=ctx.createGain(),filter=ctx.createBiquadFilter(),pan=ctx.createStereoPanner(),send=ctx.createGain();
    filter.type=air?'bandpass':'lowpass';filter.frequency.value=Math.min(ctx.sampleRate*.45,options.cutoff || 9000);filter.Q.value=air?.5:.45;
    pan.pan.value=options.pan || 0;send.gain.value=options.wet ?? .3;
    const attack=air?duration*.4:Math.min(options.attack ?? .02,duration*.3);
    envelope.gain.setValueAtTime(0,time);envelope.gain.linearRampToValueAtTime(level,time+attack);
    envelope.gain.setTargetAtTime(.0001,time+duration*.55,duration*.13);
    envelope.gain.linearRampToValueAtTime(0,time+duration);
    source.connect(filter);filter.connect(envelope);envelope.connect(pan);pan.connect(this.master);pan.connect(send);send.connect(this.room);
    const voice={source,gain:envelope};this.voices.add(voice);this.sources.add(source);
    source.onended=()=>{this.voices.delete(voice);this.sources.delete(source);for(const node of [source,filter,envelope,pan,send])node.disconnect();};
    source.start(time);source.stop(time+duration);
  }
  breath() {
    if(!this.noise) {
      const ctx=this.ctx;
      this.noise=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
      const data=this.noise.getChannelData(0);let state=1937;
      for(let i=0;i<data.length;i++){state=(Math.imul(1664525,state)+1013904223)>>>0;data[i]=state/2147483648-1;}
    }
    return this.noise;
  }

  disable() {
    this.enabled = false; clearInterval(this.timer);
    if (!this.ctx) return;
    for (const source of this.sources) { try { source.stop(); } catch (_) { /* already ended */ } }
    this.master?.gain.setTargetAtTime(0, this.ctx.currentTime, .05);
  }
  destroy() { this.disable(); this.ctx?.close(); }
}
