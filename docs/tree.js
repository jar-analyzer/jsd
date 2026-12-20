import { t } from './i18n.js';
import { TreeState } from './tree-state.js';
import { enableTreeKeyboard } from './tree-keyboard.js';

const tree = document.getElementById('tree');
const state = new TreeState();
const rowHeight = 24;
const overscan = 12;
let selectedName;
let archivePaths = new Set();
let nodes = new Map();
let visible = [];
let first = 0;
let last = 0;
let pendingPath;

enableTreeKeyboard(tree, () => visible, focusRow);
tree.addEventListener('scroll', () => renderWindow());
new ResizeObserver(() => {
  if (!tree.clientHeight) return;
  if (pendingPath) revealTreePath(pendingPath);
  else renderWindow();
}).observe(tree);

export function buildTree(files, selected, filter = '', archives = new Set()) {
  selectedName = selected;
  archivePaths = archives;
  state.scroll.set(state.filter, tree.scrollTop);
  if (!state.update(files, filter)) {
    updateSelection();
    const empty = tree.querySelector('.tree-empty');
    if (empty) empty.textContent = t(files.size ? 'noMatch' : 'emptyTitle');
    return;
  }
  pendingPath = null;
  const root = { dirs: new Map(), files: [] };
  for (const path of files.keys()) {
    if (!filter || path.toLowerCase().includes(filter)) insertPath(root, path.split('/'));
  }
  countClasses(root);
  nodes = new Map();
  indexChildren(root, null, 0);
  rebuild(state.scroll.get(filter) ?? 0);
}

function rebuild(scroll = tree.scrollTop) {
  visible = [];
  for (const node of nodes.values()) {
    node.index = -1;
    if (node.parent && (node.parent.index < 0 || !node.parent.open)) continue;
    node.open = node.dir && state.isOpen(node.path, node.depth);
    node.index = visible.length;
    visible.push(node);
  }
  renderWindow(true, scroll);
}

function renderWindow(force = false, scroll = tree.scrollTop) {
  const height = tree.clientHeight || 480;
  const top = Math.max(0, Math.min(scroll, visible.length * rowHeight + 14 - height));
  const start = Math.floor(top / rowHeight);
  const end = Math.min(visible.length, Math.ceil((top + height) / rowHeight));
  if (!force && start >= first && end <= last) return;
  first = Math.max(0, start - overscan);
  last = Math.min(visible.length, end + overscan);
  const focused = tree.contains(document.activeElement) ? document.activeElement.dataset : null;
  const fragment = document.createDocumentFragment();
  const space = (count) => {
    if (!count) return;
    const spacer = document.createElement('div');
    spacer.style.height = count * rowHeight + 'px';
    fragment.appendChild(spacer);
  };
  space(first);
  for (let i = first; i < last; i++) fragment.appendChild(renderRow(visible[i]));
  space(visible.length - last);
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'tree-empty';
    empty.textContent = t(state.size ? 'noMatch' : 'emptyTitle');
    fragment.appendChild(empty);
  }
  tree.replaceChildren(fragment);
  if (force) tree.scrollTop = top;
  updateSelection();
  if (focused) {
    const node = nodes.get(focused.dir ?? focused.path);
    if (node) tree.querySelector(`[data-index="${node.index}"]`)?.focus({ preventScroll: true });
  }
}

function scrollToRow(index) {
  const top = index * rowHeight;
  if (top < tree.scrollTop) tree.scrollTop = top;
  else if (top + rowHeight > tree.scrollTop + tree.clientHeight)
    tree.scrollTop = top + rowHeight - tree.clientHeight;
  renderWindow();
}

function focusRow(index) {
  if (index < 0 || index >= visible.length) return;
  scrollToRow(index);
  tree.querySelector(`[data-index="${index}"]`)?.focus({ preventScroll: true });
}

export function revealArchive(path) {
  state.setOpen(path, true);
  if (nodes.get(path)?.dir) rebuild();
}

function updateSelection() {
  for (const row of tree.querySelectorAll('.leaf > .row')) {
    const active = row.dataset.path === selectedName;
    row.classList.toggle('sel', active);
    if (active) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
}

export function expandTree(open) {
  for (const node of nodes.values()) if (node.dir) state.setOpen(node.path, open);
  rebuild();
}

export function revealTreePath(path) {
  const node = nodes.get(path);
  if (!node) return;
  if (node.index < 0) {
    for (let parent = node.parent; parent; parent = parent.parent) state.setOpen(parent.path, true);
    rebuild();
  }
  pendingPath = tree.clientHeight ? null : path;
  if (!pendingPath) scrollToRow(node.index);
}

function insertPath(node, segs) {
  let cur = node;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur.dirs.has(segs[i])) cur.dirs.set(segs[i], { dirs: new Map(), files: [] });
    cur = cur.dirs.get(segs[i]);
  }
  cur.files.push(segs[segs.length - 1]);
}

