/**
 * Safe arithmetic evaluator for CALCULATION properties (see
 * docs/ARCHITECTURE.md -> "Calculation properties"). Deliberately NOT
 * eval()/new Function() - a formula is tenant-authored text, and this app
 * already has a real-RCE lesson learned from the workflow run_code action
 * (needed a genuine isolated-vm sandbox before shipping). A formula only
 * ever needs +, -, *, /, parentheses, numeric literals, and references to
 * other properties by name - a deliberately bounded grammar, small enough
 * that a hand-written recursive-descent parser is the whole sandbox: there
 * is no code execution surface to escape because there is no `eval` call
 * anywhere in the implementation.
 */

export class FormulaError extends Error {}

type TokenType = "num" | "ident" | "+" | "-" | "*" | "/" | "(" | ")";
interface Token {
  type: TokenType;
  value: string;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < input.length && /[0-9.]/.test(input[j])) j++;
      tokens.push({ type: "num", value: input.slice(i, j) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9_]/.test(input[j])) j++;
      tokens.push({ type: "ident", value: input.slice(i, j) });
      i = j;
      continue;
    }
    if ("+-*/()".includes(ch)) {
      tokens.push({ type: ch as TokenType, value: ch });
      i++;
      continue;
    }
    throw new FormulaError(`Unexpected character "${ch}" in formula`);
  }
  return tokens;
}

/**
 * Grammar: expr := term (('+'|'-') term)* ; term := factor (('*'|'/') factor)*
 * ; factor := '-' factor | number | identifier | '(' expr ')'
 * `values` resolves an identifier to a number - a missing or non-numeric
 * reference throws FormulaError, which callers treat as "not computable
 * right now" (null), not a crash - same "a formula can reference a property
 * that isn't set yet" tolerance as any other derived value in this app.
 */
export function evaluateFormula(formula: string, values: Record<string, number>): number {
  const tokens = tokenize(formula);
  let pos = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }
  function next(): Token {
    const tok = tokens[pos++];
    if (!tok) throw new FormulaError("Unexpected end of formula");
    return tok;
  }

  function parseExpr(): number {
    let value = parseTerm();
    while (peek() && (peek()!.type === "+" || peek()!.type === "-")) {
      const op = next().type;
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseFactor();
    while (peek() && (peek()!.type === "*" || peek()!.type === "/")) {
      const op = next().type;
      const rhs = parseFactor();
      value = op === "*" ? value * rhs : value / rhs;
    }
    return value;
  }

  function parseFactor(): number {
    const tok = peek();
    if (!tok) throw new FormulaError("Unexpected end of formula");
    if (tok.type === "-") {
      next();
      return -parseFactor();
    }
    if (tok.type === "(") {
      next();
      const value = parseExpr();
      const closing = next();
      if (closing.type !== ")") throw new FormulaError('Expected ")"');
      return value;
    }
    if (tok.type === "num") {
      next();
      return Number(tok.value);
    }
    if (tok.type === "ident") {
      next();
      const value = values[tok.value];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new FormulaError(`"${tok.value}" is not a number`);
      }
      return value;
    }
    throw new FormulaError(`Unexpected token "${tok.value}"`);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new FormulaError("Unexpected trailing input in formula");
  return result;
}
