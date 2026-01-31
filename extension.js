const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const parser = require("./parser");
const commonUiDefs = require("./commonUi");

const ATTRIBUTES_PATH = path.join(__dirname, "syntaxes", "attributes.json");
const PATH_ATTRIBUTES_PATH = path.join(
  __dirname,
  "syntaxes",
  "path-attributes.json",
);
const PARAMS_PATH = path.join(__dirname, "syntaxes", "params.json");
const VALUE_MAP_PATH = path.join(__dirname, "syntaxes", "property-values.json");
const PATH_KEY_FILTER =
  /(Path|Texture|Image|Icon|Sound|Background|Overlay|Mask)$/;
const DEFAULT_VALUE_OVERRIDES = {
  properties: {
    Alignment: [
      "Horizontal",
      "Vertical",
      "Center",
      "Left",
      "Right",
      "Top",
      "Bottom",
    ],
    HorizontalAlignment: ["Left", "Center", "Right", "Start", "End"],
    VerticalAlignment: ["Top", "Center", "Bottom"],
    LayoutMode: [
      "Top",
      "Bottom",
      "Left",
      "Right",
      "Center",
      "Middle",
      "Full",
      "TopScrolling",
      "BottomScrolling",
      "LeftScrolling",
      "CenterMiddle",
      "MiddleCenter",
      "LeftCenterWrap",
    ],
    Direction: ["Start", "End"],
    ResizeAt: ["Start", "End"],
  },
  params: {
    Alignment: ["Center", "Start", "End", "Left", "Right", "Top", "Bottom"],
    HorizontalAlignment: ["Left", "Center", "Right", "Start", "End"],
    VerticalAlignment: ["Top", "Center", "Bottom"],
    LayoutMode: ["Top", "Bottom", "Left", "Right", "Center", "Middle", "Full"],
  },
};

const assetIndexes = new Map();
let assetsIndexingEnabled = true;

function isInString(prefix) {
  let count = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === '"' && prefix[i - 1] !== "\\") {
      count++;
    }
  }
  return count % 2 === 1;
}

function getStringPrefix(prefix) {
  const lastQuote = prefix.lastIndexOf('"');
  if (lastQuote === -1) return null;
  return prefix.slice(lastQuote + 1);
}

function getPathContext(linePrefix) {
  const importMatch = /^\s*\$[A-Za-z_][A-Za-z0-9_]*\s*=\s*"[^"]*$/.test(
    linePrefix,
  );
  if (importMatch) {
    return { key: "import" };
  }

  const keyMatch = linePrefix.match(/\b([A-Za-z_][A-Za-z0-9_]*)\s*:\s*"[^"]*$/);
  if (keyMatch) {
    return { key: keyMatch[1] };
  }

  return null;
}

function getImportAtPosition(document, position) {
  const lineText = document.lineAt(position.line).text;
  const match = lineText.match(/^\s*\$[A-Za-z_][A-Za-z0-9_]*\s*=\s*"([^"]*)"/);
  if (!match) return null;
  const full = match[0];
  const value = match[1];
  const quoteIndex = lineText.indexOf('"');
  if (quoteIndex === -1) return null;
  const start = quoteIndex + 1;
  const end = start + value.length;
  if (position.character < start || position.character > end) return null;
  return { value, start, end };
}

function loadJsonList(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      return list;
    }
  } catch {
    // Ignore; fallback to empty list.
  }
  return [];
}

async function hasJavaWorkspace() {
  const javaFiles = await vscode.workspace.findFiles(
    "**/*.java",
    "**/{node_modules,build,out,dist,target}/**",
    1,
  );
  return javaFiles.length > 0;
}

function provideAttributeCompletions(attributes) {
  return {
    provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (isInString(prefix)) {
        return undefined;
      }

      // Avoid suggesting properties when typing parameters (@Name = ...)
      if (/@\w*$/.test(prefix)) {
        return undefined;
      }

      // Avoid suggesting properties when typing values (after :)
      if (/:\s*[^;]*$/.test(prefix)) {
        return undefined;
      }

      const items = attributes.map((name) => {
        const item = new vscode.CompletionItem(
          name,
          vscode.CompletionItemKind.Property,
        );
        item.insertText = name;
        return item;
      });

      return items;
    },
  };
}

function provideParamCompletions(params) {
  return {
    provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (isInString(prefix)) {
        return undefined;
      }

      if (!/@\w*$/.test(prefix)) {
        return undefined;
      }

      const symbols = parser.analyze(document.getText()).symbols;
      const merged = new Map();
      const scope = getScopeAtPosition(symbols.scopes, position);
      if (scope) {
        for (const name of scope.params) {
          merged.set(name, { kind: vscode.CompletionItemKind.Variable });
        }
      }
      for (const name of symbols.defs.keys()) {
        merged.set(name, { kind: vscode.CompletionItemKind.Constant });
      }

      const items = Array.from(merged.entries()).map(([name, meta]) => {
        const item = new vscode.CompletionItem(
          name,
          vscode.CompletionItemKind.Variable,
        );
        item.kind = meta.kind;
        item.insertText = name;
        return item;
      });

      return items;
    },
  };
}

function provideModuleCompletions() {
  return {
    provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (isInString(prefix)) {
        return undefined;
      }

      if (!/\$[A-Za-z_]*$/.test(prefix)) {
        return undefined;
      }

      const symbols = parser.analyze(document.getText()).symbols;
      const items = [];
      for (const name of symbols.imports.keys()) {
        const item = new vscode.CompletionItem(
          name,
          vscode.CompletionItemKind.Module,
        );
        item.insertText = name;
        items.push(item);
      }
      if (!symbols.imports.has("Common")) {
        items.push(
          new vscode.CompletionItem("Common", vscode.CompletionItemKind.Module),
        );
      }
      if (!symbols.imports.has("C")) {
        items.push(
          new vscode.CompletionItem("C", vscode.CompletionItemKind.Module),
        );
      }

      return items;
    },
  };
}

function isWithinScope(scope, position) {
  if (!scope) return false;
  if (position.line < scope.startLine) return false;
  if (position.line === scope.startLine && position.character < scope.startCol)
    return false;
  if (scope.endLine !== null) {
    if (position.line > scope.endLine) return false;
    if (position.line === scope.endLine && position.character > scope.endCol)
      return false;
  }
  return true;
}

