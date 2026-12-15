// Developer listening artifact; no game writes. Start a local preview first.
// node scripts/render_score_audition.mjs http://127.0.0.1:8201 /tmp/enfolded-audition
// Every scale is rendered in four states of one place: calm, in danger, damaged,
// and calm with an act landing halfway through, so the reaction can be heard.
// Two more calm places at each scale show how far apart two identities sound.
import {chromium} from '../frontend/node_modules/playwright-core/index.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const base=process.argv[2] || 'http://127.0.0.1:8201';
const out=path.resolve(process.argv[3] || '/tmp/enfolded-audition');
const seconds=Number(process.argv[4]) || 40;
const STATES=[
  ['calm','Calm',{senses:{tension:.15,energy:.08,polarity:1,atmosphere:'still'},properties:{danger_level:2}}],
  ['danger','In danger',{senses:{tension:.85,energy:.3,polarity:-1,atmosphere:'electric'},properties:{danger_level:9}}],
  ['damaged','Damaged',{senses:{tension:.4,energy:.08,polarity:1,scar:5,atmosphere:'dust'},properties:{danger_level:4,condition:'damaged',stability:'fraying',fractured:true}}],
  ['act','An act lands halfway',{senses:{tension:.15,energy:.75,polarity:1,echo:6,woven:true,memory:'a3f1',atmosphere:'still'},properties:{danger_level:2}}],
];
const CALM=STATES[0][2];
STATES.push(['second','A second place, calm',{...CALM,name:'Second audition place'}],['third','A third place, calm',{...CALM,name:'Third audition place'}]);
await mkdir(out,{recursive:true});
// ENFOLDED_CHROMIUM names a browser binary when Playwright's own download is absent.
const browser=await chromium.launch({headless:true,executablePath:process.env.ENFOLDED_CHROMIUM || undefined});
const metrics=[];
try {
  const page=await browser.newPage();await page.goto(base+'/guide');
  const levels=await page.evaluate(async()=>{
    // The guide has no game scripts; load the score's shared identity helper
    // explicitly so an audition does not need to join or mutate the world.
    await import('/clientlogic.js');
    return Object.keys((await import('/score.js')).SCORE_PROFILES);
  });
  for(const level of levels) for(const [state,label,change] of STATES) {
    const result=await page.evaluate(async({level,state,change,calm,seconds})=>{
      const {NodeAmbience,scoreDirection}=await import('/score.js');
      const rate=44100,offline=new OfflineAudioContext(2,rate*seconds,rate);let time=0;
      const context=new Proxy(offline,{get(target,key){
        if(key==='currentTime')return time;if(key==='state')return 'running';if(key==='resume')return ()=>Promise.resolve();
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
      const properties={material:'woven light',geometry:'helical',bond_count:3,reactive:true,
        lighting:'ambient',ceiling_m:38.4,terrain:'overgrown',condition:'pristine',
        star_density:280,drift_kmps:320,planet_count:5,asteroid_belt:true,day_length_hours:24,
        ionized:false,resonance_nm:500,spin:'superposed',coherence:.6};
      const place=(variant,revision)=>({name:variant.name || 'Audition place',level,properties:{...properties,...variant.properties},
        senses:{family:1,...variant.senses,revision}});
      const landing=state==='act', node=place(landing?calm:change,'before');
      const score=new NodeAmbience();score.ctx=context;score.buffers=globalThis.auditionBuffers || {};
      score.enable(382,node);clearInterval(score.timer);await score.loading;globalThis.auditionBuffers=score.buffers;
      let landed=!landing;
      for(time=0;time<seconds-2;time+=.05) {
        if(!landed && time>=seconds/2) {score.setNode(382,place(change,'after'));landed=true;}
        score.schedule();
      }
      const rendered=await offline.startRendering(),left=rendered.getChannelData(0),right=rendered.getChannelData(1);
      const wav=new ArrayBuffer(44+left.length*4),view=new DataView(wav);
      const word=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
      word(0,'RIFF');view.setUint32(4,wav.byteLength-8,true);word(8,'WAVE');word(12,'fmt ');view.setUint32(16,16,true);
      view.setUint16(20,1,true);view.setUint16(22,2,true);view.setUint32(24,rate,true);view.setUint32(28,rate*4,true);
      view.setUint16(32,4,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,left.length*4,true);
      let peak=0,sum=0,crossings=0,quiet=0;
      for(let i=0;i<left.length;i++) {
        const x=left[i],y=right[i];peak=Math.max(peak,Math.abs(x),Math.abs(y));sum+=x*x+y*y;
        if(i && (x>=0)!==(left[i-1]>=0))crossings++;if(Math.abs(x)<.001 && Math.abs(y)<.001)quiet++;
        view.setInt16(44+i*4,Math.round(Math.max(-1,Math.min(1,x))*32767),true);view.setInt16(46+i*4,Math.round(Math.max(-1,Math.min(1,y))*32767),true);
      }
      let binary='';const bytes=new Uint8Array(wav);for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return {audio:btoa(binary),metrics:{level,state,title:scoreDirection(node).title,peak,rms:Math.sqrt(sum/(left.length*2)),crossingsPerSecond:crossings/seconds,quietFraction:quiet/left.length}};
    },{level,state,change,calm:CALM,seconds});
    const file=level.replaceAll(' ','-').toLowerCase()+'-'+state+'.wav';await writeFile(path.join(out,file),Buffer.from(result.audio,'base64'));
    metrics.push({...result.metrics,label,file});
  }
  await writeFile(path.join(out,'metrics.json'),JSON.stringify(metrics,null,2)+'\n');
  const calm=metrics.filter(m=>m.state==='calm'), order=[6,2,9,4,8,0,7,10,3,5,1];
  const player=m=>`<audio controls preload="none" src="${m.file}"></audio>`;
  await writeFile(path.join(out,'index.html'),`<!doctype html><meta charset="utf-8"><title>Enfolded · Scale listening</title><style>body{background:#10201e;color:#eee0c7;font:17px system-ui;max-width:760px;margin:40px auto;padding:20px}article{padding:20px 0;border-top:1px solid #536b61}audio{display:block;width:100%;margin:12px 0}summary{cursor:pointer;color:#adc9bb}</style><h1>Hear the scales</h1><p>Eleven excerpts of one calm place. The same family, identity and recording level are used throughout. Listen before revealing each scale. Which can you recognize, and which still blur together?</p>${order.map((i,n)=>`<article><h2>Track ${String.fromCharCode(65+n)}</h2>${player(calm[i])}<details><summary>Reveal the scale</summary><p>${calm[i].level} · ${calm[i].title}</p></details></article>`).join('')}<h1>Hear the place change</h1><p>One place at each scale in four states, then two other places at that scale.</p>${calm.map(c=>`<article><h2>${c.level} · ${c.title}</h2>${metrics.filter(m=>m.level===c.level).map(m=>`<p>${m.label}</p>${player(m)}`).join('')}</article>`).join('')}`);
  console.log(JSON.stringify(metrics,null,2));
} finally {await browser.close();}
