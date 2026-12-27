import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

REQUIRED_FILES = [
    "index.html",
    "vercel.json",
    "css/eqsat.css",
    "js/parser.js",
    "js/egraph.js",
    "js/rewrites.js",
    "js/extractor.js",
    "js/graph-svg.js",
    "js/app.js",
    "README.md",
    "LICENSE",
    ".gitignore",
]

REQUIRED_SECURITY_HEADERS = {
    "Content-Security-Policy",
    "Strict-Transport-Security",
    "X-Content-Type-Options",
    "X-Frame-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "Cross-Origin-Opener-Policy",
    "Cross-Origin-Resource-Policy",
}

FORBIDDEN_JS_PATTERNS = [
    r"\beval\s*\(",
    r"\bnew\s+Function\s*\(",
    r"\bdocument\.write\s*\(",
    r"javascript:",
    r"\.innerHTML\b",
    r"\.outerHTML\b",
    r"\.insertAdjacentHTML\b",
]

def check_syntax_balance(source: str) -> bool:
    stack = []
    pairs = {")": "(", "]": "[", "}": "{"}
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            while i < n and source[i] != "\n":
                i += 1
            continue
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            i += 2
            while i + 1 < n and not (source[i] == "*" and source[i + 1] == "/"):
                i += 1
            i += 2
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            i += 1
            while i < n:
                if source[i] == "\\":
                    i += 2
                    continue
                if source[i] == quote:
                    break
                i += 1
            i += 1
            continue
        if ch in "([{":
            stack.append(ch)
        elif ch in ")]}":
            if not stack or stack[-1] != pairs[ch]:
                return False
            stack.pop()
        i += 1
    return not stack


def comment_density(source: str) -> float:
    lines = source.splitlines()
    if not lines:
        return 0.0
    comment_lines = 0
    in_block = False
    for line in lines:
        s = line.strip()
        if not s:
            continue
        if in_block:
            comment_lines += 1
            if "*/" in s:
                in_block = False
        elif s.startswith("//"):
            comment_lines += 1
        elif s.startswith("/*"):
            comment_lines += 1
            if "*/" not in s:
                in_block = True
    non_empty = sum(1 for line in lines if line.strip())
    return comment_lines / non_empty if non_empty else 0.0