function getScopeAtPosition(scopes, position) {
  if (!scopes || scopes.size === 0) return null;
  let best = null;
  for (const scope of scopes.values()) {
    if (!isWithinScope(scope, position)) continue;
    if (!best || scope.startDepth > best.startDepth) {
      best = scope;
    }
  }
  return best;
}

function provideModuleDefCompletions() {
  return {
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (isInString(prefix)) {
        return undefined;
      }

      const match = prefix.match(
        /\$([A-Za-z_][A-Za-z0-9_]*)\.@([A-Za-z0-9_]*)$/,
      );
      if (!match) {
        return undefined;
      }

      const moduleName = match[1];
      const analysis = parser.analyze(document.getText());
      const importInfo = analysis.symbols.imports.get(moduleName);
      const commonDefs = getCommonDefs(moduleName, importInfo);
      if (commonDefs) {
        return commonDefs.map((name) => {
          const item = new vscode.CompletionItem(
            name,
            vscode.CompletionItemKind.Constant,
          );
          item.insertText = name;
          return item;
        });
      }
      const assetDefs = getAssetDefs(document, importInfo);
      if (assetDefs) {
        return assetDefs.map((name) => {
          const item = new vscode.CompletionItem(
            name,
            vscode.CompletionItemKind.Constant,
          );
          item.insertText = name;
          return item;
        });
      }
      if (!importInfo || !importInfo.value) return undefined;

      const importPath = resolveImportPath(document, importInfo.value);
      if (!importPath) return undefined;
      let importDocText;
      try {
        importDocText = await fs.promises.readFile(importPath, "utf8");
      } catch {
        return undefined;
      }

      const imported = parser.analyze(importDocText);
      const items = [];
      for (const name of imported.symbols.defs.keys()) {
        const item = new vscode.CompletionItem(
          name,
          vscode.CompletionItemKind.Constant,
        );
        item.insertText = name;
        items.push(item);
      }

      return items;
    },
  };
}

function toForwardSlashes(value) {
  return value.split(path.sep).join("/");
}

function getConfig() {
  return vscode.workspace.getConfiguration("hytaleUi");
}

function getWorkspaceRoot(document) {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (folder) return folder.uri.fsPath;
  if (
    vscode.workspace.workspaceFolders &&
    vscode.workspace.workspaceFolders[0]
  ) {
    return vscode.workspace.workspaceFolders[0].uri.fsPath;
  }
  return null;
}

function getAssetsRoot(document) {
  const root = getWorkspaceRoot(document);
  if (!root) return null;
  const cfg = getConfig();
  const rel = cfg.get("unpackedAssetsRoot", "data/assets/Common");
  if (!rel) return null;
  return path.resolve(root, rel);
}

function findCommonRelativePath(documentPath) {
  const parts = documentPath.split(path.sep);
  const idx = parts.findIndex((p) => p.toLowerCase() === "common");
  if (idx === -1) return null;
  return parts.slice(idx + 1).join(path.sep);
}

function resolveImportPath(document, importValue) {
  const docDir = path.dirname(document.uri.fsPath);
  const relativeCandidate = path.resolve(docDir, importValue);
  if (fs.existsSync(relativeCandidate)) {
    return relativeCandidate;
  }

  if (!assetsIndexingEnabled) return null;
  const assetsRoot = getAssetsRoot(document);
  if (!assetsRoot) return null;
  if (!fs.existsSync(assetsRoot)) return null;

  const docRelFromCommon = findCommonRelativePath(docDir);
  if (!docRelFromCommon) return null;
  const assetDir = path.resolve(assetsRoot, docRelFromCommon);
  const assetCandidate = path.resolve(assetDir, importValue);
  if (fs.existsSync(assetCandidate)) {
    return assetCandidate;
  }
  return null;
}

function getAssetIndex(document) {
  const assetsRoot = getAssetsRoot(document);
  if (!assetsRoot) return null;
  if (!assetIndexes.has(assetsRoot)) {
    assetIndexes.set(assetsRoot, {
      root: assetsRoot,
      defsByRelPath: new Map(),
    });
  }
  return assetIndexes.get(assetsRoot);
}

async function indexAssetsRoot(document) {
  const assetsRoot = getAssetsRoot(document);
  if (!assetsRoot || !fs.existsSync(assetsRoot)) {
    return;
  }
  const index = getAssetIndex(document);
  if (!index) return;
  index.defsByRelPath.clear();

  const stack = [assetsRoot];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith(".ui")) continue;
      try {
        const text = await fs.promises.readFile(full, "utf8");
        const analysis = parser.analyze(text);
        const rel = path.relative(assetsRoot, full);
        index.defsByRelPath.set(rel, Array.from(analysis.symbols.defs.keys()));
      } catch {
        // ignore
      }
    }
  }
}

