// Quiet Racers game server: rooms, positions, chat. One process, one dependency, no secrets.
//   SUPABASE_URL, SUPABASE_KEY  the public address and the publishable key of the game's project (the same two that are in the game)
//   PORT, REGION, MAX_CONN, PUBLIC (0: no standing public servers)
// Who somebody is comes from the database: the game brings a pass that is good for one minute and one use (mp_ticket / mp_redeem).
// Coins and cars never pass through here. If this program stops, nobody loses anything but the drive.
import http from 'http'; import crypto from 'crypto'; import fs from 'fs'; import {WebSocketServer} from 'ws';
const env=process.env, URL_=(env.SUPABASE_URL||'').replace(/\/$/,''), KEY=env.SUPABASE_KEY||'', PORT=+env.PORT||10000, REGION=env.REGION||'Singapore', MAX_CONN=+env.MAX_CONN||200, V=3, NAME=env.NAME||'';
const CARS=JSON.parse(fs.readFileSync(new URL('./cars.json',import.meta.url))), MAPS=['highway','desert','mountain','city','beach'], TICK=100, HOLD=+env.HOLD||45000, SEATS=16, IDLE=+env.IDLE||60000;
const now=()=>Date.now(), t0=now(), T=()=>(now()-t0)>>>0, rid=n=>{const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from(crypto.randomBytes(n),b=>A[b%32]).join('')}, clamp=(x,a,b)=>Math.min(b,Math.max(a,x)), int=(x,a,b,d)=>Number.isFinite(+x)?clamp(Math.round(+x),a,b):d;
const log=(...a)=>console.log(new Date().toISOString(),...a); let st={in:0,out:0,bin:0,bout:0,peak:0,cheat:0};
if(!URL_||!KEY){console.error('SUPABASE_URL and SUPABASE_KEY are needed');process.exit(1)}
// ---------------------------------------------------------------- words
const BAD=/(f+[\W_]*[u*@]+[\W_]*c+[\W_]*k+|s+h+[i1!*]+t+|b+[i1!*]+t+c+h+|c+u+n+t+|n+[i1!*]+g+g+[a-z@*0-9]*|f+[a@*4]+g+g*[o0*]+t+|w+h+[o0*]+r+e+|s+l+u+t+|r+a+p+[ei1]+s*t*|p+[o0]+r+n+|\bdick|\bpenis|\bvagina|\bpedo|\bkys\b|kill yourself|hitler|\bnazi)\w*/gi;
export const clean=(t,n)=>String(t??'').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ').replace(/(https?:\/\/|www\.)\S+/gi,'[link]').replace(/\S+@\S+\.\S+/g,'[address]').replace(/\+?\d[\d ().-]{6,}\d/g,'[number]').replace(BAD,'***').trim().slice(0,n);
// ---------------------------------------------------------------- rooms
const rooms=new Map(), users=new Map(); // id -> Room, user id -> Player
const def={map:'highway',traffic:2,weather:1,time:0,two:0,chat:'all',max:12};
const settings=(o,old=def)=>({map:MAPS.includes(o.map)?o.map:old.map,traffic:int(o.traffic,0,3,old.traffic),weather:int(o.weather,0,10,old.weather),time:int(o.time,0,4,old.time),two:int(o.two,0,1,old.two),chat:['all','friends','off'].includes(o.chat)?o.chat:old.chat,max:int(o.max,2,SEATS,old.max)});
class Room{
  constructor(o){Object.assign(this,{id:rid(6),name:o.name,set:settings(o),pub:!!o.pub,official:!!o.official,pw:null,salt:'',owner:null,seed:crypto.randomInt(1,99999),t0:T(),P:new Map(),out:new Map(),guests:new Set(),talk:[],empty:now(),n:0,base:o.base||''});while(rooms.has(this.id))this.id=rid(6);if(o.pw)this.lock(o.pw);rooms.set(this.id,this)}
  lock(p){this.salt=rid(8);this.pw=p?crypto.scryptSync(String(p).slice(0,40),this.salt,24):null}
  opens(p){return !this.pw||(p&&crypto.timingSafeEqual(crypto.scryptSync(String(p).slice(0,40),this.salt,24),this.pw))}
  card(){return{id:this.id,name:this.name,map:this.set.map,n:this.P.size,max:this.set.max,region:REGION,status:this.P.size>=this.set.max?'full':'open',official:this.official,traffic:this.set.traffic,weather:this.set.weather,time:this.set.time,two:this.set.two,lock:!!this.pw,host:this.owner?users.get(this.owner)?.name||'':''}}
  info(p){return{t:'room',...this.card(),pub:this.pub,chat:this.set.chat,seed:this.seed,t0:this.t0,owner:this.owner,code:this.id,mine:this.owner===p?.id}}
  each(f){for(const p of this.P.values())f(p)}
  tell(m,but){const s=JSON.stringify(m);this.each(p=>{if(p!==but)p.raw(s)})}
}
const seat=r=>{const u=new Set([...r.P.values()].map(p=>p.slot));for(let i=0;i<SEATS;i++)if(!u.has(i))return i;return -1};
const OPEN=env.PUBLIC==='0'?[]:[['Open Highway',{map:'highway',traffic:2,weather:10,time:3}],['Desert Run',{map:'desert',traffic:1,weather:1,time:1}],['City Night Meet',{map:'city',traffic:1,weather:1,time:2}],['Mountain Convoy',{map:'mountain',traffic:1,weather:1,time:0}],['Beach Cruise',{map:'beach',traffic:1,weather:0,time:0}]];
const stand=()=>{for(const [n,s] of OPEN){const l=[...rooms.values()].filter(r=>r.official&&r.base===n);if(!l.some(r=>r.P.size<r.set.max))new Room({name:l.length?`${n} ${l.length+1}`:n,base:n,...s,pub:true,official:true})
  for(const r of l.slice(1))if(!r.P.size&&now()-r.empty>IDLE&&l.some(x=>x!==r&&x.P.size<x.set.max))rooms.delete(r.id)}}; stand();