function countClasses(node) {
  let n = node.files.filter((name) => /\.class$/i.test(name)).length;
  for (const d of node.dirs.values()) n += countClasses(d);
  node.total = n;
  return n;
}

function indexChildren(node, parent, depth) {
  const prefix = parent ? parent.path + '/' : '';
  const dirEntries = [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [name, sub] of dirEntries) {
    let target = sub;
    const parts = [name];
    while (
      target.files.length === 0 &&
      target.dirs.size === 1 &&
      !/\.(jar|war|zip)$/i.test(parts.at(-1))
    ) {
      const [n2, sub2] = [...target.dirs.entries()][0];
      if (/\.(jar|war|zip)$/i.test(n2)) break;
      parts.push(n2);
      target = sub2;
    }
    const label = parts.join('/');
    const path = prefix + label;
    const dir = { path, label, depth, parent, dir: true, total: target.total };
    nodes.set(path, dir);
    indexChildren(target, dir, depth + 1);
  }
  for (const label of node.files.sort()) {
    if (node.dirs.has(label)) continue;
    const path = prefix + label;
    nodes.set(path, { path, label, depth, parent, dir: false });
  }
}

function renderRow({ dir, path, label, total, open, depth, index }) {
  const el = nodeEl(dir ? 'dir' : 'leaf', dir ? label : '');
  el.style.paddingLeft = depth * 14 + 'px';
  const row = el.querySelector('.row');
  row.title = path;
  row.dataset.index = index;
  if (!dir || archivePaths.has(path)) row.dataset.path = path;
  if (/\.(jar|war|zip)$/i.test(label)) {
    archiveIcon(row);
    row.querySelector('.caret').classList.remove('leafpad');
    row.setAttribute('aria-expanded', String(open));
  }
  if (dir) {
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent =
      total >= 1000 ? (total / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(total);
    row.appendChild(count);
    row.dataset.dir = path;
    el.classList.toggle('open', open);
    row.setAttribute('aria-expanded', String(open));
    row.addEventListener('click', () => {
      state.setOpen(path, !open);
      rebuild();
    });
  } else {
    el.dataset.path = path;
    row.querySelector('.label').innerHTML = highlightLabel(label, state.filter);
  }
  return el;
}

function archiveIcon(row) {
  const icon = row.querySelector('.icon');
  icon.className = 'icon archive-icon';
  icon.innerHTML =
    '<svg viewBox="0 0 16 16"><path d="M3 1.5h7l3 3v10H3zM10 1.5v3h3M7 2v2m0 1v2m0 1v2m-1 1h2v2H6z"/></svg>';
}

function nodeEl(kind, label = '') {
  const el = document.createElement('div');
  el.className = 'node ' + kind;
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'row';
  const isDir = kind === 'dir';
  row.innerHTML =
    `<span aria-hidden="true" class="caret${isDir ? '' : ' leafpad'}"><svg viewBox="0 0 16 16"><path d="m6 4 4 4-4 4"/></svg></span>` +
    `<i aria-hidden="true" class="icon ${isDir ? 'folder-icon' : 'class-icon'}"><svg viewBox="0 0 16 16">${isDir ? '<path d="M1.5 3.5h5l1.5 2h6.5v8h-13z"/>' : '<path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M9 7v3.5a1.5 1.5 0 0 1-3 0"/>'}</svg></i>` +
    `<span class="label">${label ? label.split('/').map(escapeHtml).join('<span class="path-sep">/</span>') : ''}</span>`;
  el.appendChild(row);
  return el;
}

const escapeHtml = (t) =>
  t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function highlightLabel(t, q) {
  const esc = escapeHtml(t);
  if (!q) return esc;
  const i = t.toLowerCase().indexOf(q);
  if (i < 0) return esc;
  return (
    escapeHtml(t.slice(0, i)) +
    '<span class="hl">' +
    escapeHtml(t.slice(i, i + q.length)) +
    '</span>' +
    escapeHtml(t.slice(i + q.length))
  );
}