function providePathCompletions(pathKeys) {
  return {
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (!isInString(prefix)) {
        return undefined;
      }

      const context = getPathContext(prefix);
      if (!context) {
        return undefined;
      }

      if (context.key !== "import" && !pathKeys.has(context.key)) {
        return undefined;
      }

      const stringPrefix = getStringPrefix(prefix);
      if (stringPrefix === null) {
        return undefined;
      }

      const lastSlash = stringPrefix.lastIndexOf("/");
      const dirPart =
        lastSlash === -1 ? "" : stringPrefix.slice(0, lastSlash + 1);
      const segment =
        lastSlash === -1 ? stringPrefix : stringPrefix.slice(lastSlash + 1);

      const docDir = path.dirname(document.uri.fsPath);
      const fsDir = path.resolve(docDir, dirPart.replace(/\//g, path.sep));

      let entries;
      try {
        entries = await fs.promises.readdir(fsDir, { withFileTypes: true });
      } catch {
        return undefined;
      }

      const replaceRange = new vscode.Range(
        position.line,
        position.character - segment.length,
        position.line,
        position.character,
      );

      const items = [];
      for (const entry of entries) {
        const isDir = entry.isDirectory();
        const name = entry.name + (isDir ? "/" : "");

        if (!isDir) {
          const ext = path.extname(entry.name).toLowerCase();
          if (
            ext &&
            ![
              ".png",
              ".ogg",
              ".wav",
              ".jpg",
              ".jpeg",
              ".webp",
              ".ui",
              ".json",
            ].includes(ext)
          ) {
            continue;
          }
        }

        const item = new vscode.CompletionItem(
          name,
          isDir
            ? vscode.CompletionItemKind.Folder
            : vscode.CompletionItemKind.File,
        );
        item.range = replaceRange;
        item.insertText = toForwardSlashes(name);
        item.detail = isDir ? "folder" : "file";
        items.push(item);
      }

      return items;
    },
  };
}

function provideValueCompletions(valueMap) {
  const properties = valueMap.properties || {};
  const params = valueMap.params || {};
  const valueWord = /[A-Za-z_][A-Za-z0-9_]*$/;

  return {
    provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (isInString(prefix)) {
        return undefined;
      }

      const paramMatch = prefix.match(
        /@([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z0-9_]*)$/,
      );
      if (paramMatch) {
        const key = paramMatch[1];
        const current = paramMatch[2] || "";
        const values = params[key];
        if (!values || values.length === 0) return undefined;

        const replaceRange = new vscode.Range(
          position.line,
          position.character - current.length,
          position.line,
          position.character,
        );
        return values.map((value) => {
          const item = new vscode.CompletionItem(
            value,
            vscode.CompletionItemKind.EnumMember,
          );
          item.range = replaceRange;
          item.insertText = value;
          return item;
        });
      }

      const propMatch = prefix.match(
        /\\b([A-Za-z_][A-Za-z0-9_]*)\\s*:\\s*([A-Za-z0-9_]*)$/,
      );
      if (propMatch) {
        const key = propMatch[1];
        const current = propMatch[2] || "";
        const values = properties[key];
        if (!values || values.length === 0) return undefined;

        const replaceRange = new vscode.Range(
          position.line,
          position.character - current.length,
          position.line,
          position.character,
        );
        return values.map((value) => {
          const item = new vscode.CompletionItem(
            value,
            vscode.CompletionItemKind.EnumMember,
          );
          item.range = replaceRange;
          item.insertText = value;
          return item;
        });
      }

      if (!valueWord.test(prefix)) {
        return undefined;
      }

      return undefined;
    },
  };
}

function getWorkspaceBasePath(document, relativeRoot) {
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!workspaceFolder) return null;
  return path.join(workspaceFolder.uri.fsPath, relativeRoot);
}

