import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const code=fs.readFileSync(new URL("../plugin/main.js",import.meta.url),"utf8")+"\nmodule.exports.testExecute=executeOperation; module.exports.testValidate=validateOperation;";
function setup(nodes) {
 const scene={getNodeByGUID:id=>nodes[id],Color:class Color {constructor(v){this.value=v}},Rectangle:class Rectangle{},Ellipse:class Ellipse{},Text:class Text{}};
 const ctx={module:{exports:{}},require:()=>({}),setInterval:()=>{},console}; vm.runInNewContext(code,ctx);
 return {api:ctx.module.exports,scene};
}
test("updates text family style size and line spacing",()=>{ const t={constructor:{name:"Text"}};const {api,scene}=setup({a:t}); const op={type:"set_text_style",targetGuid:"a",fontFamily:"PingFang SC",fontStyle:"Regular",fontSize:17,lineSpacing:22};api.testValidate(op,scene,{});api.testExecute(op,{},scene,{});assert.equal(t.fontFamily,"PingFang SC");assert.equal(t.fontSize,17);assert.equal(t.lineSpacing,22);});
test("changes rectangle corners and disables image fill without removing it",()=>{const image={fill:{image:true},fillEnabled:true,setAllCornerRadii(v){this.radius=v},constructor:{name:"Rectangle"}};const {api,scene}=setup({a:image});for(const op of [{type:"set_corner_radius",targetGuid:"a",radius:8},{type:"set_fill_enabled",targetGuid:"a",enabled:false}]){api.testValidate(op,scene,{});api.testExecute(op,{},scene,{});}assert.equal(image.radius,8);assert.equal(image.fillEnabled,false);assert.deepEqual(image.fill,{image:true});});
test("groups or duplicates only the specified selected nodes",()=>{const a={},b={};const {api,scene}=setup({a,b});const selection={items:[]};const grouped={};api.testExecute({type:"group_nodes",targetGuids:["a","b"],name:"Cards"},selection,scene,{group(){selection.items=[grouped]}});assert.equal(grouped.name,"Cards");let seen;api.testExecute({type:"duplicate_artboard",targetGuid:"a"},selection,scene,{duplicate(){seen=selection.items[0]}});assert.equal(seen,a);});
