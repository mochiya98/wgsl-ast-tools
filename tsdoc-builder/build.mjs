import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const outFile = path.join(rootDir, "dist", "reference.html");

const declarationKinds = new Set([
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.EnumDeclaration,
]);

const printer = ts.createPrinter({
  newLine: ts.NewLineKind.LineFeed,
  removeComments: true,
});

const sourceFiles = await listTypeScriptFiles(srcDir);
const program = ts.createProgram(sourceFiles, {
  allowJs: false,
  declaration: false,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true,
  strict: true,
  target: ts.ScriptTarget.ES2020,
});

const items = [];
for (const sourceFile of program.getSourceFiles()) {
  if (!sourceFile.fileName.startsWith(srcDir) || sourceFile.isDeclarationFile)
    continue;
  collectDocumentedItems(sourceFile, items);
}

items.sort(compareItemsForReference);

const linkTargets = new Map();
for (const item of items) {
  linkTargets.set(item.name, item.id);
  for (const member of item.members) {
    linkTargets.set(`${item.name}.${member.name}`, member.id);
  }
}

const html = renderPage(items, linkTargets);
await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, html, "utf8");
console.log(
  `Generated ${path.relative(rootDir, outFile)} with ${items.length} documented items.`,
);

async function listTypeScriptFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTypeScriptFiles(fullPath)));
    } else if (
      entry.isFile() &&
      fullPath.endsWith(".ts") &&
      !fullPath.endsWith(".d.ts")
    ) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function collectDocumentedItems(sourceFile, out) {
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      if (!isExported(statement)) continue;
      const doc = getDoc(statement, sourceFile);
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const declarationDoc = getDoc(declaration, sourceFile) ?? doc;
        if (!declarationDoc) continue;
        out.push(
          createItem(sourceFile, statement, declaration, declarationDoc),
        );
      }
      continue;
    }

    if (!declarationKinds.has(statement.kind)) continue;
    if (!isExported(statement)) continue;
    const doc = getDoc(statement, sourceFile);
    if (!doc) continue;
    out.push(createItem(sourceFile, statement, statement, doc));
  }
}

function createItem(sourceFile, statement, declaration, doc) {
  const name = getDeclarationName(declaration, sourceFile);
  const modulePath = normalizePath(path.relative(srcDir, sourceFile.fileName));
  const moduleName = modulePath.replace(/\.ts$/, "");
  const id = slug(`${moduleName}-${name}`);
  const position = sourceFile.getLineAndCharacterOfPosition(
    declaration.getStart(sourceFile, false),
  );
  const kind = getItemKind(statement, declaration);
  const signature = getSignature(sourceFile, statement, declaration);
  const signatureLinks = collectTypeReferenceNames(declaration, sourceFile);
  const members = collectMembers(sourceFile, declaration, id);
  return {
    id,
    name,
    displayTitle: getDisplayTitle(sourceFile, declaration, kind) ?? name,
    tocTitle: getTocTitle(sourceFile, declaration, kind) ?? name,
    kind,
    moduleName,
    modulePath,
    line: position.line + 1,
    doc,
    signature,
    signatureLinks,
    members,
  };
}

function isExported(node) {
  return Boolean(
    node.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    ),
  );
}

function getDeclarationName(node, sourceFile) {
  if (ts.isVariableDeclaration(node)) return node.name.getText(sourceFile);
  return node.name?.getText(sourceFile) ?? "default";
}

function getItemKind(statement, declaration) {
  if (ts.isVariableStatement(statement))
    return isFunctionLikeVariable(declaration) ? "function" : "constant";
  if (ts.isInterfaceDeclaration(declaration)) return "interface";
  if (ts.isTypeAliasDeclaration(declaration)) return "type";
  if (ts.isFunctionDeclaration(declaration)) return "function";
  if (ts.isClassDeclaration(declaration)) return "class";
  if (ts.isEnumDeclaration(declaration)) return "enum";
  return "declaration";
}