function provideJavaBuilderPathCompletions() {
  return {
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position).text;
      const prefix = line.slice(0, position.character);

      if (!isInString(prefix)) {
        return undefined;
      }

      if (!/append\s*\(\s*\"[^\"]*$/.test(prefix)) {
        return undefined;
      }

      const baseRoot = getWorkspaceBasePath(
        document,
        path.join("src", "main", "resources", "Common", "UI", "Custom"),
      );
      if (!baseRoot) return undefined;

      const stringPrefix = getStringPrefix(prefix);
      if (stringPrefix === null) return undefined;

      const lastSlash = stringPrefix.lastIndexOf("/");
      const dirPart =
        lastSlash === -1 ? "" : stringPrefix.slice(0, lastSlash + 1);
      const segment =
        lastSlash === -1 ? stringPrefix : stringPrefix.slice(lastSlash + 1);

      const fsDir = path.resolve(baseRoot, dirPart.replace(/\//g, path.sep));

      let entries;
      try {
        entries = await fs.promises.readdir(fsDir, { withFileTypes: true });
      } catch {
        return undefined;
      }

      const replaceRange = new vscode.Range(
        position.line,
        position.character - segment.length,
        position.line,
        position.character,
      );

      const items = [];
      for (const entry of entries) {
        const isDir = entry.isDirectory();
        const name = entry.name + (isDir ? "/" : "");

        if (!isDir) {
          const ext = path.extname(entry.name).toLowerCase();
          if (ext && ext !== ".ui") {
            continue;
          }
        }

        const item = new vscode.CompletionItem(
          name,
          isDir
            ? vscode.CompletionItemKind.Folder
            : vscode.CompletionItemKind.File,
        );
        item.range = replaceRange;
        item.insertText = toForwardSlashes(name);
        item.detail = isDir ? "folder" : "file";
        items.push(item);
      }

      return items;
    },
  };
}

function findRefAtPosition(refs, position) {
  for (const ref of refs) {
    if (position.line < ref.line || position.line > ref.endLine) continue;
    if (position.line === ref.line && position.character < ref.col) continue;
    if (position.line === ref.endLine && position.character > ref.endCol)
      continue;
    return ref;
  }
  return null;
}

function getCommonDefs(moduleName, importInfo) {
  if (moduleName === "Common" || moduleName === "C") {
    return commonUiDefs;
  }
  if (
    importInfo &&
    importInfo.value &&
    /Common\\.ui$/i.test(importInfo.value)
  ) {
    return commonUiDefs;
  }
  return null;
}

function getAssetDefs(document, importInfo) {
  if (!assetsIndexingEnabled) return null;
  if (!importInfo || !importInfo.value) return null;
  const assetsRoot = getAssetsRoot(document);
  if (!assetsRoot) return null;
  const index = getAssetIndex(document);
  if (!index) return null;
  const docDir = path.dirname(document.uri.fsPath);
  const docRelFromCommon = findCommonRelativePath(docDir);
  if (!docRelFromCommon) return null;
  const assetDir = path.resolve(assetsRoot, docRelFromCommon);
  const assetCandidate = path.resolve(assetDir, importInfo.value);
  if (!assetCandidate.startsWith(assetsRoot)) return null;
  const rel = path.relative(assetsRoot, assetCandidate);
  return index.defsByRelPath.get(rel) || null;
}

async function resolveImportedDef(document, symbols, moduleName, defName) {
  const importInfo = symbols.imports.get(moduleName);
  const commonDefs = getCommonDefs(moduleName, importInfo);
  if (commonDefs && commonDefs.includes(defName)) {
    return null;
  }
  const assetDefs = getAssetDefs(document, importInfo);
  if (assetDefs && assetDefs.includes(defName)) {
    const assetsRoot = getAssetsRoot(document);
    const docDir = path.dirname(document.uri.fsPath);
    const docRelFromCommon = findCommonRelativePath(docDir);
    if (assetsRoot && docRelFromCommon) {
      const assetDir = path.resolve(assetsRoot, docRelFromCommon);
      const assetCandidate = path.resolve(assetDir, importInfo.value);
      return {
        uri: vscode.Uri.file(assetCandidate),
        line: 0,
        col: 0,
      };
    }
    return null;
  }
  if (!importInfo || !importInfo.value) return null;

  const importPath = resolveImportPath(document, importInfo.value);
  if (!importPath) return null;
  let importDocText;
  try {
    importDocText = await fs.promises.readFile(importPath, "utf8");
  } catch {
    return null;
  }

  const imported = parser.analyze(importDocText);
  const def = imported.symbols.defs.get(defName);
  if (!def) return null;

  return {
    uri: vscode.Uri.file(importPath),
    line: def.line,
    col: def.col,
  };
}

function collectUnknownRefDiagnostics(document, symbols) {
  const diagnostics = [];
  const localDefs = symbols.defs;
  const scopes = symbols.scopes || new Map();
  const importCache = new Map();

  for (const ref of symbols.refs) {
    if (ref.kind === "local") {
      if (localDefs.has(ref.name)) continue;
      if (ref.scopeId !== null) {
        const scope = scopes.get(ref.scopeId);
        if (scope && scope.params.has(ref.name)) continue;
      }
      const range = new vscode.Range(
        ref.line,
        ref.col,
        ref.endLine,
        ref.endCol,
      );
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          `Unknown reference @${ref.name}`,
          vscode.DiagnosticSeverity.Error,
        ),
      );
      continue;
    }

    if (ref.kind === "module") {
      const importInfo = symbols.imports.get(ref.module);
      const commonDefs = getCommonDefs(ref.module, importInfo);
      if (commonDefs) {
        if (!commonDefs.includes(ref.name)) {
          const range = new vscode.Range(
            ref.line,
            ref.col,
            ref.endLine,
            ref.endCol,
          );
          diagnostics.push(
            new vscode.Diagnostic(
              range,
              `Unknown imported reference $${ref.module}.@${ref.name}`,
              vscode.DiagnosticSeverity.Error,
            ),
          );
        }
        continue;
      }
      const assetDefs = getAssetDefs(document, importInfo);
      if (assetDefs) {
        if (!assetDefs.includes(ref.name)) {
          const range = new vscode.Range(
            ref.line,
            ref.col,
            ref.endLine,
            ref.endCol,
          );
          diagnostics.push(
            new vscode.Diagnostic(
              range,
              `Unknown imported reference $${ref.module}.@${ref.name}`,
              vscode.DiagnosticSeverity.Error,
            ),
          );
        }
        continue;
      }
      if (!importInfo || !importInfo.value) {
        const range = new vscode.Range(
          ref.line,
          ref.col,
          ref.endLine,
          ref.endCol,
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Unknown module $${ref.module}`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
        continue;
      }

      const importPath = resolveImportPath(document, importInfo.value);
      if (!importPath) {
        const range = new vscode.Range(
          ref.line,
          ref.col,
          ref.endLine,
          ref.endCol,
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Unknown imported reference $${ref.module}.@${ref.name}`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
        continue;
      }
      if (!importCache.has(importPath)) {
        try {
          const text = fs.readFileSync(importPath, "utf8");
          importCache.set(importPath, parser.analyze(text).symbols.defs);
        } catch {
          importCache.set(importPath, null);
        }
      }

      const defs = importCache.get(importPath);
      if (!defs || !defs.has(ref.name)) {
        const range = new vscode.Range(
          ref.line,
          ref.col,
          ref.endLine,
          ref.endCol,
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Unknown imported reference $${ref.module}.@${ref.name}`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }
  }

  return diagnostics;
}

function collectValueDiagnostics(document, valueMap) {
  const diagnostics = [];
  const properties = valueMap.properties || {};
  const params = valueMap.params || {};
  const propPattern =
    /\b([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  const paramPattern =
    /@([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/g;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    let match;
    while ((match = propPattern.exec(text))) {
      const key = match[1];
      const value = match[2];
      const afterIndex = match.index + match[0].length;
      const afterChar = text[afterIndex] || "";
      if (
        afterChar === "(" ||
        afterChar === "." ||
        afterChar === "/" ||
        afterChar === "*"
      ) {
        continue;
      }
      const allowed = properties[key];
      if (allowed && allowed.length > 0 && !allowed.includes(value)) {
        const start = match.index + text.slice(match.index).indexOf(value);
        const range = new vscode.Range(line, start, line, start + value.length);
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Invalid value '${value}' for ${key}`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }
    while ((match = paramPattern.exec(text))) {
      const key = match[1];
      const value = match[2];
      const afterIndex = match.index + match[0].length;
      const afterChar = text[afterIndex] || "";
      if (
        afterChar === "(" ||
        afterChar === "." ||
        afterChar === "/" ||
        afterChar === "*"
      ) {
        continue;
      }
      const allowed = params[key];
      if (allowed && allowed.length > 0 && !allowed.includes(value)) {
        const start = match.index + text.slice(match.index).indexOf(value);
        const range = new vscode.Range(line, start, line, start + value.length);
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Invalid value '${value}' for @${key}`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }
  }

  return diagnostics;
}

function collectTemplateParamDiagnostics(document, paramNames) {
  const diagnostics = [];
  const paramSet = new Set(paramNames || []);
  const stack = [];
  let pendingInvocation = false;

  const invocationRegex =
    /(?:^|\\s)(\\$[A-Za-z_][A-Za-z0-9_]*\\.@[A-Za-z_][A-Za-z0-9_]*|@[A-Za-z_][A-Za-z0-9_]*)\\s*\\{/;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    if (invocationRegex.test(text)) {
      const before = text.split("{")[0];
      if (!before.includes("=")) {
        pendingInvocation = true;
      }
    }

    const keyMatch = text.match(/^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*:/);
    if (keyMatch) {
      const key = keyMatch[1];
      const inTemplate = stack.some(Boolean);
      if (inTemplate && paramSet.has(key)) {
        const start = text.indexOf(key);
        const range = new vscode.Range(line, start, line, start + key.length);
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Use @${key} = ... inside template calls`,
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === "{") {
        if (pendingInvocation) {
          stack.push(true);
          pendingInvocation = false;
        } else {
          stack.push(false);
        }
      } else if (ch === "}") {
        stack.pop();
      }
    }
  }

  return diagnostics;
}

function collectInvalidImportedAssignmentDiagnostics(document) {
  const diagnostics = [];
  const assignPattern =
    /\\$[A-Za-z_][A-Za-z0-9_]*\\.@[A-Za-z_][A-Za-z0-9_]*\\s*=/g;
  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    let match;
    while ((match = assignPattern.exec(text))) {
      const start = match.index;
      const range = new vscode.Range(
        line,
        start,
        line,
        start + match[0].length - 1,
      );
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "Cannot assign to imported definitions. Use @Param = ... inside a template block, or Text: for properties.",
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }
  }
  return diagnostics;
}

function collectTemplateCallParamDiagnostics(document, symbols) {
  const diagnostics = [];
  const templateDefs = symbols.templateDefs || new Map();
  const importCache = new Map();
  const stack = [];

  const invocationRegex =
    /(\$[A-Za-z_][A-Za-z0-9_]*\.@[A-Za-z_][A-Za-z0-9_]*|@[A-Za-z_][A-Za-z0-9_]*)\s*\{/;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;

    const invokeMatch = text.match(invocationRegex);
    if (invokeMatch) {
      const raw = invokeMatch[1];
      if (raw.startsWith("$")) {
        const parts = raw.split(".@");
        stack.push({
          kind: "module",
          module: parts[0].slice(1),
          name: parts[1],
          params: new Set(),
        });
      } else {
        stack.push({ kind: "local", name: raw.slice(1), params: new Set() });
      }
    }

    const current = stack[stack.length - 1];
    if (current) {
      const paramAssignRegex = /@([A-Za-z_][A-Za-z0-9_]*)\s*=/g;
      let m;
      while ((m = paramAssignRegex.exec(text))) {
        current.params.add(m[1]);
      }
    }

    for (const ch of text) {
      if (ch === "{") {
        // handled by invocationRegex
      } else if (ch === "}") {
        const ctx = stack.pop();
        if (!ctx) continue;
        if (ctx.params.size === 0) continue;

        let allowed = null;
        if (ctx.kind === "local") {
          allowed = templateDefs.get(ctx.name) || null;
        } else if (ctx.kind === "module") {
          const importInfo = symbols.imports.get(ctx.module);
          const commonDefs = getCommonDefs(ctx.module, importInfo);
          if (commonDefs) {
            allowed = null;
          } else {
            const importPath =
              importInfo && importInfo.value
                ? resolveImportPath(document, importInfo.value)
                : null;
            if (importPath) {
              if (!importCache.has(importPath)) {
                try {
                  const txt = fs.readFileSync(importPath, "utf8");
                  importCache.set(
                    importPath,
                    parser.analyze(txt).symbols.templateDefs || new Map(),
                  );
                } catch {
                  importCache.set(importPath, null);
                }
              }
              const map = importCache.get(importPath);
              if (map) {
                allowed = map.get(ctx.name) || null;
              }
            }
          }
        }

        if (allowed) {
          for (const used of ctx.params) {
            if (!allowed.has(used)) {
              const range = new vscode.Range(line, 0, line, 1);
              diagnostics.push(
                new vscode.Diagnostic(
                  range,
                  `@${used} is not a parameter of ${ctx.kind === "module" ? `$${ctx.module}.@${ctx.name}` : `@${ctx.name}`}`,
                  vscode.DiagnosticSeverity.Error,
                ),
              );
            }
          }
        }
      }
    }
  }

  return diagnostics;
}

function collectStyleMismatchDiagnostics(document, symbols) {
  const diagnostics = [];
  const stack = [];
  const typeRegex = /^\s*([A-Za-z_][A-Za-z0-9_]*)\b[^=]*\{/;
  const styleRefRegex = /@([A-Za-z_][A-Za-z0-9_]*)/g;
  const moduleStyleRefRegex =
    /\$([A-Za-z_][A-Za-z0-9_]*)\.@([A-Za-z_][A-Za-z0-9_]*)/g;
  const styleDefRegex =
    /^\s*@([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
  const localStyleKinds = new Map();
  const importStyleKinds = new Map();

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const match = text.match(styleDefRegex);
    if (match) {
      localStyleKinds.set(match[1], match[2]);
    }
  }

  const getImportStyleKind = (moduleName, styleName) => {
    if (!symbols || !symbols.imports) return null;
    const importInfo = symbols.imports.get(moduleName);
    if (!importInfo || !importInfo.value) return null;
    const importPath = resolveImportPath(document, importInfo.value);
    if (!importPath) return null;
    if (!importStyleKinds.has(importPath)) {
      try {
        const text = fs.readFileSync(importPath, "utf8");
        const map = new Map();
        for (const line of text.split(/\r?\n/)) {
          const m = line.match(styleDefRegex);
          if (m) {
            map.set(m[1], m[2]);
          }
        }
        importStyleKinds.set(importPath, map);
      } catch {
        importStyleKinds.set(importPath, null);
      }
    }
    const map = importStyleKinds.get(importPath);
    if (!map) return null;
    return map.get(styleName) || null;
  };

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const typeMatch = text.match(typeRegex);
    if (typeMatch) {
      stack.push(typeMatch[1]);
    }
    if (stack.length > 0) {
      const currentType = stack[stack.length - 1];
      if (/\bStyle\s*:/.test(text)) {
        let m;
        while ((m = styleRefRegex.exec(text))) {
          const name = m[1];
          const prefix = text.slice(0, m.index);
          if (/\$[A-Za-z_][A-Za-z0-9_]*\.\s*$/.test(prefix)) {
            continue;
          }
          const localKind = localStyleKinds.get(name);
          if (currentType === "TextButton") {
            if (localKind === "TextButtonStyle") {
              continue;
            }
            if (/ButtonStyle$/.test(name) && !/TextButtonStyle$/.test(name)) {
              const start = text.indexOf(name);
              const range = new vscode.Range(
                line,
                start,
                line,
                start + name.length,
              );
              diagnostics.push(
                new vscode.Diagnostic(
                  range,
                  `Use a TextButtonStyle with TextButton (got @${name})`,
                  vscode.DiagnosticSeverity.Error,
                ),
              );
              continue;
            }
          }
          if (currentType === "Button" && /TextButtonStyle$/.test(name)) {
            const start = text.indexOf(name);
            const range = new vscode.Range(
              line,
              start,
              line,
              start + name.length,
            );
            diagnostics.push(
              new vscode.Diagnostic(
                range,
                `Use a ButtonStyle with Button (got @${name})`,
                vscode.DiagnosticSeverity.Error,
              ),
            );
          }
        }

        let mm;
        while ((mm = moduleStyleRefRegex.exec(text))) {
          const moduleName = mm[1];
          const styleName = mm[2];
          const importKind = getImportStyleKind(moduleName, styleName);
          if (currentType === "TextButton") {
            if (importKind === "TextButtonStyle") {
              continue;
            }
            if (
              importKind &&
              /ButtonStyle$/.test(importKind) &&
              importKind !== "TextButtonStyle"
            ) {
              const start = text.indexOf(styleName);
              const range = new vscode.Range(
                line,
                start,
                line,
                start + styleName.length,
              );
              diagnostics.push(
                new vscode.Diagnostic(
                  range,
                  `Use a TextButtonStyle with TextButton (got @${styleName})`,
                  vscode.DiagnosticSeverity.Error,
                ),
              );
              continue;
            }
          }
          if (currentType === "Button" && importKind === "TextButtonStyle") {
            const start = text.indexOf(styleName);
            const range = new vscode.Range(
              line,
              start,
              line,
              start + styleName.length,
            );
            diagnostics.push(
              new vscode.Diagnostic(
                range,
                `Use a ButtonStyle with Button (got @${styleName})`,
                vscode.DiagnosticSeverity.Error,
              ),
            );
          }
        }
      }
    }
    for (const ch of text) {
      if (ch === "}") {
        stack.pop();
      }
    }
  }

  return diagnostics;
}

function collectColorDiagnostics(document) {
  const diagnostics = [];
  const rgbPattern = /\brgb\s*\(/g;
  const hexColorAnyPattern = /#[0-9a-fA-F]{3,8}(?:\([0-9.]+\))?/g;
  const opacityPattern = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/;

  const isValidHexColor = (value) => {
    const match = value.match(/^#([0-9a-fA-F]{6})(?:\(([^)]+)\))?$/);
    if (!match) return false;
    if (!match[2]) return true;
    if (!opacityPattern.test(match[2])) return false;
    const num = Number(match[2]);
    return Number.isFinite(num) && num >= 0 && num <= 1;
  };

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    let match;
    while ((match = rgbPattern.exec(text))) {
      const start = match.index;
      const range = new vscode.Range(
        line,
        start,
        line,
        start + match[0].length - 1,
      );
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "RGB colors are not allowed. Use hex colors like #RRGGBB or #RRGGBBAA with optional (opacity).",
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }

    // Flag hex colors that are not 6-char (with optional opacity)
    let any;
    hexColorAnyPattern.lastIndex = 0;
    while ((any = hexColorAnyPattern.exec(text))) {
      const value = any[0];
      const end = any.index + value.length;
      if (end < text.length && /[A-Za-z0-9_]/.test(text[end])) {
        continue;
      }
      if (!isValidHexColor(value)) {
        const start = any.index;
        const range = new vscode.Range(line, start, line, start + value.length);
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            "Only 6-digit hex colors are allowed (e.g. #RRGGBB or #RRGGBB(0.95)).",
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }
  }

  return diagnostics;
}

function collectUnsupportedAttributeDiagnostics(document) {
  const diagnostics = [];
  const pattern = /\bCornerRadius\s*:/g;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const code = text.split("//")[0];
    let match;
    while ((match = pattern.exec(code))) {
      const start = match.index;
      const end = start + "CornerRadius".length;
      const range = new vscode.Range(line, start, line, end);
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "CornerRadius is not supported in Hytale UI (use a patch texture or remove).",
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }
  }

  return diagnostics;
}

function collectAbsolutePathDiagnostics(document, pathKeys) {
  const diagnostics = [];
  const importPattern = /^\s*\$[A-Za-z_][A-Za-z0-9_]*\s*=\s*"([^"]*)"/;
  const propPattern = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*"([^"]*)"/;
  const isAbsolute = (value) => {
    return (
      value.startsWith("/") ||
      value.startsWith("~/") ||
      /^[A-Za-z]:[\\/]/.test(value)
    );
  };

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const code = text.split("//")[0];
    let match = code.match(importPattern);
    if (match && isAbsolute(match[1])) {
      const start = code.indexOf('"') + 1;
      const end = start + match[1].length;
      const range = new vscode.Range(line, start, line, end);
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "Absolute paths are not supported for UI imports. Use relative paths.",
          vscode.DiagnosticSeverity.Warning,
        ),
      );
    }

    match = code.match(propPattern);
    if (match && pathKeys && pathKeys.has(match[1]) && isAbsolute(match[2])) {
      const start = code.indexOf('"') + 1;
      const end = start + match[2].length;
      const range = new vscode.Range(line, start, line, end);
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "Absolute paths are not supported for asset references. Use relative paths.",
          vscode.DiagnosticSeverity.Warning,
        ),
      );
    }
  }

  return diagnostics;
}

