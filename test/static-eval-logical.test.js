const { parseExpressionAt } = require('acorn');
const { evaluate } = require('../out/utils/static-eval');

it.each([
  ["null ?? (unknown ? 'a' : 'b')", 'a', 'b'],
  ["(flag ? null : null) ?? (unknown ? 'a' : 'b')", 'a', 'b'],
  ["false || (unknown ? 'a' : 'b')", 'a', 'b'],
  ["'' || (unknown ? 'a' : 'b')", 'a', 'b'],
  ["'fallback' || (unknown ? 'a' : 'b')", 'fallback', 'fallback'],
  ["false && (unknown ? 'a' : 'b')", false, false],
  ["true && (unknown ? 'a' : 'b')", 'a', 'b'],
])('evaluates both branches of %s', async (expression, ifTrue, otherwise) => {
  const ast = parseExpressionAt(expression, 0, { ecmaVersion: 2020 });
  await expect(evaluate(ast)).resolves.toEqual({
    test: ast.right.test,
    ifTrue,
    else: otherwise,
  });
});

it.each([
  ["null ?? './fallback'", './fallback'],
  ["'' ?? './fallback'", ''],
  ['false ?? unknown', false],
  ['0 ?? 1', 0],
])(
  'evaluates %s without falling back on falsy values',
  async (expression, value) => {
    const ast = parseExpressionAt(expression, 0, { ecmaVersion: 2020 });
    await expect(evaluate(ast)).resolves.toEqual({ value });
  },
);

it.each([
  "(unknown ? null : './b') ?? './a'",
  "(unknown ? './a' : './b') ?? fallback",
])('coalesces the branches of %s independently', async (expression) => {
  const ast = parseExpressionAt(expression, 0, { ecmaVersion: 2020 });
  await expect(evaluate(ast)).resolves.toEqual({
    test: ast.left.test,
    ifTrue: './a',
    else: './b',
  });
});

it('retains the possible fallback without folding an unknown override', async () => {
  const { UNKNOWN } = require('../out/utils/static-eval');
  const ast = parseExpressionAt("unknown ?? './a'", 0, { ecmaVersion: 2020 });
  await expect(evaluate(ast, {}, false)).resolves.toBeUndefined();
  await expect(evaluate(ast)).resolves.toEqual({
    test: ast,
    ifTrue: UNKNOWN,
    else: './a',
  });
  const comparison = parseExpressionAt("(unknown ?? './a') === './b'", 0, {
    ecmaVersion: 2020,
  });
  await expect(evaluate(comparison)).resolves.toBeUndefined();
});

it('keeps both conditional fallbacks without resolving the override', async () => {
  const source = "unknown ?? (flag ? './a' : './b')";
  const parse = (code) => parseExpressionAt(code, 0, { ecmaVersion: 2020 });
  await expect(evaluate(parse(source), {}, false)).resolves.toBeUndefined();
  await expect(evaluate(parse(source))).resolves.toMatchObject({
    ifTrue: './a',
    else: './b',
  });
  await expect(
    evaluate(parse(`(${source}) === './a'`)),
  ).resolves.toBeUndefined();
  await expect(
    evaluate(parse(`new URL(${source}, 'file:///app/')`), { URL }),
  ).resolves.toBeUndefined();
});
