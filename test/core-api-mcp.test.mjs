import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {createXDLiveBridge} from '../dist/live.js';
const catalog=JSON.parse(fs.readFileSync(new URL('../data/core-api-methods.json',import.meta.url),'utf8'));
test('every documented core endpoint is discoverable and queues its own native method through MCP',async()=>{
 const bridge=createXDLiveBridge({port:0,token:'routing-test'});await bridge.start();
 const headers={authorization:'Bearer routing-test','content-type':'application/json'};
 const base=`http://127.0.0.1:${bridge.port}`;
 await fetch(base+'/v1/state',{method:'POST',headers,body:JSON.stringify({document:{name:'Routing fixture'},layers:[]})});
 const p=spawn(process.execPath,['dist/index.js'],{env:{...process.env,XD_MCP_BRIDGE_PORT:String(bridge.port),XD_MCP_BRIDGE_TOKEN:'routing-test'},stdio:['pipe','pipe','pipe']});
 let buffer='',nextId=1;const pending=new Map();
 p.stdout.on('data',data=>{buffer+=data;let n;while((n=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,n);buffer=buffer.slice(n+1);if(!line.trim())continue;const m=JSON.parse(line);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}}});
 function call(method,params){const id=nextId++;let timeout;return Promise.race([new Promise(resolve=>{pending.set(id,resolve);p.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('MCP timeout')),5000)})]).finally(()=>clearTimeout(timeout));}
 try {
  await call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'routing-test',version:'1'}});
  p.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const listed=await call('tools/list',{});assert.equal(listed.result.tools.length,168);
  for(const entry of catalog.entries){
   assert.ok(listed.result.tools.some(t=>t.name===entry.tool));
   const args=entry.defaultTarget?{args:[]}:{target:{$handle:'fixture'},args:[]};
   const response=await call('tools/call',{name:entry.tool,arguments:args});
   assert.ok(!response.error&&!response.result.isError,entry.tool);
   const polled=await (await fetch(base+'/v1/poll',{headers})).json();
   const operation=polled.command.operation;const last=operation.program.steps.at(-1);
   assert.equal(operation.type,'official_api');
   assert.deepEqual(last.path,entry.kind==='constructor'?[entry.owner]:entry.member.split('.'));
   assert.equal(last.action,entry.kind==='constructor'?'construct':'call');
   assert.deepEqual(last.target,entry.defaultTarget??{$handle:'fixture'});
   await fetch(base+'/v1/complete',{method:'POST',headers,body:JSON.stringify({id:polled.command.id,result:{routingOnly:true}})});
  }
 }finally{p.kill();await bridge.close();}
});
