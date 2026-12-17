import type { JSONType } from "zod/v4";
import { readFileSync } from "node:fs";
import type { XDLiveCommandOperation } from "./live.js";
export type CoreAPI = {tool:string;owner:string;member:string;kind:"method"|"constructor";defaultTarget:JSONType;path:string[];context:"edit"|"panel";signature:string;summary:string;url:string;documentation:string};
export const coreAPIs: CoreAPI[] = JSON.parse(readFileSync(new URL("../data/core-api-methods.json",import.meta.url),"utf8")).entries;
type Call = {target?:JSONType;args?:JSONType[];setup?:Record<string,JSONType>[];returns?:JSONType;context?:"edit"|"panel"};
export function buildCoreAPIProgram(def:CoreAPI,call:Call): Extract<XDLiveCommandOperation,{type:"official_api"}> {
  const target = def.defaultTarget ?? call.target;
  if (target === undefined || target === null) throw new Error(`${def.owner}.${def.member} requires target: use a $node GUID, $handle, or a setup $ref.`);
  if (def.owner === "application" && def.member === "editDocument" && call.context === "edit") throw new Error("editDocument must run in panel context; nesting edit batches is not supported.");
  return {type:"official_api",label:`${def.owner}.${def.member}`,context:call.context ?? def.context,program:{
    steps:[...(call.setup ?? []),{action:def.kind === "constructor" ? "construct" : "call",target,path:def.path,args:call.args ?? [],saveAs:"result"}],
    returns:call.returns === undefined ? {$ref:"result"} : call.returns,returnReference:call.returns === undefined
  }};
}
