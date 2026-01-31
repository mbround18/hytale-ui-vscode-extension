const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
const PAIRS = { "{": "}", "(": ")", "[": "]" };

const TOKEN = {
  AT: "AT",
  DOLLAR: "DOLLAR",
  HASH: "HASH",
  DOT: "DOT",
  LBRACE: "LBRACE",
  RBRACE: "RBRACE",
  IDENT: "IDENT",
  STRING: "STRING",
  LOCALIZATION: "LOCALIZATION",
  EQ: "EQ",
  SEMI: "SEMI",
  OTHER: "OTHER",
};

function isIdentStart(ch) {
  return /[A-Za-z_]/.test(ch);
}

function isIdent(ch) {
  return /[A-Za-z0-9_]/.test(ch);
}

function tokenize(text, diagnostics) {
  const tokens = [];
  let line = 0;
  let col = 0;
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let braceDepth = 0;
  const stack = [];

  const pushToken = (type, value, startLine, startCol) => {
    tokens.push({
      type,
      value,
      line: startLine,
      col: startCol,
      len: value.length,
      depth: braceDepth,
    });
  };

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === "\n") {
      line++;
      col = 0;
      inLineComment = false;
      i++;
      continue;
    }

    if (inLineComment) {
      col++;
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
        col += 2;
        continue;
      }
      col++;
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 2;
      col += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      col += 2;
      continue;
    }

    if (ch === '"') {
      const startLine = line;
      const startCol = col;
      let value = "";
      i++;
      col++;
      let escaped = false;
      while (i < text.length) {
        const c = text[i];
        if (c === "\n") {
          line++;
          col = 0;
          i++;
          escaped = false;
          continue;
        }
        if (!escaped && c === '"') {
          i++;
          col++;
          break;
        }
        if (!escaped && c === "\\") {
          escaped = true;
          value += c;
          i++;
          col++;
          continue;
        }
        escaped = false;
        value += c;
        i++;
        col++;
      }
      pushToken(TOKEN.STRING, value, startLine, startCol);
      continue;
    }

    if (OPENERS.has(ch)) {
      if (ch === "{") {
        pushToken(TOKEN.LBRACE, "{", line, col);
        braceDepth++;
      }
      stack.push({ ch, line, col });
      col++;
      i++;
      continue;
    }

    if (CLOSERS.has(ch)) {
      if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
        pushToken(TOKEN.RBRACE, "}", line, col);
      }
      if (stack.length === 0) {
        diagnostics.push({ message: `Unexpected closing '${ch}'`, line, col });
      } else {
        const last = stack[stack.length - 1];
        if (PAIRS[last.ch] !== ch) {
          diagnostics.push({
            message: `Mismatched closing '${ch}', expected '${PAIRS[last.ch]}'`,
            line,
            col,
          });
        } else {
          stack.pop();
        }
      }
      col++;
      i++;
      continue;
    }

    if (ch === "@") {
      pushToken(TOKEN.AT, "@", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === "$") {
      pushToken(TOKEN.DOLLAR, "$", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === "#") {
      pushToken(TOKEN.HASH, "#", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === ".") {
      pushToken(TOKEN.DOT, ".", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === "=") {
      pushToken(TOKEN.EQ, "=", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === ";") {
      pushToken(TOKEN.SEMI, ";", line, col);
      col++;
      i++;
      continue;
    }

    if (ch === "%") {
      const startCol = col;
      let value = "%";
      i++;
      col++;
      while (i < text.length && (isIdent(text[i]) || text[i] === ".")) {
        value += text[i];
        i++;
        col++;
      }
      pushToken(TOKEN.LOCALIZATION, value, line, startCol);
      continue;
    }

    if (isIdentStart(ch)) {
      const startCol = col;
      let value = ch;
      i++;
      col++;
      while (i < text.length && isIdent(text[i])) {
        value += text[i];
        i++;
        col++;
      }
      pushToken(TOKEN.IDENT, value, line, startCol);
      continue;
    }

    col++;
    i++;
  }

  for (const unclosed of stack) {
    diagnostics.push({
      message: `Unclosed '${unclosed.ch}'`,
      line: unclosed.line,
      col: unclosed.col,
    });
  }

  return tokens;
}

function tokenEnd(token) {
  return token.col + (token.len || 1);
}

function parse(tokens) {
  const defs = new Map();
  const imports = new Map();
  const refs = [];
  const scopes = new Map();
  const templateDefs = new Map();
  const scopeStack = [];
  let scopeIdSeq = 0;

  const at = (index) => tokens[index];
  const is = (index, type, value) => {
    const token = tokens[index];
    if (!token) return false;
    if (token.type !== type) return false;
    if (value && token.value !== value) return false;
    return true;
  };

  for (let i = 0; i < tokens.length; i++) {
    if (is(i, TOKEN.LBRACE)) {
      if (
        is(i - 1, TOKEN.IDENT) &&
        is(i - 2, TOKEN.EQ) &&
        is(i - 3, TOKEN.IDENT) &&
        is(i - 4, TOKEN.AT)
      ) {
        const id = scopeIdSeq++;
        const startDepth = tokens[i].depth + 1;
        const templateName = tokens[i - 3].value;
        scopes.set(id, {
          id,
          startDepth,
          startLine: tokens[i].line,
          startCol: tokens[i].col,
          endLine: null,
          endCol: null,
          params: new Set(),
          templateName,
        });
        scopeStack.push(id);
        if (!templateDefs.has(templateName)) {
          templateDefs.set(templateName, scopes.get(id).params);
        }
      }
      continue;
    }

    if (is(i, TOKEN.RBRACE)) {
      if (scopeStack.length > 0) {
        const currentId = scopeStack[scopeStack.length - 1];
        const scope = scopes.get(currentId);
        if (scope && tokens[i].depth < scope.startDepth) {
          scope.endLine = tokens[i].line;
          scope.endCol = tokens[i].col;
          scopeStack.pop();
        }
      }
      continue;
    }

    if (
      is(i, TOKEN.DOLLAR) &&
      is(i + 1, TOKEN.IDENT) &&
      is(i + 2, TOKEN.EQ) &&
      is(i + 3, TOKEN.STRING) &&
      tokens[i].depth === 0
    ) {
      const name = at(i + 1).value;
      const value = at(i + 3).value;
      imports.set(name, { name, value, line: at(i).line, col: at(i).col });
      i += 3;
      continue;
    }

    if (is(i, TOKEN.AT) && is(i + 1, TOKEN.IDENT) && is(i + 2, TOKEN.EQ)) {
      const name = at(i + 1).value;
      if (tokens[i].depth === 0) {
        if (!defs.has(name)) {
          defs.set(name, { name, line: at(i).line, col: at(i).col });
        }
      } else if (scopeStack.length > 0) {
        const currentId = scopeStack[scopeStack.length - 1];
        const scope = scopes.get(currentId);
        if (scope) {
          scope.params.add(name);
        }
      }
      i += 2;
      continue;
    }

    if (is(i, TOKEN.AT) && is(i + 1, TOKEN.IDENT)) {
      if (is(i + 2, TOKEN.EQ)) {
        continue;
      }
      const name = at(i + 1).value;
      refs.push({
        name,
        line: at(i).line,
        col: at(i).col,
        endLine: at(i + 1).line,
        endCol: tokenEnd(at(i + 1)),
        kind: "local",
        scopeId:
          scopeStack.length > 0 ? scopeStack[scopeStack.length - 1] : null,
      });
      i += 1;
      continue;
    }

    if (
      is(i, TOKEN.DOLLAR) &&
      is(i + 1, TOKEN.IDENT) &&
      is(i + 2, TOKEN.DOT) &&
      is(i + 3, TOKEN.AT) &&
      is(i + 4, TOKEN.IDENT)
    ) {
      refs.push({
        module: at(i + 1).value,
        name: at(i + 4).value,
        line: at(i).line,
        col: at(i).col,
        endLine: at(i + 4).line,
        endCol: tokenEnd(at(i + 4)),
        kind: "module",
        scopeId:
          scopeStack.length > 0 ? scopeStack[scopeStack.length - 1] : null,
      });
      i += 4;
      continue;
    }
  }

  return { defs, imports, refs, scopes, templateDefs, tokens };
}

function analyze(text) {
  const diagnostics = [];
  const tokens = tokenize(text, diagnostics);
  const symbols = parse(tokens);
  return { diagnostics, symbols };
}

module.exports = { analyze, TOKEN };
