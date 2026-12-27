(function (global) {
  "use strict";

  const PREFIX_OPS = new Set([
    "+", "-", "*", "/", "<<", ">>", "&", "|", "^", "~", "!",
    "and", "or", "not", "neg", "bnot"
  ]);

  const BINARY_SYMBOLS = {
    "&&": "and",
    "||": "or",
    "and": "and",
    "or": "or"
  };

  const INFIX_PREC = {
    "or": 1,
    "and": 2,
    "|": 3,
    "^": 4,
    "&": 5,
    "<<": 6,
    ">>": 6,
    "+": 7,
    "-": 7,
    "*": 8,
    "/": 8
  };

  function tokenize(input) {
    const tokens = [];
    let i = 0;
    const n = input.length;

    while (i < n) {
      const ch = input[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === "(" || ch === ")") {
        tokens.push({ type: "paren", value: ch });
        i += 1;
        continue;
      }
      const two = input.slice(i, i + 2);
      if (two === "<<" || two === ">>" || two === "&&" || two === "||") {
        tokens.push({ type: "op", value: BINARY_SYMBOLS[two] || two });
        i += 2;
        continue;
      }
      if ("+-*/&|^~!".indexOf(ch) >= 0) {
        tokens.push({ type: "op", value: ch === "!" ? "not" : ch });
        i += 1;
        continue;
      }
      if (ch === "?") {
        let j = i + 1;
        while (j < n && /[a-zA-Z0-9_]/.test(input[j])) {
          j += 1;
        }
        if (j === i + 1) {
          throw new Error("Variavel de padrao vazia em '?' na posicao " + i + ".");
        }
        tokens.push({ type: "pvar", value: input.slice(i, j) });
        i = j;
        continue;
      }
      if (ch === "0" && i + 1 < n && (input[i + 1] === "x" || input[i + 1] === "X")) {
        let j = i + 2;
        while (j < n && /[0-9a-fA-F]/.test(input[j])) {
          j += 1;
        }
        const hexStr = input.slice(i, j);
        const val = parseInt(hexStr, 16);
        if (!Number.isSafeInteger(val)) {
          throw new Error("Constante hexadecimal invalida: " + hexStr);
        }
        tokens.push({ type: "num", value: val });
        i = j;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i + 1;
        while (j < n && /[0-9]/.test(input[j])) {
          j += 1;
        }
        const numStr = input.slice(i, j);
        const val = parseInt(numStr, 10);
        if (!Number.isSafeInteger(val)) {
          throw new Error("Constante inteira invalida: " + numStr);
        }
        tokens.push({ type: "num", value: val });
        i = j;
        continue;
      }
      if (/[a-zA-Z_]/.test(ch)) {
        let j = i + 1;
        while (j < n && /[a-zA-Z0-9_]/.test(input[j])) {
          j += 1;
        }
        const word = input.slice(i, j);
        const lower = word.toLowerCase();
        if (lower === "true" || lower === "false") {
          tokens.push({ type: "bool", value: lower === "true" });
        } else if (lower === "and" || lower === "or" || lower === "not" || lower === "neg" || lower === "bnot") {
          tokens.push({ type: "op", value: lower });
        } else {
          tokens.push({ type: "ident", value: word });
        }
        i = j;
        continue;
      }
      throw new Error("Token inesperado '" + ch + "' na posicao " + i + ".");
    }
    return tokens;
  }

  function looksLikeSexpr(tokens) {
    return tokens.length >= 3 &&
      tokens[0].type === "paren" &&
      tokens[0].value === "(" &&
      tokens[1].type === "op" &&
      PREFIX_OPS.has(tokens[1].value);
  }

  function parseSexpr(tokens) {
    let pos = 0;
    function read() {
      if (pos >= tokens.length) {
        throw new Error("Fim inesperado em S-expr.");
      }
      const tok = tokens[pos];
      if (tok.type === "num" || tok.type === "bool") {
        pos += 1;
        return { kind: "const", value: tok.value };
      }
      if (tok.type === "pvar") {
        pos += 1;
        return { kind: "pvar", name: tok.value };
      }
      if (tok.type === "ident") {
        pos += 1;
        return { kind: "var", name: tok.value };
      }
      if (tok.type === "paren" && tok.value === "(") {
        pos += 1;
        if (pos >= tokens.length || tokens[pos].type !== "op") {
          throw new Error("Operador esperado apos '(' em S-expr.");
        }
        let op = tokens[pos].value;
        pos += 1;
        if (op === "~") {
          op = "bnot";
        }
        const args = [];
        while (pos < tokens.length && !(tokens[pos].type === "paren" && tokens[pos].value === ")")) {
          args.push(read());
        }
        if (pos >= tokens.length) {
          throw new Error("Parentese ')' ausente em S-expr.");
        }
        pos += 1;
        if (op === "-" && args.length === 1) {
          op = "neg";
        }
        if ((op === "neg" || op === "bnot" || op === "not") && args.length !== 1) {
          throw new Error("Operador unario '" + op + "' espera 1 argumento.");
        }
        if (!(op === "neg" || op === "bnot" || op === "not") && args.length !== 2) {
          throw new Error("Operador binario '" + op + "' espera 2 argumentos.");
        }
        return { kind: "op", op: op, args: args };
      }
      throw new Error("Token invalido em S-expr: " + tok.value);
    }

    const ast = read();
    if (pos !== tokens.length) {
      throw new Error("Tokens excedentes apos expressao S-expr.");
    }
    return ast;
  }

  function parseInfix(tokens) {
    let pos = 0;

    function peek() {
      return pos < tokens.length ? tokens[pos] : null;
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) {
        throw new Error("Expressao incompleta.");
      }
      if (tok.type === "op" && tok.value === "-") {
        pos += 1;
        const inner = parsePrimary();
        if (inner.kind === "const" && typeof inner.value === "number") {
          return { kind: "const", value: -inner.value };
        }
        return { kind: "op", op: "neg", args: [inner] };
      }
      if (tok.type === "op" && (tok.value === "~" || tok.value === "bnot")) {
        pos += 1;
        return { kind: "op", op: "bnot", args: [parsePrimary()] };
      }
      if (tok.type === "op" && tok.value === "not") {
        pos += 1;
        return { kind: "op", op: "not", args: [parsePrimary()] };
      }
      if (tok.type === "num" || tok.type === "bool") {
        pos += 1;
        return { kind: "const", value: tok.value };
      }
      if (tok.type === "pvar") {
        pos += 1;
        return { kind: "pvar", name: tok.value };
      }
      if (tok.type === "ident") {
        pos += 1;
        return { kind: "var", name: tok.value };
      }
      if (tok.type === "paren" && tok.value === "(") {
        pos += 1;
        const inner = parseBinary(1);
        const close = peek();
        if (!close || close.type !== "paren" || close.value !== ")") {
          throw new Error("Parentese ')' esperado.");
        }
        pos += 1;
        return inner;
      }
      throw new Error("Token inesperado na expressao: " + tok.value);
    }

    function parseBinary(minPrec) {
      let left = parsePrimary();
      while (true) {
        const tok = peek();
        if (!tok || tok.type !== "op") {
          break;
        }
        const prec = INFIX_PREC[tok.value];
        if (prec === undefined || prec < minPrec) {
          break;
        }
        const op = tok.value;
        pos += 1;
        const right = parseBinary(prec + 1);
        left = { kind: "op", op: op, args: [left, right] };
      }
      return left;
    }

    const ast = parseBinary(1);
    if (pos !== tokens.length) {
      throw new Error("Token inesperado '" + tokens[pos].value + "'.");
    }
    return ast;
  }

  function parseExpression(input) {
    if (typeof input !== "string" || !input.trim()) {
      throw new Error("Informe uma expressao valida.");
    }
    const tokens = tokenize(input.trim());
    if (tokens.length === 0) {
      throw new Error("Expressao vazia.");
    }
    if (looksLikeSexpr(tokens)) {
      try {
        return parseSexpr(tokens);
      } catch (sexprErr) {
        return parseInfix(tokens);
      }
    }
    return parseInfix(tokens);
  }

  function parseRule(ruleText) {
    if (typeof ruleText !== "string" || !ruleText.trim()) {
      throw new Error("Regra vazia.");
    }
    const bidirectional = ruleText.indexOf("<=>") >= 0;
    const sep = bidirectional ? "<=>" : "=>";
    const parts = ruleText.split(sep);
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
      throw new Error("Use o formato 'lhs => rhs' ou 'lhs <=> rhs'.");
    }
    const lhs = parseExpression(parts[0].trim());
    const rhs = parseExpression(parts[1].trim());
    if (bidirectional) {
      return [
        { name: ruleText.trim() + " (->)", lhs: lhs, rhs: rhs },
        { name: ruleText.trim() + " (<-)", lhs: rhs, rhs: lhs }
      ];
    }
    return [{ name: ruleText.trim(), lhs: lhs, rhs: rhs }];
  }

  function astToSexpr(ast) {
    if (ast.kind === "const") {
      return String(ast.value);
    }
    if (ast.kind === "var" || ast.kind === "pvar") {
      return ast.name;
    }
    return "(" + ast.op + " " + ast.args.map(astToSexpr).join(" ") + ")";
  }

  function astToInfix(ast, parentPrec) {
    const pPrec = parentPrec || 0;
    if (ast.kind === "const") {
      return String(ast.value);
    }
    if (ast.kind === "var" || ast.kind === "pvar") {
      return ast.name;
    }
    if (ast.args.length === 1) {
      const sym = ast.op === "neg" ? "-" : (ast.op === "bnot" ? "~" : "not ");
      return sym + astToInfix(ast.args[0], 9);
    }
    const prec = INFIX_PREC[ast.op] || 0;
    const leftStr = astToInfix(ast.args[0], prec);
    const rightStr = astToInfix(ast.args[1], prec + 1);
    const expr = leftStr + " " + ast.op + " " + rightStr;
    return prec < pPrec ? "(" + expr + ")" : expr;
  }

  function astCost(ast, costModel) {
    if (ast.kind === "const") {
      return costModel.const;
    }
    if (ast.kind === "var" || ast.kind === "pvar") {
      return costModel.var;
    }
    let total = global.EqSatExtractor.opCost(ast.op, costModel);
    for (let i = 0; i < ast.args.length; i += 1) {
      total += astCost(ast.args[i], costModel);
    }
    return total;
  }

  global.EqSatParser = {
    parseExpression: parseExpression,
    parseRule: parseRule,
    astToSexpr: astToSexpr,
    astToInfix: astToInfix,
    astCost: astCost
  };
})(window);