function collectMissingCommonAliasDiagnostics(document, symbols) {
  const diagnostics = [];
  if (!symbols || !symbols.refs || !symbols.imports) return diagnostics;

  let usedC = null;
  let usedCommon = null;
  for (const ref of symbols.refs) {
    if (ref.kind !== "module") continue;
    if (ref.module === "C" && !usedC) usedC = ref;
    if (ref.module === "Common" && !usedCommon) usedCommon = ref;
  }

  if (usedC && !symbols.imports.has("C")) {
    const range = new vscode.Range(
      usedC.line,
      usedC.col,
      usedC.endLine,
      usedC.endCol,
    );
    diagnostics.push(
      new vscode.Diagnostic(
        range,
        'Missing import for $C. Add: $C = "../Common.ui";',
        vscode.DiagnosticSeverity.Warning,
      ),
    );
  }

  if (usedCommon && !symbols.imports.has("Common")) {
    const range = new vscode.Range(
      usedCommon.line,
      usedCommon.col,
      usedCommon.endLine,
      usedCommon.endCol,
    );
    diagnostics.push(
      new vscode.Diagnostic(
        range,
        'Missing import for $Common. Add: $Common = "../Common.ui";',
        vscode.DiagnosticSeverity.Warning,
      ),
    );
  }

  return diagnostics;
}

