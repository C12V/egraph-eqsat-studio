(function () {
  "use strict";

  const { parseExpression, parseRule, astToInfix, astToSexpr, astCost } = window.EqSatParser;
  const { EGraph } = window.EqSatEGraph;
  const { buildCompiledRulebook, runEqSat } = window.EqSatRewrites;
  const { DEFAULT_COST_MODEL, extract } = window.EqSatExtractor;
  const { renderEGraph, formatOpLabel } = window.EqSatSvg;

  const PRESETS = [
    { label: "(a * 2) / 2", expr: "(a * 2) / 2", books: ["arithmetic", "bithacks"] },
    { label: "((x + 0) * 1) + (y - y)", expr: "((x + 0) * 1) + (y - y)", books: ["arithmetic"] },
    { label: "(x ^ x) | (y & y)", expr: "(x ^ x) | (y & y)", books: ["bithacks"] },
    { label: "(x * 8) + (y * 16)", expr: "(x * 8) + (y * 16)", books: ["arithmetic", "bithacks"] },
    { label: "(a * b) + (a * c)", expr: "(a * b) + (a * c)", books: ["arithmetic"] },
    { label: "not (not a and (a or b))", expr: "not (not a and (a or b))", books: ["boolean"] }
  ];

  const state = {
    origAst: null,
    iterations: [],
    iterIndex: 0,
    saturated: false,
    nodeCapped: false,
    selectedClassId: null,
    customRules: [],
    playTimer: null
  };

  const els = {
    statusPill: document.getElementById("status-pill"),
    nodesPill: document.getElementById("nodes-pill"),
    exprInput: document.getElementById("expr-input"),
    btnRun: document.getElementById("btn-run"),
    presetsRow: document.getElementById("presets-row"),
    noticeBar: document.getElementById("notice-bar"),
    kpiOrigExpr: document.getElementById("kpi-orig-expr"),
    kpiOrigCost: document.getElementById("kpi-orig-cost"),
    kpiOptExpr: document.getElementById("kpi-opt-expr"),
    kpiOptCost: document.getElementById("kpi-opt-cost"),
    kpiSavings: document.getElementById("kpi-savings"),
    kpiSavingsSub: document.getElementById("kpi-savings-sub"),
    kpiGraphStats: document.getElementById("kpi-graph-stats"),
    kpiGraphSub: document.getElementById("kpi-graph-sub"),
    btnIterFirst: document.getElementById("btn-iter-first"),
    btnIterPrev: document.getElementById("btn-iter-prev"),
    btnIterPlay: document.getElementById("btn-iter-play"),
    btnIterNext: document.getElementById("btn-iter-next"),
    btnIterLast: document.getElementById("btn-iter-last"),
    iterLabel: document.getElementById("iter-label"),
    svgViewport: document.getElementById("svg-viewport"),
    graphInspector: document.getElementById("graph-inspector"),
    chkArithmetic: document.getElementById("chk-arithmetic"),
    chkBithacks: document.getElementById("chk-bithacks"),
    chkBoolean: document.getElementById("chk-boolean"),
    maxIterInput: document.getElementById("max-iter"),
    maxNodesInput: document.getElementById("max-nodes"),
    customRuleInput: document.getElementById("custom-rule-input"),
    btnAddRule: document.getElementById("btn-add-rule"),
    customRuleChips: document.getElementById("custom-rule-chips"),
    costDiv: document.getElementById("cost-div"),
    costMul: document.getElementById("cost-mul"),
    costShift: document.getElementById("cost-shift"),
    costAdd: document.getElementById("cost-add"),
    costBitwise: document.getElementById("cost-bitwise"),
    costBool: document.getElementById("cost-bool"),
    costConst: document.getElementById("cost-const"),
    costVar: document.getElementById("cost-var"),
    compareTbody: document.getElementById("compare-tbody"),
    iterTbody: document.getElementById("iter-tbody")
  };

  function showNotice(msg, kind) {
    els.noticeBar.textContent = msg;
    els.noticeBar.className = "notice-bar visible " + (kind || "");
  }

  function clearNotice() {
    els.noticeBar.textContent = "";
    els.noticeBar.className = "notice-bar";
  }

  function stopPlayback() {
    if (state.playTimer !== null) {
      window.clearInterval(state.playTimer);
      state.playTimer = null;
    }
    els.btnIterPlay.textContent = "Play";
  }

  function readCostModel() {
    function num(input, fallback) {
      const v = parseInt(input.value, 10);
      return Number.isFinite(v) && v >= 0 ? v : fallback;
    }
    return {
      div: num(els.costDiv, DEFAULT_COST_MODEL.div),
      mul: num(els.costMul, DEFAULT_COST_MODEL.mul),
      shift: num(els.costShift, DEFAULT_COST_MODEL.shift),
      add: num(els.costAdd, DEFAULT_COST_MODEL.add),
      bitwise: num(els.costBitwise, DEFAULT_COST_MODEL.bitwise),
      bool: num(els.costBool, DEFAULT_COST_MODEL.bool),
      unary: num(els.costAdd, DEFAULT_COST_MODEL.unary),
      const: num(els.costConst, DEFAULT_COST_MODEL.const),
      var: num(els.costVar, DEFAULT_COST_MODEL.var)
    };
  }

  function readSelectedBooks() {
    const books = [];
    if (els.chkArithmetic.checked) {
      books.push("arithmetic");
    }
    if (els.chkBithacks.checked) {
      books.push("bithacks");
    }
    if (els.chkBoolean.checked) {
      books.push("boolean");
    }
    return books;
  }

  function runSaturation() {
    stopPlayback();
    clearNotice();
    let ast;
    try {
      ast = parseExpression(els.exprInput.value);
    } catch (err) {
      showNotice("Erro de sintaxe: " + err.message, "error");
      return;
    }

    const books = readSelectedBooks();
    let rules;
    try {
      rules = buildCompiledRulebook(books, state.customRules);
    } catch (err) {
      showNotice("Erro nas regras: " + err.message, "error");
      return;
    }

    const costModel = readCostModel();
    const maxIterations = Math.max(1, Math.min(24, parseInt(els.maxIterInput.value, 10) || 10));
    const maxNodes = Math.max(20, Math.min(800, parseInt(els.maxNodesInput.value, 10) || 260));

    const eg = new EGraph();
    const rootId = eg.addExpr(ast);
    eg.rebuild();

    const result = runEqSat(eg, rootId, rules, {
      maxIterations: maxIterations,
      maxNodes: maxNodes,
      costModel: costModel
    });

    state.origAst = ast;
    state.iterations = result.iterations;
    state.iterIndex = result.iterations.length - 1;
    state.saturated = result.saturated;
    state.nodeCapped = result.nodeCapped;
    state.selectedClassId = null;

    if (result.saturated) {
      showNotice("Saturacao completa em " + (result.iterations.length - 1) + " iteracao(oes).", "ok");
    } else if (result.nodeCapped) {
      showNotice("Limite de " + maxNodes + " e-nodes atingido; extracao executada sobre o e-graph acumulado.", "");
    } else {
      showNotice("Execucao concluida no limite de " + maxIterations + " iteracoes.", "");
    }
    renderAll();
  }

  function renderPresets() {
    const label = document.createElement("span");
    label.className = "presets-label";
    label.textContent = "Exemplos:";
    els.presetsRow.replaceChildren(label);
    for (let i = 0; i < PRESETS.length; i += 1) {
      const p = PRESETS[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        els.exprInput.value = p.expr;
        els.chkArithmetic.checked = p.books.indexOf("arithmetic") >= 0;
        els.chkBithacks.checked = p.books.indexOf("bithacks") >= 0;
        els.chkBoolean.checked = p.books.indexOf("boolean") >= 0;
        runSaturation();
      });
      els.presetsRow.appendChild(btn);
    }
  }

  function renderCustomRules() {
    els.customRuleChips.replaceChildren();
    for (let i = 0; i < state.customRules.length; i += 1) {
      const text = state.customRules[i];
      const chip = document.createElement("span");
      chip.className = "rule-chip";
      const txt = document.createElement("span");
      txt.textContent = text;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "x";
      del.setAttribute("aria-label", "Remover regra " + text);
      del.addEventListener("click", () => {
        state.customRules.splice(i, 1);
        renderCustomRules();
        runSaturation();
      });
      chip.appendChild(txt);
      chip.appendChild(del);
      els.customRuleChips.appendChild(chip);
    }
  }

  function renderAll() {
    const costModel = readCostModel();
    const totalIters = state.iterations.length;
    if (!state.origAst || totalIters === 0) {
      return;
    }

    const activeIter = state.iterations[Math.max(0, Math.min(state.iterIndex, totalIters - 1))];
    const snap = activeIter.snapshot;
    const extraction = extract(snap, snap.rootId, costModel);

    const origInfix = astToInfix(state.origAst);
    const origSexpr = astToSexpr(state.origAst);
    const origCost = astCost(state.origAst, costModel);

    const optInfix = astToInfix(extraction.ast);
    const optSexpr = astToSexpr(extraction.ast);
    const optCost = extraction.cost;
    const saved = Math.max(0, origCost - optCost);
    const pct = origCost > 0 ? Math.round((saved / origCost) * 100) : 0;

    els.statusPill.className = "pill " + (state.saturated ? "saturated" : (state.nodeCapped ? "capped" : ""));
    els.statusPill.textContent = state.saturated
      ? "SATURADO"
      : (state.nodeCapped ? "LIMITE DE NOS" : "ITERACOES MAX");
    els.nodesPill.textContent = snap.classCount + " e-classes · " + snap.nodeCount + " e-nodes";

    els.kpiOrigExpr.textContent = origInfix;
    els.kpiOrigCost.textContent = "custo " + origCost;
    els.kpiOptExpr.textContent = optInfix;
    els.kpiOptCost.textContent = "custo " + optCost;
    els.kpiSavings.textContent = pct + "% (" + (origCost - optCost >= 0 ? "-" + saved : "+" + (optCost - origCost)) + ")";
    els.kpiSavingsSub.textContent = "iteracao " + activeIter.iteration + " / " + (totalIters - 1);
    els.kpiGraphStats.textContent = snap.stats.merges + " merges · " + snap.stats.folds + " folds";
    els.kpiGraphSub.textContent = snap.stats.rebuilds + " rebuilds (congruence closure)";

    els.iterLabel.textContent = "Iter " + activeIter.iteration + " / " + (totalIters - 1);
    els.btnIterFirst.disabled = state.iterIndex <= 0;
    els.btnIterPrev.disabled = state.iterIndex <= 0;
    els.btnIterNext.disabled = state.iterIndex >= totalIters - 1;
    els.btnIterLast.disabled = state.iterIndex >= totalIters - 1;

    renderEGraph(els.svgViewport, snap, extraction, {
      selectedClassId: state.selectedClassId,
      onSelect: (cls) => {
        state.selectedClassId = cls.id;
        const nodesText = cls.nodes.map((n) => {
          const op = formatOpLabel(n.op);
          return n.args.length ? op + "(" + n.args.map((a) => "c" + a).join(",") + ")" : op;
        }).join(" | ");
        const localCost = extraction.classCosts.get(cls.id);
        els.graphInspector.textContent =
          "e-class c" + cls.id + " | custo local=" + localCost +
          (cls.data ? " | const-fold=" + cls.data.value : "") +
          " | nodes: " + nodesText;
        renderAll();
      }
    });

    els.compareTbody.replaceChildren();
    const rows = [
      ["Original", origInfix, origSexpr, String(origCost), "base"],
      ["Otimizada", optInfix, optSexpr, String(optCost), "-" + pct + "%"]
    ];
    for (let i = 0; i < rows.length; i += 1) {
      const tr = document.createElement("tr");
      for (let j = 0; j < rows[i].length; j += 1) {
        const td = document.createElement("td");
        td.textContent = rows[i][j];
        tr.appendChild(td);
      }
      els.compareTbody.appendChild(tr);
    }

    els.iterTbody.replaceChildren();
    for (let i = 0; i < state.iterations.length; i += 1) {
      const it = state.iterations[i];
      const itEx = extract(it.snapshot, it.snapshot.rootId, costModel);
      const tr = document.createElement("tr");
      if (i === state.iterIndex) {
        tr.className = "active-row";
      }
      const cols = [
        String(it.iteration),
        String(it.classCount),
        String(it.nodeCount),
        String(it.appliedMerges),
        astToInfix(itEx.ast),
        String(itEx.cost)
      ];
      for (let c = 0; c < cols.length; c += 1) {
        const td = document.createElement("td");
        td.textContent = cols[c];
        tr.appendChild(td);
      }
      tr.addEventListener("click", () => {
        stopPlayback();
        state.iterIndex = i;
        renderAll();
      });
      els.iterTbody.appendChild(tr);
    }
  }

  function bindEvents() {
    els.btnRun.addEventListener("click", runSaturation);
    els.exprInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        runSaturation();
      }
    });

    [els.chkArithmetic, els.chkBithacks, els.chkBoolean].forEach((chk) => {
      chk.addEventListener("change", runSaturation);
    });

    [els.costDiv, els.costMul, els.costShift, els.costAdd, els.costBitwise, els.costBool, els.costConst, els.costVar].forEach((inp) => {
      inp.addEventListener("input", renderAll);
    });

    els.btnAddRule.addEventListener("click", () => {
      const raw = els.customRuleInput.value.trim();
      if (!raw) {
        return;
      }
      try {
        parseRule(raw);
      } catch (err) {
        showNotice("Regra customizada invalida: " + err.message, "error");
        return;
      }
      state.customRules.push(raw);
      els.customRuleInput.value = "";
      renderCustomRules();
      runSaturation();
    });

    els.btnIterFirst.addEventListener("click", () => {
      stopPlayback();
      state.iterIndex = 0;
      renderAll();
    });
    els.btnIterPrev.addEventListener("click", () => {
      stopPlayback();
      if (state.iterIndex > 0) {
        state.iterIndex -= 1;
        renderAll();
      }
    });
    els.btnIterNext.addEventListener("click", () => {
      stopPlayback();
      if (state.iterIndex < state.iterations.length - 1) {
        state.iterIndex += 1;
        renderAll();
      }
    });
    els.btnIterLast.addEventListener("click", () => {
      stopPlayback();
      state.iterIndex = state.iterations.length - 1;
      renderAll();
    });
    els.btnIterPlay.addEventListener("click", () => {
      if (state.playTimer !== null) {
        stopPlayback();
        return;
      }
      if (state.iterations.length <= 1) {
        return;
      }
      if (state.iterIndex >= state.iterations.length - 1) {
        state.iterIndex = 0;
      }
      els.btnIterPlay.textContent = "Pause";
      renderAll();
      state.playTimer = window.setInterval(() => {
        if (state.iterIndex >= state.iterations.length - 1) {
          stopPlayback();
          return;
        }
        state.iterIndex += 1;
        renderAll();
      }, 650);
    });
  }

  renderPresets();
  bindEvents();
  runSaturation();
})();
