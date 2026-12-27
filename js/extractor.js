(function (global) {
  "use strict";

  const { decodeConstOp, nodeKey } = global.EqSatEGraph;

  const DEFAULT_COST_MODEL = {
    div: 10,
    mul: 4,
    shift: 1,
    add: 1,
    bitwise: 1,
    bool: 1,
    unary: 1,
    const: 0,
    var: 0
  };

  function opCost(op, model) {
    const m = model || DEFAULT_COST_MODEL;
    if (op === "/") {
      return m.div;
    }
    if (op === "*") {
      return m.mul;
    }
    if (op === "<<" || op === ">>") {
      return m.shift;
    }
    if (op === "+" || op === "-") {
      return m.add;
    }
    if (op === "&" || op === "|" || op === "^") {
      return m.bitwise;
    }
    if (op === "and" || op === "or") {
      return m.bool;
    }
    if (op === "neg" || op === "bnot" || op === "not") {
      return m.unary;
    }
    if (op.indexOf("var:") === 0) {
      return m.var;
    }
    return m.const;
  }

  function nodeToAst(node, chosenNodeByClass, classById, visiting) {
    if (node.args.length === 0) {
      const c = decodeConstOp(node.op);
      if (c) {
        return c;
      }
      if (node.op.indexOf("var:") === 0) {
        return { kind: "var", name: node.op.slice(4) };
      }
      return { kind: "var", name: node.op };
    }
    const args = [];
    for (let i = 0; i < node.args.length; i += 1) {
      const cid = node.args[i];
      if (visiting.has(cid)) {
        return { kind: "var", name: "c" + cid };
      }
      visiting.add(cid);
      const childNode = chosenNodeByClass.get(cid);
      args.push(childNode ? nodeToAst(childNode, chosenNodeByClass, classById, visiting) : { kind: "var", name: "c" + cid });
      visiting.delete(cid);
    }
    return { kind: "op", op: node.op, args: args };
  }

  function extract(source, rootId, costModel) {
    const model = costModel || DEFAULT_COST_MODEL;
    const isSnapshot = Array.isArray(source.classes);
    const classList = isSnapshot ? source.classes : Array.from(source.classes.values());
    const classById = new Map();
    const resolve = isSnapshot ? (id) => id : (id) => source.uf.find(id);
    const costs = new Map();
    const chosenNodeByClass = new Map();

    for (let i = 0; i < classList.length; i += 1) {
      const cls = classList[i];
      classById.set(cls.id, cls);
      costs.set(cls.id, Infinity);
    }

    // Fixed-point relaxation naturally ignores cyclic derivations until a finite leaf exists.
    let changed = true;
    let passes = 0;
    while (changed && passes < classList.length + 12) {
      changed = false;
      passes += 1;
      for (let i = 0; i < classList.length; i += 1) {
        const cls = classList[i];
        let bestCost = costs.get(cls.id);
        let bestNode = chosenNodeByClass.get(cls.id) || null;
        for (let j = 0; j < cls.nodes.length; j += 1) {
          const n = cls.nodes[j];
          let total = opCost(n.op, model);
          let feasible = true;
          for (let a = 0; a < n.args.length; a += 1) {
            const argCost = costs.get(resolve(n.args[a]));
            if (argCost === undefined || !Number.isFinite(argCost)) {
              feasible = false;
              break;
            }
            total += argCost;
          }
          if (feasible && total < bestCost) {
            bestCost = total;
            bestNode = { op: n.op, args: n.args.map(resolve) };
          }
        }
        if (bestCost < costs.get(cls.id)) {
          costs.set(cls.id, bestCost);
          chosenNodeByClass.set(cls.id, bestNode);
          changed = true;
        }
      }
    }

    const rId = resolve(rootId);
    const rootNode = chosenNodeByClass.get(rId);
    const ast = rootNode
      ? nodeToAst(rootNode, chosenNodeByClass, classById, new Set([rId]))
      : { kind: "var", name: "c" + rId };

    const chosenClasses = new Set();
    const chosenNodeKeys = new Set();
    const chosenEdges = new Set();

    function markChosen(cid) {
      const id = resolve(cid);
      if (chosenClasses.has(id)) {
        return;
      }
      chosenClasses.add(id);
      const n = chosenNodeByClass.get(id);
      if (!n) {
        return;
      }
      const k = id + ":" + nodeKey(n.op, n.args);
      chosenNodeKeys.add(k);
      for (let i = 0; i < n.args.length; i += 1) {
        const target = resolve(n.args[i]);
        chosenEdges.add(k + "->" + target);
        markChosen(target);
      }
    }
    markChosen(rId);

    return {
      ast: ast,
      cost: costs.get(rId),
      classCosts: costs,
      chosenNodeByClass: chosenNodeByClass,
      chosenClasses: chosenClasses,
      chosenNodeKeys: chosenNodeKeys,
      chosenEdges: chosenEdges
    };
  }

  global.EqSatExtractor = {
    DEFAULT_COST_MODEL: DEFAULT_COST_MODEL,
    opCost: opCost,
    extract: extract
  };
})(window);