function collectGroupNameDiagnostics(document) {
  const diagnostics = [];
  const pattern = /^\s*Group\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const code = text.split("//")[0];
    const match = code.match(pattern);
    if (match) {
      const name = match[1];
      const start = code.indexOf(name);
      const end = start + name.length;
      const range = new vscode.Range(line, start, line, end);
      diagnostics.push(
        new vscode.Diagnostic(
          range,
          "Group definitions must use an id: Group #Name {",
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }
  }

  return diagnostics;
}

function collectBackgroundDiagnostics(document) {
  const diagnostics = [];
  const backgroundPattern = /^\s*Background\s*:\s*\(([^)]*)\)\s*;/;
  const patchPattern =
    /^\s*@([A-Za-z_][A-Za-z0-9_]*)\s*=\s*PatchStyle\s*\\(([^)]*)\\)\s*;/;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const code = text.split("//")[0];

    const bgMatch = code.match(backgroundPattern);
    if (bgMatch) {
      const body = bgMatch[1];
      if (!/TexturePath\\s*:/.test(body) && !/Color\\s*:/.test(body)) {
        const start = code.indexOf("Background");
        const range = new vscode.Range(
          line,
          start,
          line,
          start + "Background".length,
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            'Background blocks must include TexturePath or Color (e.g., Background: (TexturePath: "...", Border: 4)).',
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }

    const patchMatch = code.match(patchPattern);
    if (patchMatch) {
      const body = patchMatch[2];
      if (!/TexturePath\\s*:/.test(body) && !/Color\\s*:/.test(body)) {
        const start = code.indexOf(patchMatch[1]);
        const range = new vscode.Range(
          line,
          start,
          line,
          start + patchMatch[1].length,
        );
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            "PatchStyle must include TexturePath or Color.",
            vscode.DiagnosticSeverity.Error,
          ),
        );
      }
    }
  }

  return diagnostics;
}

