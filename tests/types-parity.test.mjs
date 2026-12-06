// Resolve re-exported declarations without constructing the entire application
// type graph. Both projects typecheck the canonical declarations independently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
const files = new Map();
function source(file) {
  file = resolve(file);
  if (!files.has(file)) files.set(file, ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true));
  return files.get(file);
}
function moduleFile(file, specifier) {
  const base = resolve(dirname(file), specifier);
  const candidates = [base, base + '.ts', base + '.d.ts', base.replace(/\.cjs$/, '.d.cts')];
  const found = candidates.find(existsSync);
  if (!found) throw Error(`Missing module: ${base}`);
  return found;
}
function declaration(file, name, visited = new Set()) {
  file = resolve(file);
  const key = file + ':' + name;
  if (visited.has(key)) return null;
  visited.add(key);
  for (const node of source(file).statements) {
    if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name.text === name) return { file, node };
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      const item = node.exportClause.elements.find(item => item.name.text === name);
      if (item) {
        const local = (item.propertyName || item.name).text;
        if (node.moduleSpecifier) return declaration(moduleFile(file, node.moduleSpecifier.text), local, visited);
        for (const statement of source(file).statements) {
          if (!ts.isImportDeclaration(statement)) continue;
          const binding = statement.importClause?.namedBindings;
          if (!binding || !ts.isNamedImports(binding)) continue;
          const imported = binding.elements.find(item => item.name.text === local);
          if (imported) return declaration(moduleFile(file, statement.moduleSpecifier.text), (imported.propertyName || imported.name).text, visited);
        }
      }
    }
  }
  return null;
}
const shared = ['shared/ipc-types.d.ts', 'shared/project-team-types.d.ts'];

test('main and renderer use canonical wire declarations rather than maintaining copies', () => {
  for (const file of shared) for (const node of source(file).statements) {
    if (!ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node)) continue;
    const name = node.name.text;
    const main = declaration('electron/types.ts', name), renderer = declaration('src/types.ts', name);
    if (!main || main.file !== resolve(file)) continue; // backend-only projections have their own owner
    assert.ok(renderer, `Renderer must export ${name}`);
    assert.equal(renderer.file, main.file, name);
    assert.ok(renderer.node === main.node, `${name} has distinct declarations`);
  }
});

test('core API, project, preset and team exports cannot drift back into copies', () => {
  for (const name of ['AyaApi', 'ProjectConfig', 'Preset', 'TeamDefinition', 'PtyEvent', 'GitChangedFile', 'UsageData']) {
    const a = declaration('src/types.ts', name), b = declaration('electron/types.ts', name);
    assert.ok(a && b, name);
    assert.ok(a.node === b.node, `${name} has distinct declarations`);
    assert.ok(a.file.includes('/shared/'), name);
  }
});

// Main's own machine shapes carry more than the bridge (probe internals); the type checker below
// keeps each assignable to the shared type it crosses the bridge as.
const BACKEND_PROJECTIONS = new Set(['electron/machines.ts: Machine', 'electron/machines.ts: MachineSetup', 'electron/machines.ts: MachineView', 'electron/machines-probe.ts: MachineStatus']);

test('main machine projections stay assignable to their shared wire types', () => {
  const config = ts.getParsedCommandLineOfConfigFile('electron/tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  const options = { ...config.options, composite: false, noEmit: true };
  const check = resolve('electron/machine-wire-check.ts'), host = ts.createCompilerHost(options);
  const text = `import type * as M from './machines'; import type * as P from './machines-probe'; import type * as W from '../shared/ipc-types';
    export const wire: [W.Machine, W.MachineSetup, W.MachineView, W.MachineStatus] = [] as unknown as [M.Machine, M.MachineSetup, M.MachineView, P.MachineStatus];`;
  const { getSourceFile, fileExists } = host;
  host.getSourceFile = (file, ...rest) => resolve(file) === check ? ts.createSourceFile(file, text, ts.ScriptTarget.ES2022) : getSourceFile(file, ...rest);
  host.fileExists = file => resolve(file) === check || fileExists(file);
  const program = ts.createProgram([check], options, host);
  const errors = ts.getPreEmitDiagnostics(program, program.getSourceFile(check)).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  assert.deepEqual(errors, []);
});

test('no main or renderer module declares its own copy of a shared wire type', () => {
  const names = new Set(shared.flatMap(file => source(file).statements
    .filter(node => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)).map(node => node.name.text)));
  const copies = readdirSync('electron', { recursive: true }).map(file => join('electron', file))
    .concat(readdirSync('src', { recursive: true }).map(file => join('src', file)))
    .filter(file => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .flatMap(file => source(file).statements
      .filter(node => (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && names.has(node.name.text))
      .map(node => `${file}: ${node.name.text}`)).filter(copy => !BACKEND_PROJECTIONS.has(copy));
  assert.deepEqual(copies, []);
});