function isFunctionLikeVariable(declaration) {
  return (
    ts.isVariableDeclaration(declaration) &&
    (ts.isArrowFunction(declaration.initializer) ||
      ts.isFunctionExpression(declaration.initializer))
  );
}

function getDisplayTitle(sourceFile, declaration, kind) {
  if (kind !== "function") return undefined;
  if (ts.isFunctionDeclaration(declaration))
    return compactFunctionTitle(sourceFile, declaration.name, declaration);
  if (
    ts.isVariableDeclaration(declaration) &&
    ts.isIdentifier(declaration.name)
  ) {
    const fn = declaration.initializer;
    if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
      return compactFunctionTitle(sourceFile, declaration.name, fn);
    }
  }
  return undefined;
}

function compactFunctionTitle(sourceFile, nameNode, fn) {
  const name = nameNode?.getText(sourceFile) ?? "default";
  const typeParams = fn.typeParameters
    ?.map((param) => param.getText(sourceFile))
    .join(", ");
  const params = fn.parameters
    .map((param) => param.getText(sourceFile))
    .join(", ");
  const returnType = fn.type ? `: ${fn.type.getText(sourceFile)}` : "";
  return `${name}${typeParams ? `<${typeParams}>` : ""}(${params})${returnType}`;
}

function getTocTitle(sourceFile, declaration, kind) {
  if (kind !== "function") return undefined;
  const name = getDeclarationName(declaration, sourceFile);
  return `${name}(${hasFunctionParameters(declaration) ? "..." : ""})`;
}

