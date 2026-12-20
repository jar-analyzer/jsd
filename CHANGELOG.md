# CHANGELOG

## 1.4.0

release date: todo

thanks:

- @4ra1n

changelog:

- Search decompiled sources across loaded classes and jump to matching lines in the demo.
- Inspect class files, constant pool references and JVM instructions in the demo.
- Choose a persistent dark, light, ocean or plum theme in the demo.
- Read a detached, JVM-indexed copy of the constant pool with `cp.snapshot()`.
- Distinguish Package constants from Module constants when parsing class files.
- Filter source searches by package or path and optionally skip nested archives.
- Set a persistent match limit up to 100,000 and jump to any results page.
- Render only the visible part of large file trees and nearby rows.
- Identify archives containing only a manifest or Maven metadata in the demo.
- Jump between a source declaration and the bytecode of its exact overload.
- Return formatted source offsets for method declarations with methodLocations enabled.
- Resolve live local types before later variables that reuse the same slot.
- Recover shared code after loops with early returns in TreeMap updates.
- Preserve do-while condition updates on continue paths.
- Keep separate loop initializers in Calendar and Collections branches.
- Keep outer control flow after a try-with-resources block in Currency.
- Recover the exception back edge and nested synchronized blocks in TimerThread.
- Restore type variables for assignments from erased generic calls.
- Preserve shared return paths after nested conditionals and loops.
- Evaluate short-circuit assignments and loop updates on the correct paths.
- Keep labelled exits intact across nested loops in sorting code.
- Preserve fall-through cases with multiple switch labels.
- Keep assertion guards and their side effects when assertions are disabled.
- Resolve local declarations across branches, switch cases and reused slots.
- Use stack map types for reference values merged from different branches.
- Keep captured lambda variables separate from implementation locals.
- Reconstruct enclosing instances and generic arguments of nested classes.
- Preserve inherited clone calls and member visibility.
- Recover wildcard calls, generic arrays and generic exception types.
- Preserve resource setup and catch boundaries around nested resources.

更新内容:

- 在演示页中跨类搜索已加载的反编译源码，点击结果跳转到匹配行。
- 在演示页中查看类文件结构、常量池引用和 JVM 指令。
- 演示页支持深色、浅色、深海和紫夜主题，并记住选择。
- 通过 `cp.snapshot()` 读取保留 JVM 索引的独立常量池副本。
- 解析类文件时正确区分 Package 和 Module 常量。
- 全局搜索可按包名或路径筛选，也可排除嵌套归档。
- 全局搜索可将匹配上限调至 100,000，支持记住上限和按页码跳转。
- 大文件树仅渲染可视区域及其附近的行。
- 演示页会标明仅含清单或 Maven 元数据的归档。
- 源码声明与对应重载方法的字节码支持双向跳转。
- 启用 methodLocations 后返回方法声明在格式化源码中的偏移量。
- 同一槽位复用时优先采用当前仍在作用域内的变量类型。
- 恢复 TreeMap 更新方法中带提前返回的循环之后的共有逻辑。
- 保留 do-while 循环中 continue 路径上的条件更新。
- 保留 Calendar 和 Collections 各分支独立的循环初始化。
- 恢复 Currency 中资源自动关闭语句之后的外层控制流。
- 恢复 TimerThread 的异常回跳和嵌套同步块。
- 还原泛型调用经过类型擦除后的赋值目标类型。
- 在嵌套条件和循环之后保留共享返回路径。
- 在正确的分支上执行短路条件中的赋值和循环更新。
- 保留排序代码中跨越嵌套循环的带标签跳转。
- 保留多标签 switch 中继续执行后续分支的语义。
- 禁用断言时保留外层判断及其副作用。
- 修复条件分支、switch 分支和槽位复用时局部变量的声明位置。
- 分支汇合时使用栈映射帧中的引用类型。
- 区分 lambda 捕获的变量与实现方法的局部变量。
- 还原嵌套类的外部实例及泛型参数。
- 保留继承的 clone 调用和成员可见性。
- 还原通配符调用、泛型数组及泛型异常类型。
- 保留嵌套资源的初始化和异常处理边界。

## 1.3.1

release date: 2026.10.28

thanks:

- @4ra1n
- @ssrsec

changelog:

- Preserve loop exits when switch arms use break statements.
- Preserve catch field and array assignments when removing duplicated finally code.

更新内容:

- 保留 switch 分支使用 break 时的循环退出行为。
- 去除重复 finally 代码时保留 catch 中的字段和数组赋值。

## 1.3.0

release date: 2026.10.01

changelog:

