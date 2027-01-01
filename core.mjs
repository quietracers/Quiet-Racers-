// Quiet Racers game server: rooms, positions, chat. No secrets, no dependency. It runs in two places:
//   worker.mjs  on Cloudflare (one Durable Object holds everything)     index.mjs  on any computer with Node
// Who somebody is comes from the database: the game brings a pass that is good for one minute and one use (mp_ticket / mp_redeem).
// Coins and cars never pass through here. If this program stops, nobody loses anything but the drive.
// A socket handed to join() has send(text or bytes), close(code,why), readyState and bufferedAmount.
import crypto from 'node:crypto'; import {Buffer} from 'node:buffer';
// ---------------------------------------------------------------- words
const BAD=/(f+[\W_]*[u*@]+[\W_]*c+[\W_]*k+|s+h+[i1!*]+t+|b+[i1!*]+t+c+h+|c+u+n+t+|n+[i1!*]+g+g+[a-z@*0-9]*|f+[a@*4]+g+g*[o0*]+t+|w+h+[o0*]+r+e+|s+l+u+t+|r+a+p+[ei1]+s*t*|p+[o0]+r+n+|\bdick|\bpenis|\bvagina|\bpedo|\bkys\b|kill yourself|hitler|\bnazi)\w*/gi;
export const clean=(t,n)=>String(t??'').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ').replace(/(https?:\/\/|www\.)\S+/gi,'[link]').replace(/\S+@\S+\.\S+/g,'[address]').replace(/\+?\d[\d ().-]{6,}\d/g,'[number]').replace(BAD,'***').trim().slice(0,n);
export function game(env,CARS,log=(...a)=>console.log(new Date().toISOString(),...a)){
const URL_=(env.SUPABASE_URL||'').replace(/\/$/,''), KEY=env.SUPABASE_KEY||'', REGION=env.REGION||'Asia', MAX_CONN=+env.MAX_CONN||200, V=4; // 4: races, traffic votes, nothing is earned online any more
const MAPS=['highway','desert','mountain','city','beach'], TICK=100, HOLD=+env.HOLD||45000, SEATS=16, IDLE=+env.IDLE||60000, CALM=+env.CALM||10000, ASK=+env.ASK||30000, QUIET=+env.QUIET||40000;
const now=()=>Date.now(), t0=now(), T=()=>(now()-t0)>>>0, rid=n=>{const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from(crypto.randomBytes(n),b=>A[b%32]).join('')}, clamp=(x,a,b)=>Math.min(b,Math.max(a,x)), int=(x,a,b,d)=>Number.isFinite(+x)?clamp(Math.round(+x),a,b):d;
let st={in:0,out:0,bin:0,bout:0,peak:0,cheat:0}; const live=new Set(), ips=new Map();
if(!URL_||!KEY)throw new Error('SUPABASE_URL and SUPABASE_KEY are needed');
// ---------------------------------------------------------------- rooms
const rooms=new Map(), users=new Map(); // id -> Room, user id -> Player
const def={map:'highway',traffic:2,weather:1,time:0,two:0,chat:'all',max:12};
const settings=(o,old=def)=>({map:MAPS.includes(o.map)?o.map:old.map,traffic:int(o.traffic,0,4,old.traffic),weather:int(o.weather,0,10,old.weather),time:int(o.time,0,4,old.time),two:int(o.two,0,1,old.two),chat:['all','friends','off'].includes(o.chat)?o.chat:old.chat,max:int(o.max,2,SEATS,old.max)});
class Room{
  constructor(o){Object.assign(this,{id:rid(6),name:o.name,set:settings(o),pub:!!o.pub,official:!!o.official,pw:null,salt:'',owner:null,seed:crypto.randomInt(1,99999),t0:T(),P:new Map(),out:new Map(),guests:new Set(),talk:[],empty:now(),n:0,base:o.base||'',was:settings(o).traffic,tAt:0});while(rooms.has(this.id))this.id=rid(6);if(o.pw)this.lock(o.pw);rooms.set(this.id,this)}
  lock(p){this.salt=rid(8);this.pw=p?crypto.scryptSync(String(p).slice(0,40),this.salt,24):null}
  opens(p){return !this.pw||(p&&crypto.timingSafeEqual(crypto.scryptSync(String(p).slice(0,40),this.salt,24),this.pw))}
  card(){return{id:this.id,name:this.name,map:this.set.map,n:this.P.size,max:this.set.max,region:REGION,status:this.P.size>=this.set.max?'full':'open',official:this.official,traffic:this.set.traffic,weather:this.set.weather,time:this.set.time,two:this.set.two,lock:!!this.pw,host:this.owner?users.get(this.owner)?.name||'':''}}
  info(p){return{t:'room',...this.card(),pub:this.pub,chat:this.set.chat,seed:this.seed,t0:this.t0,owner:this.owner,code:this.id,mine:this.owner===p?.id,want:p?.want||0,votes:tally(this),vote:!this.owner}}
  each(f){for(const p of this.P.values())f(p)}
  tell(m,but){const s=JSON.stringify(m);this.each(p=>{if(p!==but)p.raw(s)})}
}
const tally=r=>{const v=[0,0,0,0,0];for(const p of r.P.values())if(p.want)v[p.want]++;return v};
// On the public servers nobody is the owner, so the traffic is what most players want. A tie changes nothing, and it changes every ten seconds at most
const recount=r=>{if(!r.official||now()-r.tAt<CALM)return;const v=tally(r),top=Math.max(...v),c=r.set.traffic;const to=r.P.size===0?r.was:top===0||v[c]===top?c:v.indexOf(top);if(to===c)return;r.set.traffic=to;r.tAt=r.P.size?now():0;r.each(x=>x.send({...r.info(x),change:1}))};
const seat=r=>{const u=new Set([...r.P.values()].map(p=>p.slot));for(let i=0;i<SEATS;i++)if(!u.has(i))return i;return -1};
const OPEN=env.PUBLIC==='0'?[]:[['Open Highway',{map:'highway',traffic:2,weather:10,time:3}],['Desert Run',{map:'desert',traffic:1,weather:1,time:1}],['City Night Meet',{map:'city',traffic:1,weather:1,time:2}],['Mountain Convoy',{map:'mountain',traffic:1,weather:1,time:0}],['Beach Cruise',{map:'beach',traffic:1,weather:0,time:0}]];
const stand=()=>{for(const [n,s] of OPEN){const l=[...rooms.values()].filter(r=>r.official&&r.base===n);if(!l.some(r=>r.P.size<r.set.max))new Room({name:l.length?`${n} ${l.length+1}`:n,base:n,...s,pub:true,official:true})
  for(const r of l.slice(1))if(!r.P.size&&now()-r.empty>IDLE&&l.some(x=>x!==r&&x.P.size<x.set.max))rooms.delete(r.id)}}; stand();
// ---------------------------------------------------------------- players
class Bucket{constructor(n,ms){this.n=n;this.ms=ms;this.a=[]}take(){const t=now();this.a=this.a.filter(x=>t-x<this.ms);if(this.a.length>=this.n)return false;this.a.push(t);return true}}
const near=(p,o)=>Math.abs(p.s-o.s);
class Player{
  constructor(ws,i){Object.assign(this,{ws,id:i.me.id,name:i.me.username,disp:i.me.display_name,av:i.me.avatar,admin:!!i.admin,muted:(i.muted||0)*1000,pos:i.pos,cars:new Set(i.cars||[]),friends:new Set(i.friends),apart:new Set(i.apart),key:crypto.randomUUID(),room:null,slot:-1,s:60,d:0,u:0,has:false,at:0,seq:0,bad:0,gone:0,look:null,buf:null,say1:new Bucket(1,1000),say:new Bucket(8,20000),ask:new Bucket(12,60000),ctl:new Bucket(80,10000),dare:new Bucket(8,60000),no:new Map(),race:null,inv:null,want:0,g:0,half:2.4,ready:false,lt:0,rtop:0,trav:0,last:'',ph:0})}
  raw(s){if(this.ws&&this.ws.readyState===1){st.out++;this.ws.send(s)}} send(m){this.raw(JSON.stringify(m))}
  card(to){return{slot:this.slot,id:this.id,name:this.name,disp:this.disp,av:this.av,car:this.look.car,cfg:this.look.cfg,upg:this.look.upg,away:!!this.gone,owner:this.room?.owner===this.id,race:!!this.race,hid:!this.shows(to),admin:this.admin}}
  shows(o){return !o||o===this||this.pos==='all'||(this.pos==='friends'&&this.friends.has(o.id))}
}
const look=(p,m)=>{const car=String(m.car||'');if(!CARS[car]||!(p.admin||p.cars.has(car)))return null;let cfg={};if(m.cfg&&typeof m.cfg==='object')for(const k of ['paint','finish','rim','rim_color','caliper','tyre','tint','spoiler','kit_f','kit_s','kit_r','exhaust','neon','height','seat','dash','trim','wheel_col','lamp','drl']){const v=m.cfg[k];if(typeof v==='number'&&Number.isFinite(v))cfg[k]=clamp(v,-1000,1000);else if(typeof v==='string'&&/^[#A-Za-z0-9_ -]{0,24}$/.test(v))cfg[k]=v}
  return{car,cfg,upg:{},v:CARS[car]}};
const leave=(p,why='left')=>{const r=p.room;if(!r)return;if(p.inv)shut(p.inv,'gone',p);if(p.race)give_up(p,why==='lost'?'lost':'left',true);p.want=0;r.P.delete(p.id);p.room=null;p.has=false;p.buf=null;r.tell({t:'bye',slot:p.slot,id:p.id,name:p.name,why});if(!r.P.size)r.empty=now();if(r.owner===p.id&&!r.official){const n=[...r.P.values()].filter(x=>!x.gone)[0]||[...r.P.values()][0];r.owner=n?n.id:null;if(n){r.each(x=>x.send(r.info(x)));r.tell({t:'note',k:'owner',name:n.name})}}};
const place=(p,r,to)=>{const l=[...r.P.values()].filter(x=>x!==p&&x.has&&!x.gone&&!x.race);let s=60;if(to&&to.room===r&&to.has&&!to.race&&to.shows(p))s=to.s-70;else if(l.length){const a=l.map(x=>x.s).sort((x,y)=>x-y);s=a[a.length>>1]-160}
  s=Math.max(60,s);for(let k=0;k<20&&l.some(x=>Math.abs(x.s-s)<14);k++)s=Math.max(60,s-18)<=60?s+18*(k+1):s-18;p.s=s;p.has=false;p.at=0;return s};
const enter=(p,r,m,friend)=>{if(p.room)leave(p);if(r.P.size>=r.set.max)return p.send({t:'no',why:'full'});const k=look(p,m);if(!k)return p.send({t:'no',why:'car'});for(const x of r.P.values())if((p.apart.has(x.id)||x.apart.has(p.id))&&r.owner===x.id)return p.send({t:'no',why:'closed'});
  p.look=k;p.slot=seat(r);p.room=r;p.gone=0;r.P.set(p.id,p);if(!r.owner&&!r.official)r.owner=p.id;const s=place(p,r,friend);p.send({...r.info(p),at:s,slot:p.slot,now:T(),you:p.id,cards:[...r.P.values()].filter(x=>x!==p).map(x=>x.card(p)),talk:r.talk.filter(c=>!p.apart.has(c.id)).slice(-20)});r.each(x=>{if(x!==p)x.send({t:'hi',p:p.card(x)})})};
const kicked=(p,why)=>{leave(p,why);p.send({t:'out',why})};
// ---------------------------------------------------------------- races between two players
// The server keeps the clock, the grid and the result. Who races sees only the opponent and a road of their own; the others do not see them meanwhile.
// invitation -> grid (both games put the car on the line) -> count -> run -> won (the second may still finish) -> over -> home
const KINDS=['drag','traffic'], DIST=[500,1000,2000,3000,4000,5000], GRID=+env.GRID||30000, COUNT=5000, GONE=+env.GONE||8000, REST=+env.REST||25000;
const invites=new Map(), races=new Set(); let rn=0;
const shut=(i,k,by)=>{if(!invites.delete(i.id))return;i.a.inv=i.b.inv=null;if(k==='declined')i.a.no.set(i.b.id,now()+15000);for(const [x,o] of [[i.a,i.b],[i.b,i.a]])x.send({t:'race',k,inv:i.id,mine:x===i.a,name:o.name,by:by===x})};
// the furthest anybody can be after this many seconds from a standing start, and the least time a distance takes
const PULL=22, reach=(t,v)=>t<=0?0:t<v/PULL?PULL*t*t/2:v*t-v*v/(2*PULL), least=(d,v)=>{const a=v*v/(2*PULL);return d<a?Math.sqrt(2*d/PULL):v/PULL+(d-a)/v};
const say=(R,m)=>{for(const p of R.L)p.send({t:'race',id:R.id,...m})};
const begin=i=>{const r=i.a.room,L=[i.a,i.b];for(const p of L)if(p.race)free(p);
  const s0=Math.round((Math.max(i.a.s,i.b.s)+500)/100)*100,R={id:'r'+(++rn)+rid(3),room:r,kind:i.kind,dist:i.dist,traffic:i.traffic,seed:crypto.randomInt(1,99999),s0,phase:'grid',at:now(),L,all:L.map(p=>({p,id:p.id,name:p.name,car:p.look.car,ms:null,top:0,why:''})),go:0,decide:0,win:null};races.add(R);const flip=crypto.randomInt(2);
  L.forEach((p,n)=>{p.race=R;p.ready=false;p.has=false;p.buf=null;p.sentTo=null;p.s=s0;p.g=s0-2.7;p.at=0;p.rtop=0;p.lane=(n+flip)%2});
  for(const p of L){const o=L.find(x=>x!==p);r.tell({t:'racing',slot:p.slot,on:1});p.send({t:'race',...sheet(R,p),k:'grid',opp:o.id,name:o.name})}};
const sheet=(R,p)=>({id:R.id,phase:R.phase,kind:R.kind,dist:R.dist,traffic:R.traffic,seed:R.seed,s0:R.s0,lane:p.lane,go:R.go});
const rows=R=>R.all.map(x=>({id:x.id,name:x.name,car:x.car,ms:x.ms,top:x.top,why:x.why})).sort((a,b)=>(a.ms??1e12)-(b.ms??1e12)||(a.why?1:0)-(b.why?1:0));
const free=p=>{const R=p.race;if(!R)return;p.race=null;p.ready=false;R.L=R.L.filter(x=>x!==p);if(!R.L.length)races.delete(R);for(const o of p.room?.P.values()||[])o.sentTo?.delete(p.id);p.sentTo=null};
const home=p=>{const r=p.room;free(p);if(!r)return;const s=place(p,r);r.tell({t:'racing',slot:p.slot,on:0});p.send({t:'race',k:'home',at:s})};
const call_off=(R,why,by)=>{for(const p of [...R.L]){p.send({t:'race',k:'off',id:R.id,why,name:by?.name||'',by:by===p});home(p)}races.delete(R)};
const over=(R,why)=>{R.phase='over';R.end=now();for(const x of R.all)if(x.ms===null&&!x.why)x.why=why||'slow';say(R,{k:'over',win:R.win,draw:!!R.draw,rows:rows(R)})};
const judge=R=>{const f=R.all.filter(x=>x.ms!==null).sort((a,b)=>a.ms-b.ms);R.decide=0;R.draw=f.length===2&&Math.abs(f[0].ms-f[1].ms)<1;R.win=R.draw?null:f[0].id;R.phase='won';R.end=now();say(R,{k:'win',win:R.win,draw:R.draw,rows:rows(R)});if(f.length===2)over(R)};
// somebody stops, leaves or is gone: before the start nobody wins, afterwards the other one does
const give_up=(p,why,leaving)=>{const R=p.race;if(!R)return;const me=R.all.find(x=>x.p===p);
  if(R.phase==='grid'||R.phase==='count'){if(leaving)free(p);call_off(R,why,p);return}
  if(me.ms!==null||R.phase==='over'){if(leaving)free(p);else home(p);return}   // who has finished may go: the other one still drives to the line
  me.why=why;if(leaving)free(p);else home(p);
  if(R.phase==='run'){const o=R.all.find(x=>x!==me);R.win=o.id;R.forfeit=why;if(R.L.length)over(R)}else if(R.phase==='won'&&R.L.length)over(R)};
const racing=()=>{const t=T(),n=now();
  for(const i of [...invites.values()])if(n>i.until)shut(i,'expired');
  for(const R of [...races]){
    if(R.phase==='grid'){if(n-R.at>GRID){const p=R.L.find(x=>!x.ready);call_off(R,'slow',p)}}
    else if(R.phase==='count'&&t>=R.go)R.phase='run';
    else if(R.phase==='run'){if(R.decide&&n>=R.decide)judge(R);else if(t-R.go>R.dist*125+60000)over(R,'slow')}
    else if(R.phase==='won'&&n-R.end>60000)over(R,'slow');
    else if(R.phase==='over'&&n-R.end>REST)for(const p of [...R.L])home(p);
    if(R.phase!=='grid')for(const p of [...R.L])if(p.gone&&n-p.gone>GONE)give_up(p,'lost')}};
const find=x=>{for(const r of rooms.values())if(r.id===x)return r;return null};
// what a player asks for -----------------------------------------------------------------------------------------
const DO={
  ping(p,m){p.send({t:'pong',c:m.c,s:T()})},
  list(p){p.send({t:'list',region:REGION,l:[...rooms.values()].filter(r=>r.pub).map(r=>r.card()).sort((a,b)=>b.n-a.n||(a.name<b.name?-1:1)).slice(0,60)})},
  join(p,m){ if(!p.ask.take())return p.send({t:'no',why:'fast'}); let r=null,friend=null; const open=[...rooms.values()].filter(x=>x.pub&&!x.pw&&x.P.size<x.set.max&&![...x.P.values()].some(y=>p.apart.has(y.id)||y.apart.has(p.id)));
    if(m.how==='quick')r=open.sort((a,b)=>b.P.size-a.P.size)[0]; else if(m.how==='random'){const l=open.filter(x=>x.P.size);const a=l.length?l:open;r=a[crypto.randomInt(Math.max(a.length,1))]} else r=find(String(m.id||'').toUpperCase().trim());
    if(!r)return p.send({t:'no',why:m.how?'none':'code'}); if(r.out.get(p.id)>now())return p.send({t:'no',why:'kicked'}); if(r.P.size>=r.set.max&&r.P.get(p.id)!==p)return p.send({t:'no',why:'full'});
    if(m.friend)friend=users.get(m.friend); if(r.pw&&!r.guests.has(p.id)&&r.owner!==p.id&&!r.opens(m.pw))return p.send({t:'no',why:m.pw?'password':'locked'}); enter(p,r,m,friend)},
  create(p,m){ if(!p.ask.take())return p.send({t:'no',why:'fast'}); if([...rooms.values()].filter(r=>!r.official).length>=100)return p.send({t:'no',why:'busy'}); if(!look(p,m))return p.send({t:'no',why:'car'}); if(p.room)leave(p); const r=new Room({...m,name:clean(m.name,28)||`${p.name}'s room`,pub:!!m.pub,pw:m.pw});r.owner=p.id;enter(p,r,m)},
  leave(p){leave(p);p.send({t:'out',why:'left'})},
  look(p,m){const k=look(p,m);if(!k||!p.room||p.race)return;p.look=k;p.room.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})},
  set(p,m){const r=p.room;if(!r||r.owner!==p.id)return p.send({t:'no',why:'owner'});const old=r.set.map,two=r.set.two,q=settings(m,r.set);if([...r.P.values()].some(x=>x.race)&&['map','two','weather','time'].some(k=>q[k]!==r.set[k]))return p.send({t:'no',why:'race_on'});r.set=q;r.set.max=Math.max(r.set.max,r.P.size);if('pub' in m)r.pub=!!m.pub;if('pw' in m)r.lock(m.pw);if(m.name){const n=clean(m.name,28);if(n)r.name=n}
    const again=old!==r.set.map||two!==r.set.two;if(again){r.seed=crypto.randomInt(1,99999);r.t0=T();r.each(x=>{x.s=60;x.has=false;x.at=0;x.buf=null})}r.each(x=>x.send({...r.info(x),change:1,again,at:60+14*x.slot,now:T()}))},
  kick(p,m){const r=p.room,o=r&&r.P.get(m.id);if(!r||!(r.owner===p.id||p.admin)||!o||o===p||o.admin)return p.send({t:'no',why:'owner'});r.out.set(o.id,now()+15*60000);r.guests.delete(o.id);kicked(o,'kicked')},
  own(p,m){const r=p.room,o=r&&r.P.get(m.id);if(!r||r.owner!==p.id||!o)return p.send({t:'no',why:'owner'});r.owner=o.id;r.each(x=>x.send(r.info(x)));r.tell({t:'note',k:'owner',name:o.name})},
  close(p){const r=p.room;if(!r||r.owner!==p.id||r.official)return p.send({t:'no',why:'owner'});const l=[...r.P.values()];rooms.delete(r.id);for(const x of l){if(x.inv)shut(x.inv,'gone',x);if(x.race){races.delete(x.race);x.race=null}x.room=null;x.send({t:'out',why:x===p?'left':'closed'})}r.P.clear()},
  invite(p,m){const r=p.room;if(r&&typeof m.id==='string'&&(r.set.chat!=='x')&&r.guests.size<200){if(r.owner===p.id||!r.pw)r.guests.add(m.id);const o=users.get(m.id);if(o&&!o.apart.has(p.id)&&!p.apart.has(o.id))o.send({t:'poke',k:'invite'})}},
  poke(p,m){if(!p.say.take())return;const o=users.get(m.id);if(o&&!o.apart.has(p.id)&&['dm','friend','trade','gift','box'].includes(m.k))o.send({t:'poke',k:m.k,from:p.name})},
  chat(p,m){const r=p.room;if(!r)return;if(p.muted>now())return p.send({t:'no',why:'muted'});if(r.set.chat==='off'&&r.owner!==p.id)return p.send({t:'no',why:'chat_off'});const x=clean(m.x,160);if(!x)return;if(!p.say1.take()||!p.say.take())return p.send({t:'no',why:'chat_fast'});if(x===p.last&&now()-p.lastAt<30000)return p.send({t:'no',why:'chat_same'});p.last=x;p.lastAt=now();
    const ch=['room','near','trade'].includes(m.ch)?m.ch:'room',c={t:'chat',ch,id:p.id,slot:p.slot,name:p.name,disp:p.disp,x,at:Math.floor(now()/1000)};if(ch==='room'){r.talk.push(c);if(r.talk.length>30)r.talk.shift()}const s=JSON.stringify(c);
    r.each(o=>{if(o.apart.has(p.id)||p.apart.has(o.id))return;if(ch==='near'&&o!==p&&near(p,o)>400)return;if(r.set.chat==='friends'&&o!==p&&!p.friends.has(o.id)&&r.owner!==p.id)return;o.raw(s)})},
  privacy(p,m){if(['all','friends','none'].includes(m.pos)){p.pos=m.pos;p.room?.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})}},
  async friends(p,m){if(!p.ask.take()||!/^[0-9a-f-]{36}$/.test(m.ticket||''))return;const i=await redeem(m.ticket);if(!i?.ok||i.me.id!==p.id)return;p.friends=new Set(i.friends);p.apart=new Set(i.apart);p.cars=new Set(i.cars);p.muted=(i.muted||0)*1000;p.pos=i.pos;p.room?.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})}, // friends, blocked players or cars have changed
  travel(p,m){const r=p.room,o=r&&r.P.get(m.id);if(p.race)return p.send({t:'no',why:'race_on'});if(!r||!o||o===p||!o.has||o.gone||o.race)return p.send({t:'no',why:'travel'});if(!o.shows(p)||p.apart.has(o.id)||o.apart.has(p.id))return p.send({t:'no',why:'hidden'});if(now()-p.trav<15000)return p.send({t:'no',why:'travel_fast'});p.trav=now();const s=place(p,r,o);p.send({t:'go',at:s,to:o.name})},
  respawn(p){if(p.race)return;p.at=0;p.has=false},
  traffic(p,m){const r=p.room;if(!r)return;if(p.race)return p.send({t:'no',why:'race_on'});const l=int(m.n,0,4,0);if(r.owner){if(r.owner!==p.id)return p.send({t:'no',why:'owner'});r.set.traffic=l;r.each(x=>x.send({...r.info(x),change:1}));return}
    if(!l)return;p.want=l;recount(r);r.each(x=>x.send({...r.info(x),change:1}))},
  race_ask(p,m){const r=p.room,o=r&&r.P.get(m.id),no=why=>p.send({t:'no',why});if(!KINDS.includes(m.kind)||!DIST.includes(m.dist))return no('race_bad');if(!o||o===p||o.gone||!o.has||!p.has)return no('race_gone');if(p.apart.has(o.id)||o.apart.has(p.id))return no('race_no');
    const again=p.race&&p.race===o.race&&p.race.phase==='over';if(p.inv||(p.race&&!again))return no('race_you');if(o.inv||(o.race&&!again))return no('race_busy');if((p.no.get(o.id)||0)>now())return no('race_wait');if(!p.dare.take())return no('race_fast');
    const i={id:'i'+(++rn)+rid(4),a:p,b:o,kind:m.kind,dist:m.dist,traffic:m.kind==='drag'?0:int(m.traffic,1,4,2),until:now()+ASK};invites.set(i.id,i);p.inv=o.inv=i;for(const [x,y] of [[p,o],[o,p]])x.send({t:'race',k:'ask',inv:i.id,mine:x===p,opp:y.id,name:y.name,kind:i.kind,dist:i.dist,traffic:i.traffic,left:ASK})},
  race_answer(p,m){const i=p.inv;if(!i||i.b!==p||i.id!==m.inv)return;if(!m.yes)return shut(i,'declined',p);if(i.a.gone||i.a.room!==p.room)return shut(i,'gone',i.a);shut(i,'accepted',p);begin(i)},
  race_cancel(p,m){const i=p.inv;if(i&&i.a===p&&i.id===m.inv)shut(i,'cancelled',p)},
  race_ready(p,m){const R=p.race;if(!R||R.id!==m.id||R.phase!=='grid'||p.ready)return;p.ready=true;p.half=Number.isFinite(m.half)?clamp(m.half,1.4,3.4):2.4;p.g=R.s0-p.half-.3;p.s=p.g;p.has=false;p.at=0;p.lt=0;if(R.L.length===2&&R.L.every(x=>x.ready&&!x.gone)){R.phase='count';R.go=T()+COUNT;say(R,{k:'count',go:R.go})}},
  race_quit(p){if(p.race)p.race.phase==='over'?home(p):give_up(p,'quit')},
  hit(p,m){const r=p.room;if(r&&p.ctl.take()&&typeof m.k==='string'&&m.k.length<16&&Array.isArray(m.a)&&m.a.length<=41&&m.a.every(Number.isFinite))r.each(o=>{if(o!==p&&o.race===p.race&&near(p,o)<1500)o.send({t:'hit',k:m.k,a:m.a})})},
};
// positions ------------------------------------------------------------------------------------------------------
// client -> server 33 bytes: 1 type, 2 flags, 3 doors, 4 steer i8, 5 seq u16, 7 time u32, 11 s f64, 19 d i16 cm, 21 heading i16 1/5000 rad, 23 u i16 cm/s, 25 v i16 cm/s, 27 walker s i16 cm, 29 walker d i16 cm, 31 walker heading i16
const LEN=33, drop=(p,why)=>{st.cheat++;p.bad++;if(p.bad===1||p.bad%10===0)log('refused',p.name,why,p.bad);if(p.bad>40){kicked(p,'cheat');return}if(p.has)p.send({t:'back',at:p.s,d:p.d})};
const state=(p,b)=>{const r=p.room;if(!r||b.length!==LEN)return;const t=b.readUInt32LE(7),s=b.readDoubleLE(11),d=b.readInt16LE(19)/100,u=b.readInt16LE(23)/100,v=b.readInt16LE(25)/100,seq=b.readUInt16LE(5),n=T();
  if(!Number.isFinite(s)||s<0||s>5e6||Math.abs(d)>80||Math.abs(v)>60)return drop(p,'numbers');if(u>p.look.v||u<-20)return drop(p,'speed '+u);if(t>n+3000||t+8000<n)return;
  const R=p.race;if(R){if(!p.ready)return;const g=s-p.g;if((R.phase==='grid'||n<R.go)&&Math.abs(g)>1.5)return;   // on the grid nobody moves
    if(R.phase!=='grid'&&R.phase!=='over'&&R.phase!=='won'&&g>3+reach((n-R.go)/1000+.35,p.look.v))return drop(p,`race: ${g.toFixed(0)} m after ${((n-R.go)/1000).toFixed(1)} s`)}
  if(p.has){if(((seq-p.seq)&0xffff)>32768)return;const dt=Math.max(0,(n-p.at)/1000);const gain=p.look.v*1.15*Math.min(dt,60);p.room_s=Math.min((p.room_s??40)+gain,Math.max((R?12:40)+p.look.v*(R?1.5:3),gain));const ds=Math.abs(s-p.s);if(ds>p.room_s&&env.TEST!=='1')return drop(p,`jump ${ds.toFixed(0)} m`);p.room_s-=ds;if(Math.abs(d-p.d)>4+30*Math.max(dt,0.1)&&env.TEST!=='1')return drop(p,'sideways')}
  else if(Math.abs(s-p.s)>60&&env.TEST!=='1')return p.send({t:'back',at:p.s,d:0});else p.room_s=R?12:40+p.look.v;
  p.has=true;p.s=s;p.d=d;p.u=u;p.at=n;p.seq=seq;p.buf=Buffer.from(b.subarray(1));if(t>n)p.buf.writeUInt32LE(n,6);if(p.bad&&Math.random()<0.02)p.bad--;
  if(R&&(R.phase==='run'||R.phase==='won')){const me=R.all.find(x=>x.p===p),far=s-(p.g+.3+R.dist);if(me.ms===null){me.top=Math.max(me.top,Math.round(u*3.6));if(far>=0){ // over the line: the moment is worked out from the speed
    const ms=Math.max(clamp(t,n-700,n)-far/Math.max(u,1)*1000,p.lt)-R.go;if(ms<least(R.dist,p.look.v)*970)return drop(p,'race time');me.ms=Math.round(ms*10)/10;p.send({t:'race',k:'done',id:R.id,ms:me.ms});
    if(R.phase==='won')over(R);else if(R.all.every(x=>x.ms!==null))judge(R);else if(!R.decide)R.decide=now()+900}}p.lt=Math.max(p.lt,Math.min(t,n))}};
