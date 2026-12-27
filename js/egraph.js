(function (global) {
  "use strict";

  class UnionFind {
    constructor() {
      this.parent = [];
    }

    makeSet() {
      const id = this.parent.length;
      this.parent.push(id);
      return id;
    }

    find(id) {
      let root = id;
      while (this.parent[root] !== root) {
        root = this.parent[root];
      }
      let cur = id;
      while (this.parent[cur] !== root) {
        const next = this.parent[cur];
        this.parent[cur] = root;
        cur = next;
      }
      return root;
    }

    union(a, b) {
      const ra = this.find(a);
      const rb = this.find(b);
      if (ra === rb) {
        return ra;
      }
      if (ra < rb) {
        this.parent[rb] = ra;
        return ra;
      }
      this.parent[ra] = rb;
      return rb;
    }
  }

  class EClass {
    constructor(id, initialNode) {
      this.id = id;
      this.nodes = initialNode ? [initialNode] : [];
      this.parents = [];
      this.data = null;
    }
  }

  function decodeConstOp(op) {
    if (op === "bool:true") {
      return { kind: "const", value: true };
    }
    if (op === "bool:false") {
      return { kind: "const", value: false };
    }
    if (op.indexOf("num:") === 0) {
      return { kind: "const", value: Number(op.slice(4)) };
    }
    return null;
  }

  function encodeConstOp(val) {
    if (typeof val === "boolean") {
      return val ? "bool:true" : "bool:false";
    }
    return "num:" + val;
  }

  function nodeKey(op, args) {
    return op + "(" + args.join(",") + ")";
  }

  function evalConstNode(node, classes, uf) {
    if (node.args.length === 0) {
      return decodeConstOp(node.op);
    }
    const vals = [];
    for (let i = 0; i < node.args.length; i += 1) {
      const cls = classes.get(uf.find(node.args[i]));
      if (!cls || !cls.data) {
        return null;
      }
      vals.push(cls.data.value);
    }

    if (node.args.length === 1) {
      const v = vals[0];
      if (node.op === "neg" && typeof v === "number" && Math.abs(v) <= 1e9) {
        return { kind: "const", value: -v };
      }
      if (node.op === "bnot" && typeof v === "number" && Number.isInteger(v)) {
        return { kind: "const", value: ~v };
      }
      if (node.op === "not" && typeof v === "boolean") {
        return { kind: "const", value: !v };
      }
      return null;
    }

    const a = vals[0];
    const b = vals[1];
    if (typeof a === "boolean" && typeof b === "boolean") {
      if (node.op === "and") {
        return { kind: "const", value: a && b };
      }
      if (node.op === "or") {
        return { kind: "const", value: a || b };
      }
      return null;
    }
    if (typeof a === "number" && typeof b === "number") {
      let res = null;
      if (node.op === "+") {
        res = a + b;
      } else if (node.op === "-") {
        res = a - b;
      } else if (node.op === "*") {
        res = a * b;
      } else if (node.op === "/" && b !== 0 && a % b === 0) {
        res = a / b;
      } else if (node.op === "<<" && b >= 0 && b <= 30) {
        res = a << b;
      } else if (node.op === ">>" && b >= 0 && b <= 30) {
        res = a >> b;
      } else if (node.op === "&") {
        res = a & b;
      } else if (node.op === "|") {
        res = a | b;
      } else if (node.op === "^") {
        res = a ^ b;
      }
      if (res !== null && Number.isSafeInteger(res) && Math.abs(res) <= 1e9) {
        return { kind: "const", value: res };
      }
    }
    return null;
  }

  class EGraph {
    constructor() {
      this.uf = new UnionFind();
      this.memo = new Map();
      this.classes = new Map();
      this.pending = [];
      this.stats = {
        merges: 0,
        rebuilds: 0,
        folds: 0
      };
    }

    canonicalize(op, args) {
      const cArgs = new Array(args.length);
      for (let i = 0; i < args.length; i += 1) {
        cArgs[i] = this.uf.find(args[i]);
      }
      return { op: op, args: cArgs };
    }

    add(op, args) {
      const node = this.canonicalize(op, args || []);
      const key = nodeKey(node.op, node.args);
      const existing = this.memo.get(key);
      if (existing !== undefined) {
        return this.uf.find(existing);
      }

      const id = this.uf.makeSet();
      const eclass = new EClass(id, node);
      eclass.data = evalConstNode(node, this.classes, this.uf);
      this.classes.set(id, eclass);
      this.memo.set(key, id);

      for (let i = 0; i < node.args.length; i += 1) {
        const child = this.classes.get(node.args[i]);
        if (child) {
          child.parents.push({ node: node, eclassId: id });
        }
      }
      return id;
    }

    addExpr(ast) {
      if (ast.kind === "const") {
        return this.add(encodeConstOp(ast.value), []);
      }
      if (ast.kind === "var") {
        return this.add("var:" + ast.name, []);
      }
      const childIds = new Array(ast.args.length);
      for (let i = 0; i < ast.args.length; i += 1) {
        childIds[i] = this.addExpr(ast.args[i]);
      }
      return this.add(ast.op, childIds);
    }

    merge(id1, id2) {
      const a = this.uf.find(id1);
      const b = this.uf.find(id2);
      if (a === b) {
        return a;
      }
      const rootId = this.uf.union(a, b);
      const otherId = rootId === a ? b : a;
      const rootCls = this.classes.get(rootId);
      const otherCls = this.classes.get(otherId);

      if (otherCls) {
        const seen = new Set(rootCls.nodes.map((n) => nodeKey(n.op, n.args)));
        for (let i = 0; i < otherCls.nodes.length; i += 1) {
          const n = otherCls.nodes[i];
          const k = nodeKey(n.op, n.args);
          if (!seen.has(k)) {
            rootCls.nodes.push(n);
            seen.add(k);
          }
        }
        for (let i = 0; i < otherCls.parents.length; i += 1) {
          rootCls.parents.push(otherCls.parents[i]);
        }
        if (!rootCls.data && otherCls.data) {
          rootCls.data = otherCls.data;
        }
        this.classes.delete(otherId);
      }

      this.pending.push(rootId);
      this.stats.merges += 1;
      return rootId;
    }

    repair(eclassId) {
      const cid = this.uf.find(eclassId);
      const eclass = this.classes.get(cid);
      if (!eclass) {
        return;
      }

      // Re-hashcons parent nodes so congruence collisions merge in the next wave.
      const toUnion = [];
      const affectedClasses = new Set([cid]);
      for (let i = 0; i < eclass.parents.length; i += 1) {
        const entry = eclass.parents[i];
        const oldKey = nodeKey(entry.node.op, entry.node.args);
        this.memo.delete(oldKey);
        const canon = this.canonicalize(entry.node.op, entry.node.args);
        const newKey = nodeKey(canon.op, canon.args);
        const owner = this.memo.get(newKey);
        const entryOwner = this.uf.find(entry.eclassId);
        affectedClasses.add(entryOwner);
        if (owner !== undefined) {
          toUnion.push([owner, entryOwner]);
        } else {
          this.memo.set(newKey, entryOwner);
        }
      }

      for (let i = 0; i < toUnion.length; i += 1) {
        this.merge(toUnion[i][0], toUnion[i][1]);
      }

      const freshId = this.uf.find(cid);
      const freshCls = this.classes.get(freshId);
      if (!freshCls) {
        return;
      }

      const uniqueNodes = new Map();
      for (let i = 0; i < freshCls.nodes.length; i += 1) {
        const cn = this.canonicalize(freshCls.nodes[i].op, freshCls.nodes[i].args);
        uniqueNodes.set(nodeKey(cn.op, cn.args), cn);
      }
      freshCls.nodes = Array.from(uniqueNodes.values());

      const uniqueParents = new Map();
      for (let i = 0; i < freshCls.parents.length; i += 1) {
        const entry = freshCls.parents[i];
        const cn = this.canonicalize(entry.node.op, entry.node.args);
        const owner = this.uf.find(entry.eclassId);
        const pk = nodeKey(cn.op, cn.args) + "->" + owner;
        if (!uniqueParents.has(pk)) {
          uniqueParents.set(pk, { node: cn, eclassId: owner });
        }
      }
      freshCls.parents = Array.from(uniqueParents.values());

      affectedClasses.forEach((rawId) => {
        const targetId = this.uf.find(rawId);
        const targetCls = this.classes.get(targetId);
        if (!targetCls) {
          return;
        }
        for (let i = 0; i < targetCls.nodes.length; i += 1) {
          const folded = evalConstNode(targetCls.nodes[i], this.classes, this.uf);
          if (folded) {
            if (!targetCls.data) {
              targetCls.data = folded;
            }
            const constId = this.add(encodeConstOp(folded.value), []);
            if (this.uf.find(constId) !== this.uf.find(targetId)) {
              this.merge(targetId, constId);
              this.stats.folds += 1;
            }
          }
        }
      });
    }

    rebuild() {
      this.stats.rebuilds += 1;
      let guard = 0;
      while (this.pending.length > 0 && guard < 2000) {
        guard += 1;
        const workSet = new Set();
        for (let i = 0; i < this.pending.length; i += 1) {
          workSet.add(this.uf.find(this.pending[i]));
        }
        this.pending.length = 0;
        const worklist = Array.from(workSet);
        for (let i = 0; i < worklist.length; i += 1) {
          this.repair(worklist[i]);
        }
      }
      this.pending.length = 0;
    }

    totalNodeCount() {
      let count = 0;
      this.classes.forEach((cls) => {
        count += cls.nodes.length;
      });
      return count;
    }

    snapshot(rootId) {
      const classes = [];
      this.classes.forEach((cls) => {
        classes.push({
          id: cls.id,
          data: cls.data ? { kind: cls.data.kind, value: cls.data.value } : null,
          nodes: cls.nodes.map((n) => ({
            op: n.op,
            args: n.args.map((a) => this.uf.find(a))
          })),
          parentCount: cls.parents.length
        });
      });
      classes.sort((a, b) => a.id - b.id);
      return {
        rootId: this.uf.find(rootId),
        classes: classes,
        classCount: classes.length,
        nodeCount: this.totalNodeCount(),
        stats: {
          merges: this.stats.merges,
          rebuilds: this.stats.rebuilds,
          folds: this.stats.folds
        }
      };
    }
  }

  global.EqSatEGraph = {
    UnionFind: UnionFind,
    EClass: EClass,
    EGraph: EGraph,
    nodeKey: nodeKey,
    decodeConstOp: decodeConstOp,
    encodeConstOp: encodeConstOp
  };
})(window);
