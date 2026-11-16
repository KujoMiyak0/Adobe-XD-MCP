import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCoreAPIProgram,coreAPIs} from '../dist/core-api.js';
test('exports all 145 separately named methods and 10 documented constructors',()=>{
 assert.equal(coreAPIs.filter(x=>x.kind==='method').length,145);
 assert.equal(coreAPIs.filter(x=>x.kind==='constructor').length,10);
 assert.equal(new Set(coreAPIs.map(x=>x.tool)).size,155);
});
test('nested assets methods retain the native receiver and argument order',()=>{
 const def=coreAPIs.find(x=>x.owner==='assets'&&x.member==='colors.add');
 const op=buildCoreAPIProgram(def,{args:[[{name:'Accent',color:{$handle:'c'}}]]});
 const step=op.program.steps.at(-1);
 assert.deepEqual(step.target,{$module:'assets'});assert.deepEqual(step.path,['colors','add']);
 assert.deepEqual(step.args,[[{name:'Accent',color:{$handle:'c'}}]]);
});
test('instance targets, setup and result selection are preserved',()=>{
 const def=coreAPIs.find(x=>x.owner==='Color'&&x.member==='toHex');
 assert.throws(()=>buildCoreAPIProgram(def,{args:[]}),/target/);
 const op=buildCoreAPIProgram(def,{target:{$handle:'c'},args:[true],returns:{$ref:'result'}});
 assert.deepEqual(op.program.steps.at(-1).target,{$handle:'c'});
 assert.equal(op.program.returnReference,false);
});
test('editDocument wrapper uses a panel context and constructors return references',()=>{
 const edit=coreAPIs.find(x=>x.owner==='application'&&x.member==='editDocument');
 assert.equal(buildCoreAPIProgram(edit,{args:[]}).context,'panel');
 const ctor=coreAPIs.find(x=>x.owner==='Color'&&x.kind==='constructor');
 const op=buildCoreAPIProgram(ctor,{args:['#123456']});
 assert.equal(op.program.steps.at(-1).action,'construct');assert.equal(op.program.returnReference,true);
});

test('Matrix3D.newFrom targets the native static method despite the documentation instance label',()=>{
 const def=coreAPIs.find(x=>x.owner==='Matrix3D'&&x.member==='newFrom');
 const op=buildCoreAPIProgram(def,{args:[{$handle:'matrix'}]});
 assert.deepEqual(op.program.steps.at(-1).target,{$module:'scenegraph',path:['Matrix3D']});
 assert.deepEqual(op.program.steps.at(-1).path,['newFrom']);
});
