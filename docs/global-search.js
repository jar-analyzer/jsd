import { t } from './i18n.js';
import { showExplorer } from './layout.js';
import { SourceSearch, defaultLimit, maxLimit } from './source-search.js';
import { errorText } from './view.js';
import { WorkerClient } from './worker-client.js';

const $ = (id) => document.getElementById(id);
const pageSize = 200;

export function setupGlobalSearch(workspace, reveal, client = new WorkerClient()) {
  const input = $('globalInput');
  const results = $('globalResults');
  const progress = $('globalProgress');
  const limit = $('globalLimit');
  const scope = $('globalScope');
  const exclude = $('globalExclude');
  const pageInput = $('globalPage');
  limit.max = maxLimit;
  limit.value = defaultLimit;
  try {
    const saved = Number(localStorage.getItem('jsd-search-limit'));
    if (Number.isInteger(saved) && saved > 0 && saved <= maxLimit) limit.value = saved;
  } catch {}
  let groups = [];
  let page = 0;
  let options;
  let query;
  let search = new SourceSearch(workspace);
  let token = 0;
  let timer;
  let stats;
  let state;
  let active;
  let failure;

  function open() {
    if (!workspace.families.size) return;
    showExplorer(true, true);
    const selection = getSelection();
    if (
      $('code').contains(selection?.anchorNode) &&
      selection.toString() &&
      !selection.toString().includes('\n')
    ) {
      input.value = selection.toString().slice(0, input.maxLength);
      schedule();
    }
    input.focus();
    input.select();
  }

  function status() {
    const running = state === 'running';
    $('globalRun').hidden = running;
    $('globalRun').disabled = !input.value || !workspace.families.size;
    $('globalStop').hidden = progress.hidden = !running;
    progress.max = stats?.total || 1;
    progress.value = stats?.scanned ?? 0;
    const parts = [];
    if (stats?.total === 0) parts.push(t('emptyScope'));
    else if (stats) {
      const countKey = stats.count === 1 ? 'oneSourceMatch' : 'searchCount';
      parts.push(t(stats.limited ? 'searchLimit' : countKey, stats));
      parts.push(t('scanned', stats));
      if (stats.skipped) parts.push(t('unavailable', stats));
      if (stats.partial) parts.push(t('partialClasses', stats));
    } else if (!state) parts.push(t('searchScope', { n: workspace.families.size }));
    if (state === 'cancelled') parts.push(t('cancelled'));
    if (failure) parts.push(errorText(failure));
    $('globalStatus').textContent = parts.join(' · ');
    const pages = Math.ceil((stats?.count ?? 0) / pageSize);
    $('globalPager').hidden = pages < 2;
    $('globalPrev').disabled = page === 0;
    $('globalNext').disabled = page + 1 >= pages;
    pageInput.max = Math.max(1, pages);
    if (document.activeElement !== pageInput) pageInput.value = page + 1;
    $('globalPages').textContent = '/ ' + pages;
  }

  function stop(clear = false) {
    token++;
    clearTimeout(timer);
    client.cancel();
    state = clear ? null : 'cancelled';
    failure = null;
    if (clear) {
      active = null;
      groups = [];
      page = 0;
      stats = null;
      results.replaceChildren();
    }
    status();
  }

  function append({ path, hits, offset }) {
    const start = page * pageSize - offset;
    const from = Math.max(0, start);
    const end = Math.min(hits.length, start + pageSize);
    if (end <= from) return;
    const group = document.createElement('details');
    group.open = true;
    const header = document.createElement('summary');
    header.title = path;
    const label = document.createElement('strong');
    const folder = document.createElement('span');
    const count = document.createElement('span');
    const slash = path.lastIndexOf('/');
    label.textContent = path.slice(slash + 1);
    folder.textContent = path.slice(0, slash + 1);
    count.textContent = hits.length;
    header.append(label, folder, count);
    group.append(header);
    for (let index = from; index < end; index++) {
      const hit = hits[index];
      const row = document.createElement('button');
      const line = document.createElement('span');
      const before = document.createElement('span');
      const after = document.createElement('span');
      const mark = document.createElement('mark');
      line.textContent = hit.line;
      mark.textContent = hit.text;
      before.textContent = hit.before;
      after.textContent = hit.after;
      row.append(line, before, mark, after);
      row.title = path + ' · ' + hit.line + '\n' + hit.before + hit.text + hit.after;
      if (active === offset + index) row.setAttribute('aria-current', 'true');
      row.addEventListener('click', () => {
        results.querySelector('[aria-current]')?.removeAttribute('aria-current');
        row.setAttribute('aria-current', 'true');
        active = offset + index;
        if (matchMedia('(max-width: 700px)').matches) showExplorer(false);
        reveal(path, query, options, index);
      });
      group.append(row);
    }
    results.append(group);
  }

  function turnPage(next) {
    page = Math.min(Number(pageInput.max) - 1, Math.max(0, next));
    pageInput.value = page + 1;
    results.replaceChildren();
    results.scrollTop = 0;
    for (const group of groups) {
      if (group.offset >= (page + 1) * pageSize) break;
      append(group);
    }
    status();
  }

  async function run() {
    stop(true);
    query = input.value;
    if (!query || !workspace.families.size || !limit.validity.valid) return;
    try {
      localStorage.setItem('jsd-search-limit', limit.value);
    } catch {}
    const current = token;
    options = {
      scope: scope.value,
      excludeLibraries: exclude.checked,
      limit: limit.valueAsNumber,
      matchCase: $('globalCase').getAttribute('aria-pressed') === 'true',
      wholeWord: $('globalWord').getAttribute('aria-pressed') === 'true',
    };
    state = 'running';
    stats = { scanned: 0, total: workspace.families.size, count: 0 };
    status();
    try {
      const final = await search.run(client, query, options, (next, batch) => {
        if (current !== token) return;
        let offset = stats.count;
        stats = next;
        for (const { path, hits } of batch) {
          if (!hits.length) continue;
          const group = { path, hits, offset };
          groups.push(group);
          append(group);
          offset += hits.length;
        }
        status();
      });
      if (current === token) stats = final;
    } catch (error) {
      if (current === token) failure = error;
    } finally {
      if (current === token) {
        state = 'done';
        status();
      }
    }
  }

  function schedule() {
    stop(true);
    if (input.value) timer = setTimeout(run, 350);
  }

  function refresh() {
    $('btnSearch').disabled = $('sidebarSearch').disabled = !workspace.families.size;
    if (search.families !== workspace.families) {
      search = new SourceSearch(workspace, search);
      if (!workspace.files.size) {
        input.value = '';
        scope.value = '';
        exclude.checked = false;
        showExplorer(!document.body.classList.contains('sidebar-hidden'), false);
      }
      stop(true);
      $('archiveHint').hidden = ![...workspace.visibleFiles.keys()].some(
        (path) => /\.(jar|war|zip)$/i.test(path) && !workspace.archives.has(path),
      );
    }
    status();
  }

  for (const id of ['btnSearch', 'sidebarSearch']) $(id).addEventListener('click', open);
  $('globalForm').addEventListener('submit', (event) => {
    event.preventDefault();
    run();
  });
  $('globalStop').addEventListener('click', () => stop());
  $('globalPrev').addEventListener('click', () => turnPage(page - 1));
  $('globalNext').addEventListener('click', () => turnPage(page + 1));
  pageInput.addEventListener('change', () => {
    if (Number.isInteger(pageInput.valueAsNumber)) turnPage(pageInput.valueAsNumber - 1);
    else pageInput.value = page + 1;
  });
  pageInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') pageInput.blur();
  });
  exclude.addEventListener('change', run);
  for (const id of ['globalCase', 'globalWord'])
    $(id).addEventListener('click', () => {
      $(id).setAttribute('aria-pressed', String($(id).getAttribute('aria-pressed') !== 'true'));
      run();
    });
  for (const field of [input, scope, limit]) {
    field.addEventListener('input', (event) => {
      if (!event.isComposing) schedule();
    });
    field.addEventListener('compositionend', schedule);
  }
  $('globalPanel').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (state === 'running') stop();
      else {
        clearTimeout(timer);
        showExplorer(true, false);
        $('sidebarFiles').focus();
      }
    }
  });
  document.addEventListener('keydown', (event) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === 'f' &&
      workspace.families.size
    ) {
      event.preventDefault();
      open();
    }
  });
  return { refresh };
}
