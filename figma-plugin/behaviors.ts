import { bound, coded, indexDoc, type Package, type Wire } from "../src/figma/model.js";
import { rgba } from "./drawing.js";

type Lookup = Map<string, SceneNode>;
export function trigger(w: Wire): Trigger {
  switch (w.trigger) {
    case "ON_CLICK":
    case "ON_DRAG":
    case "ON_PRESS":
    case "ON_HOVER":
      return { type: w.trigger };
    case "AFTER_TIMEOUT":
      return { type: w.trigger, timeout: Math.max(0.001, w.delay ?? 0) };
    case "ON_KEY_DOWN":
      if (!w.key?.length) throw Error("Missing keyCodes");
      return { type: w.trigger, device: "KEYBOARD", keyCodes: w.key };
    case "MOUSE_ENTER":
    case "MOUSE_LEAVE":
      return { type: w.trigger, delay: w.delay ?? 0, deprecatedVersion: false };
    case "MOUSE_DOWN":
    case "MOUSE_UP":
      return { type: w.trigger, delay: w.delay ?? 0 };
    default:
      throw Error("Unmapped trigger " + w.trigger);
  }
}
export function transition(w: Wire): Transition | null {
  const kind = (w.transition ?? "none").replace(/[- ]/g, "_").toUpperCase(),
    duration = bound(w.duration ?? 0.3, 0, 10);
  if (!duration || ["NONE", "INSTANT"].includes(kind)) return null;
  const ease = (w.easing ?? "ease-out").toUpperCase().replace(/-/g, "_");
  const easing: Easing = {
    type:
      ease === "EASE_IN_OUT" || ease === "EASE_IN_AND_OUT"
        ? "EASE_IN_AND_OUT"
        : ease === "EASE_IN"
          ? "EASE_IN"
          : ease === "LINEAR"
            ? "LINEAR"
            : "EASE_OUT",
  };
  if (
    [
      "DISSOLVE",
      "FADE",
      "CROSS_FADE",
      "SMART_ANIMATE",
      "AUTO_ANIMATE",
      "AUTO_ANIMATION",
      "SCROLL_ANIMATE",
    ].includes(kind)
  ) {
    return {
      type: kind.includes("ANIMAT") ? (kind.includes("SCROLL") ? "SCROLL_ANIMATE" : "SMART_ANIMATE") : "DISSOLVE",
      duration,
      easing,
    };
  }
  if (!/^(?:SLIDE|MOVE|PUSH)/.test(kind)) throw Error("Unmapped transition " + kind);
  const dir = (w.direction ?? kind).toUpperCase();
  return {
    type: kind.startsWith("PUSH")
      ? "PUSH"
      : kind.startsWith("MOVE")
        ? kind.includes("OUT")
          ? "MOVE_OUT"
          : "MOVE_IN"
        : kind.includes("OUT")
          ? "SLIDE_OUT"
          : "SLIDE_IN",
    direction: dir.includes("RIGHT")
      ? "RIGHT"
      : /UP|TOP/.test(dir)
        ? "TOP"
        : /BOTTOM|DOWN/.test(dir)
          ? "BOTTOM"
          : "LEFT",
    duration,
    easing,
    matchLayers: false,
  };
}
function action(w: Wire, nodes: Lookup): Action {
  if (w.action === "BACK" || w.action === "CLOSE") return { type: w.action };
  if (!["NAVIGATE", "OVERLAY", "CHANGE_TO", "SCROLL_TO", "SWAP"].includes(w.action))
    throw Error("Unmapped action " + w.action);
  const target = w.to && nodes.get(w.to);
  if (!target) throw Error("Destination outside import " + (w.to ?? ""));
  if (w.action === "CHANGE_TO" && target.type !== "COMPONENT") throw Error("CHANGE_TO needs a component variant.");
  return {
    type: "NODE",
    navigation: w.action as Navigation,
    destinationId: target.id,
    transition: transition(w),
    ...(w.action === "OVERLAY" && w.position && target.type === "FRAME" && target.overlayPositionType === "MANUAL"
      ? { overlayRelativePosition: w.position }
      : {}),
    resetScrollPosition: !w.preserve,
  };
}
export async function wireUp(pkg: Package, nodes: Lookup, warnings: string[]) {
  const groups = new Map<string, Reaction[]>(),
    disabled: string[] = [],
    skipped: string[] = [];
  const add = (source: string, reaction: Reaction) => {
    const g = groups.get(source) ?? [];
    g.push(reaction);
    groups.set(source, g);
  };
  for (const w of pkg.document.wires) {
    if (w.enabled === false) {
      disabled.push(w.id);
      continue;
    }
    try {
      if (!nodes.has(w.source)) throw Error("Source not imported");
      if (w.reason) throw Error(w.reason);
      if (w.action === "CHANGE_TO" && pkg.settings.stateLinks === false) throw Error("State reactions disabled");
      const act = action(w, nodes);
      add(w.source, { trigger: trigger(w), actions: [act] });
      if (w.action === "OVERLAY" && w.position) {
        const note = act.type === "NODE" && act.overlayRelativePosition
          ? "Verify overlay backdrop and manual placement in preview."
          : `Check overlay placement. Figma uses its default position. Source offset (${w.position.x}, ${w.position.y}).`;
        warnings.push(w.id + " · " + note);
      }
    } catch (e) {
      skipped.push(w.id);
      warnings.push(w.id + " · " + coded(e));
    }
  }
  let applied = 0,
    failed = 0;
  for (const [id, reactions] of groups) {
    const node = nodes.get(id);
    try {
      if (!node || !("setReactionsAsync" in node)) throw Error("No reaction support");
      await node.setReactionsAsync(reactions);
      applied += reactions.length;
    } catch (e) {
      const valid: Reaction[] = [];
      for (const r of reactions)
        try {
          if (!node || !("setReactionsAsync" in node)) throw e;
          try {
            await node.setReactionsAsync([...valid, r]);
            valid.push(r);
          } catch (why) {
            const a = r.actions?.[0];
            if (r.trigger?.type !== "ON_DRAG" || a?.type !== "NODE" || a.navigation !== "NAVIGATE" || a.transition)
              throw why;
            const animated: Reaction = {
              trigger: r.trigger,
              actions: [{ ...a, transition: { type: "SMART_ANIMATE", duration: 0.3, easing: { type: "EASE_OUT" } } }],
            };
            await node.setReactionsAsync([...valid, animated]);
            valid.push(animated);
            warnings.push(id + " · ON_DRAG required SMART_ANIMATE (300 ms). Verify in presentation mode.");
          }
          applied++;
        } catch (why) {
          failed++;
          warnings.push(id + " · " + coded(why));
        }
    }
  }
  for (const start of pkg.document.starts) {
    const node = nodes.get(start);
    if (!node) {
      warnings.push("Missing flow start " + start);
      continue;
    }
    let page: BaseNode | null = node.parent;
    while (page && page.type !== "PAGE") page = page.parent;
    if (page?.type === "PAGE")
      try {
        if (!page.flowStartingPoints.some((p) => p.nodeId === node.id))
          page.flowStartingPoints = [...page.flowStartingPoints, { nodeId: node.id, name: "XD · " + node.name }];
      } catch (e) {
        warnings.push("Flow start " + start + " · " + coded(e));
      }
  }
  const experiment = await branchTrial(pkg, nodes, warnings);
  return { applied, failed, disabled, skipped, experiment };
}

