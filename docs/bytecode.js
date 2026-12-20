import { t, lang } from './i18n.js';
import { attributes, displayValue, flags, hex, instructionRows } from './bytecode-model.js';
import { WorkerClient } from './worker-client.js';
import { errorText } from './view.js';

const $ = (id) => document.getElementById(id);

function uniqueIndex(items, matches) {
  const index = items.findIndex(matches);
  return index >= 0 && items.findLastIndex(matches) === index ? index : -1;
}

function sameMethod(a, b) {
  return a.name === b.name && a.descriptor === b.descriptor;
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function action(label, click) {
  const button = node('button', label);
  button.addEventListener('click', click);
  return button;
}

function selector(label, names, selected, choose) {
  const select = node('select');
  select.setAttribute('aria-label', t(label));
  names.forEach((name, i) => select.add(new Option(name, i)));
  select.selectedIndex = selected;
  select.addEventListener('change', () => choose(select.selectedIndex));
  return select;
}

function table(headers, items, cells, selected = -1) {
  const box = node('div', undefined, 'bytecode-table');
  const grid = node('table');
  if (headers.length) {
    const row = grid.createTHead().insertRow();
    for (const header of headers) row.append(node('th', header));
  }
  const body = grid.createTBody();
  const pageSize = 200;
  function page(index) {
    body.replaceChildren();
    const start = index * pageSize;
    for (let i = start; i < Math.min(start + pageSize, items.length); i++) {
      const row = body.insertRow();
      if (i === selected) row.setAttribute('aria-current', 'true');
      for (const value of cells(items[i], i)) {
        const cell = row.insertCell();
        if (value instanceof Node) cell.append(value);
        else cell.textContent = displayValue(value);
      }
    }
  }
  const firstPage = Math.max(0, Math.floor(selected / pageSize));
  if (items.length > pageSize) {
    const ranges = Array.from(
      { length: Math.ceil(items.length / pageSize) },
      (_, i) =>
        i * pageSize + 1 + '–' + Math.min((i + 1) * pageSize, items.length) + ' / ' + items.length,
    );
    box.append(selector('page', ranges, firstPage, page));
  }
  page(firstPage);
  box.append(grid);
  return box;
}

function properties(rows) {
  return table([], rows, ([name, value]) => [node('strong', name), value]);
}

function appendAttributes(parent, item) {
  for (const [name, value] of attributes(item)) {
    const block = node('details');
    const array = Array.isArray(value);
    block.append(node('summary', array ? name + ' (' + value.length + ')' : name));
    block.addEventListener('toggle', () => {
      if (!block.open || block.childElementCount > 1) return;
      if (!array) {
        block.append(node('pre', displayValue(value)));
        return;
      }
      const objects = value.every((v) => v && typeof v === 'object' && !Array.isArray(v));
      const keys = objects ? [...new Set(value.flatMap(Object.keys))] : [t('value')];
      block.append(
        table(['#', ...keys], value, (v, i) => [i, ...(objects ? keys.map((key) => v[key]) : [v])]),
      );
    });
    parent.append(block);
  }
  for (const name of item.unknownAttrs ?? [])
    parent.append(node('p', name + ' · ' + t('unparsed')));
}

export function setupBytecode(
  workspace,
  finder,
  savePosition,
  restorePosition,
  client = new WorkerClient(),
) {
  const panel = $('bytecode');
  const file = $('bytecodeFile');
  const sections = $('bytecodeSections');
  const content = $('bytecodeContent');
  let family;
  let bytes;
  let cls;
  let decode;
  let section = 'overview';
  let field = 0;
  let method = 0;
  let language;
  let error;

  function navigate(next, target) {
    section = next;
    render(target);
    const row = content.querySelector('[aria-current]');
    if (row) {
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  }

  function reference(index) {
    const label = '#' + index;
    if (!cls.constants[index]) return node('span', label, 'bytecode-error');
    const link = action(label, () => navigate('constantPool', index));
    link.title = cls.constants[index].value ?? cls.constants[index].error;
    return link;
  }

  function constants(target) {
    const filter = node('input');
    filter.type = 'search';
    filter.placeholder = t('filterConstants');
    filter.setAttribute('aria-label', filter.placeholder);
    const list = node('div');
    function update() {
      const query = filter.value.toLowerCase();
      const rows = cls.constants.filter(
        (slot) =>
          slot &&
          (!query ||
            ('#' + slot.index + ' ' + slot.type + ' ' + (slot.value ?? slot.error))
              .toLowerCase()
              .includes(query)),
      );
      if (!rows.length) {
        list.replaceChildren(node('p', t('noMatch')));
        return;
      }
      list.replaceChildren(
        table(
          ['#', t('type'), t('references'), t('value')],
          rows,
          (entry) => {
            const links = node('span');
            for (const index of entry.refs) links.append(reference(index));
            return [
              entry.index,
              node('span', entry.type, 'bytecode-type'),
              links,
              entry.error ? node('span', entry.error, 'bytecode-error') : entry.value,
            ];
          },
          rows.findIndex((entry) => entry.index === target),
        ),
      );
    }
    filter.addEventListener('input', update);
    content.append(filter, list);
    update();
  }

  function instructions(code, target) {
    const rows = instructionRows(code, decode);
    const offsets = new Map(rows.map((row, i) => [row.pc, i]));
    return table(
      ['PC', t('line'), t('opcode'), t('operands'), t('resolved'), t('bytes')],
      rows,
      (row) => {
        const operands = node('span');
        const entry = cls.constants[row.cpIndex];
        if (row.cpIndex !== undefined) operands.append(reference(row.cpIndex), ' ');
        operands.append(row.operands);
        for (const { target, label } of row.targets) {
          const text = (label ? label + ' ' : '') + '→ ' + target;
          operands.append(
            offsets.has(target)
              ? action(text, () => navigate('methods', target))
              : node('span', text, 'bytecode-error'),
          );
        }
        return [
          row.pc,
          row.line ?? '',
          node('strong', row.opcode),
          operands,
          entry?.value ?? entry?.error ?? '',
          node('code', row.bytes),
        ];
      },
      offsets.get(target),
    );
  }

  function ownerPath(owner) {
    const index = uniqueIndex(family, ([path]) => workspace.classInfo.get(path)?.name === owner);
    return family[index]?.[0];
  }

  function member(target) {
    const isMethod = section === 'methods';
    const members = cls[section];
    const index = isMethod ? method : field;
    const item = members[index];
    if (!item) return;
    const names = members.map((member, i) => i + ' · ' + member.name + ' ' + member.descriptor);
    const choose = selector(section, names, index, (i) => {
      if (isMethod) method = i;
      else field = i;
      render();
      content.querySelector('select').focus();
    });
    const info = [
      ['name', item.name],
      ['descriptor', item.descriptor],
      ['access_flags', flags(item.access, isMethod ? 'method' : 'field')],
    ];
    const code = item.code;
    if (code)
      info.push([
        'Code',
        'max_stack = ' +
          code.maxStack +
          '   max_locals = ' +
          code.maxLocals +
          '   code_length = ' +
          code.code.length,
      ]);
    if (item.constantValue) {
      const { value, tag } = item.constantValue;
      info.push(['ConstantValue', tag === 'string' ? JSON.stringify(value) : displayValue(value)]);
    }
    content.append(choose);
    if (isMethod) {
      const index = uniqueIndex(
        workspace.current.methodLocations ?? [],
        (location) => location.owner === cls.name && sameMethod(location, item),
      );
      const declaration = () => $('code').querySelector(`.method-link[data-method="${index}"]`);
      const jump = action(t('jumpToSource'), () => {
        const link = declaration();
        if (!link) return;
        show(false);
        link.focus({ preventScroll: true });
        link.scrollIntoView({ block: 'center', inline: 'center' });
      });
      jump.className = 'jump-source';
      jump.disabled = ownerPath(cls.name) !== file.value || !declaration();
      if (jump.disabled) jump.title = t('noDeclaration');
      content.append(jump);
    }
    content.append(properties(info));
    if (code) {
      try {
        content.append(instructions(code, target));
      } catch (error) {
        content.append(node('p', error.message, 'bytecode-error'));
      }
      appendAttributes(content, code);
    } else if (isMethod) content.append(node('p', t('noCode')));
    appendAttributes(content, item);
  }

  function hexView() {
    return table(
      [t('offset'), t('bytes'), 'ASCII'],
      { length: Math.ceil(bytes.length / 16) },
      (_, i) => {
        const slice = bytes.subarray(i * 16, i * 16 + 16);
        return [
          (i * 16).toString(16).padStart(8, '0'),
          node('code', hex(slice)),
          String.fromCharCode(...slice).replace(/[^ -~]/g, '.'),
        ];
      },
    );
  }

  function render(target) {
    language = lang;
    sections.hidden = !cls;
    content.replaceChildren();
    content.scrollTop = content.scrollLeft = 0;
    $('bytecodeVersion').textContent = '';
    if (!cls) {
      content.append(
        node('p', error ? errorText(error) : t('inspecting'), error && 'bytecode-error'),
      );
      if (error && bytes.length) content.append(hexView());
      return;
    }
    const version = cls.majorVersion + '.' + cls.minorVersion;
    $('bytecodeVersion').textContent =
      (cls.java ? 'Java ' + cls.java + ' · ' : '') + version + ' · ' + bytes.length + ' B';
    const counts = {
      overview: null,
      constantPool: cls.constants.filter(Boolean).length,
      fields: cls.fields.length,
      methods: cls.methods.length,
      attributes: null,
      hexView: null,
    };
    sections.replaceChildren();
    for (const [id, count] of Object.entries(counts)) {
      const tab = action(t(id), () => {
        navigate(id);
        sections.querySelector('[aria-pressed="true"]').focus();
      });
      if (count != null) tab.append(node('span', count));
      tab.setAttribute('aria-pressed', String(section === id));
      tab.disabled = count === 0;
      sections.append(tab);
    }
    if (section === 'overview') {
      content.append(
        properties([
          ['magic', '0xCAFEBABE'],
          ['version', version],
          ['access_flags', flags(cls.access, 'class')],
          ['this_class', cls.name],
          ['super_class', cls.superName],
          ['interfaces', cls.interfaces.join(', ') || '—'],
          ['constant_pool_count', cls.constants.length],
          ['fields_count', cls.fields.length],
          ['methods_count', cls.methods.length],
          ['SourceFile', cls.sourceFile],
          ['Signature', cls.signature],
        ]),
      );
    } else if (section === 'constantPool') constants(target);
    else if (section === 'methods' || section === 'fields') member(target);
    else if (section === 'attributes') appendAttributes(content, cls);
    else if (section === 'hexView') content.append(hexView());
    if (!content.children.length) content.append(node('p', t('noAttributes')));
  }

  function openMethod(location) {
    section = 'overview';
    if (cls?.name !== location.owner) return;
    const index = uniqueIndex(cls.methods, (member) => sameMethod(member, location));
    if (index < 0) return;
    section = 'methods';
    method = index;
  }

  async function inspect(location) {
    const data = workspace.files.get(file.value);
    bytes = data;
    cls = error = null;
    section = 'overview';
    field = method = 0;
    render();
    try {
      const [result, engine] = await Promise.all([
        client.run('inspect', { bytes: data }),
        import('./jsd.browser.js'),
      ]);
      if (data !== bytes) return;
      cls = result;
      decode = engine.internal.decodeBytecode;
      if (location) openMethod(location);
    } catch (reason) {
      if (data !== bytes || reason.name === 'AbortError') return;
      error = reason;
    }
    render();
    if (location && !panel.hidden) content.querySelector('select')?.focus();
  }

  function refresh(location) {
    $('viewSwitch').hidden = !workspace.current;
    if (!workspace.current && !panel.hidden) show(false);
    const current = workspace.families.get(workspace.roots.get(workspace.currentPath));
    if (current !== family) {
      client.cancel();
      family = current;
      bytes = cls = error = null;
      file.replaceChildren();
      content.replaceChildren();
      sections.replaceChildren();
    }
    if (panel.hidden || !family) return;
    if (!bytes) {
      for (const [path] of family) file.add(new Option(path.split('/').pop(), path));
      file.value = workspace.currentPath;
    }
    if (location) file.value = location.path;
    if (!bytes || (location && (!cls || workspace.files.get(file.value) !== bytes))) {
      inspect(location);
    } else if (location) {
      openMethod(location);
      render();
      content.querySelector('select')?.focus();
    } else if (language !== lang) render();
  }

  function show(open, location) {
    if (open === !panel.hidden) return;
    if (open) {
      savePosition();
      finder.close(false);
    }
    panel.hidden = !open;
    $('viewer').classList.toggle('show-bytecode', open);
    $('btnBytecode').setAttribute('aria-pressed', String(open));
    $('btnSource').setAttribute('aria-pressed', String(!open));
    if (!open) restorePosition();
    else refresh(location);
    finder.refresh();
  }

  $('btnBytecode').addEventListener('click', () => show(true));
  $('btnSource').addEventListener('click', () => show(false));
  file.addEventListener('change', () => inspect());
  $('code').addEventListener('click', (event) => {
    const link = event.target.closest('.method-link');
    if (!link) return;
    const location = workspace.current?.methodLocations?.[link.dataset.method];
    const path = location && family && ownerPath(location.owner);
    if (path) show(true, { ...location, path });
  });
  return { show, refresh };
}