class MirrorEGraph:
    def __init__(self):
        self.parent = []
        self.memo = {}
        self.nodes = {}
        self.parents = {}
        self.pending = []

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def add(self, op, args=()):
        cargs = tuple(self.find(a) for a in args)
        key = (op, cargs)
        if key in self.memo:
            return self.find(self.memo[key])
        eid = len(self.parent)
        self.parent.append(eid)
        self.nodes[eid] = [key]
        self.parents[eid] = []
        self.memo[key] = eid
        for a in cargs:
            self.parents[a].append((key, eid))
        return eid

    def merge(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return ra
        root, other = (ra, rb) if ra < rb else (rb, ra)
        self.parent[other] = root
        self.nodes[root] = list(dict.fromkeys(self.nodes[root] + self.nodes[other]))
        self.parents[root].extend(self.parents[other])
        del self.nodes[other]
        del self.parents[other]
        self.pending.append(root)
        return root

    def rebuild(self):
        while self.pending:
            todo = list({self.find(x) for x in self.pending})
            self.pending.clear()
            for cid in todo:
                cid = self.find(cid)
                if cid not in self.parents:
                    continue
                unions = []
                for (op, args), owner in self.parents[cid]:
                    self.memo.pop((op, args), None)
                    ck = (op, tuple(self.find(a) for a in args))
                    own = self.find(owner)
                    if ck in self.memo:
                        unions.append((self.memo[ck], own))
                    else:
                        self.memo[ck] = own
                for x, y in unions:
                    self.merge(x, y)

    def extract_cost(self, root_id, cost_map):
        costs = {cid: float("inf") for cid in self.nodes}
        changed = True
        while changed:
            changed = False
            for cid, nlist in self.nodes.items():
                for op, args in nlist:
                    total = cost_map.get(op, 0) + sum(costs[self.find(a)] for a in args)
                    if total < costs[cid]:
                        costs[cid] = total
                        changed = True
        return costs[self.find(root_id)]


class EGraphEqSatStudioTests(unittest.TestCase):
    def read(self, rel: str) -> str:
        return (ROOT / rel).read_text(encoding="utf-8")

    def test_01_required_files_exist(self):
        for rel in REQUIRED_FILES:
            self.assertTrue((ROOT / rel).is_file(), f"Arquivo ausente: {rel}")

    def test_02_vercel_json_security_headers(self):
        data = json.loads(self.read("vercel.json"))
        rules = data["headers"]
        self.assertEqual(rules[0]["source"], "/(.*)")
        headers = {h["key"]: h["value"] for h in rules[0]["headers"]}
        self.assertTrue(REQUIRED_SECURITY_HEADERS.issubset(headers.keys()))
        csp = headers["Content-Security-Policy"]
        self.assertIn("script-src 'self'", csp)
        self.assertIn("style-src 'self'", csp)
        self.assertIn("object-src 'none'", csp)
        self.assertIn("frame-ancestors 'none'", csp)

    def test_03_no_inline_scripts_handlers_or_styles(self):
        html = self.read("index.html")
        for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", html, re.S | re.I):
            self.assertIn("src=", m.group(1), "Script inline encontrado")
            self.assertEqual(m.group(2).strip(), "", "Corpo inline em <script>")
        self.assertIsNone(re.search(r"\son[a-z]+\s*=", html, re.I), "Handler on*= encontrado")
        self.assertIsNone(re.search(r"\sstyle\s*=", html, re.I), "Atributo style inline encontrado")

    def test_04_no_external_urls(self):
        js_files = ["js/parser.js", "js/egraph.js", "js/rewrites.js", "js/extractor.js", "js/graph-svg.js", "js/app.js"]
        for rel in ["index.html", "css/eqsat.css"] + js_files:
            content = self.read(rel).replace("http://www.w3.org/2000/svg", "")
            self.assertNotIn("http://", content, f"URL http:// em {rel}")
            self.assertNotIn("https://", content, f"URL https:// em {rel}")

    def test_05_local_asset_references_valid(self):
        html = self.read("index.html")
        refs = re.findall(r'(?:src|href)="([^"]+)"', html)
        self.assertGreaterEqual(len(refs), 7)
        for ref in refs:
            self.assertTrue((ROOT / ref).is_file(), f"Referencia invalida: {ref}")

    def test_06_no_forbidden_dom_sinks(self):
        for rel in ["js/parser.js", "js/egraph.js", "js/rewrites.js", "js/extractor.js", "js/graph-svg.js", "js/app.js"]:
            src = self.read(rel)
            for pattern in FORBIDDEN_JS_PATTERNS:
                self.assertIsNone(re.search(pattern, src), f"Padrao proibido {pattern} em {rel}")

    def test_07_dom_ids_referenced_in_app_exist(self):
        html_ids = set(re.findall(r'\bid="([^"]+)"', self.read("index.html")))
        js_ids = set(re.findall(r'getElementById\("([^"]+)"\)', self.read("js/app.js")))
        self.assertEqual(js_ids - html_ids, set(), f"IDs ausentes no HTML: {js_ids - html_ids}")

    def test_08_js_syntax_balance(self):
        for rel in ["js/parser.js", "js/egraph.js", "js/rewrites.js", "js/extractor.js", "js/graph-svg.js", "js/app.js"]:
            self.assertTrue(check_syntax_balance(self.read(rel)), f"Desbalanceamento em {rel}")

    def test_09_css_syntax_balance(self):
        self.assertTrue(check_syntax_balance(self.read("css/eqsat.css")))

    def test_10_egraph_core_structures_present(self):
        src = self.read("js/egraph.js")
        for sym in ["class UnionFind", "class EClass", "class EGraph", "rebuild()", "repair(", "evalConstNode", "this.memo"]:
            self.assertIn(sym, src, f"Simbolo obrigatorio ausente em egraph.js: {sym}")

    def test_11_parser_supports_sexpr_and_infix(self):
        src = self.read("js/parser.js")
        for sym in ["parseSexpr", "parseInfix", "parseRule", "astToSexpr", "astToInfix"]:
            self.assertIn(sym, src)

    def test_12_rewrites_ematch_and_three_rulebooks(self):
        src = self.read("js/rewrites.js")
        for sym in ["function ematch", "function instantiate", "function runEqSat", "arithmetic:", "bithacks:", "boolean:", "mul-pow2-shift"]:
            self.assertIn(sym, src, f"Simbolo ausente em rewrites.js: {sym}")

    def test_13_extractor_fixed_point_cost_model(self):
        src = self.read("js/extractor.js")
        for sym in ["DEFAULT_COST_MODEL", "function extract", "div: 10", "mul: 4", "shift: 1", "add: 1", "const: 0"]:
            self.assertIn(sym, src)

    def test_14_svg_visualizer_renders_eclasses_and_optimal_tree(self):
        src = self.read("js/graph-svg.js")
        for sym in ["createElementNS", "renderEGraph", "stroke-dasharray", "chosenNodeKeys", "chosenEdges", "eg-arrow-best"]:
            self.assertIn(sym, src)

    def test_15_comment_density_low(self):
        for rel in ["js/parser.js", "js/egraph.js", "js/rewrites.js", "js/extractor.js", "js/graph-svg.js", "js/app.js"]:
            density = comment_density(self.read(rel))
            self.assertLess(density, 0.12, f"Densidade de comentarios alta ({density:.2%}) em {rel}")

    def test_16_readme_format_and_vercel_docs(self):
        readme = self.read("README.md")
        emoji_re = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")
        self.assertIsNone(emoji_re.search(readme))
        self.assertIn("Vercel", readme)

    def test_17_license_and_gitignore(self):
        lic = self.read("LICENSE")
        self.assertIn("MIT License", lic)
        self.assertIn("2026 Carlos", lic)
        gi = self.read(".gitignore")
        self.assertIn("__pycache__/", gi)
        self.assertIn("*.pyc", gi)

    def test_18_phase_ordering_mirror_eqsat(self):
        eg = MirrorEGraph()
        a = eg.add("var:a")
        two = eg.add("num:2")
        one = eg.add("num:1")
        mul = eg.add("*", (a, two))
        root = eg.add("/", (mul, two))
        costs = {"/": 10, "*": 4, "<<": 1, "var:a": 0, "num:2": 0, "num:1": 0}
        self.assertEqual(eg.extract_cost(root, costs), 14)

        shift = eg.add("<<", (a, one))
        eg.merge(mul, shift)
        eg.rebuild()
        self.assertEqual(eg.extract_cost(root, costs), 11)

        eg.merge(root, a)
        eg.rebuild()
        self.assertEqual(eg.extract_cost(root, costs), 0)

        x = eg.add("var:x")
        dup = eg.add("+", (eg.add("*", (a, two)), x))
        dup_from_shift = eg.add("+", (shift, x))
        eg.merge(eg.add("*", (a, two)), shift)
        eg.rebuild()
        self.assertEqual(eg.find(dup), eg.find(dup_from_shift))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(EGraphEqSatStudioTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
