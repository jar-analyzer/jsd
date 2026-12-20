# jsd

[![Quality](https://github.com/jar-analyzer/jsd/actions/workflows/test-quality.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-quality.yml)
[![Unit](https://github.com/jar-analyzer/jsd/actions/workflows/test-unit.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-unit.yml)
[![Round-trip](https://github.com/jar-analyzer/jsd/actions/workflows/test-roundtrip.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-roundtrip.yml)
[![Modern Java](https://github.com/jar-analyzer/jsd/actions/workflows/test-modern.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-modern.yml)
[![Bytecode](https://github.com/jar-analyzer/jsd/actions/workflows/test-bytecode.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-bytecode.yml)
[![Package](https://github.com/jar-analyzer/jsd/actions/workflows/test-package.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-package.yml)
[![Fuzz](https://github.com/jar-analyzer/jsd/actions/workflows/test-fuzz.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-fuzz.yml)

**[English](./README.md)** | [简体中文](./README.zh-CN.md)

A TypeScript Java `.class` decompiler for Node.js and browsers.

**Why you need this project:**

- Decompile directly in your browser.
- Keep files local, with no backend or uploads required.
- Easily integrate into JavaScript tools.

**Single JS file: approximately 304 KB, or 93 KB with gzip.** No runtime dependencies, WebAssembly or Java installation required.

Supports common control flow, lambdas, nested classes, records and selected Java features through Java 25. Intended as the decompilation engine for the next generation of **jar-analyzer**.

[Live demo](https://jar-analyzer.github.io/jsd/)

## Browser workspace

Serve `docs/` over HTTP with `sh docs/start.sh` and open the address printed in the terminal.
Open one or more `.class`, `.jar`, `.war` or `.zip` files.

- **Search** (`Ctrl/Cmd+Shift+F`) finds literal text in decompiled sources, including unopened classes.
  Use **Aa** for case sensitivity and **ab** for whole words. Select a result to highlight it.
  Inner classes share their enclosing source. Filter by package or path, separated by commas.
  Expand nested archives to include them, or check **Skip nested archives** to exclude them.
  **Match limit** defaults to 1,000. Enter 1–100,000 to change it for this browser.
  Results are paged in groups of 200. Enter a page number to jump directly to it.
  Use `Ctrl/Cmd+F` within one file.
- **Bytecode** opens a read-only, jclasslib-style view of the original class file.
  Choose an inner class, browse fields and attributes, or select a method to inspect its instructions.
  Follow a `#` reference to the constant pool or a branch arrow to its target offset.
  Click a method declaration in the source to inspect the exact overload. **Show declaration**
  takes you back. Inlined anonymous classes and methods without separate declarations have no link.
  The hex view remains available if parsing fails.
- The header theme selector remembers **Dark**, **Light**, **Ocean** or **Plum** in this browser.

## Usage

npm package: [`@jar-analyzer/jsd`](https://www.npmjs.com/package/@jar-analyzer/jsd), published version **1.3.1**.

### 1. Browser

Load from the CDN and decompile a selected `.class` file.

```html
<input type="file" accept=".class" />
<pre id="source"></pre>
<script type="module">
  import { decompileClassFile } from 'https://cdn.jsdelivr.net/npm/@jar-analyzer/jsd@1.3.1/dist/jsd.min.js';

  document.querySelector('input').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    document.getElementById('source').textContent = decompileClassFile(bytes).source;
  };
</script>
```

### 2. Node.js

```sh
npm install @jar-analyzer/jsd
```

Save as `example.mjs` and run `node example.mjs`:

```js
import { readFileSync } from 'node:fs';
import { decompileClassFile } from '@jar-analyzer/jsd';

const result = decompileClassFile(readFileSync('Example.class'));
console.log(result.source);
```

### 3. Inspecting the constant pool from a local build

After `npm ci` and `npm run build`, import `parseClass` from `./dist/jsd.min.js`.
The array returned by `parseClass(bytes).cp.snapshot()` is independent of the parser.
Indexes match JVM references. Index zero and the second slot of a long or double read as `undefined`.

### 4. Locating methods in a local build

Pass `{ methodLocations: true }` to `decompileClassFile` or `decompileClassSetDetailed`.
Each `ClassSource.methodLocations` entry identifies a declaration by JVM `owner`, `name` and
`descriptor`. Read its displayed name with `source.slice(offset, offset + length)`.
Offsets count UTF-16 code units in the formatted output. No debug information is required.

## Testing

| Test                 | Cases | CI runtime          |
| -------------------- | ----: | ------------------- |
| Formatting           |     — | Node.js 24          |
| Types                |     — | Node.js 24          |
| Bundle & sizes       |     — | Node.js 24          |
| Browser workspace    |    13 | Chrome/Chromium     |
| Unit                 |   375 | Node.js 24          |
| Round-trip: debug    |   210 | JDK 8/11/17/21/25   |
| Round-trip: no debug |   210 | JDK 8/17/25         |
| Legacy target checks |    56 | JDK 8/17            |
| Java 9–25: debug     |   ≤18 | JDK 21/25           |
| Java 9–25: no debug  |   ≤18 | JDK 21/25           |
| Dynamic bytecode     |   ≤37 | JDK 11/17/21/25     |
| Value semantics      |     9 | JDK 11/17/21/25     |
| Malformed classes    |    17 | JDK 11/17/21/25     |
| java.util methods    |     9 | JDK 25              |
| java.util full files |    36 | JDK 25              |
| Package              |     — | Node.js 20/24       |
| Fuzz                 | 2,000 | Node.js 24 + JDK 25 |

On JDK 25, `npm run test:bytecode` also extracts class families from the running JDK.
It compiles 36 complete decompiled source files together with `javac --patch-module`
and compares selected collection operations with the stock runtime in separate JVMs.

Legacy fixtures verify recovered sources against both the original target and the current JDK target.

JDK 8 validates Java 6/7 targets; newer JDKs use their oldest supported target when necessary.

## License

[MIT](./LICENSE)