async function branchTrial(pkg: Package, nodes: Lookup, warnings: string[]) {
  const requests = pkg.settings.branch;
  if (!pkg.settings.conditional || !requests?.length) return;
  const current = figma.currentPage,
    ix = indexDoc(pkg.document);
  const copies = new Map<string, SceneNode>(),
    done = new Set<string>();
  const result = { page: "", applied: 0, failed: 0 };
  try {
    const page = figma.createPage();
    result.page = page.id;
    page.name = "XD · Branches · " + pkg.batch.slice(0, 8);
    page.setSharedPluginData("xd_mcp", "role", "samples");
    await figma.setCurrentPageAsync(page);
    const collection = figma.variables.createVariableCollection("XD · Branches " + pkg.batch.slice(0, 8));
    const vars = new Map<string, Variable>();
    let right = 0;
    const trial = (id: string) => {
      const root = ix.board.get(id);
      const original = root && nodes.get(root);
      if (!root || !original) throw Error("Missing branch node " + id);
      if (!copies.has(root)) {
        const copy = original.type === "COMPONENT" ? original.createInstance() : original.clone();
        page.appendChild(copy);
        copy.x = right;
        copy.y = 0;
        right += copy.width + 120;
        copy.setSharedPluginData("xd_mcp", "role", "sample");
        copies.set(root, copy);
        if ("findAll" in copy)
          for (const child of copy.findAll(() => true)) {
            const source = child.getSharedPluginData("xd_mcp", "source");
            if (source) copies.set(source, child);
          }
      }
      const item = copies.get(id);
      if (!item) throw Error("No editable trial copy for " + id);
      return item;
    };
    for (const br of requests)
      try {
        if (done.has(br.source)) throw Error("Only one trial branch per source is allowed.");
        const src = trial(br.source),
          yes = trial(br.yes),
          no = trial(br.no);
        if (!("setReactionsAsync" in src)) throw Error("Branch node does not support reactions.");
        let v = vars.get(br.variable);
        if (!v) {
          v = figma.variables.createVariable(br.variable, collection, "BOOLEAN");
          v.setValueForMode(collection.defaultModeId, false);
          vars.set(br.variable, v);
        }
        const go = (node: SceneNode): Action => ({
          type: "NODE",
          destinationId: node.id,
          navigation: "NAVIGATE",
          transition: null,
        });
        const cond: Action = {
          type: "CONDITIONAL",
          conditionalBlocks: [
            {
              condition: {
                type: "VARIABLE_ALIAS",
                resolvedType: "BOOLEAN",
                value: figma.variables.createVariableAlias(v),
              },
              actions: [go(yes)],
            },
            { actions: [go(no)] },
          ],
        };
        await src.setReactionsAsync([
          ...src.reactions.filter((r) => r.trigger?.type !== "ON_CLICK"),
          { trigger: { type: "ON_CLICK" }, actions: [cond] },
        ]);
        done.add(br.source);
        result.applied++;
      } catch (e) {
        result.failed++;
        warnings.push("Trial " + br.source + " · " + coded(e));
      }
  } catch (e) {
    result.failed = requests.length - result.applied;
    warnings.push("Branch trials unavailable · " + coded(e));
  } finally {
    await figma.setCurrentPageAsync(current);
  }
  return result;
}

