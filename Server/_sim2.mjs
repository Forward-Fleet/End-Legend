import WebSocket from 'ws';
function mk(name){
  return new Promise(res=>{
    const ws=new WebSocket('ws://127.0.0.1:25565','end-legend.v1');
    const log=[];
    ws.on('open',()=>ws.send(JSON.stringify({type:'ClientHello',protocolVersion:'27.0.0-beta'})));
    ws.on('message',d=>{
      const m=JSON.parse(d);
      log.push(m.type);
      if(m.type==='ServerHello') ws.send(JSON.stringify({type:'EnterRoom',roomId:'1',name}));
      if(m.type==='RoomJoined') ws.send(JSON.stringify({type:'Ready',ready:true}));
    });
    ws.on('close',c=>log.push('CLOSE:'+c));
    ws.on('error',e=>log.push('ERR:'+e.message));
    setTimeout(()=>res({ws,log,name}),1200);
  });
}
const a=await mk('A'), b=await mk('B');
await new Promise(r=>setTimeout(r,800));
a.ws.send(JSON.stringify({type:'StartGame'}));
await new Promise(r=>setTimeout(r,1500));
console.log('A log:',a.log.slice(-8));
console.log('B log:',b.log.slice(-8));
a.ws.close();b.ws.close();