function hasFunctionParameters(declaration) {
  if (ts.isFunctionDeclaration(declaration))
    return declaration.parameters.length > 0;
  if (ts.isVariableDeclaration(declaration)) {
    const fn = declaration.initializer;
    return Boolean(
      fn &&
      (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
      fn.parameters.length > 0,
    );
  }
  return false;
}

function getDoc(node, sourceFile) {
  const docs = node.jsDoc;
  if (!docs || docs.length === 0) return undefined;
  const latest = docs[docs.length - 1];
  const tags = Array.from(latest.tags ?? []);
  return {
    summary: normalizeDocText(commentToText(latest.comment, sourceFile)),
    params: tags
      .filter((tag) => tagName(tag, sourceFile) === "param")
      .map((tag) => ({
        name: safeNodeText(tag.name, sourceFile),
        text: normalizeTagText(commentToText(tag.comment, sourceFile)),
      })),
    returns: tags
      .filter(
        (tag) =>
          tagName(tag, sourceFile) === "returns" ||
          tagName(tag, sourceFile) === "return",
      )
      .map((tag) => normalizeTagText(commentToText(tag.comment, sourceFile)))
      .filter(Boolean),
    throws: tags
      .filter(
        (tag) =>
          tagName(tag, sourceFile) === "throws" ||
          tagName(tag, sourceFile) === "exception",
      )
      .map((tag) => normalizeTagText(commentToText(tag.comment, sourceFile)))
      .filter(Boolean),
    examples: tags
      .filter((tag) => tagName(tag, sourceFile) === "example")
      .map((tag) => normalizeDocText(commentToText(tag.comment, sourceFile)))
      .filter(Boolean),
  };
}

function commentToText(comment, sourceFile) {
  if (!comment) return "";
  if (typeof comment === "string") return comment;
  if (Array.isArray(comment))
    return comment.map((part) => commentToText(part, sourceFile)).join("");
  if (isJSDocLinkNode(comment)) {
    const name = safeNodeText(comment.name, sourceFile);
    const label = typeof comment.text === "string" ? comment.text.trim() : "";
    return `{@link ${name}${label ? ` ${label}` : ""}}`;
  }
  if (typeof comment.text === "string") return comment.text;
  if (typeof comment.getText === "function") {
    const commentSourceFile = sourceFile ?? comment.getSourceFile?.();
    if (commentSourceFile?.text) return comment.getText(commentSourceFile);
  }
  return String(comment);
}

function isJSDocLinkNode(node) {
  return (
    node.kind === ts.SyntaxKind.JSDocLink ||
    node.kind === ts.SyntaxKind.JSDocLinkCode ||
    node.kind === ts.SyntaxKind.JSDocLinkPlain
  );
}

function safeNodeText(node, sourceFile) {
  if (!node) return "";
  if (typeof node.escapedText === "string") return node.escapedText;
  if (typeof node.text === "string") return node.text;
  if (typeof node.getText === "function") {
    const nodeSourceFile = sourceFile ?? node.getSourceFile?.();
    if (nodeSourceFile?.text) return node.getText(nodeSourceFile);
  }
  if (node.left && node.right) {
    const left = safeNodeText(node.left, sourceFile);
    const right = safeNodeText(node.right, sourceFile);
    if (left && right) return `${left}.${right}`;
  }
  return String(node);
}

function normalizeDocText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function normalizeTagText(text) {
  return normalizeDocText(text).replace(/^-\s*/, "");
}

function tagName(tag, sourceFile) {
  return safeNodeText(tag.tagName, sourceFile);
}

function collectMembers(sourceFile, declaration, parentId) {
  if (!declaration.members) return [];
  const members = [];
  for (const member of declaration.members) {
    const name =
      member.name?.getText(sourceFile)?.replace(/^['\"]|['\"]$/g, "") ??
      undefined;
    if (!name) continue;
    const doc = getDoc(member, sourceFile);
    members.push({
      id: `${parentId}-${slug(name)}`,
      name,
      doc,
      signature: memberSignature(sourceFile, member),
      signatureLinks: collectTypeReferenceNames(member, sourceFile),
    });
  }
  return members;
}

function collectTypeReferenceNames(node, sourceFile) {
  const names = new Set();
  visit(node);
  return names;

  function visit(current) {
    if (ts.isTypeReferenceNode(current)) {
      addEntityName(current.typeName);
    } else if (ts.isExpressionWithTypeArguments(current)) {
      addExpressionName(current.expression);
    } else if (ts.isImportTypeNode(current) && current.qualifier) {
      addEntityName(current.qualifier);
    }
    ts.forEachChild(current, visit);
  }

  function addEntityName(name) {
    const fullName = name.getText(sourceFile);
    names.add(fullName);
    const last = fullName.split(".").pop();
    if (last) names.add(last);
  }

  function addExpressionName(expression) {
    const fullName = expression.getText(sourceFile);
    names.add(fullName);
    const last = fullName.split(".").pop();
    if (last) names.add(last);
  }
}

function getSignature(sourceFile, statement, declaration) {
  if (
    ts.isVariableStatement(statement) &&
    ts.isVariableDeclaration(declaration)
  ) {
    return variableSignature(sourceFile, statement, declaration);
  }
  if (ts.isFunctionDeclaration(declaration))
    return functionSignature(sourceFile, declaration);
  if (ts.isClassDeclaration(declaration))
    return classSignature(sourceFile, declaration);
  if (ts.isInterfaceDeclaration(declaration))
    return interfaceSignature(sourceFile, declaration);
  return printer
    .printNode(ts.EmitHint.Unspecified, declaration, sourceFile)
    .trim();
}

function variableSignature(sourceFile, statement, declaration) {
  const name = declaration.name.getText(sourceFile);
  const exported = isExported(statement) ? "export " : "";
  const variableKeyword = flagsToVariableKeyword(
    statement.declarationList.flags,
  );
  const type = declaration.type
    ? `: ${declaration.type.getText(sourceFile)}`
    : "";
  if (declaration.initializer && ts.isArrowFunction(declaration.initializer)) {
    const arrow = declaration.initializer;
    const params = arrow.parameters
      .map((param) => param.getText(sourceFile))
      .join(", ");
    const returnType = arrow.type ? `: ${arrow.type.getText(sourceFile)}` : "";
    return `${exported}${variableKeyword} ${name}${type} = (${params})${returnType} => ...;`;
  }
  if (
    declaration.initializer &&
    ts.isFunctionExpression(declaration.initializer)
  ) {
    const fn = declaration.initializer;
    const params = fn.parameters
      .map((param) => param.getText(sourceFile))
      .join(", ");
    const returnType = fn.type ? `: ${fn.type.getText(sourceFile)}` : "";
    return `${exported}${variableKeyword} ${name}${type} = function (${params})${returnType} { ... };`;
  }
  return `${exported}${variableKeyword} ${name}${type};`;
}

function flagsToVariableKeyword(flags) {
  if ((flags & ts.NodeFlags.Const) !== 0) return "const";
  if ((flags & ts.NodeFlags.Let) !== 0) return "let";
  return "var";
}

function functionSignature(sourceFile, declaration) {
  const text = declaration.getText(sourceFile);
  if (!declaration.body) return text.trim();
  const bodyStart =
    declaration.body.getStart(sourceFile, false) -
    declaration.getStart(sourceFile, false);
  return `${text.slice(0, bodyStart).trim()};`;
}

function classSignature(sourceFile, declaration) {
  const text = declaration.getText(sourceFile);
  const brace = text.indexOf("{");
  return brace >= 0 ? `${text.slice(0, brace).trim()} { ... }` : text.trim();
}

function interfaceSignature(sourceFile, declaration) {
  return printer
    .printNode(ts.EmitHint.Unspecified, declaration, sourceFile)
    .trim();
}

function memberSignature(sourceFile, member) {
  return printer.printNode(ts.EmitHint.Unspecified, member, sourceFile).trim();
}

function renderPage(items, linkTargets) {
  const referenceGroups = createReferenceGroups(items);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>wgsl-ast-tools Reference</title>
    <style>${renderCss()}</style>
  </head>
  <body>
    <header class="site-header">
      <div class="site-brand">
        <a class="site-title" href="../">wgsl-ast-tools</a>
        <span class="site-subtitle">WGSL AST parser, encoder, and minifier</span>
      </div>
      <nav class="site-nav" aria-label="Primary navigation">
        <a class="site-nav-link" href="../">Home</a>
        <a class="site-nav-link" href="../playground/">Playground</a>
        <a class="site-nav-link" href="./reference.html" aria-current="page">Reference</a>
      </nav>
      <a class="github-link" href="https://github.com/mochiya98/wgsl-ast-tools" target="_blank" rel="noreferrer" aria-label="Open wgsl-ast-tools on GitHub">
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.62 7.62 0 0 1 8 3.86c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
        </svg>
        <span>GitHub</span>
      </a>
    </header>
    <div class="layout">
      <nav class="toc" aria-label="Reference contents">
        ${renderToc(referenceGroups)}
      </nav>
      <main>
        ${referenceGroups.map((group) => renderReferenceGroup(group, linkTargets)).join("\n")}
      </main>
    </div>
  </body>
</html>
`;
}

function createReferenceGroups(items) {
  return [
    {
      key: "functions-and-classes",
      title: "API",
      items: items.filter(isFunctionOrClassItem),
    },
    {
      key: "declarations",
      title: "Declarations",
      items: items.filter((item) => !isFunctionOrClassItem(item)),
    },
  ]
    .filter((group) => group.items.length > 0)
    .map((group) => ({
      ...group,
      modules: groupBy(group.items, (item) => item.moduleName),
    }));
}

function isFunctionOrClassItem(item) {
  return item.kind === "function" || item.kind === "class";
}

function compareItemsForReference(left, right) {
  const leftGroup = isFunctionOrClassItem(left) ? 0 : 1;
  const rightGroup = isFunctionOrClassItem(right) ? 0 : 1;
  if (leftGroup !== rightGroup) return leftGroup - rightGroup;
  const moduleOrder = compareReferenceNames(left.moduleName, right.moduleName);
  if (moduleOrder !== 0) return moduleOrder;
  const nameOrder = compareReferenceNames(left.name, right.name);
  if (nameOrder !== 0) return nameOrder;
  return left.line - right.line;
}

function compareReferenceNames(left, right) {
  return left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function renderCss() {
  return `
@import url("https://fonts.googleapis.com/css2?family=PT+Sans:wght@400;700&family=Fira+Code:wght@400;600;700&display=swap");

:root {
  --bg: #111;
  --panel: #1a1a1a;
  --panel-hover: #292929;
  --border: #404040;
  --text: #e6e6e6;
  --muted: #7a7a7a;
  --accent: #0077b5;
  --accent-dim: #005076;
  --success: #3fb950;
  --error: #f44747;
  --warning: #cd9731;
  --type: #4ec9b0;
  --function: #dcdcaa;
  --variable: #9cdcfe;
  --string: #ce9178;
  --number: #b5cea8;
  --comment: #666;
  --operator: #d4d4d4;
  --punctuation: #808080;
  --theme-accent: #f59e0b;
  --target-bg: #342a18;
  --anchor-offset: 84px;
  --section-heading: #dedede;
  --module-heading: #b8b8b8;
  --toc-item: #858585;
  --toc-item-hover: #d0d0d0;
  --font-mono: "Fira Code", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, "Cascadia Mono", "Cascadia Code", Consolas, "Liberation Mono", "Courier New", monospace;
  --font-sans: "PT Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: var(--anchor-offset); }
body {
  margin: 0;
  background: var(--panel);
  color: var(--text);
  font-family: var(--font-sans);
  line-height: 1.55;
}
a { color: var(--theme-accent); text-decoration: none; }
a:hover, a:focus-visible { color: var(--function); text-decoration: underline; }
.site-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 60px;
  padding: 12px 16px;
  background: #1b1b1b;
  border-bottom: 1px solid var(--border);
  backdrop-filter: blur(14px);
  letter-spacing: 0.05em;
}
.site-brand {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.site-title {
  color: var(--text);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.1;
  text-decoration: none;
}
.site-title:hover,
.site-title:focus-visible {
  color: var(--theme-accent);
  text-decoration: none;
  outline: none;
}
.site-subtitle {
  color: var(--muted);
  font-size: 0.75rem;
  line-height: 1.2;
  white-space: nowrap;
}
.site-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  margin-left: auto;
}
.site-nav-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 2px;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  text-decoration: none;
  transition: border-color 0.15s ease, color 0.15s ease;
}
.site-nav-link:hover,
.site-nav-link:focus-visible {
  border-bottom-color: var(--text);
  color: var(--text);
  text-decoration: none;
  outline: none;
}
.site-nav-link[aria-current="page"] {
  border-bottom-color: var(--theme-accent);
  color: var(--theme-accent);
}
.site-nav-link[aria-current="page"]:hover,
.site-nav-link[aria-current="page"]:focus-visible {
  border-bottom-color: var(--theme-accent);
  color: var(--theme-accent);
}
.github-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--panel);
  color: var(--text);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  text-decoration: none;
  transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
}
.github-link:hover,
.github-link:focus-visible {
  border-color: var(--text);
  text-decoration: none;
  outline: none;
}
.github-link svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
h1, h2, h3, h4, p { margin-top: 0; }
h2 { margin: 0 0 16px; font-size: 22px; line-height: 1.25; }
h3 { margin: 0; font-size: 20px; line-height: 1.25; }
h4 { margin: 20px 0 8px; font-size: 13px; color: var(--muted); letter-spacing: 0.05em; text-transform: uppercase; }
.layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); min-height: calc(100vh - 60px); }
.toc {
  position: sticky;
  top: 60px;
  align-self: start;
  height: calc(100vh - 60px);
  overflow: auto;
  padding: 20px;
  background: var(--panel);
  border-right: 1px solid var(--border);
}
.toc-group { margin: 0 0 24px; }
.toc-group > h2 { margin: 0 0 12px; color: var(--section-heading); font-size: 14px; }
.toc-module { margin: 0 0 16px; }
.toc-module h3 { margin: 0 0 6px; color: var(--module-heading); font-size: 12px; font-family: var(--font-mono); }
.toc ul { list-style: none; margin: 0; padding: 0; }
.toc li { margin: 0; }
.toc a { display: block; padding: 4px 0; color: var(--toc-item); font-size: 13px; }
.toc a:hover, .toc a:focus-visible { color: var(--toc-item-hover); }
main { min-width: 0; padding: 28px; }
.reference-group { margin: 0 0 48px; }
.reference-group > h2 { color: var(--section-heading); }
.module { margin: 0 0 40px; }
.module-header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 18px; padding-bottom: 10px; border-bottom: 1px solid var(--border); }
.module-header h3 { color: var(--module-heading); }
.module-header code { color: var(--muted); font-size: 13px; }
.card { margin: -8px -12px 20px; padding: 8px 12px 16px; border-radius: 8px; scroll-margin-top: var(--anchor-offset); }
.card:target { background: var(--target-bg); }
.card-header { margin-bottom: 12px; }
.item-title { color: var(--text); font-family: var(--font-mono); font-size: 18px; line-height: 1.35; }
.source { margin-top: 4px; color: var(--muted); font-family: var(--font-mono); font-size: 12px; }
.summary { margin-bottom: 14px; font-size: 14px; color: var(--text); }
.summary p:last-child { margin-bottom: 0; }
pre, code { font-family: var(--font-mono); }
pre { margin: 12px 0 0; padding: 12px; overflow: auto; background: var(--bg); border: 1px solid var(--border); color: var(--operator); font-size: 13px; line-height: 1.5; }
code { color: var(--variable); font-size: 0.95em; }
pre code { color: inherit; font-size: inherit; }
.code-type-link { color: var(--type); text-decoration: none; border-bottom: 1px dotted currentColor; }
.code-type-link:hover,
.code-type-link:focus-visible { color: var(--function); text-decoration: none; outline: none; }
.table-wrap { overflow: auto; border: 1px solid var(--border); }
table { width: 100%; border-collapse: collapse; min-width: 560px; }
th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
tr:last-child td { border-bottom: 0; }
tr[id] { scroll-margin-top: var(--anchor-offset); }
tr:target { background: var(--target-bg); }
th { background: var(--bg); color: var(--muted); font-size: 12px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
td { font-size: 14px; }
td:first-child { width: 180px; color: var(--variable); font-family: var(--font-mono); }
td code { color: var(--operator); }
.tag-list { display: grid; gap: 10px; margin: 14px 0 0; }
.tag { padding: 10px 12px; background: var(--bg); border: 1px solid var(--border); }
.tag strong { display: block; margin-bottom: 4px; color: var(--theme-accent); font-size: 12px; letter-spacing: 0.05em; text-transform: uppercase; }
.examples { display: grid; gap: 10px; }
@media (max-width: 900px) {
  :root { --anchor-offset: 136px; }
  .site-header { align-items: flex-start; flex-wrap: wrap; }
  .site-nav { order: 3; width: 100%; justify-content: flex-start; overflow: auto; padding-top: 4px; }
  .layout { display: block; }
  .toc { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); }
  main { padding: 20px; }
  .card-header { display: block; }
}
@media (max-width: 560px) {
  .site-subtitle,
  .github-link span { display: none; }
}
`;
}

function renderToc(referenceGroups) {
  return `${referenceGroups
    .map(
      (group) => `
<section class="toc-group">
  <h2>${escapeHtml(group.title)}</h2>
  ${Array.from(group.modules.entries())
    .map(
      ([moduleName, moduleItems]) => `
  <section class="toc-module">
    <h3>${escapeHtml(moduleName)}</h3>
    <ul>
      ${moduleItems.map((item) => `<li><a href="#${item.id}">${escapeHtml(item.tocTitle)}</a></li>`).join("\n      ")}
    </ul>
  </section>`,
    )
    .join("\n")}
</section>`,
    )
    .join("\n")}`;
}

function renderReferenceGroup(group, linkTargets) {
  return `<section class="reference-group" id="group-${slug(group.key)}">
  <h2>${escapeHtml(group.title)}</h2>
  ${Array.from(group.modules.entries())
    .map(([moduleName, moduleItems]) =>
      renderModule(group, moduleName, moduleItems, linkTargets),
    )
    .join("\n")}
