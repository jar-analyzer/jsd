# jsd

[![Quality](https://github.com/jar-analyzer/jsd/actions/workflows/test-quality.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-quality.yml)
[![Unit](https://github.com/jar-analyzer/jsd/actions/workflows/test-unit.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-unit.yml)
[![Round-trip](https://github.com/jar-analyzer/jsd/actions/workflows/test-roundtrip.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-roundtrip.yml)
[![Modern Java](https://github.com/jar-analyzer/jsd/actions/workflows/test-modern.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-modern.yml)
[![Bytecode](https://github.com/jar-analyzer/jsd/actions/workflows/test-bytecode.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-bytecode.yml)
[![Package](https://github.com/jar-analyzer/jsd/actions/workflows/test-package.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-package.yml)
[![Fuzz](https://github.com/jar-analyzer/jsd/actions/workflows/test-fuzz.yml/badge.svg)](https://github.com/jar-analyzer/jsd/actions/workflows/test-fuzz.yml)

[English](./README.md) | **[简体中文](./README.zh-CN.md)**

TypeScript 实现的 Java `.class` 反编译库，支持 Node.js 和浏览器。

**你为什么需要该项目：**

- 直接在浏览器中反编译。
- 文件本地处理，无需后端或上传。
- 轻松集成到 JavaScript 工具。

**单个 JS 文件约 304 KB，gzip 后约 93 KB。** 无运行时依赖，无需 WebAssembly 或 Java 环境。

支持常见控制流、lambda、嵌套类、record 及 Java 25 的部分语法。将作为下一代 **jar-analyzer** 的反编译引擎。

[在线体验](https://jar-analyzer.github.io/jsd/)

## 浏览器工作区

在仓库根目录执行 `sh docs/start.sh`，用浏览器打开终端显示的地址，选择一个或多个 `.class`、`.jar`、`.war` 或 `.zip` 文件。

- **全局搜索**（`Ctrl/Cmd+Shift+F`）在反编译源码中查找文本，未打开过的类也能搜到。
  **Aa** 区分大小写，**ab** 全字匹配。点击结果可跳转并高亮。
  内部类随外部类一起搜索。可按包名或路径筛选，多个范围用英文逗号分隔。
  嵌套归档需先在文件栏展开，勾选 **排除嵌套依赖包** 后会跳过这些归档。
  **匹配上限** 默认为 1,000，可设为 1 到 100,000，浏览器会记住设置。
  每页显示 200 处，输入页码可直接跳转。在当前文件内查找可用 `Ctrl/Cmd+F`。
- **字节码** 提供 jclasslib 风格的只读视图，直接解析原始类文件。
  可以切换内部类、查看字段和属性，或选择方法查看指令。
  点击源码中的方法声明可查看对应重载的字节码，点击 **定位源码声明** 返回。
  内联匿名类中的方法和没有独立声明的合成方法不提供源码链接。
  点击 `#` 引用跳到常量池，点击分支箭头跳到目标偏移量。解析失败时仍可查看十六进制数据。
- 顶栏提供 **深色**、**浅色**、**深海**、**紫夜** 四种主题，浏览器会记住选择。

## 使用

npm 包：[`@jar-analyzer/jsd`](https://www.npmjs.com/package/@jar-analyzer/jsd)，已发布版本 **1.3.1**。

### 1. 浏览器

通过 CDN 加载并反编译所选 `.class` 文件。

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

保存为 `example.mjs`，运行 `node example.mjs`：

```js
import { readFileSync } from 'node:fs';
import { decompileClassFile } from '@jar-analyzer/jsd';

const result = decompileClassFile(readFileSync('Example.class'));
console.log(result.source);
```

### 3. 使用本地构建查看常量池

执行 `npm ci` 和 `npm run build` 后，从 `./dist/jsd.min.js` 导入 `parseClass`。
`parseClass(bytes).cp.snapshot()` 返回独立的常量池数组，索引与 JVM 引用一致。
索引 0 和 long、double 的第二个槽位读取为 `undefined`。

### 4. 使用本地构建定位方法声明

调用 `decompileClassFile` 或 `decompileClassSetDetailed` 时传入 `{ methodLocations: true }`。
`ClassSource.methodLocations` 的每条记录由 JVM 的 `owner`、`name` 和 `descriptor` 标识。
用 `source.slice(offset, offset + length)` 提取显示的名称。偏移量按格式化后源码的
UTF-16 代码单元计数，不依赖调试信息。

## 测试

| 测试               | 用例数 | CI 环境             |
| ------------------ | -----: | ------------------- |
| 格式               |      — | Node.js 24          |
| 类型               |      — | Node.js 24          |
| 产物与体积         |      — | Node.js 24          |
| 浏览器工作区       |     13 | Chrome/Chromium     |
| 单元测试           |    375 | Node.js 24          |
| Java 往返：带调试  |    210 | JDK 8/11/17/21/25   |
| Java 往返：无调试  |    210 | JDK 8/17/25         |
| 旧目标定向检查     |     56 | JDK 8/17            |
| Java 9–25：带调试  |    ≤18 | JDK 21/25           |
| Java 9–25：无调试  |    ≤18 | JDK 21/25           |
| 动态字节码         |    ≤37 | JDK 11/17/21/25     |
| 值语义             |      9 | JDK 11/17/21/25     |
| 畸形 class         |     17 | JDK 11/17/21/25     |
| java.util 方法     |      9 | JDK 25              |
| java.util 整类回编 |     36 | JDK 25              |
| 安装包             |      — | Node.js 20/24       |
| 模糊测试           |  2,000 | Node.js 24 + JDK 25 |

在 JDK 25 上，`npm run test:bytecode` 还会从当前运行时提取类及其内部类，
将 36 份完整反编译源码原样交给 `javac --patch-module` 一起编译，
并在独立 JVM 中对比部分集合操作与原 JDK 的运行结果。

旧版用例同时验证反编译源码按原目标版本及当前 JDK 目标版本重编译后的行为。

JDK 8 验证 Java 6/7 目标；较新 JDK 必要时使用其支持的最低目标版本。

## 许可证

[MIT](./LICENSE)
