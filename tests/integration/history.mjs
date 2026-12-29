// Lives random pipelines forwards, then checks that loading and undoing gives back the true past.
import fs from 'node:fs';import {load} from '../load.mjs';
const H=await load('history'),D=await load('dataverse');const makeWorld=new Function(fs.readFileSync(new URL('./fake-dataverse.js',import.meta.url),'utf8')+'return makeWorld')();
let checks=0,bad=0,sums=0;for(let seed=1;seed<=150;seed++){const w=makeWorld({seed:seed*31,deals:12,page:seed%3?500:3});globalThis.fetch=u=>w.fetch(String(u));const d=await new D.Dataverse('',w.U[0]).load({months:3,owner:''},()=>{},()=>false);const h=new H.History(d.deals,d.changes,d.start,d.end);const snaps=[];
 for(let k=0;k<=12;k++){const t=d.start+(d.end-d.start)*k/12,s=h.at(t);snaps.push(s);for(const x of w.deals){if(!d.deals.has(x.id))continue;checks++;const tr=x.truth.filter(q=>q[0]<=t).at(-1)?.[1],g=s.get(x.id);const want=tr&&JSON.stringify([tr.estimatedvalue??0,tr.stepname,tr.estimatedclosedate,tr._ownerid_value,tr.statecode]),got=g&&JSON.stringify([g.value,g.stage,g.close,g.owner,g.status]);if(want!==got){bad++;if(bad<4)console.log(seed,x.name,want,got)}}}
 for(const a of snaps)for(const b of snaps){const e=H.explain(a,b);const x=e.start-e.total.won-e.total.lost-e.total.smaller+e.total.bigger+e.total.fresh;sums++;if(Math.abs(x-e.end)>.01)bad++}}
console.log('past states compared',checks,'sums',sums,'wrong',bad);process.exit(bad?1:0);
