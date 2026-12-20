import { buildTree, expandTree, revealTreePath } from '../../docs/tree.js';

const $ = (selector) => document.querySelector(selector);

export async function checkLargeWorkspace(test, check, workspace, finder) {
  await test('custom match caps page the results and reveal hits after the local find limit', async () => {
    const path = 'First.class';
    const source = 'target\n'.repeat(2020);
    const original = workspace.cache.get(path);
    workspace.cache.set(path, { ...original, source });
    $('#globalInput').value = 'target';
    $('#globalScope').value = path;
    $('#globalLimit').value = '2003';
    $('#globalForm').requestSubmit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check(localStorage.getItem('jsd-search-limit') === '2003', 'saved custom limit');
    check(document.querySelectorAll('#globalResults button').length === 200, 'bounded first page');
    $('#globalPage').value = '10';
    $('#globalPage').dispatchEvent(new Event('change'));
    $('#globalNext').click();
    check($('#globalPage').value === '11', 'page number');
    check(document.querySelectorAll('#globalResults button').length === 3, 'last page length');
    $('#globalResults button:last-child').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check($('#code mark.active')?.dataset.hit === '2002', 'exact result');
    check($('#findCount').textContent === '2003 / 2003+', 'local match position');
    $('#globalPrev').click();
    check($('#globalResults button span').textContent === '1801', 'previous page');
    finder.close(false);
    workspace.cache.set(path, original);
  });

  await test('large trees render a window of rows and retain keyboard, filter and reveal behavior', () => {
    $('#sidebarFiles').click();
    const files = new Map(
      Array.from({ length: 10000 }, (_, i) => [`pkg/C${String(i).padStart(4, '0')}.class`, null]),
    );
    const end = 'pkg/C9999.class';
    buildTree(files, end);
    const key = (key) =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    const count = () => document.querySelectorAll('#tree .row').length;
    check(count() < 100 && count() > 1, 'bounded tree');
    $('#tree .row').focus();
    key('End');
    check(
      document.activeElement.dataset.path === end &&
        document.activeElement.classList.contains('sel'),
      'end and selection',
    );
    key('ArrowUp');
    check(document.activeElement.dataset.path === 'pkg/C9998.class', 'arrow up');
    key('ArrowLeft');
    check(document.activeElement.dataset.dir === 'pkg', 'parent');
    key('ArrowLeft');
    check(count() === 1, 'collapsed');
    revealTreePath(end);
    check($('#tree .sel')?.dataset.path === end, 'reveal closed directory');
    buildTree(files, end, 'c9999');
    check(count() === 2, 'filtered rows');
    buildTree(files, end);
    expandTree(false);
    check(count() === 1, 'collapse all');
    expandTree(true);
    check(count() > 1 && count() < 100, 'expand all');
  });
}