</section>`;
}

function renderModule(group, moduleName, moduleItems, linkTargets) {
  return `<section class="module" id="module-${slug(moduleName)}-${slug(group.key)}">
  <div class="module-header">
    <h3>${escapeHtml(moduleName)}</h3>
    <code>src/${escapeHtml(moduleItems[0]?.modulePath ?? "")}</code>
  </div>
  ${moduleItems.map((item) => renderItem(item, linkTargets)).join("\n")}
</section>`;
}

function renderItem(item, linkTargets) {
  const params =
    item.doc.params.length > 0
      ? renderParams(item.doc.params, linkTargets)
      : "";
  const returns =
    item.doc.returns.length > 0
      ? renderTags("Returns", item.doc.returns, linkTargets)
      : "";
  const throwsTags =
    item.doc.throws.length > 0
      ? renderTags("Throws", item.doc.throws, linkTargets)
      : "";
  const examples = renderExamples(item.doc.examples, linkTargets);
  const members =
    item.members.length > 0 ? renderMembers(item.members, linkTargets) : "";
  const signature = `
  <pre><code>${renderLinkedCode(item.signature, linkTargets, item.signatureLinks)}</code></pre>`;
  return `<article class="card" id="${item.id}">
  <div class="card-header">
    <div>
      <h3 class="item-title">${escapeHtml(item.displayTitle)}</h3>
      <div class="source">src/${escapeHtml(item.modulePath)}:${item.line}</div>
    </div>
  </div>
  <div class="summary">${renderDocBlocks(item.doc.summary, linkTargets)}</div>${signature}
  ${params}
  ${returns}
  ${throwsTags}
  ${members}
  ${examples}