export async function styleSystem(pkg: Package, nodes: Lookup, warnings: string[]) {
  const config = pkg.settings,
    available = config.styles ? await figma.getLocalTextStylesAsync() : [],
    effects = config.styles ? await figma.getLocalEffectStylesAsync() : [];
  const vars = new Map<string, Variable>();
  let colors = 0,
    numeric = 0,
    styled = 0;
  if (config.themes?.length) {
    try {
      const coll = figma.variables.createVariableCollection("XD · Themes " + pkg.batch.slice(0, 8)),
        light = coll.defaultModeId;
      coll.renameMode(light, "Light");
      let dark: string;
      try {
        dark = coll.addMode("Dark");
      } catch (e) {
        // The new collection is still empty. Keep the original fills on single-mode plans.
        coll.remove();
        throw e;
      }
      function primitive(hex: string) {
        let v = vars.get(hex);
        if (v) return v;
        v = figma.variables.createVariable("base/" + hex.slice(1), coll, "COLOR");
        v.setValueForMode(light, rgba(hex));
        v.setValueForMode(dark, rgba(hex));
        vars.set(hex, v);
        return v;
      }
      for (const token of config.themes) {
        const v = figma.variables.createVariable("semantic/" + token.name, coll, "COLOR");
        v.setValueForMode(light, figma.variables.createVariableAlias(primitive(token.light)));
        v.setValueForMode(dark, figma.variables.createVariableAlias(primitive(token.dark)));
        for (const id of token.ids) {
          const node = nodes.get(id);
          if (
            !node ||
            !("fills" in node) ||
            node.fills === figma.mixed ||
            node.fills.length !== 1 ||
            node.fills[0].type !== "SOLID"
          )
            continue;
          try {
            node.fills = [figma.variables.setBoundVariableForPaint(node.fills[0], "color", v)];
            colors++;
          } catch (e) {
            warnings.push("Bind " + id + " · " + coded(e));
          }
        }
      }
      for (const id of config.darkBoards ?? []) {
        const n = nodes.get(id);
        if (n && "setExplicitVariableModeForCollection" in n) n.setExplicitVariableModeForCollection(coll, dark);
      }
    } catch (e) {
      warnings.push("Theme modes unavailable. Check mode limits. " + coded(e));
    }
  }
  let metrics: VariableCollection | undefined;
  for (const item of pkg.document.nodes) {
    const n = nodes.get(item.id);
    if (!n) continue;
    try {
      if (
        config.styles &&
        n.type === "TEXT" &&
        n.fontName !== figma.mixed &&
        n.fontSize !== figma.mixed &&
        n.letterSpacing !== figma.mixed &&
        n.lineHeight !== figma.mixed
      ) {
        const face = n.fontName,
          spec = n.fontSize;
        const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
        let style = available.find(
          (t) =>
            t.fontName.family === face.family &&
            t.fontName.style === face.style &&
            t.fontSize === spec &&
            equal(t.lineHeight, n.lineHeight) &&
            equal(t.letterSpacing, n.letterSpacing)
        );
        if (!style) {
          style = figma.createTextStyle();
          style.name = "XD/" + face.family + "/" + face.style + "/" + spec + "-" + available.length;
          style.fontName = face;
          style.fontSize = spec;
          style.lineHeight = n.lineHeight;
          style.letterSpacing = n.letterSpacing;
          available.push(style);
        }
        await n.setTextStyleIdAsync(style.id);
        styled++;
      }
      if (config.styles && "effects" in n && n.effects.length && "setEffectStyleIdAsync" in n) {
        let style = effects.find((v) => JSON.stringify(v.effects) === JSON.stringify(n.effects));
        if (!style) {
          style = figma.createEffectStyle();
          style.name = "XD/Effects/" + (effects.length + 1);
          style.effects = n.effects;
          effects.push(style);
        }
        await n.setEffectStyleIdAsync(style.id);
        styled++;
      }
      if (config.numericVariables && "setBoundVariable" in n) {
        const fields = [
          "cornerRadius",
          "paddingTop",
          "paddingRight",
          "paddingBottom",
          "paddingLeft",
          "itemSpacing",
        ] as const;
        for (const field of fields) {
          if (!(field in n)) continue;
          const val = (n as unknown as Record<string, unknown>)[field];
          if (typeof val !== "number" || val <= 0) continue;
          metrics ??= figma.variables.createVariableCollection("XD · Metrics " + pkg.batch.slice(0, 8));
          const key = (field === "cornerRadius" ? "radius/" : "space/") + val;
          let v = vars.get(key);
          if (!v) {
            v = figma.variables.createVariable(key, metrics, "FLOAT");
            v.setValueForMode(metrics.defaultModeId, val);
            vars.set(key, v);
          }
          n.setBoundVariable(field, v);
          numeric++;
        }
      }
    } catch (e) {
      warnings.push("Style " + item.id + " · " + coded(e));
    }
  }
  return { colors, numeric, styled };
}