function collectPrimitiveTemplateDiagnostics(document) {
  const diagnostics = [];
  const patterns = [
    { type: "CheckBox", template: "$C.@CheckBox" },
    { type: "TextField", template: "$C.@TextField" },
    { type: "NumberField", template: "$C.@NumberField" },
  ];

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const code = text.split("//")[0];
    for (const { type, template } of patterns) {
      const regex = new RegExp(`^\\s*${type}\\b`);
      if (regex.test(code)) {
        const start = code.indexOf(type);
        const range = new vscode.Range(line, start, line, start + type.length);
        diagnostics.push(
          new vscode.Diagnostic(
            range,
            `Prefer ${template} instead of raw ${type} to match client expectations.`,
            vscode.DiagnosticSeverity.Warning,
          ),
        );
      }
    }
  }

  return diagnostics;
}

async function activate(context) {
  console.log("[hytale-ui] activating");
  const attributes = loadJsonList(ATTRIBUTES_PATH);
  const pathAttributes = new Set(
    loadJsonList(PATH_ATTRIBUTES_PATH).filter((key) =>
      PATH_KEY_FILTER.test(key),
    ),
  );
  const params = loadJsonList(PARAMS_PATH);
  const valueMap = (() => {
    try {
      const raw = fs.readFileSync(VALUE_MAP_PATH, "utf8");
      return JSON.parse(raw);
    } catch {
      return { properties: {}, params: {} };
    }
  })();
  const mergeValues = (base, add) => {
    const out = { properties: {}, params: {} };
    for (const section of ["properties", "params"]) {
      const map = new Map();
      const baseSection = base[section] || {};
      const addSection = add[section] || {};
      for (const [key, values] of Object.entries(baseSection)) {
        map.set(key, new Set(values));
      }
      for (const [key, values] of Object.entries(addSection)) {
        if (!map.has(key)) map.set(key, new Set());
        for (const v of values) map.get(key).add(v);
      }
      out[section] = Object.fromEntries(
        Array.from(map.entries()).map(([k, set]) => [
          k,
          Array.from(set).sort(),
        ]),
      );
    }
    return out;
  };
  const mergedValueMap = mergeValues(valueMap, DEFAULT_VALUE_OVERRIDES);

  const attributeProvider = provideAttributeCompletions(attributes);
  const paramProvider = provideParamCompletions(params);
  const moduleProvider = provideModuleCompletions();
  const moduleDefProvider = provideModuleDefCompletions();
  const pathProvider = providePathCompletions(pathAttributes);
  const valueProvider = provideValueCompletions(mergedValueMap);
  const javaPathProvider = provideJavaBuilderPathCompletions();
  const diagnostics = vscode.languages.createDiagnosticCollection("hytale-ui");
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100,
  );
  statusBar.text = "Hytale UI: —";
  statusBar.tooltip = "Hytale UI validation status";
  statusBar.show();
  const definitionProvider = {
    async provideDefinition(document, position) {
      const importHit = getImportAtPosition(document, position);
      if (importHit) {
        const importPath = resolveImportPath(document, importHit.value);
        if (importPath && fs.existsSync(importPath)) {
          return new vscode.Location(
            vscode.Uri.file(importPath),
            new vscode.Position(0, 0),
          );
        }
      }

      const analysis = parser.analyze(document.getText());
      const ref = findRefAtPosition(analysis.symbols.refs, position);
      if (!ref) return undefined;

      if (ref.kind === "module") {
        const def = await resolveImportedDef(
          document,
          analysis.symbols,
          ref.module,
          ref.name,
        );
        if (!def) return undefined;
        return new vscode.Location(
          def.uri,
          new vscode.Position(def.line, def.col),
        );
      }

      const def = analysis.symbols.defs.get(ref.name);
      if (!def) return undefined;
      return new vscode.Location(
        document.uri,
        new vscode.Position(def.line, def.col),
      );
    },
  };
  const hoverProvider = {
    async provideHover(document, position) {
      const analysis = parser.analyze(document.getText());
      const ref = findRefAtPosition(analysis.symbols.refs, position);
      if (!ref) return undefined;

      if (ref.kind === "module") {
        const def = await resolveImportedDef(
          document,
          analysis.symbols,
          ref.module,
          ref.name,
        );
        if (!def) return undefined;
        return new vscode.Hover(
          `Imported definition @${ref.name} (${path.basename(def.uri.fsPath)})`,
        );
      }

      const def = analysis.symbols.defs.get(ref.name);
      if (!def) return undefined;
      return new vscode.Hover(`Definition @${ref.name}`);
    },
  };

  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      attributeProvider,
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      paramProvider,
      "@",
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      pathProvider,
      "/",
      ".",
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      valueProvider,
      ":",
      "=",
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "g",
      "h",
      "i",
      "j",
      "k",
      "l",
      "m",
      "n",
      "o",
      "p",
      "q",
      "r",
      "s",
      "t",
      "u",
      "v",
      "w",
      "x",
      "y",
      "z",
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      moduleProvider,
      "$",
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "hytale-ui",
      moduleDefProvider,
      "@",
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(
      "hytale-ui",
      definitionProvider,
    ),
  );
  context.subscriptions.push(
    vscode.languages.registerHoverProvider("hytale-ui", hoverProvider),
  );
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      "java",
      javaPathProvider,
      "/",
      ".",
    ),
  );
  context.subscriptions.push(diagnostics);
  context.subscriptions.push(statusBar);

  const pending = new Map();
  const debounceMs = 600;

  const refreshDiagnostics = (document) => {
    if (document.languageId !== "hytale-ui") return;
    const result = parser.analyze(document.getText());
    const items = result.diagnostics.map((diag) => {
      const line = Math.max(0, Math.min(diag.line, document.lineCount - 1));
      const lineText = document.lineAt(line).text;
      const col = Math.max(0, Math.min(diag.col, lineText.length));
      const range = new vscode.Range(
        line,
        col,
        line,
        Math.min(col + 1, lineText.length),
      );
      return new vscode.Diagnostic(
        range,
        diag.message,
        vscode.DiagnosticSeverity.Error,
      );
    });
    const unresolved = collectUnknownRefDiagnostics(document, result.symbols);
    const valueIssues = collectValueDiagnostics(document, mergedValueMap);
    const colorIssues = collectColorDiagnostics(document);
    const templateIssues = collectTemplateParamDiagnostics(document, params);
    const templateCallIssues = collectTemplateCallParamDiagnostics(
      document,
      result.symbols,
    );
    const styleMismatchIssues = collectStyleMismatchDiagnostics(
      document,
      result.symbols,
    );
    const importedAssignIssues =
      collectInvalidImportedAssignmentDiagnostics(document);
    const unsupportedAttrIssues =
      collectUnsupportedAttributeDiagnostics(document);
    const absolutePathIssues = collectAbsolutePathDiagnostics(
      document,
      pathAttributes,
    );
    const missingCommonIssues = collectMissingCommonAliasDiagnostics(
      document,
      result.symbols,
    );
    const groupNameIssues = collectGroupNameDiagnostics(document);
    const backgroundIssues = collectBackgroundDiagnostics(document);
    const primitiveTemplateIssues =
      collectPrimitiveTemplateDiagnostics(document);
    const all = items.concat(
      unresolved,
      valueIssues,
      colorIssues,
      templateIssues,
      templateCallIssues,
      styleMismatchIssues,
      importedAssignIssues,
      unsupportedAttrIssues,
      absolutePathIssues,
      missingCommonIssues,
      groupNameIssues,
      backgroundIssues,
      primitiveTemplateIssues,
    );
    diagnostics.set(document.uri, all);

    const isActive =
      vscode.window.activeTextEditor &&
      vscode.window.activeTextEditor.document.uri.toString() ===
        document.uri.toString();
    if (isActive) {
      if (all.length === 0) {
        statusBar.text = "Hytale UI: ✓ valid";
        statusBar.color = "#89d185";
      } else {
        statusBar.text = `Hytale UI: ✗ ${all.length} issue${all.length === 1 ? "" : "s"}`;
        statusBar.color = "#f14c4c";
      }
    }
  };

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(refreshDiagnostics),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      const doc = event.document;
      if (doc.languageId !== "hytale-ui") return;
      const key = doc.uri.toString();
      if (pending.has(key)) {
        clearTimeout(pending.get(key));
      }
      const handle = setTimeout(() => {
        pending.delete(key);
        refreshDiagnostics(doc);
      }, debounceMs);
      pending.set(key, handle);
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(refreshDiagnostics),
  );
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor || editor.document.languageId !== "hytale-ui") {
        statusBar.text = "Hytale UI: —";
        statusBar.color = undefined;
        return;
      }
      refreshDiagnostics(editor.document);
    }),
  );

  for (const document of vscode.workspace.textDocuments) {
    refreshDiagnostics(document);
  }

  const cfg = getConfig();
  assetsIndexingEnabled = cfg.get("enableAssetsIndexing", true);
  if (assetsIndexingEnabled) {
    const activeDoc = vscode.window.activeTextEditor?.document;
    if (activeDoc) {
      indexAssetsRoot(activeDoc);
    }
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("hytaleUi")) return;
      const updated = getConfig();
      assetsIndexingEnabled = updated.get("enableAssetsIndexing", true);
      assetIndexes.clear();
      if (!assetsIndexingEnabled) {
        return;
      }
      const activeDoc = vscode.window.activeTextEditor?.document;
      if (activeDoc) {
        indexAssetsRoot(activeDoc);
      }
    }),
  );

  const interval = setInterval(() => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== "hytale-ui") return;
    refreshDiagnostics(editor.document);
  }, 5000);
  context.subscriptions.push({ dispose: () => clearInterval(interval) });
}

function deactivate() {}

module.exports = { activate, deactivate };