// ---------------------------------------------------------------- players
class Bucket{constructor(n,ms){this.n=n;this.ms=ms;this.a=[]}take(){const t=now();this.a=this.a.filter(x=>t-x<this.ms);if(this.a.length>=this.n)return false;this.a.push(t);return true}}
const near=(p,o)=>Math.abs(p.s-o.s);
class Player{
  constructor(ws,i){Object.assign(this,{ws,id:i.me.id,name:i.me.username,disp:i.me.display_name,av:i.me.avatar,admin:!!i.admin,muted:(i.muted||0)*1000,pos:i.pos,cars:new Set(i.cars||[]),friends:new Set(i.friends),apart:new Set(i.apart),key:crypto.randomUUID(),room:null,slot:-1,s:60,d:0,u:0,has:false,at:0,seq:0,bad:0,gone:0,look:null,buf:null,say1:new Bucket(1,1000),say:new Bucket(8,20000),ask:new Bucket(12,60000),ctl:new Bucket(80,10000),trav:0,last:'',ph:0})}
  raw(s){if(this.ws&&this.ws.readyState===1){st.out++;this.ws.send(s)}} send(m){this.raw(JSON.stringify(m))}
  card(to){return{slot:this.slot,id:this.id,name:this.name,disp:this.disp,av:this.av,car:this.look.car,cfg:this.look.cfg,upg:this.look.upg,away:!!this.gone,owner:this.room?.owner===this.id,hid:!this.shows(to),admin:this.admin}}
  shows(o){return !o||o===this||this.pos==='all'||(this.pos==='friends'&&this.friends.has(o.id))}
}
const look=(p,m)=>{const car=String(m.car||'');if(!CARS[car]||!(p.admin||p.cars.has(car)))return null;let cfg={};if(m.cfg&&typeof m.cfg==='object')for(const k of ['paint','finish','rim','rim_color','caliper','tyre','tint','spoiler','kit_f','kit_s','kit_r','exhaust','neon','height','seat','dash','trim','wheel_col','lamp','drl']){const v=m.cfg[k];if(typeof v==='number'&&Number.isFinite(v))cfg[k]=clamp(v,-1000,1000);else if(typeof v==='string'&&/^[#A-Za-z0-9_ -]{0,24}$/.test(v))cfg[k]=v}
  return{car,cfg,upg:{},v:CARS[car]}};
const leave=(p,why='left')=>{const r=p.room;if(!r)return;r.P.delete(p.id);p.room=null;p.has=false;p.buf=null;r.tell({t:'bye',slot:p.slot,id:p.id,name:p.name,why});if(!r.P.size)r.empty=now();if(r.owner===p.id&&!r.official){const n=[...r.P.values()].filter(x=>!x.gone)[0]||[...r.P.values()][0];r.owner=n?n.id:null;if(n){r.each(x=>x.send(r.info(x)));r.tell({t:'note',k:'owner',name:n.name})}}};
const place=(p,r,to)=>{const l=[...r.P.values()].filter(x=>x!==p&&x.has&&!x.gone);let s=60;if(to&&to.room===r&&to.has&&to.shows(p))s=to.s-70;else if(l.length){const a=l.map(x=>x.s).sort((x,y)=>x-y);s=a[a.length>>1]-160}
  s=Math.max(60,s);for(let k=0;k<20&&l.some(x=>Math.abs(x.s-s)<14);k++)s=Math.max(60,s-18)<=60?s+18*(k+1):s-18;p.s=s;p.has=false;p.at=0;return s};
const enter=(p,r,m,friend)=>{if(p.room)leave(p);if(r.P.size>=r.set.max)return p.send({t:'no',why:'full'});const k=look(p,m);if(!k)return p.send({t:'no',why:'car'});for(const x of r.P.values())if((p.apart.has(x.id)||x.apart.has(p.id))&&r.owner===x.id)return p.send({t:'no',why:'closed'});
  p.look=k;p.slot=seat(r);p.room=r;p.gone=0;r.P.set(p.id,p);if(!r.owner&&!r.official)r.owner=p.id;const s=place(p,r,friend);p.send({...r.info(p),at:s,slot:p.slot,now:T(),you:p.id,cards:[...r.P.values()].filter(x=>x!==p).map(x=>x.card(p)),talk:r.talk.filter(c=>!p.apart.has(c.id)).slice(-20)});r.each(x=>{if(x!==p)x.send({t:'hi',p:p.card(x)})})};
const kicked=(p,why)=>{leave(p,why);p.send({t:'out',why})};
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
  look(p,m){const k=look(p,m);if(!k||!p.room)return;p.look=k;p.room.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})},
  set(p,m){const r=p.room;if(!r||r.owner!==p.id)return p.send({t:'no',why:'owner'});const old=r.set.map,two=r.set.two;r.set=settings(m,r.set);r.set.max=Math.max(r.set.max,r.P.size);if('pub' in m)r.pub=!!m.pub;if('pw' in m)r.lock(m.pw);if(m.name){const n=clean(m.name,28);if(n)r.name=n}
    const again=old!==r.set.map||two!==r.set.two;if(again){r.seed=crypto.randomInt(1,99999);r.t0=T();r.each(x=>{x.s=60;x.has=false;x.at=0;x.buf=null})}r.each(x=>x.send({...r.info(x),change:1,again,at:60+14*x.slot,now:T()}))},
  kick(p,m){const r=p.room,o=r&&r.P.get(m.id);if(!r||!(r.owner===p.id||p.admin)||!o||o===p||o.admin)return p.send({t:'no',why:'owner'});r.out.set(o.id,now()+15*60000);r.guests.delete(o.id);kicked(o,'kicked')},
  own(p,m){const r=p.room,o=r&&r.P.get(m.id);if(!r||r.owner!==p.id||!o)return p.send({t:'no',why:'owner'});r.owner=o.id;r.each(x=>x.send(r.info(x)));r.tell({t:'note',k:'owner',name:o.name})},
  close(p){const r=p.room;if(!r||r.owner!==p.id||r.official)return p.send({t:'no',why:'owner'});const l=[...r.P.values()];rooms.delete(r.id);for(const x of l){x.room=null;x.send({t:'out',why:x===p?'left':'closed'})}r.P.clear()},
  invite(p,m){const r=p.room;if(r&&typeof m.id==='string'&&(r.set.chat!=='x')&&r.guests.size<200){if(r.owner===p.id||!r.pw)r.guests.add(m.id);const o=users.get(m.id);if(o&&!o.apart.has(p.id)&&!p.apart.has(o.id))o.send({t:'poke',k:'invite'})}},
  poke(p,m){if(!p.say.take())return;const o=users.get(m.id);if(o&&!o.apart.has(p.id)&&['dm','friend','trade','gift','box'].includes(m.k))o.send({t:'poke',k:m.k,from:p.name})},
  chat(p,m){const r=p.room;if(!r)return;if(p.muted>now())return p.send({t:'no',why:'muted'});if(r.set.chat==='off'&&r.owner!==p.id)return p.send({t:'no',why:'chat_off'});const x=clean(m.x,160);if(!x)return;if(!p.say1.take()||!p.say.take())return p.send({t:'no',why:'chat_fast'});if(x===p.last&&now()-p.lastAt<30000)return p.send({t:'no',why:'chat_same'});p.last=x;p.lastAt=now();
    const ch=['room','near','trade'].includes(m.ch)?m.ch:'room',c={t:'chat',ch,id:p.id,slot:p.slot,name:p.name,disp:p.disp,x,at:Math.floor(now()/1000)};if(ch==='room'){r.talk.push(c);if(r.talk.length>30)r.talk.shift()}const s=JSON.stringify(c);
    r.each(o=>{if(o.apart.has(p.id)||p.apart.has(o.id))return;if(ch==='near'&&o!==p&&near(p,o)>400)return;if(r.set.chat==='friends'&&o!==p&&!p.friends.has(o.id)&&r.owner!==p.id)return;o.raw(s)})},
  privacy(p,m){if(['all','friends','none'].includes(m.pos)){p.pos=m.pos;p.room?.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})}},
  async friends(p,m){if(!p.ask.take()||!/^[0-9a-f-]{36}$/.test(m.ticket||''))return;const i=await redeem(m.ticket);if(!i?.ok||i.me.id!==p.id)return;p.friends=new Set(i.friends);p.apart=new Set(i.apart);p.cars=new Set(i.cars);p.muted=(i.muted||0)*1000;p.pos=i.pos;p.room?.each(x=>{if(x!==p)x.send({t:'look',p:p.card(x)})})}, // friends, blocked players or cars have changed
  travel(p,m){const r=p.room,o=r&&r.P.get(m.id);if(!r||!o||o===p||!o.has||o.gone)return p.send({t:'no',why:'travel'});if(!o.shows(p)||p.apart.has(o.id)||o.apart.has(p.id))return p.send({t:'no',why:'hidden'});if(now()-p.trav<15000)return p.send({t:'no',why:'travel_fast'});p.trav=now();const s=place(p,r,o);p.send({t:'go',at:s,to:o.name})},
  respawn(p){p.at=0;p.has=false},
  hit(p,m){const r=p.room;if(r&&p.ctl.take()&&typeof m.k==='string'&&m.k.length<16&&Array.isArray(m.a)&&m.a.length<=41&&m.a.every(Number.isFinite))r.each(o=>{if(o!==p&&near(p,o)<1500)o.send({t:'hit',k:m.k,a:m.a})})},
};
// positions ------------------------------------------------------------------------------------------------------
// client -> server 33 bytes: 1 type, 2 flags, 3 doors, 4 steer i8, 5 seq u16, 7 time u32, 11 s f64, 19 d i16 cm, 21 heading i16 1/5000 rad, 23 u i16 cm/s, 25 v i16 cm/s, 27 walker s i16 cm, 29 walker d i16 cm, 31 walker heading i16
const LEN=33, drop=(p,why)=>{st.cheat++;p.bad++;if(p.bad===1||p.bad%10===0)log('refused',p.name,why,p.bad);if(p.bad>40){kicked(p,'cheat');return}if(p.has)p.send({t:'back',at:p.s,d:p.d})};
const state=(p,b)=>{const r=p.room;if(!r||b.length!==LEN)return;const t=b.readUInt32LE(7),s=b.readDoubleLE(11),d=b.readInt16LE(19)/100,u=b.readInt16LE(23)/100,v=b.readInt16LE(25)/100,seq=b.readUInt16LE(5),n=T();
  if(!Number.isFinite(s)||s<0||s>5e6||Math.abs(d)>80||Math.abs(v)>60)return drop(p,'numbers');if(u>p.look.v||u<-20)return drop(p,'speed '+u);if(t>n+3000||t+8000<n)return;
  if(p.has){if(((seq-p.seq)&0xffff)>32768)return;const dt=Math.max(0,(n-p.at)/1000);const gain=p.look.v*1.15*Math.min(dt,60);p.room_s=Math.min((p.room_s??40)+gain,Math.max(40+p.look.v*3,gain));const ds=Math.abs(s-p.s);if(ds>p.room_s&&env.TEST!=='1')return drop(p,`jump ${ds.toFixed(0)} m`);p.room_s-=ds;if(Math.abs(d-p.d)>4+30*Math.max(dt,0.1)&&env.TEST!=='1')return drop(p,'sideways')}
  else if(Math.abs(s-p.s)>60&&env.TEST!=='1')return p.send({t:'back',at:p.s,d:0});else p.room_s=40+p.look.v;
  p.has=true;p.s=s;p.d=d;p.u=u;p.at=n;p.seq=seq;p.buf=Buffer.from(b.subarray(1));if(t>n)p.buf.writeUInt32LE(n,6);if(p.bad&&Math.random()<0.02)p.bad--};