- Restore legal source syntax for reference casts.
- Preserve reference checks in instanceof expressions.
- Restore casts for generic return values.
- Adapt merged integer values to boolean call arguments.
- Remove redundant casts from standard collection calls.
- Fix calls to generic collection superclass methods.
- Avoid crashes on damaged collection receiver signatures.
- Preserve erased generic results during overload resolution.
- Remove redundant synthetic local copies.
- Inline safe single-use synthetic values.
- Remove unused temporary variables for call results.
- Preserve anonymous-class method visibility.
- Preserve anonymous-class strictfp flags.
- Preserve interface-method strictfp flags.
- Preserve anonymous-class native methods.
- Restore generic inner-class constructor signatures.
- Fix generic inner-class construction.
- Fix inner-class constructor delegation.
- Restore enclosing-instance access in inner-class constructors.
- Qualify nested member-class type names.

更新内容:

- 恢复引用类型转换的合法源码写法。
- 保留 instanceof 表达式中的引用类型检查。
- 恢复泛型返回值所需的类型转换。
- 将合并后的整数值正确转换为布尔调用实参。
- 消除标准集合调用中的多余强制类型转换。
- 修复泛型集合父类的方法调用。
- 避免集合调用接收者的泛型签名损坏时反编译崩溃。
- 保留重载选择所需的泛型擦除返回值类型。
- 消除冗余的合成局部变量复制。
- 内联可安全合并的单次使用中间值。
- 去除无用的调用结果临时变量。
- 保留匿名类方法的访问权限。
- 保留匿名类方法的 strictfp 标志。
- 保留接口方法的 strictfp 标志。
- 保留匿名类的 native 方法。
- 恢复泛型内部类构造器签名。
- 修复泛型内部类构造表达式。
- 修复内部类构造器委托。
- 恢复内部类构造器中的外部实例访问。
- 补全嵌套成员类类型的限定名。

## 1.2.0

release date: 2026.09.12

changelog:

- Improve Java formatting and reduce redundant casts and locals.
- Preserve evaluation order, local values, scopes and short-circuit operands.
- Preserve external primitive field writes and dollar signs in class names.
- Restore legacy private-access bridges and class initialization semantics.
- Fix conditional exits from static initializers.
- Preserve builder string identity and null append overloads.
- Fix lambda captures, nested lambdas and primitive method references.
- Correct reference, array and generic type recovery.
- Preserve resource exception handlers.
- Restore enum, record and type-use annotations, including JDK 8 inputs.
- Preserve Java 25 constructor prologues and enum constant bodies.
- Preserve boolean narrowing and float NaN payloads.
- Report duplicate class replacements.
- Synchronize demo and bilingual size data with CI checks.
- Show enclosing classes in demo navigation without hiding standalone dollar names.
- Keep demo line numbers fixed at the left across source changes and scrolling.
- Report damaged legacy inner accessors without aborting decompilation.
- Expand regression coverage.

更新内容:

- 改善 Java 格式，减少冗余转换和局部变量。
- 保留求值顺序、局部变量值、作用域和短路操作数。
- 保留外部基本类型字段写入和类名中的 $ 符号。
- 恢复旧版私有访问桥接，保留类初始化语义。
- 修复静态初始化器中的条件退出。
- 保留字符串构建器的结果身份和 null 追加重载。
- 修复 lambda 捕获、嵌套 lambda 和基本类型方法引用。
- 修正引用、数组和泛型类型恢复。
- 保留资源管理中的异常处理分支。
- 恢复枚举、record 和类型使用注解，兼容 JDK 8 输入。
- 保留 Java 25 构造器前置语句和枚举常量类体。
- 保留 boolean 窄化和 float NaN 原始位模式。
- 报告同名类覆盖。
- 同步 demo 和双语体积数据，并接入 CI 校验。
- Demo 导航合并内部类条目，保留独立的 $ 类名。
- 修复 demo 行号列随源码长度和滚动偏移的问题。
- 修复旧版内部类访问器损坏时反编译崩溃的问题。
- 扩充回归测试覆盖。

## 1.1.0

release date: 2026.09.09

- Improve dynamic bytecode support.
- Improve lambda and method reference recovery.
- Preserve field access and overload semantics.
- Preserve expression evaluation order.
- Preserve array initialization semantics.
- Preserve anonymous class initialization and locking behavior.
- Improve generic and sealed type recovery.
- Avoid misidentifying compiler-generated code.
- Improve control-flow recovery.
- Preserve exception cleanup semantics.
- Preserve record constructor bodies.
- Strengthen class-file and bytecode validation.
- Enforce configurable resource limits.
- Refine the demo.
- Expand regression coverage.
- Organize test suites, fixture names and independent CI workflows.

## 1.0.3

release date: 2026.09.08

- first version
