// The game server on a computer with Node: node index.mjs   (PORT, REGION, MAX_CONN, SUPABASE_URL, SUPABASE_KEY, see README.md)
import http from 'http'; import fs from 'fs'; import {WebSocketServer} from 'ws'; import {game} from './core.mjs';
const env=process.env, PORT=+env.PORT||10000, log=(...a)=>console.log(new Date().toISOString(),...a);
if(!env.SUPABASE_URL||!env.SUPABASE_KEY){console.error('SUPABASE_URL and SUPABASE_KEY are needed');process.exit(1)}
const g=game(env,JSON.parse(fs.readFileSync(new URL('./cars.json',import.meta.url))),log);
const srv=http.createServer((q,a)=>{if(q.url==='/health'){a.setHeader('Content-Type','application/json');a.end(JSON.stringify({...g.health(),mem:Math.round(process.memoryUsage().rss/1048576)}));return}a.setHeader('Content-Type','text/plain');a.end('Quiet Racers game server')});
const wss=new WebSocketServer({server:srv,maxPayload:4096,perMessageDeflate:false});
wss.on('connection',(ws,q)=>{const c=g.join(ws,String(q.headers['x-forwarded-for']||q.socket.remoteAddress).split(',')[0].trim());ws.gone=c.close;ws.on('error',()=>{});ws.on('message',(b,bin)=>c.message(b,bin));ws.on('close',()=>c.close())});
const clocks=[setInterval(g.beat,g.TICK),setInterval(g.care,1000),setInterval(g.pulse,5000)];
const stop=()=>{log('stopping');for(const w of wss.clients)w.close(1012,'restart');clocks.forEach(clearInterval);setTimeout(()=>process.exit(0),400)};process.on('SIGTERM',stop);process.on('SIGINT',stop);process.on('uncaughtException',e=>log('fault',e.stack));process.on('unhandledRejection',e=>log('fault',e));
srv.listen(PORT,()=>log(`Quiet Racers game server on ${PORT}`));
