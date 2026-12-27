(function (global) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const { nodeKey, decodeConstOp } = global.EqSatEGraph;

  function el(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i += 1) {
        node.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return node;
  }

  function formatOpLabel(op) {
    const c = decodeConstOp(op);
    if (c) {
      return String(c.value);
    }
    if (op.indexOf("var:") === 0) {
      return op.slice(4);
    }
    return op;
  }

  function selectVisibleClasses(snapshot, extraction, maxClasses) {
    if (snapshot.classes.length <= maxClasses) {
      return { visible: snapshot.classes, clipped: false };
    }
    const byId = new Map();
    for (let i = 0; i < snapshot.classes.length; i += 1) {
      byId.set(snapshot.classes[i].id, snapshot.classes[i]);
    }
    const chosen = new Set();
    extraction.chosenClasses.forEach((cid) => {
      if (byId.has(cid)) {
        chosen.add(cid);
      }
    });
    const queue = [snapshot.rootId];
    while (queue.length > 0 && chosen.size < maxClasses) {
      const cid = queue.shift();
      const cls = byId.get(cid);
      if (!cls) {
        continue;
      }
      if (!chosen.has(cid)) {
        chosen.add(cid);
      }
      for (let i = 0; i < cls.nodes.length; i += 1) {
        const args = cls.nodes[i].args;
        for (let j = 0; j < args.length; j += 1) {
          if (!chosen.has(args[j]) && byId.has(args[j])) {
            queue.push(args[j]);
          }
        }
      }
    }
    for (let i = 0; i < snapshot.classes.length && chosen.size < maxClasses; i += 1) {
      chosen.add(snapshot.classes[i].id);
    }
    return {
      visible: snapshot.classes.filter((c) => chosen.has(c.id)),
      clipped: true
    };
  }

  function computeHeights(classes, rootId) {
    const heights = new Map();
    for (let i = 0; i < classes.length; i += 1) {
      heights.set(classes[i].id, 999);
    }
    for (let i = 0; i < classes.length; i += 1) {
      const cls = classes[i];
      if (cls.nodes.some((n) => n.args.length === 0)) {
        heights.set(cls.id, 0);
      }
    }
    let changed = true;
    let pass = 0;
    while (changed && pass < classes.length + 4) {
      changed = false;
      pass += 1;
      for (let i = 0; i < classes.length; i += 1) {
        const cls = classes[i];
        let best = heights.get(cls.id);
        for (let j = 0; j < cls.nodes.length; j += 1) {
          const args = cls.nodes[j].args;
          if (args.length === 0) {
            best = 0;
            continue;
          }
          let maxChild = -1;
          let valid = true;
          for (let a = 0; a < args.length; a += 1) {
            const ch = heights.get(args[a]);
            if (ch === undefined || ch >= 999) {
              valid = false;
              break;
            }
            if (ch > maxChild) {
              maxChild = ch;
            }
          }
          if (valid && maxChild + 1 < best) {
            best = maxChild + 1;
          }
        }
        if (best < heights.get(cls.id)) {
          heights.set(cls.id, best);
          changed = true;
        }
      }
    }

    let maxH = 0;
    heights.forEach((h) => {
      if (h < 999 && h > maxH) {
        maxH = h;
      }
    });
    const layers = new Map();
    classes.forEach((cls) => {
      let h = heights.get(cls.id);
      if (h >= 999) {
        h = 1;
      }
      const row = cls.id === rootId ? 0 : Math.max(0, maxH - h);
      if (!layers.has(row)) {
        layers.set(row, []);
      }
      layers.get(row).push(cls);
    });
    return { layers: layers, maxLayer: maxH };
  }

  function renderEGraph(container, snapshot, extraction, options) {
    container.replaceChildren();
    if (!snapshot || !snapshot.classes.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Informe uma expressao e clique em Saturar E-Graph.";
      container.appendChild(empty);
      return;
    }

    const opts = options || {};
    const selectedClassId = opts.selectedClassId !== undefined ? opts.selectedClassId : null;
    const onSelect = typeof opts.onSelect === "function" ? opts.onSelect : null;
    const { visible, clipped } = selectVisibleClasses(snapshot, extraction, 26);
    const visibleIds = new Set(visible.map((c) => c.id));
    const { layers } = computeHeights(visible, snapshot.rootId);
    const rowIndices = Array.from(layers.keys()).sort((a, b) => a - b);

    const nodeW = 54;
    const nodeH = 30;
    const nodeGap = 10;
    const boxPadX = 12;
    const boxPadTop = 22;
    const boxPadBottom = 10;
    const boxGapX = 28;
    const rowGapY = 58;
    const maxNodesPerRow = 4;

    const classBoxes = new Map();
    const nodePos = new Map();
    let maxRowWidth = 640;
    let curY = 26;

    for (let r = 0; r < rowIndices.length; r += 1) {
      const rowClasses = layers.get(rowIndices[r]);
      let curX = 26;
      let maxBoxH = 0;
      const rowEntries = [];

      for (let c = 0; c < rowClasses.length; c += 1) {
        const cls = rowClasses[c];
        const shownNodes = cls.nodes.slice(0, 8);
        const cols = Math.min(maxNodesPerRow, Math.max(1, shownNodes.length));
        const subRows = Math.ceil(shownNodes.length / maxNodesPerRow);
        const boxW = Math.max(78, boxPadX * 2 + cols * nodeW + (cols - 1) * nodeGap);
        const boxH = boxPadTop + subRows * nodeH + (subRows - 1) * 8 + boxPadBottom;
        const entry = {
          cls: cls,
          shownNodes: shownNodes,
          overflow: cls.nodes.length > shownNodes.length ? cls.nodes.length - shownNodes.length : 0,
          x: curX,
          y: curY,
          w: boxW,
          h: boxH,
          cols: cols
        };
        rowEntries.push(entry);
        curX += boxW + boxGapX;
        if (boxH > maxBoxH) {
          maxBoxH = boxH;
        }
      }

      if (curX + 10 > maxRowWidth) {
        maxRowWidth = curX + 10;
      }

      for (let e = 0; e < rowEntries.length; e += 1) {
        const entry = rowEntries[e];
        const box = { x: entry.x, y: entry.y, w: entry.w, h: entry.h, cls: entry.cls };
        classBoxes.set(entry.cls.id, box);
        for (let i = 0; i < entry.shownNodes.length; i += 1) {
          const n = entry.shownNodes[i];
          const sr = Math.floor(i / maxNodesPerRow);
          const sc = i % maxNodesPerRow;
          const nx = entry.x + boxPadX + sc * (nodeW + nodeGap);
          const ny = entry.y + boxPadTop + sr * (nodeH + 8);
          nodePos.set(entry.cls.id + ":" + nodeKey(n.op, n.args), {
            x: nx,
            y: ny,
            w: nodeW,
            h: nodeH,
            node: n,
            classId: entry.cls.id
          });
        }
      }

      curY += maxBoxH + rowGapY;
    }

    const totalW = Math.max(720, maxRowWidth);
    const totalH = Math.max(360, curY);

    const svg = el("svg", {
      class: "egraph-svg",
      width: totalW,
      height: totalH,
      viewBox: "0 0 " + totalW + " " + totalH,
      role: "img",
      "aria-label": "Visualizacao do E-Graph com e-classes e e-nodes"
    });

    const defs = el("defs");
    const arrowNormal = el("marker", {
      id: "eg-arrow",
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "5",
      markerHeight: "5",
      orient: "auto-start-reverse"
    });
    arrowNormal.appendChild(el("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#484f58" }));
    defs.appendChild(arrowNormal);

    const arrowBest = el("marker", {
      id: "eg-arrow-best",
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "5.5",
      markerHeight: "5.5",
      orient: "auto-start-reverse"
    });
    arrowBest.appendChild(el("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#fb923c" }));
    defs.appendChild(arrowBest);
    svg.appendChild(defs);

    const boxLayer = el("g");
    const edgeLayer = el("g");
    const nodeLayer = el("g");

    for (let i = 0; i < visible.length; i += 1) {
      const cls = visible[i];
      const box = classBoxes.get(cls.id);
      const isRoot = cls.id === snapshot.rootId;
      const isBest = extraction.chosenClasses.has(cls.id);
      const isSelected = cls.id === selectedClassId;
      const hasConst = cls.data !== null;

      const g = el("g", { class: "eclass-group", "data-eclass": cls.id });
      const stroke = isSelected
        ? "#e6edf3"
        : (isBest ? "#fb923c" : (hasConst ? "#38bdf8" : "#2dd4bf"));
      g.appendChild(el("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 10,
        fill: isRoot ? "rgba(251, 146, 60, 0.08)" : "rgba(22, 27, 34, 0.85)",
        stroke: stroke,
        "stroke-width": isSelected || isRoot ? 2.2 : 1.35,
        "stroke-dasharray": "5 3"
      }));

      const lbl = el("text", {
        x: box.x + 8,
        y: box.y + 14,
        fill: isBest ? "#fb923c" : (hasConst ? "#38bdf8" : "#2dd4bf"),
        "font-size": 10,
        "font-family": "ui-monospace, monospace",
        "font-weight": 700
      });
      lbl.textContent = "c" + cls.id + (isRoot ? " [root]" : "") + (hasConst ? " = " + cls.data.value : "");
      g.appendChild(lbl);

      if (onSelect) {
        g.addEventListener("click", () => onSelect(cls));
      }
      boxLayer.appendChild(g);
    }

    nodePos.forEach((np, key) => {
      const n = np.node;
      const isBestNode = extraction.chosenNodeKeys.has(key);
      for (let a = 0; a < n.args.length; a += 1) {
        const targetId = n.args[a];
        if (!visibleIds.has(targetId)) {
          continue;
        }
        const targetBox = classBoxes.get(targetId);
        if (!targetBox) {
          continue;
        }
        const x1 = np.x + (n.args.length === 1 ? np.w / 2 : (a === 0 ? np.w * 0.3 : np.w * 0.7));
        const y1 = np.y + np.h;
        const x2 = targetBox.x + targetBox.w / 2 + (a === 0 && n.args.length > 1 ? -8 : (n.args.length > 1 ? 8 : 0));
        const y2 = targetBox.y;
        const isBestEdge = extraction.chosenEdges.has(key + "->" + targetId);

        let d;
        if (targetId === np.classId) {
          d = "M " + x1 + " " + y1 + " C " + (x1 - 24) + " " + (y1 + 26) + ", " + (np.x - 24) + " " + (targetBox.y - 18) + ", " + x2 + " " + y2;
        } else {
          const midY = (y1 + y2) / 2;
          d = "M " + x1 + " " + y1 + " C " + x1 + " " + midY + ", " + x2 + " " + midY + ", " + x2 + " " + y2;
        }

        edgeLayer.appendChild(el("path", {
          d: d,
          fill: "none",
          stroke: isBestEdge ? "#fb923c" : "#484f58",
          "stroke-width": isBestEdge ? 2.3 : 1.15,
          "stroke-opacity": isBestEdge ? 1 : (isBestNode ? 0.65 : 0.48),
          "marker-end": isBestEdge ? "url(#eg-arrow-best)" : "url(#eg-arrow)"
        }));
      }

      const ng = el("g", { class: "enode-group" });
      ng.appendChild(el("rect", {
        x: np.x,
        y: np.y,
        width: np.w,
        height: np.h,
        rx: 6,
        fill: isBestNode ? "rgba(251, 146, 60, 0.22)" : "#1f2630",
        stroke: isBestNode ? "#fb923c" : "#484f58",
        "stroke-width": isBestNode ? 2 : 1.2
      }));
      const txt = el("text", {
        x: np.x + np.w / 2,
        y: np.y + np.h / 2 + 4,
        "text-anchor": "middle",
        fill: isBestNode ? "#fed7aa" : "#e6edf3",
        "font-size": 11,
        "font-family": "ui-monospace, monospace",
        "font-weight": 700
      });
      const label = formatOpLabel(n.op);
      txt.textContent = label.length > 6 ? label.slice(0, 6) : label;
      ng.appendChild(txt);
      nodeLayer.appendChild(ng);
    });

    svg.appendChild(boxLayer);
    svg.appendChild(edgeLayer);
    svg.appendChild(nodeLayer);

    if (clipped) {
      const note = document.createElement("div");
      note.className = "panel-meta";
      note.textContent = "Exibindo " + visible.length + " de " + snapshot.classCount + " e-classes (priorizando arvore otima extraida).";
      container.appendChild(note);
    }
    container.appendChild(svg);
  }

  global.EqSatSvg = {
    renderEGraph: renderEGraph,
    formatOpLabel: formatOpLabel
  };
})(window);