</article>`;
}

function renderParams(params, linkTargets) {
  return `<h4>Parameters</h4>
<div class="table-wrap">
  <table>
    <thead><tr><th>Name</th><th>Description</th></tr></thead>
    <tbody>
      ${params.map((param) => `<tr><td>${escapeHtml(param.name)}</td><td>${renderDocBlocks(param.text, linkTargets)}</td></tr>`).join("\n      ")}
    </tbody>
  </table>
</div>`;
}

function renderTags(title, values, linkTargets) {
  return `<div class="tag-list">
${values.map((value) => `<div class="tag"><strong>${escapeHtml(title)}</strong>${renderDocBlocks(value, linkTargets)}</div>`).join("\n")}
</div>`;
}

function renderMembers(members, linkTargets) {
  return `<h4>Members</h4>
<div class="table-wrap">
  <table>
    <thead><tr><th>Name</th><th>Signature</th><th>Description</th></tr></thead>
    <tbody>
      ${members.map((member) => `<tr id="${member.id}"><td>${escapeHtml(member.name)}</td><td><code>${renderLinkedCode(member.signature, linkTargets, member.signatureLinks)}</code></td><td>${member.doc ? renderDocBlocks(member.doc.summary, linkTargets) : ""}</td></tr>`).join("\n      ")}
    </tbody>
  </table>
