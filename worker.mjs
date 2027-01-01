// The game server on Cloudflare. One Durable Object holds all rooms; it sleeps when nobody is connected and wakes at once.
import {DurableObject} from 'cloudflare:workers'; import {Buffer} from 'node:buffer'; import CARS from './cars.json'; import {game} from './core.mjs';
export class World extends DurableObject{
  constructor(ctx,env){super(ctx,env);this.g=game(env,CARS);this.clocks=null}
  run(){if(!this.clocks)this.clocks=[setInterval(()=>this.g.beat(),this.g.TICK),setInterval(()=>{this.g.care();if(!this.g.live.size&&!this.g.users.size){this.clocks.forEach(clearInterval);this.clocks=null}},1000),setInterval(()=>this.g.pulse(),5000)]}
  async fetch(q){
    if(q.headers.get('Upgrade')?.toLowerCase()!=='websocket')return Response.json(this.g.health());
    const [client,ws]=Object.values(new WebSocketPair());ws.accept();ws.binaryType='arraybuffer';
    const s={get readyState(){return ws.readyState},bufferedAmount:0,send(x){try{ws.send(x)}catch{}},close(c,w){try{ws.close(c,w)}catch{}}};
    const c=this.g.join(s,q.headers.get('CF-Connecting-IP')||'?');s.gone=c.close;this.run();
    ws.addEventListener('message',e=>{const t=typeof e.data==='string';const n=t?e.data.length:e.data.byteLength;if(n>4096){s.close(1009,'big');return}this.ctx.waitUntil(Promise.resolve(c.message(t?e.data:Buffer.from(e.data),!t)))});
    ws.addEventListener('close',()=>{try{ws.close()}catch{}c.close()});ws.addEventListener('error',()=>c.close());
    return new Response(null,{status:101,webSocket:client})}
}
export default{async fetch(q,env){
  const u=new URL(q.url);if(q.headers.get('Upgrade')?.toLowerCase()!=='websocket'&&u.pathname!=='/health')return new Response('Quiet Racers game server');
  return env.WORLD.get(env.WORLD.idFromName('asia'),{locationHint:'apac'}).fetch(q)}};
