import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx={module:{exports:{}}};
vm.runInNewContext(fs.readFileSync(new URL('../plugin/official-api.js',import.meta.url),'utf8'),ctx);
const {runAPIProgram}=ctx.module.exports;
const ref=name=>({$ref:name});
test('native API program preserves constructors, method binding, callbacks and awaits',async()=>{
 const modules={scenegraph:{Rectangle:class Rectangle{width=0;move(x){this.width+=x}}},application:{async values(a,fn){return a.map(fn)}}};
 const result=await runAPIProgram({steps:[
 {action:'construct',target:{$module:'scenegraph'},path:['Rectangle'],saveAs:'r'},
 {action:'set',target:ref('r'),path:['width'],value:430},
 {action:'call',target:ref('r'),path:['move'],args:[2]},
 {action:'callback',steps:[{action:'get',target:{$ref:'arguments',path:[0]}}],saveAs:'identity'},
 {action:'call',target:{$module:'application'},path:['values'],args:[[1,2],ref('identity')],saveAs:'values'}],returns:{width:{$ref:'r',path:['width']},values:ref('values')}},{require:n=>modules[n]});
 assert.equal(JSON.stringify(result),'{"width":432,"values":[1,2]}');
});
test('rejects invalid actions, prototype traversal, missing references and circular results',async()=>{
 await assert.rejects(runAPIProgram({steps:[{action:'eval'}]},{}),/无效/);
 await assert.rejects(runAPIProgram({steps:[{action:'get',path:['__proto__']}]},{}),/路径/);
 await assert.rejects(runAPIProgram({steps:[{action:'get',target:ref('missing')}]},{}),/步骤 1/);
 const cyclic={};cyclic.self=cyclic;
 await assert.rejects(runAPIProgram({steps:[{action:'get',target:{$global:'root'}}]},{root:cyclic}),/JSON/);
});
test('inspects native members without invoking getters',async()=>{
 const node={get bad(){throw Error('getter ran')},method(){}};
 const result=await runAPIProgram({steps:[{action:'inspect',target:{$global:'root'}}]},{root:node});
 assert.ok(result.some(m=>m.name==='bad'&&m.kind==='accessor'));
});
test('panel waits for async API execution even if editDocument returns undefined',async()=>{
 const main=fs.readFileSync(new URL('../plugin/main.js',import.meta.url),'utf8');
 const completions=[];let release;const app={editDocument(options,fn){fn({},{});},wait(){return new Promise(r=>release=r);}};
 const modules={scenegraph:{selection:{},root:{}},commands:{},'./official-api':{runAPIProgram},application:app};
 const context={module:{exports:{}},require:n=>modules[n],document:{},window:{},setInterval(){},console,record:v=>completions.push(v)};
 vm.runInNewContext(main+'\nrender=function(){};bridgeFetch=function(path,options){record(JSON.parse(options.body));return Promise.resolve({ok:true});};pending=[{id:"probe",operation:{type:"official_api",context:"edit",label:"Test",program:{steps:[{action:"call",target:{$module:"application"},path:["wait"]}]}}}];module.exports.apply=applyNext;',context);
 context.module.exports.apply();assert.equal(completions.length,0);release({ok:true});await new Promise(r=>setTimeout(r,0));assert.equal(completions[0].result.value.ok,true);
});

test('native object handles survive between API jobs and reject stale references',async()=>{
 const native={width:12,add(value){this.width+=value;return this.width}};
 const handle=await runAPIProgram({steps:[{action:'get',target:{$global:'root'}}],returnReference:true},{root:native});
 assert.equal(typeof handle.$handle,'string');
 const result=await runAPIProgram({steps:[{action:'call',target:{$handle:handle.$handle},path:['add'],args:[5]}]},{});
 assert.equal(result,17);
 await assert.rejects(runAPIProgram({steps:[{action:'get',target:{$handle:'expired'}}]},{}),/引用/);
});
test('synchronous setup preserves the UI event call stack for editDocument',async()=>{
 let entered=false;
 const execution=runAPIProgram({steps:[{action:'callback',steps:[{action:'get',target:{$global:'root'}}],saveAs:'handler'},{action:'call',target:{$module:'application'},path:['editDocument'],args:[{$ref:'handler'}]}]}, {root:1,require:()=>({editDocument(fn){entered=true;return fn();}})});
 assert.equal(entered,true);assert.equal(await execution,1);
});
test('inspects class instance methods without constructing or editing artwork',async()=>{
 class Native { method(){} }
 const members=await runAPIProgram({steps:[{action:'inspect',target:{$global:'root'},instanceMembers:true}]},{root:Native});
 assert.ok(members.some(m=>m.name==='method'&&m.kind==='function'));
});
