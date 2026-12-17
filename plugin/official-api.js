// Native references belong to this loaded plugin instance; reload invalidates them.
const nativeHandles = new Map();
const handlePrefix = Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
let nextHandle = 0;
function retainNative(value, documentGuid) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
  let id;
  nativeHandles.forEach(function (entry, key) {
    if (entry.value === value && entry.documentGuid === documentGuid) id = key;
  });
  if (!id) {
    id = handlePrefix + "_" + (++nextHandle);
    nativeHandles.set(id, { value: value, documentGuid: documentGuid });
    if (nativeHandles.size > 512) nativeHandles.delete(nativeHandles.keys().next().value);
  }
  const result = { $handle: id, type: value.constructor && value.constructor.name || typeof value };
  if (typeof value.guid === "string") result.guid = value.guid;
  return result;
}
function runAPIProgram(program, context) {
  const variables = Object.create(null);
  function path(value) {
    const parts = value || [];
    if (!Array.isArray(parts) || parts.length > 32 || parts.some(function (p) { return (typeof p !== "string" && typeof p !== "number") || ["__proto__", "prototype", "constructor"].indexOf(p) >= 0; })) throw new Error("无效的属性路径。");
    return parts;
  }
  function resolve(value, vars, depth) {
    if (depth > 24) throw new Error("参数嵌套超过限制。");
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(function (v) { return resolve(v, vars, depth + 1); });
    let object;
    if (Object.prototype.hasOwnProperty.call(value, "$ref")) {
      if (!(value.$ref in vars)) throw new Error("未知对象引用：" + value.$ref);
      object = vars[value.$ref];
    } else if (Object.prototype.hasOwnProperty.call(value, "$handle")) {
      if (!nativeHandles.has(value.$handle)) throw new Error("原生对象引用已失效；请重新创建对象或读取图层。");
      const entry = nativeHandles.get(value.$handle);
      if (entry.documentGuid !== context.documentGuid) throw new Error("原生对象引用不属于当前文档，请在当前文档中重新获取。");
      object = entry.value;
    } else if (value.$module) object = context.require(value.$module);
    else if (value.$node) object = context.require("scenegraph").getNodeByGUID(value.$node);
    else if (value.$global) {
      if (["selection", "root", "document", "window"].indexOf(value.$global) < 0) throw new Error("未知上下文对象。");
      object = context[value.$global];
    } else {
      const result = {};
      Object.keys(value).forEach(function (key) {
        if (["__proto__", "constructor", "prototype"].indexOf(key) >= 0) throw new Error("无效的参数键。");
        result[key] = resolve(value[key], vars, depth + 1);
      });
      return result;
    }
    path(value.path).forEach(function (key) { if (object == null) throw new Error("属性路径指向空对象。"); object = object[key]; });
    return object;
  }
  function execute(step, vars) {
    const target = step.target === undefined ? undefined : resolve(step.target, vars, 0);
    const parts = path(step.path);
    let owner = target;
    parts.slice(0, -1).forEach(function (key) { owner = owner[key]; });
    const key = parts[parts.length - 1];
    const member = parts.length ? owner[key] : target;
    const args = resolve(step.args || [], vars, 0);
    if (step.action === "get") return member;
    if (step.action === "set") {
      if (!parts.length) throw new Error("设置属性必须提供 path。");
      owner[key] = resolve(step.value, vars, 0);
      return owner[key];
    }
    if (step.action === "call") {
      if (typeof member !== "function") throw new Error("目标不是可调用的方法。");
      return member.apply(parts.length ? owner : undefined, args);
    }
    if (step.action === "construct") {
      if (typeof member !== "function") throw new Error("目标不是构造函数。");
      return Reflect.construct(member, args);
    }
    if (step.action === "inspect") {
      if (member == null) return null;
      const seen = Object.create(null); const output = [];
      let current = step.instanceMembers && typeof member === "function" ? member.prototype : member;
      for (let level = 0; current && level < 5; level++, current = Object.getPrototypeOf(current)) {
        Object.getOwnPropertyNames(current).forEach(function (name) {
          if (seen[name] || ["constructor", "__proto__", "prototype"].indexOf(name) >= 0) return;
          seen[name] = true;
          const descriptor = Object.getOwnPropertyDescriptor(current, name);
          output.push({name:name, kind:descriptor.get || descriptor.set ? "accessor" : typeof descriptor.value, writable:!!descriptor.writable, setter:!!descriptor.set});
        });
      }
      return output.slice(0, 1000);
    }
    if (step.action === "callback") {
      return function () {
        const local = Object.create(vars);
        local.arguments = Array.prototype.slice.call(arguments);
        let result;
        step.steps.forEach(function (nested) { result = execute(nested, local); if (nested.saveAs) local[nested.saveAs] = result; });
        return step.returns === undefined ? result : resolve(step.returns, local, 0);
      };
    }
    throw new Error("未知 API 操作：" + step.action);
  }
  function validate(steps, depth) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 200 || depth > 8) throw new Error("API 步骤数量或嵌套深度无效。");
    steps.forEach(function (step) {
      if (["get","set","call","construct","inspect","callback"].indexOf(step.action) < 0) throw new Error("无效的 API 操作。");
      path(step.path);
      if (step.saveAs && !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(step.saveAs)) throw new Error("无效的引用名称。");
      if (step.action === "callback") validate(step.steps, depth + 1);
    });
  }
  return (async function () {
    validate(program.steps, 0);
    let result;
    for (let i = 0; i < program.steps.length; i++) {
      const step = program.steps[i];
      try {
        result = execute(step, variables);
        if (result && typeof result.then === "function") result = await result;
        if (step.saveAs) variables[step.saveAs] = result;
      }
      catch (error) { throw new Error("API 步骤 " + (i + 1) + "：" + error.message); }
    }
    if (program.returns !== undefined) result = resolve(program.returns, variables, 0);
    if (program.returnReference) return retainNative(result === undefined ? null : result, context.documentGuid);
    let json;
    try { json = JSON.stringify(result === undefined ? null : result); }
    catch (error) { throw new Error("返回值必须为 JSON；请返回属性或 guid，避免原生对象和循环引用。"); }
    if (!json || json.length > 262144) throw new Error("返回值超过 256 KiB 字符限制。");
    return JSON.parse(json);
  })();
}
module.exports = { runAPIProgram: runAPIProgram };
