# egraph-eqsat-studio

[![CI](https://github.com/C12V/egraph-eqsat-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/C12V/egraph-eqsat-studio/actions/workflows/ci.yml)

Bancada interativa no navegador para E-Graphs e Equality Saturation no estilo `egg` / `egglog`.

## Motivacao e phase-ordering

Em compiladores tradicionais, reescritas destrutivas em sequencia sofrem do problema de *phase-ordering*: aplicar `a * 2 -> a << 1` antes da regra de cancelamento `(/ (* a b) b) -> a` impede a simplificacao de `(a * 2) / 2` para `a`.

A saturação de igualdade evita essa perda representando todas as formas equivalentes simultaneamente em um grafo de classes de equivalência (E-Graph):

- **Union-Find e Hashcons:** `UnionFind` com compressão de caminhos mantem os representantes canonicos; o mapa `memo` indexa `(op, canonical_children)` para `eclass_id` garantindo compartilhamento estrutural.
- **Analise de E-Class (Constant Folding):** cada e-class preserva o resultado de avaliação constante quando conhecido e propaga esse dado durante `merge()`, permitindo que regras dependentes de constante (como `x * 2^k => x << k`) disparem mesmo sobre subexpressoes dobradas.
- **Congruence Closure (`rebuild`):** após cada lote de unioes, uma worklist re-canonicaliza nos pais no hashcons; colisoes geram novas unioes iterativamente até o invariante de congruencia ser restaurado.
- **E-Matching em lote:** cada iteracao coleta todas as correspondencias antes de aplicar as escritas (`read -> write -> rebuild`), respeitando limites configuraveis de iteracoes e de e-nodes.
- **Extração otima por modelo de custo:** um algoritmo de ponto fixo calcula o custo mínimo de cada e-class e reconstroi a AST mais barata (lidando naturalmente com ciclos criados por comutatividade ou associatividade).

## Recursos do estudio

- Parser automático para expressões **infixas** e **S-expr** (`(a * 2) / 2`, `((x + 0) * 1) + (y - y)`, `(x ^ x) | (y & y)`, `(+ (* a b) (* a c))`, `not (not a and (a or b))`).
- Tres conjuntos de regras selecionaveis:
  - **Algebra Aritmetica:** identidades, cancelamento, distributividade/fatoracao, comutatividade e associatividade.
  - **Bit-Hacks & Forca de Operador:** redução de multiplicacao/divisão por potencia de 2 para shift (`<<`, `>>`), anulacao XOR, absorcao AND/OR e dupla negacao bitwise.
  - **Logica Booleana:** leis de De Morgan, absorcao, dupla negacao e identidades booleanas.
- Editor para regras customizadas no formato `lhs => rhs` ou bidirecional `lhs <=> rhs`.
- Modelo de custo editavel em tempo real (`div`, `mul`, `shift`, `add/sub`, `bitwise`, `bool`, `const`, `var`) que re-extrai a AST sem precisar resaturar o e-graph.
- Visualizador SVG interativo desenhando e-classes (caixas tracejadas), e-nodes, arestas direcionadas e destaque em laranja para a árvore otima extraida.
- Modo passo a passo por iteracao de saturação (`|<`, `<`, `Play/Pause`, `>`, `>|`) e tabela comparativa AST Original vs AST Otimizada com custo e economia percentual.

## Estrutura

```text
egraph-eqsat-studio/
  index.html
  vercel.json
  css/eqsat.css
  js/parser.js
  js/egraph.js
  js/rewrites.js
  js/extractor.js
  js/graph-svg.js
  js/app.js
  tests/verify.py
```

## Uso local

Abra `index.html` no navegador ou sirva a pasta com `python3 -m http.server`.

## Publicacao na Vercel e GitHub Pages

O projeto e 100% estático, offline e sem dependências externas. O arquivo `vercel.json` configura headers de seguranca prontos (`Content-Security-Policy` com `script-src 'self'` e `style-src 'self'`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` e `Cross-Origin-Resource-Policy`) para publicacao direta na Vercel ou GitHub Pages.

## Verificação

```bash
python3 tests/verify.py
```

## Licença

MIT (c) 2026 Carlos.
