(function (global) {
  "use strict";

  const { parseRule } = global.EqSatParser;
  const { encodeConstOp, decodeConstOp } = global.EqSatEGraph;

  const RULEBOOK_DEFS = {
    arithmetic: [
      "(+ ?a ?b) => (+ ?b ?a)",
      "(* ?a ?b) => (* ?b ?a)",
      "(+ (+ ?a ?b) ?c) => (+ ?a (+ ?b ?c))",
      "(* (* ?a ?b) ?c) => (* ?a (* ?b ?c))",
      "(+ ?a 0) => ?a",
      "(* ?a 1) => ?a",
      "(* ?a 0) => 0",
      "(- ?a 0) => ?a",
      "(/ ?a 1) => ?a",
      "(- ?a ?a) => 0",
      "(/ ?a ?a) => 1",
      "(/ (* ?a ?b) ?b) => ?a",
      "(* ?a (+ ?b ?c)) => (+ (* ?a ?b) (* ?a ?c))",
      "(+ (* ?a ?b) (* ?a ?c)) => (* ?a (+ ?b ?c))",
      "(* ?a 2) => (+ ?a ?a)",
      "(neg (neg ?a)) => ?a"
    ],
    bithacks: [
      "(^ ?a ?a) => 0",
      "(& ?a ?a) => ?a",
      "(| ?a ?a) => ?a",
      "(& ?a 0) => 0",
      "(| ?a 0) => ?a",
      "(^ ?a 0) => ?a",
      "(<< ?a 0) => ?a",
      "(>> ?a 0) => ?a",
      "(bnot (bnot ?a)) => ?a",
      "(& ?a (bnot ?a)) => 0",
      "(| (<< ?a ?k) (<< ?b ?k)) => (<< (| ?a ?b) ?k)"
    ],
    boolean: [
      "(not (and ?a ?b)) => (or (not ?a) (not ?b))",
      "(not (or ?a ?b)) => (and (not ?a) (not ?b))",
      "(or (not ?a) (not ?b)) => (not (and ?a ?b))",
      "(and (not ?a) (not ?b)) => (not (or ?a ?b))",
      "(not (not ?a)) => ?a",
      "(and ?a ?a) => ?a",
      "(or ?a ?a) => ?a",
      "(and ?a true) => ?a",
      "(and ?a false) => false",
      "(or ?a true) => true",
      "(or ?a false) => ?a",
      "(and ?a (or ?a ?b)) => ?a",
      "(or ?a (and ?a ?b)) => ?a",
      "(and ?a (not ?a)) => false",
      "(or ?a (not ?a)) => true",
      "(and ?a ?b) => (and ?b ?a)",
      "(or ?a ?b) => (or ?b ?a)"
    ]
  };

  function isPowerOfTwo(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 2 && v <= 65536 && (v & (v - 1)) === 0;
  }

  function log2Exact(v) {
    let k = 0;
    let cur = v;
    while (cur > 1) {
      cur = cur >> 1;
      k += 1;
    }
    return k;
  }

  function buildCompiledRulebook(selectedBooks, customRuleTexts) {
    const rules = [];
    for (let i = 0; i < selectedBooks.length; i += 1) {
      const bookName = selectedBooks[i];
      const defs = RULEBOOK_DEFS[bookName];
      if (!defs) {
        continue;
      }
      for (let j = 0; j < defs.length; j += 1) {
        const parsed = parseRule(defs[j]);
        for (let k = 0; k < parsed.length; k += 1) {
          rules.push(parsed[k]);
        }
      }
      if (bookName === "bithacks") {
        rules.push({
          name: "(* ?a 2^k) => (<< ?a k)",
          dynamic: "mul-pow2-shift",
          lhs: parseRule("(* ?a ?c) => ?a")[0].lhs
        });
        rules.push({
          name: "(/ ?a 2^k) => (>> ?a k)",
          dynamic: "div-pow2-shift",
          lhs: parseRule("(/ ?a ?c) => ?a")[0].lhs
        });
      }
    }
    if (Array.isArray(customRuleTexts)) {
      for (let i = 0; i < customRuleTexts.length; i += 1) {
        const parsed = parseRule(customRuleTexts[i]);
        for (let k = 0; k < parsed.length; k += 1) {
          rules.push(parsed[k]);
        }
      }
    }
    return rules;
  }

  function ematch(egraph, pattern, eclassId, initialSubst, limit) {
    const cid = egraph.uf.find(eclassId);
    const subst = initialSubst || {};
    const maxOut = limit || 32;

    if (pattern.kind === "pvar") {
      if (Object.prototype.hasOwnProperty.call(subst, pattern.name)) {
        return subst[pattern.name] === cid ? [subst] : [];
      }
      const next = Object.assign({}, subst);
      next[pattern.name] = cid;
      return [next];
    }

    const eclass = egraph.classes.get(cid);
    if (!eclass) {
      return [];
    }

    if (pattern.kind === "const") {
      const targetOp = encodeConstOp(pattern.value);
      for (let i = 0; i < eclass.nodes.length; i += 1) {
        if (eclass.nodes[i].op === targetOp && eclass.nodes[i].args.length === 0) {
          return [subst];
        }
      }
      return [];
    }

    if (pattern.kind === "var") {
      const targetOp = "var:" + pattern.name;
      for (let i = 0; i < eclass.nodes.length; i += 1) {
        if (eclass.nodes[i].op === targetOp && eclass.nodes[i].args.length === 0) {
          return [subst];
        }
      }
      return [];
    }

    const results = [];
    for (let i = 0; i < eclass.nodes.length; i += 1) {
      if (results.length >= maxOut) {
        break;
      }
      const node = eclass.nodes[i];
      if (node.op !== pattern.op || node.args.length !== pattern.args.length) {
        continue;
      }
      let currentSubsts = [subst];
      for (let a = 0; a < pattern.args.length; a += 1) {
        const nextSubsts = [];
        for (let s = 0; s < currentSubsts.length; s += 1) {
          const matched = ematch(egraph, pattern.args[a], node.args[a], currentSubsts[s], maxOut);
          for (let m = 0; m < matched.length; m += 1) {
            nextSubsts.push(matched[m]);
            if (nextSubsts.length >= maxOut) {
              break;
            }
          }
          if (nextSubsts.length >= maxOut) {
            break;
          }
        }
        currentSubsts = nextSubsts;
        if (currentSubsts.length === 0) {
          break;
        }
      }
      for (let s = 0; s < currentSubsts.length; s += 1) {
        results.push(currentSubsts[s]);
        if (results.length >= maxOut) {
          break;
        }
      }
    }
    return results;
  }

  function instantiate(egraph, pattern, subst) {
    if (pattern.kind === "pvar") {
      return egraph.uf.find(subst[pattern.name]);
    }
    if (pattern.kind === "const") {
      return egraph.add(encodeConstOp(pattern.value), []);
    }
    if (pattern.kind === "var") {
      return egraph.add("var:" + pattern.name, []);
    }
    const args = new Array(pattern.args.length);
    for (let i = 0; i < pattern.args.length; i += 1) {
      args[i] = instantiate(egraph, pattern.args[i], subst);
    }
    return egraph.add(pattern.op, args);
  }

  function applyDynamicRule(egraph, rule, subst) {
    const cId = egraph.uf.find(subst["?c"]);
    const cCls = egraph.classes.get(cId);
    if (!cCls) {
      return null;
    }
    let constVal = cCls.data ? cCls.data.value : null;
    if (constVal === null) {
      for (let i = 0; i < cCls.nodes.length; i += 1) {
        const d = decodeConstOp(cCls.nodes[i].op);
        if (d) {
          constVal = d.value;
          break;
        }
      }
    }
    if (!isPowerOfTwo(constVal)) {
      return null;
    }
    const shiftAmt = log2Exact(constVal);
    const kId = egraph.add(encodeConstOp(shiftAmt), []);
    const aId = egraph.uf.find(subst["?a"]);
    if (rule.dynamic === "mul-pow2-shift") {
      return egraph.add("<<", [aId, kId]);
    }
    if (rule.dynamic === "div-pow2-shift") {
      return egraph.add(">>", [aId, kId]);
    }
    return null;
  }

  function runEqSat(egraph, rootId, rules, options) {
    const maxIterations = Math.max(1, Math.min(24, (options && options.maxIterations) || 10));
    const maxNodes = Math.max(20, Math.min(800, (options && options.maxNodes) || 260));
    const costModel = options && options.costModel;
    const iterations = [];

    const initialSnap = egraph.snapshot(rootId);
    const initialExtract = global.EqSatExtractor.extract(initialSnap, initialSnap.rootId, costModel);
    iterations.push({
      iteration: 0,
      matchesFound: 0,
      appliedMerges: 0,
      nodeCount: initialSnap.nodeCount,
      classCount: initialSnap.classCount,
      bestInfix: global.EqSatParser.astToInfix(initialExtract.ast),
      bestSexpr: global.EqSatParser.astToSexpr(initialExtract.ast),
      bestCost: initialExtract.cost,
      snapshot: initialSnap
    });

    let saturated = false;
    let nodeCapped = false;

    for (let iter = 1; iter <= maxIterations; iter += 1) {
      const beforeNodes = egraph.totalNodeCount();
      const beforeMerges = egraph.stats.merges;
      const beforeFolds = egraph.stats.folds;
      const classIds = Array.from(egraph.classes.keys());
      const matches = [];

      // Collect all matches before mutating so rule order does not bias one iteration.
      for (let r = 0; r < rules.length; r += 1) {
        const rule = rules[r];
        for (let c = 0; c < classIds.length; c += 1) {
          const cid = classIds[c];
          const found = ematch(egraph, rule.lhs, cid, null, 18);
          for (let f = 0; f < found.length; f += 1) {
            matches.push({ rule: rule, eclassId: cid, subst: found[f] });
          }
        }
      }

      let appliedMerges = 0;
      for (let m = 0; m < matches.length; m += 1) {
        if (egraph.totalNodeCount() >= maxNodes) {
          nodeCapped = true;
          break;
        }
        const item = matches[m];
        let rhsId = null;
        if (item.rule.dynamic) {
          rhsId = applyDynamicRule(egraph, item.rule, item.subst);
        } else {
          rhsId = instantiate(egraph, item.rule.rhs, item.subst);
        }
        if (rhsId !== null) {
          const a = egraph.uf.find(item.eclassId);
          const b = egraph.uf.find(rhsId);
          if (a !== b) {
            egraph.merge(a, b);
            appliedMerges += 1;
          }
        }
      }

      egraph.rebuild();

      const afterNodes = egraph.totalNodeCount();
      const afterMerges = egraph.stats.merges;
      const afterFolds = egraph.stats.folds;
      const snap = egraph.snapshot(rootId);
      const ex = global.EqSatExtractor.extract(snap, snap.rootId, costModel);

      iterations.push({
        iteration: iter,
        matchesFound: matches.length,
        appliedMerges: appliedMerges,
        nodeCount: snap.nodeCount,
        classCount: snap.classCount,
        bestInfix: global.EqSatParser.astToInfix(ex.ast),
        bestSexpr: global.EqSatParser.astToSexpr(ex.ast),
        bestCost: ex.cost,
        snapshot: snap
      });

      if (afterNodes === beforeNodes && afterMerges === beforeMerges && afterFolds === beforeFolds) {
        saturated = true;
        break;
      }
      if (nodeCapped) {
        break;
      }
    }

    return {
      iterations: iterations,
      saturated: saturated,
      nodeCapped: nodeCapped,
      finalRootId: egraph.uf.find(rootId)
    };
  }

  global.EqSatRewrites = {
    RULEBOOK_DEFS: RULEBOOK_DEFS,
    buildCompiledRulebook: buildCompiledRulebook,
    ematch: ematch,
    instantiate: instantiate,
    runEqSat: runEqSat
  };
})(window);
