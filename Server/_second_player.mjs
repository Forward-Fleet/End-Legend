import WebSocket from 'ws';
let readied=false;
const ws=new WebSocket('ws://127.0.0.1:25565','end-legend.v1');
ws.on('open',()=>ws.send(JSON.stringify({type:'ClientHello',protocolVersion:'27.0.0-beta'})));
ws.on('message',d=>{
  const m=JSON.parse(d);
  if(m.type==='ServerHello') ws.send(JSON.stringify({type:'EnterRoom',roomId:'1',name:'对手'}));
  if(m.type==='RoomJoined' && !readied){ readied=true; ws.send(JSON.stringify({type:'Ready',ready:true})); }
});
setInterval(()=>{},10000);