</div>`;
}

function renderExamples(examples, linkTargets) {
  const rendered = examples
    .map((example) => renderDocBlocks(example, linkTargets))
    .filter(hasVisibleRenderedContent);
  if (rendered.length === 0) return "";
  return `<h4>Examples</h4>
<div class="examples">
${rendered.join("\n")}
</div>`;
}

function hasVisibleRenderedContent(html) {
  return html.replace(/<[^>]*>/g, "").trim().length > 0;
}

function renderDocBlocks(text, linkTargets) {
  if (!text) return "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let paragraph = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(/^```([^`]*)\s*$/);
    if (fence) {
      flushParagraph();
      const language = fence[1].trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      const languageClass = language
        ? ` class="language-${escapeAttribute(language)}"`
        : "";
      const code = codeLines.join("\n").trim();
      if (code)
        blocks.push(
          `<pre><code${languageClass}>${escapeHtml(code)}</code></pre>`,
        );
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
    } else {
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  return blocks.join("\n");

  function flushParagraph() {
    if (paragraph.length === 0) return;
    blocks.push(`<p>${renderInline(paragraph.join(" "), linkTargets)}</p>`);
    paragraph = [];
  }
}

function renderLinkedCode(code, linkTargets, linkNames) {
  if (!code) return "";
  const enabledNames = new Set(
    Array.from(linkNames ?? []).filter(
      (name) => linkTargets.has(name) || linkTargets.has(name.split(/[.#]/)[0]),
    ),
  );
  if (enabledNames.size === 0) return escapeHtml(code);

  const tokens = [];
  const pattern =
    /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)|(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(code))) {
    tokens.push(escapeHtml(code.slice(last, match.index)));
    const identifier = match[1];
    if (identifier) {
      tokens.push(renderCodeIdentifier(identifier, enabledNames, linkTargets));
    } else {
      tokens.push(escapeHtml(match[0]));
    }
    last = match.index + match[0].length;
  }
  tokens.push(escapeHtml(code.slice(last)));
  return tokens.join("");
}

function renderCodeIdentifier(identifier, enabledNames, linkTargets) {
  const directId = enabledNames.has(identifier)
    ? resolveLinkTarget(identifier, linkTargets)
    : undefined;
  if (directId) return renderCodeLink(identifier, directId);

  const segments = identifier.split(".");
  if (segments.length === 1) return escapeHtml(identifier);

  const last = segments[segments.length - 1];
  const lastId = enabledNames.has(last)
    ? resolveLinkTarget(last, linkTargets)
    : undefined;
  if (!lastId) return escapeHtml(identifier);

  return `${escapeHtml(segments.slice(0, -1).join("."))}.${renderCodeLink(last, lastId)}`;
}

function resolveLinkTarget(name, linkTargets) {
  return linkTargets.get(name) ?? linkTargets.get(name.split(/[.#]/)[0]);
}

function renderCodeLink(label, id) {
  return `<a class="code-type-link" href="#${id}">${escapeHtml(label)}</a>`;
}

function renderInline(text, linkTargets) {
  const tokens = [];
  let rest = text;
  const pattern = /(\{@link\s+([^}\s]+)(?:\s+([^}]+))?\})|`([^`]+)`/g;
  let match;
  let last = 0;
  while ((match = pattern.exec(rest))) {
    tokens.push(escapeHtml(rest.slice(last, match.index)));
    if (match[2]) {
      const target = match[2].trim();
      const label = (match[3] ?? target).trim();
      const id =
        linkTargets.get(target) ?? linkTargets.get(target.split(/[.#]/)[0]);
      const labelHtml = `<code>${escapeHtml(label)}</code>`;
      tokens.push(id ? `<a href="#${id}">${labelHtml}</a>` : labelHtml);
    } else if (match[4]) {
      tokens.push(`<code>${escapeHtml(match[4])}</code>`);
    }
    last = match.index + match[0].length;
  }
  tokens.push(escapeHtml(rest.slice(last)));
  return tokens.join("");
}

function groupBy(values, keyOf) {
  const groups = new Map();
  for (const value of values) {
    const key = keyOf(value);
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  }
  return groups;
}

function slug(value) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item"
  );
}

function normalizePath(value) {
  return value.split(path.sep).join("/");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/\s+/g, "-");
}