let tick=0; const beat=setInterval(()=>{tick++;const t=T();for(const r of rooms.values()){if(r.P.size<2)continue;const all=[...r.P.values()].filter(p=>p.has&&p.buf&&!p.gone);
  for(const p of r.P.values()){if(p.gone||!p.ws||p.ws.readyState!==1||p.ws.bufferedAmount>60000)continue;const l=[];for(const o of all){if(o===p||o.sentTo?.get(p.id)===o.seq)continue;const g=p.has?near(p,o):1e9;if(g>1500&&(tick+o.slot)%(g>4000?10:5))continue;if(g>600&&!o.shows(p))continue;(o.sentTo??=new Map()).set(p.id,o.seq);l.push(o)}
    if(!l.length)continue;const b=Buffer.allocUnsafe(6+l.length*LEN);b[0]=2;b.writeUInt32LE(t,1);b[5]=l.length;l.forEach((o,i)=>{b[6+i*LEN]=o.slot;o.buf.copy(b,7+i*LEN)});st.bout+=b.length;p.ws.send(b)}}},TICK);
const care=setInterval(()=>{const n=now();for(const p of users.values())if(p.gone&&n-p.gone>HOLD){leave(p,'lost');users.delete(p.id)}for(const r of rooms.values())if(!r.official&&!r.P.size&&n-r.empty>IDLE)rooms.delete(r.id);stand()},1000);
// connections ------------------------------------------------------------------------------------------------------
const redeem=async k=>{const a=new AbortController(),h=setTimeout(()=>a.abort(),8000);try{const r=await fetch(URL_+'/rest/v1/rpc/mp_redeem',{method:'POST',signal:a.signal,headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify({p_ticket:k})});return r.ok?await r.json():null}catch{return null}finally{clearTimeout(h)}};
const srv=http.createServer((q,a)=>{if(q.url==='/health'){a.setHeader('Content-Type','application/json');a.end(JSON.stringify({ok:true,v:V,region:REGION,players:[...users.values()].filter(p=>!p.gone).length,rooms:rooms.size,up:Math.round((now()-t0)/1000),mem:Math.round(process.memoryUsage().rss/1048576),...st}));return}a.setHeader('Content-Type','text/plain');a.end('Quiet Racers game server')});
const wss=new WebSocketServer({server:srv,maxPayload:4096,perMessageDeflate:false}); const ips=new Map();
wss.on('connection',(ws,q)=>{const ip=String(q.headers['x-forwarded-for']||q.socket.remoteAddress).split(',')[0].trim();if(wss.clients.size>MAX_CONN){ws.close(4008,'full');return}ips.set(ip,(ips.get(ip)||0)+1);if(ips.get(ip)>(+env.PER_IP||20)){ws.close(4008,'many')}
  let p=null,busy=false,rate=0,ra=now();ws.alive=true;ws.on('pong',()=>ws.alive=true);const wait=setTimeout(()=>{if(!p)ws.close(4001,'hello')},12000);ws.on('error',()=>{});
  ws.on('message',async(b,bin)=>{ws.alive=true;st.in++;st.bin+=b.length;if(now()-ra>1000){ra=now();rate=0}if(++rate>60){ws.close(4009,'flood');return}
    if(bin){if(p&&p.ws===ws&&b[0]===1)state(p,b);return}let m;try{m=JSON.parse(b)}catch{return}if(!m||typeof m!=='object')return;
    if(!p){if(m.t!=='hello'||busy)return;busy=true;if(m.v!==V){ws.close(4003,'version');return}const old=m.key&&users.get(m.id);
      if(old&&old.key===m.key){p=old;clearTimeout(wait);if(p.ws&&p.ws!==ws)p.ws.close(4010,'again');p.ws=ws;p.gone=0;p.send({t:'welcome',id:p.id,key:p.key,now:T(),region:REGION,back:!!p.room});if(p.room){const r=p.room;for(const o of r.P.values())o.sentTo?.delete(p.id);p.send({...r.info(p),change:1,back:1,at:p.s,slot:p.slot,now:T(),you:p.id,cards:[...r.P.values()].filter(x=>x!==p).map(x=>x.card(p)),talk:[]});r.tell({t:'here',slot:p.slot,on:1},p)}return}
      const i=/^[0-9a-f-]{36}$/.test(m.ticket||'')?await redeem(m.ticket):null;if(!i||!i.ok){ws.close(i?4004:4005,i?'pass':'accounts');return}if(ws.readyState!==1)return;clearTimeout(wait);const o=users.get(i.me.id);if(o){leave(o,'left');o.send({t:'out',why:'elsewhere'});o.ws?.close(4010,'elsewhere')}
      p=new Player(ws,i);users.set(p.id,p);st.peak=Math.max(st.peak,users.size);p.send({t:'welcome',id:p.id,key:p.key,now:T(),region:REGION});return}
    if(p.ws!==ws)return;if(m.t!=='ping'&&!p.ctl.take())return;if(Object.hasOwn(DO,m.t))try{DO[m.t](p,m)}catch(e){log('error',m.t,e.message)}});
  ws.on('close',()=>{clearTimeout(wait);const k=ips.get(ip)-1;if(k>0)ips.set(ip,k);else ips.delete(ip);if(p&&p.ws===ws){p.ws=null;if(p.room){p.gone=now();p.room.tell({t:'here',slot:p.slot,on:0},p)}else users.delete(p.id)}})});
const pulse=setInterval(()=>{for(const w of wss.clients){if(!w.alive){w.terminate();continue}w.alive=false;w.ping()}},15000);
const stop=()=>{log('stopping');for(const w of wss.clients)w.close(1012,'restart');clearInterval(beat);clearInterval(care);clearInterval(pulse);setTimeout(()=>process.exit(0),400)};process.on('SIGTERM',stop);process.on('SIGINT',stop);process.on('uncaughtException',e=>log('fault',e.stack));process.on('unhandledRejection',e=>log('fault',e));
srv.listen(PORT,()=>log(`Quiet Racers game server on ${PORT}, ${REGION}, ${rooms.size} public servers`));