let tick=0; const beat=()=>{tick++;racing();const t=T();for(const r of rooms.values()){if(r.P.size<2)continue;const all=[...r.P.values()].filter(p=>p.has&&p.buf&&!p.gone);
  for(const p of r.P.values()){if(p.gone||!p.ws||p.ws.readyState!==1||p.ws.bufferedAmount>60000)continue;const l=[];for(const o of all){if(o===p||o.race!==p.race||o.sentTo?.get(p.id)===o.seq)continue;const g=p.race?0:p.has?near(p,o):1e9;if(g>1500&&(tick+o.slot)%(g>4000?10:5))continue;if(g>600&&!o.shows(p))continue;(o.sentTo??=new Map()).set(p.id,o.seq);l.push(o)}
    if(!l.length)continue;const b=Buffer.allocUnsafe(6+l.length*LEN);b[0]=2;b.writeUInt32LE(t,1);b[5]=l.length;l.forEach((o,i)=>{b[6+i*LEN]=o.slot;o.buf.copy(b,7+i*LEN)});st.bout+=b.length;p.ws.send(b)}}};
const care=()=>{const n=now();for(const p of users.values())if(p.gone&&n-p.gone>HOLD){leave(p,'lost');users.delete(p.id)}for(const r of rooms.values())if(!r.official&&!r.P.size&&n-r.empty>IDLE)rooms.delete(r.id);else recount(r);stand()};
// connections ------------------------------------------------------------------------------------------------------
const redeem=async k=>{const a=new AbortController(),h=setTimeout(()=>a.abort(),8000);try{const r=await fetch(URL_+'/rest/v1/rpc/mp_redeem',{method:'POST',signal:a.signal,headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify({p_ticket:k})});return r.ok?await r.json():null}catch{return null}finally{clearTimeout(h)}};
const join=(ws,ip)=>{live.add(ws);if(live.size>MAX_CONN){live.delete(ws);ws.close(4008,'full');return{message(){},close(){}}}ips.set(ip,(ips.get(ip)||0)+1);if(ips.get(ip)>(+env.PER_IP||20)){ws.close(4008,'many')}
  let p=null,busy=false,rate=0,ra=now();ws.heard=now();const wait=setTimeout(()=>{if(!p)ws.close(4001,'hello')},12000);
  const message=async(b,bin)=>{ws.heard=now();st.in++;st.bin+=b.length;if(now()-ra>1000){ra=now();rate=0}if(++rate>60){ws.close(4009,'flood');return}
    if(bin){if(p&&p.ws===ws&&b[0]===1)state(p,b);return}let m;try{m=JSON.parse(b)}catch{return}if(!m||typeof m!=='object')return;
    if(!p){if(m.t!=='hello'||busy)return;busy=true;if(m.v!==V){ws.close(4003,'version');return}const old=m.key&&users.get(m.id);
      if(old&&old.key===m.key){p=old;clearTimeout(wait);if(p.ws&&p.ws!==ws)p.ws.close(4010,'again');p.ws=ws;p.gone=0;p.send({t:'welcome',id:p.id,key:p.key,now:T(),region:REGION,back:!!p.room});if(p.room){const r=p.room;for(const o of r.P.values())o.sentTo?.delete(p.id);p.send({...r.info(p),change:1,back:1,race:p.race?{...sheet(p.race,p),win:p.race.win}:null,at:p.s,slot:p.slot,now:T(),you:p.id,cards:[...r.P.values()].filter(x=>x!==p).map(x=>x.card(p)),talk:[]});r.tell({t:'here',slot:p.slot,on:1},p)}return}
      const i=/^[0-9a-f-]{36}$/.test(m.ticket||'')?await redeem(m.ticket):null;if(!i||!i.ok){ws.close(i?4004:4005,i?'pass':'accounts');return}if(ws.readyState!==1)return;clearTimeout(wait);const o=users.get(i.me.id);if(o){leave(o,'left');o.send({t:'out',why:'elsewhere'});o.ws?.close(4010,'elsewhere')}
      p=new Player(ws,i);users.set(p.id,p);st.peak=Math.max(st.peak,users.size);p.send({t:'welcome',id:p.id,key:p.key,now:T(),region:REGION});return}
    if(p.ws!==ws)return;if(m.t!=='ping'&&!p.ctl.take())return;if(Object.hasOwn(DO,m.t))try{DO[m.t](p,m)}catch(e){log('error',m.t,e.message)}};
  const close=()=>{if(!live.delete(ws))return;clearTimeout(wait);const k=ips.get(ip)-1;if(k>0)ips.set(ip,k);else ips.delete(ip);if(p&&p.ws===ws){p.ws=null;if(p.room){p.gone=now();if(p.inv)shut(p.inv,'gone',p);if(p.race&&(p.race.phase==='grid'||p.race.phase==='count'))give_up(p,'lost');p.room.tell({t:'here',slot:p.slot,on:0},p)}else users.delete(p.id)}};
  return{message,close}};
// a connection that says nothing any more is closed (the game sends something every few seconds)
const pulse=()=>{const n=now();for(const w of [...live])if(n-w.heard>QUIET){w.close(4011,'quiet');w.gone?.()}};
const health=()=>({ok:true,v:V,region:REGION,players:[...users.values()].filter(p=>!p.gone).length,rooms:rooms.size,races:races.size,up:Math.round((now()-t0)/1000),...st});
return{join,beat,care,pulse,health,live,users,TICK}}
