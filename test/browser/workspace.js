import { checkLargeWorkspace } from './large-workspace.js';
import { setupBytecode } from '../../docs/bytecode.js';
import { inspectClass } from '../../docs/bytecode-model.js';
import { describeClasses } from '../../docs/class-index.js';
import { setupFind } from '../../docs/editor-find.js';
import { setupGlobalSearch } from '../../docs/global-search.js';
import { searchBatch } from '../../docs/source-search.js';
import { setupTheme } from '../../docs/theme.js';
import { renderSource } from '../../docs/view.js';
import { Workspace } from '../../docs/workspace.js';
import * as engine from '../../docs/jsd.browser.js';
import { checkMethodLinks } from './method-links.js';

const $ = (selector) => document.querySelector(selector);
const change = (select, value) => {
  select.value = value;
  select.dispatchEvent(new Event('change'));
};

export async function checkWorkspace(test, check) {
  const workspace = new Workspace();
  const fixtures = JSON.parse($('#fixtures').textContent);
  const files = fixtures.map(([name, bytes]) => [name, Uint8Array.from(bytes)]);
  workspace.replace(describeClasses(files, engine.parseClass));
  const decompile = (files) =>
    engine.decompileClassSetDetailed(new Map(files), { methodLocations: true });
  const finder = setupFind(() => $('#bytecode').hidden && workspace.current?.source);
  const client = {
    cancel() {},
    async run(action, { bytes }) {
      check(action === 'inspect', 'inspection request');
      return inspectClass(bytes, engine);
    },
    async runBatches(action, batches, update) {
      check(action === 'search', 'search request');
      for (const batch of batches) update(searchBatch(batch, engine.decompileClassSetDetailed));
    },
  };
  const viewer = setupBytecode(
    workspace,
    finder,
    () => {},
    () => {},
    client,
  );
  let pending;
  const search = setupGlobalSearch(
    workspace,
    (path, query, options, index) => {
      pending = workspace.select(path, decompile).then((result) => {
        renderSource(result);
        viewer.refresh();
        finder.reveal(query, options, index);
      });
    },
    client,
  );
  renderSource(await workspace.select('First.class', decompile));
  search.refresh();
  viewer.refresh();

  await test('all four themes change the code palette, persist and preserve the active file', () => {
    setupTheme();
    const colors = new Set();
    for (const name of ['light', 'ocean', 'plum', 'dark']) {
      change($('#theme'), name);
      check(localStorage.getItem('jsd-theme') === name, 'saved preference');
      colors.add(getComputedStyle($('#codeWrap')).backgroundColor);
      check(
        getComputedStyle($('#code .ln')).backgroundColor ===
          getComputedStyle($('#codeWrap')).backgroundColor,
        'opaque themed gutter',
      );
      check(workspace.currentPath === 'First.class', 'selection changed');
    }
    check(colors.size === 4, 'distinct palettes');
  });

  await test('workspace shortcut searches unopened source and opens the selected match', async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, cancelable: true }),
    );
    check(document.activeElement === $('#globalInput'), 'workspace search focus');
    check($('#findBar').hidden, 'local find must not intercept the shortcut');
    $('#globalInput').value = 'answer';
    $('#globalForm').requestSubmit();
    check(workspace.tabs.length === 1, 'search must not open tabs');
    check($('#globalResults mark').textContent === 'answer', 'snippet');
    $('#globalResults button').click();
    await pending;
    check(workspace.currentPath === 'Outer.class', 'open enclosing file');
    check($('#code mark.active').textContent === 'answer', 'highlighted source');
    check($('#findCount').textContent === '1 / 1', 'editor navigation');
  });

  await test('bytecode view follows constant pool references and filters constants', async () => {
    $('#btnBytecode').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check($('#findBar').hidden, 'find hidden in bytecode mode');
    check($('#bytecodeContent').textContent.includes('0xCAFEBABE'), 'class magic');
    $('#bytecodeSections button:nth-child(4)').click();
    check($('#bytecodeContent').textContent.includes('ldc'), 'decoded bytecode');
    $('#bytecodeContent table button').click();
    check(
      $('#bytecodeContent tr[aria-current] td').textContent === '2',
      'jump to original pool index',
    );
    const input = $('#bytecodeContent input');
    input.value = 'java/lang/Object';
    input.dispatchEvent(new Event('input'));
    check($('#bytecodeContent tbody').rows.length === 2, 'class and UTF-8 entries');
  });

  await test('the inner class selector changes the raw bytes without changing the source tab', async () => {
    change($('#bytecodeFile'), 'Outer$Inner.class');
    await new Promise((resolve) => setTimeout(resolve, 0));
    check($('#bytecodeContent').textContent.includes('Outer$Inner'), 'inner class header');
    $('#bytecodeSections button:nth-child(4)').click();
    check($('#bytecodeContent').textContent.includes('bipush'), 'inner method code');
    $('#bytecodeSections button:last-child').click();
    check($('#bytecodeContent code').textContent.startsWith('ca fe ba be'), 'hex bytes');
    $('#btnSource').click();
    check($('#codeWrap').clientWidth > 0 && $('#bytecode').hidden, 'source restored');
    check(workspace.currentPath === 'Outer.class', 'same editor');
  });

  await checkMethodLinks(test, check, workspace);
  await checkLargeWorkspace(test, check, workspace, finder);

  await test('unreadable class files keep their raw bytes next to the parse error', async () => {
    workspace.add([['Broken.class', Uint8Array.of(0, 1, 2, 3)]]);
    renderSource(await workspace.select('Broken.class', decompile));
    viewer.refresh();
    check(!$('#noSource').hidden, 'invalid input should have no Java source');
    $('#btnBytecode').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check(
      $('#bytecodeContent .bytecode-error').textContent.includes('not a class file'),
      'parse error',
    );
    check($('#bytecodeContent code').textContent === '00 01 02 03', 'fallback hex bytes');
    check($('#bytecodeSections').hidden, 'previous class sections should be hidden');
  });

  await test('clearing the workspace discards search results and inspection data', () => {
    workspace.replace([]);
    renderSource(null);
    search.refresh();
    viewer.refresh();
    check($('#globalResults').childElementCount === 0, 'old results still present');
    check($('#globalInput').value === '', 'old query still present');
    check($('#bytecodeContent').childElementCount === 0, 'old inspection still present');
    check($('#btnSearch').disabled && $('#viewSwitch').hidden, 'controls reset');
  });
}
