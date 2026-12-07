# 对数比例尺零值 / 负值边界诊断（d3-scale `scaleLog`）

> 诊断对象：本仓库 `src/log.js`（`scaleLog` / `loggish`）、`src/continuous.js`（`transformer` / `bimap` / `normalize`）、`src/nice.js`
> 代码版本：分支 `task/490`，HEAD `69056cd`（d3-scale 4.0.3 快照）
> 复现环境：Node v24.14.1；pnpm 按 `pnpm-lock.yaml` 安装：d3-interpolate **3.0.2**、d3-array **3.2.5**、d3-format 3.1.3、d3-color 3.1.1
> 复现脚本：[`repro/log-zero-boundary-probe.mjs`](repro/log-zero-boundary-probe.mjs)；完整运行输出：[`repro/log-zero-boundary-output.txt`](repro/log-zero-boundary-output.txt)（脚本末尾 12/12 账本全部 CONFIRMED，退出码 0）
> 测试基线：`TZ=America/Los_Angeles npx vitest run` → **19 文件 436 测试全部通过**；`test/log-test.js` 46 项全部通过。

---

## 0. 一页结论：调用方可直接使用的边界表

`scaleLog` 只有在**定义域严格位于正域或严格位于负域（端点均非 0、同号、有限）**时才是一个完整可用的对数比例尺。它对零和负值**不抛异常、不做域校验**，失败以 `NaN` / `±Infinity` / 空 ticks / `unknown` 兜底等静默形式出现；其中一部分是对数的数学定义限制，另一部分是实现的健壮性缺口（详见 §7 的判别数据）。

| 调用方面对的情形 | `scaleLog` 的实际行为（本仓库锁定依赖下实测） | 调用方边界 / 建议 |
|---|---|---|
| domain 全正且端点 >0，如 `[1,10]`；输入为有限正数 | 变换、反变换、ticks、format、nice 全部正常；域外按对数仿射关系外推（如 `scale(0.5)=-0.3010`、`scale(15)=1.1761`） | ✅ 可直接使用 |
| 正域 domain 上输入 `0` / `-0` | 变换层 `Math.log(0) = -Infinity`；经 d3-interpolate 3.0.2 的数值插值后**端到端返回 `NaN`**（`s(0) === NaN`） | 0 不是对数输入；先归类/过滤，或用 `.clamp(true)` 折叠到 domain 起点（会掩盖区分度） |
| 正域 domain 上输入负数 `-1,-5,…` | `Math.log(负数) = NaN`，端到端 `NaN`；**不触发** `.unknown()` | 必须在数据层拦截；`.unknown(...)` 救不了变换内产生的 NaN |
| domain 全负且端点 <0，如 `[-100,-1]`、`[-1,-10]` | 自动进入**反射对数模式**：映射 `L(x) = -ln(-x)`（等价对 `|x|` 取 log 后反向）；有限负输入映射正确，ticks/`tickFormat`/nice 完整 | ✅ 受支持的扩展（有测试锁定，`test/log-test.js:43-51,68-69,263-270`）；但 `0` 与正输入仍越界 |
| 负域 domain 上输入 `0` | 反射变换层 `L(0) = +Infinity`；端到端 `NaN`（加权插值放大） | 同零值处理 |
| domain 含 0 端点：`[0,10]`、`[10,0]`、`[-10,0]`、`[0,0]` 等 | **比例尺退化**：正向大面积/全部 `NaN` 或把有限负值塌缩到端点；反变换出现 `0 / ±Infinity / NaN` 的不稳定组合；`ticks() === []` | ❌ 不要把 0 放进 log domain；把端点改成严格的幂值（如 `[0.1,10]`），或改用 `scaleSymlog` |
| domain 跨零：`[-10,10]`、`[10,-10]`、`[-1,1]` | 两个端点的变换中必有一个为 `NaN`，毒化整个仿射映射，**所有探测输入（含端点）正向均为 `NaN`**；`ticks() === []`；`.nice()` 会把 **`NaN` 写回 domain** | ❌ 单一对数尺度在数学上就不能跨零；改用仓库自带的 `scaleSymlog`（或 `scaleDivergingSymlog`），或拆成正/负两个对数轴 |
| 输入 `null` / `undefined` / `NaN` / `"abc"` | 进入 `unknown` 通道：默认返回 `undefined`；`.unknown(v)` 可自定义兜底 | ✅ 这是 `unknown` 的唯一职责范围；渲染层需处理兜底值 |
| 输入 `""`、`true`、`false`、`"5"` | 先 `+x` 强转：`""→0`、`true→1`、`false→0`、`"5"→5`；因此 `""`/`false` 走零值路径得到 `NaN`，`true`/`"5"` 正常 | 注意隐式强转陷阱；数据清洗应在进尺度前完成 |
| `scaleDivergingLog`（复用 `loggish` 的兄弟尺度）喂负值且设置了三色 range | 不返回 NaN，而是 **抛 `TypeError: I[i] is not a function`**（d3-interpolate `piecewise` 用 NaN 下标取插值器） | 使用 `scaleDivergingLog` 时 domain 三锚点必须全正（默认 `[0.1,1,10]`），并拦截 ≤0 输入 |

**给调用方的三条硬边界**（代码见 §8，均已在探针 S16 中运行验证）：

1. **domain 闸门**：`scaleLog` 的 domain 必须 ≥2 个有限数、无 0、所有端点同号（降序允许）。任何含 0 或异号端点的 domain 都应在构造前拒绝并改道 `scaleSymlog`。
2. **数据闸门 + 输出闸门**：进尺度前把 nullish/非数值/越符号数据显式分类到 unknown/占位；尺度输出用于坐标、颜色、尺寸前用 `Number.isFinite` 校验——本环境下零/负路径的端到端产物是 `NaN`（依赖插值算术时也可能是 `±Infinity`），二者都无法被 SVG/Canvas/CSS 正常消费。
3. **图表契约闸门**：渲染轴前检查 `scale.ticks().length === 0`（所有触零/跨零域必然为 0，且被 `test/log-test.js:449-457` 锁定）；对 extent 调 `.nice()` 后必须复查 domain 不含 `NaN`。

---

## 1. 复现方式（可区分数学限制与实现行为的数据）

```bash
cd /srv/fb2/feng0732/0490-d3-scale-2-dfa3f685
corepack pnpm install --frozen-lockfile   # 依赖已安装时可跳过
node repro/log-zero-boundary-probe.mjs     # 期望退出码 0，末尾 12/12 confirmed
# 完整人类可读数据（394 行，随脚本版本可小幅变化）：
#   repro/log-zero-boundary-output.txt
# 只跑仓库自带对数测试：
TZ=America/Los_Angeles npx vitest run test/log-test.js
```

探针直接 import 源码 `src/index.js`（与 vitest 把 `"d3-scale"` alias 到 `src/index.js` 是同一份代码），分 17 个小节输出：环境版本（S1）、正域正反变换（S2–S5）、负域反射（S6–S7）、**12 个触零/跨零 domain 矩阵**（S8）、轴快照（S9）、空 ticks 下的 formatter（S10）、unknown 策略（S11）、原始 `Math` 参照（S12）、分层追踪（S13）、`scaleSymlog`（S14）、`scaleDivergingLog`（S15）、调用方防护模式（S16）、判别账本（S17）。

最小独立复现片段（在仓库根目录）：

```js
import {scaleLog} from "./src/index.js";

const pos = scaleLog().domain([1, 10]);
console.log(pos(0), pos(-1));          // NaN NaN（本锁定依赖；变换层分别为 -Infinity / NaN）
console.log(pos.invert(-Infinity));    // NaN（加权数值插值对无穷 t 不安全，见 §3.2）

const cross = scaleLog().domain([-10, 10]);
console.log(cross(-10), cross(0), cross(10)); // NaN NaN NaN
console.log(cross.ticks());                    // []
console.log(scaleLog().domain([-10, 10]).nice().domain()); // [-10, NaN]

const neg = scaleLog().domain([-100, -1]);
console.log(neg(-50));                 // 0.1505149978319907（= ln2 / ln100，反射对数正确）
console.log(neg.ticks().length);       // 19
```

---

## 2. 实现路径总览：一个 `loggish`，两种符号模式，三层算术

### 2.1 变换函数与模式选择（`src/log.js`）

`scaleLog()` 经 `loggish(transformer())` 构造，尺度的**映射变换固定使用自然对数**；`base` 只影响 ticks / tickFormat / nice 的幂运算，不影响映射形状（因为两端同一变换在 `normalize` 中会约掉底数常数）。

```js
// src/log.js:7-21
function transformLog(x)  { return Math.log(x); }        // 正域模式的尺度变换
function transformExp(x)  { return Math.exp(x); }        // 反变换
function transformLogn(x) { return -Math.log(-x); }      // 负域（反射）模式的尺度变换
function transformExpn(x) { return -Math.exp(-x); }      // 对应反变换

// src/log.js:40-42  反射：f_ref(x) = -f(-x)
function reflect(f) { return (x, k) => -f(-x, k); }

// src/log.js:51-60  模式由“第一个 domain 端点的符号”唯一决定
function rescale() {
  logs = logp(base), pows = powp(base);
  if (domain()[0] < 0) {                 // 注意是严格 < 0；-0 < 0 为 false
    logs = reflect(logs), pows = reflect(pows);
    transform(transformLogn, transformExpn);
  } else {
    transform(transformLog, transformExp);
  }
  return scale;
}
```

关键点：

- **模式判定只看 `domain()[0]`**（`src/log.js:53`），不看整个 extent 是否跨零。于是降序跨零域 `[10,-10]`（首端为正）走正域模式，升序跨零域 `[-10,10]`（首端为负）走反射模式——两种模式在跨零时都会死，但死因不同（§5）。
- 显式传入负零 `[-0,-10]` 时，`-0 < 0 === false`，会落入正域模式（探针 S8 最后一行实测）。
- `logs/pows`（ticks/nice 用）是 base 感知的；尺度映射用的 `transform` 是自然对数版。负域模式下二者都被 `reflect` 包裹，但 `rescale` 同时把尺度变换换成硬编码自然对数的 `transformLogn/transformExpn`（`src/log.js:55`），与 base 无关——这是设计而非错误。

### 2.2 尺度调用管线（`src/continuous.js`）

```js
// src/continuous.js:85-87
function scale(x) {
  return x == null || isNaN(x = +x) ? unknown
    : (output || (output = piecewise(domain.map(transform), range, interpolate)))(transform(clamp(x)));
}
// src/continuous.js:89-91  invert 没有 unknown 守卫
scale.invert = function(y) {
  return clamp(untransform((input || (input = piecewise(range, domain.map(transform), interpolateNumber)))(y)));
};

// src/continuous.js:12-16  仿射归一化；b 退化为 NaN 时返回 constant(NaN)
function normalize(a, b) {
  return (b -= (a = +a))
      ? function(x) { return (x - a) / b; }
      : constant(isNaN(b) ? NaN : 0.5);
}
// src/continuous.js:26-31  两域值走 bimap：先在“变换后的 domain”上归一化，再经 range 插值
function bimap(domain, range, interpolate) { ... }
```

因此一次 `scale(x)` 的完整路径是：

```
输入 x
  → 输入守卫：x==null 或 +x 为 NaN ? unknown        （continuous.js:86）
  → clamp(x)（默认 identity；clamp(true) 时夹到原始 domain 端点）
  → transform(x)：Math.log / -Math.log(-x)         （log.js）
  → normalize：把“变换后的 domain 两端”仿射映射到 [0,1]（log 空间）
  → range 插值器（默认 d3-interpolate 的 interpolateValue；数值 range 时是 number 插值）
  → 输出（默认数值 range [0,1]）
```

`invert(y)` 是对称路径，但中间插值器固定为 `interpolateNumber`，且**不经过输入守卫**。

### 2.3 依赖层的放大效应（本锁定环境的关键事实）

本仓库 lockfile 解析到的 d3-interpolate 3.0.2，其数值插值器为**加权形式**（`node_modules/.pnpm/d3-interpolate@3.0.2/.../dist/d3-interpolate.mjs:159-162`）：

```js
function number(a, b) {
  return a = +a, b = +b, function(t) { return a * (1 - t) + b * t; };
}
```

它对无穷参数不安全：`interpolateNumber(0,1)(-Infinity) === NaN`（实测；对比经典形式 `0 + (1-0)*(-Infinity) === -Infinity`）。这意味着：**即使 d3-scale 的变换层忠实地产生了 `-Infinity`（如合法正域上的 `x=0`），端到端数值输出在这套依赖下也会落成 `NaN`**。探针 S13 对同一管线逐层追踪：

```
forward x=0     {transform:-Infinity, normalized:-Infinity, rangeOutput:NaN}
forward x=-1    {transform:NaN,       normalized:NaN,       rangeOutput:NaN}
inverse y=-Inf  {pixelY:-Infinity, logSpace:NaN, untransform:NaN}
inverse y=+Inf  {pixelY:+Infinity, logSpace:NaN, untransform:NaN}
```

这不是 d3-scale 对数变换的数学错误，而是“无穷坐标进入插值算术”后的依赖相关表现；报告中所有端到端数值均以本锁定环境为准，变换层结论则与依赖无关。

---

## 3. 正域路径（domain 严格为正，受支持区间）

以默认 `scaleLog().domain([1,10])`（range `[0,1]`、base 10、不 clamp）为例，探针 S2 实测：

### 3.1 正变换 `scale(x)`

| 输入 `x` | `Math.log(x)`（变换层） | 端到端 `scale(x)`（实测） | 判定 |
|---|---|---|---|
| `1` | 0 | `0` | 有限，domain 起点 |
| `2` | ln2 | `0.30102999566398114` | 有限（= log₁₀2） |
| `5` | ln5 | `0.6989700043360187` | 有限（= log₁₀5） |
| `10` | ln10 | `1` | 有限，domain 终点 |
| `0.5` | -ln2 | `-0.30102999566398114` | 有限，域外外推（测试 `log-test.js:109` 锁定） |
| **`0`** / `-0` | **`-Infinity`** | **`NaN`** | 数学极限 `log 0 → -∞`；本依赖下经加权插值变 NaN（§2.3） |
| **`-1`** / `-5` / `-10` | `NaN` | **`NaN`** | 数学上 `log` 对负数无实数定义；NaN 沿管线传播 |
| `+Infinity` | `+Infinity` | `NaN` | 无穷 t 被加权插值湮灭 |
| `-Infinity` | `Math.log(-∞)=NaN` | `NaN` | 对数定义域外 |
| `NaN` | — | `undefined`（默认 unknown） | 输入守卫拦截 |
| `null` / `undefined` | — | `undefined` | 输入守卫拦截（`x == null`） |
| `"5"` | — | `0.6989700043360187` | 字符串先 `+x` 强转，正常 |
| `"abc"` | — | `undefined` | `+("abc")=NaN` → unknown |
| `""` | `+""=0` → `-∞` | `NaN` | **隐式强转陷阱**：空串不是 nullish，按 0 走零值路径 |
| `true` / `false` | `+true=1` / `+false=0` | `0` / `NaN` | 布尔强转陷阱 |

要点：**`unknown` 策略在 `continuous.js:86` 的守卫里，先于 `transform` 执行，只认 `x == null` 和 `isNaN(+x)`**。因此把 `.unknown("N/A")` 或 `.unknown(0)` 设成任何值，都不能把 `scale(0)` / `scale(-1)` 从 NaN 救成兜底值——探针 S4/S11 实测：

```
unknown="N/A": scale(null)="N/A"  scale(NaN)="N/A"  scale("bad")="N/A"
               scale("")=NaN     scale(0)=NaN       scale(-1)=NaN  scale(-5)=NaN
unknown=0:     scale(null)=0     scale(NaN)=0       scale("bad")=0
               scale(0)=NaN      scale(-1)=NaN      scale(-5)=NaN
```

### 3.2 反变换 `invert(y)`

`invert` 把 range 坐标 `y` 映射回数据：先在 `[0,1]` 上归一化，再用 `interpolateNumber(log 1, log 10)` 把 t 映回 log 空间，最后 `Math.exp`。

| `y` | `invert(y)` 实测 | 说明 |
|---|---|---|
| `0` | `1` | range 起点 → domain 起点 |
| `0.5` | `3.16227766016838` | 几何中点 √10 |
| `0.6989700043360189` | `5.000000000000002` | 往返浮点误差（测试用 delta 断言） |
| `1` | `10.000000000000002` | range 终点 |
| `-1` | `0.09999999999999998` | 域外像素外推 → 0.1 |
| `2` | `100.00000000000004` | 外推 → 100 |
| `-0.3010299956639812` | `0.49999999999999994` | 与 `scale(0.5)` 互逆 |
| `-Infinity` / `+Infinity` | `NaN` / `NaN` | 加权插值在无穷 t 下产生 NaN（S13）；若插值为经典形式，`invert(-∞)` 会是 `0`（`Math.exp(-∞)`），`invert(+∞)` 会是 `Infinity` |
| `NaN` / `undefined` / `"#999"` | `NaN` | 无法参与算术/颜色 range 反推（`log-test.js:159` 锁定 `"#999"`→NaN） |
| `null` | `1` | **invert 无 unknown 守卫**：`null` 在减法中强转为 0，等价 `invert(0)` |
| `"0.5"` | `3.16227766016838` | 算术强转，正常（`log-test.js:155`） |

往返性质：对有限正输入 `x∈(0,∞)`，`invert(scale(x))` 在浮点误差内回到 `x`（探针 S2：`x=1→1`、`x=5→5`；`x=10` 回到 `10.000000000000002`）。零边界的往返在本依赖下两端都是 NaN（`scale(0)=NaN → invert(NaN)=NaN`）；在变换/反变换原语层，`Math.exp(Math.log(0))` 这一对关系对应 `exp(-∞)=0`，数学上自洽——断点发生在插值算术层而非对数定义层。

### 3.3 `clamp(true)` 对零/负的实际效果

```js
const x = scaleLog().domain([1, 10]).clamp(true);
x(0) === 0;  x(-1) === 0;  x(-5) === 0;   // 全部夹到 domain[0]=1 → range 起点 0
x(15) === 1;                               // 夹到 domain[1]=10
x.invert(-1) === 1;  x.invert(1.5) === 10; // invert 末端再夹回 domain（log-test.js:113-133 锁定）
```

`clamp` 的实现是 `clamper(domain[0], domain[n-1])`（`src/continuous.js:18-22,79`），即把输入夹到**原始 domain 端点**。所以对严格正域，它确实能让 0/负值得到有限结果，但语义是“**所有 ≤ d0 的值一律画在最低端**”，不保留任何区分度；它**不能修复 domain 自身含 0 的退化**（`[0,10]` 下 `clamp` 只把 x 夹到 `[0,10]`，`transform(0)=-∞` 导致的全 NaN 依旧，见 §5）。

### 3.4 颜色 range 下的图表后果（实测）

`scaleLog().domain([1,10]).range(["#ffffff","#000000"])`：

```
scale(1)="rgb(255, 255, 255)"  scale(5)="rgb(77, 77, 77)"  scale(10)="rgb(0, 0, 0)"
scale(0)="rgb(255, 255, 255)"   // 非有限通道经 d3-color 序列化被夹到端点色（白）
scale(-1)="rgb(0, 0, 0)"        // NaN 通道被 d3-color 序列化为 rgb(0,0,0)（黑）
clamp(true) 后 scale(0)/scale(-1) 均为 "rgb(255, 255, 255)"
```

d3-color 3.1.1 的 `rgb(...).toString()` 对非有限通道做端点夹取（探针 S5 直接验证：`rgb(NaN,NaN,NaN)→"rgb(0, 0, 0)"`、`rgb(Infinity,Infinity,Infinity)→"rgb(255, 255, 255)"`、`rgb(Infinity,-Infinity,-Infinity)→"rgb(255, 0, 0)"`）。也就是说颜色编码下，零/负数据可能被**静默染成某个端点色或黑色**，看似正常实则错误；数值坐标 range 下则得到 `NaN`，进入 SVG 属性后是非法数值（如 `x="NaN"`、`transform="translate(NaN,0)"`），浏览器按 SVG 语法丢弃该属性或忽略整条 transform，表现为元素消失/回到初始位置。

---

## 4. 负域路径（domain 严格为负，反射对数——受支持）

当 `domain()[0] < 0`（`src/log.js:53`），`logs/pows` 与尺度变换全部切换为反射版本。对 `x<0` 定义：

```
L(x) = transformLogn(x) = -ln(-x) = ln(1/|x|)
```

以 `domain([-100,-1])`、range `[0,1]` 为例，归一化在 `[L(-100), L(-1)] = [-ln100, 0]` 上进行：

```
t(x) = (L(x) - L(-100)) / (L(-1) - L(-100))
     = ln(100/|x|) / ln100 = log₁₀(100/|x|) / 2
```

探针 S6 实测与公式完全吻合：

| 输入 `x` | 实测 `scale(x)` | 公式校验 |
|---|---|---|
| `-100` | `0` | 端点 |
| `-50` | `0.1505149978319907` | ln2/ln100 = 0.150515 ✅（测试 `log-test.js:50`） |
| `-10` | `0.5` | ln10/ln100 = 0.5 |
| `-5` | `0.6505149978319906` | ln20/ln100 |
| `-1` | `1` | 端点 |
| `-0.1` | `1.4999999999999998` | 域外（比 -1 更接近 0）外推 |
| `0` / `-0` | `NaN`（端到端） | 变换层 `L(0)=+Infinity`（`-Math.log(-0)`），经加权插值变 NaN |
| `1` / `50` / `100`（正输入） | `NaN` | 反射 log 对正数取 `Math.log(-x)=NaN` |
| `+Infinity` / `-Infinity` | `NaN` | 无穷参数经变换/插值后非有限 |
| `NaN` / `null` | `undefined` | unknown 守卫 |

反变换 `untransform(L) = transformExpn(L) = -exp(-L)`，实测：

```
invert(0)          = -100.00000000000004   // y=0 → L=-ln100 → -100
invert(0.5)        = -10.000000000000002
invert(1)          = -1
invert(-1)         = -10000.00000000001     // 像素域外外推：L=-2ln100 → -10000
invert(2)          = -0.009999999999999995  // 外推到接近 0 的负数
invert(null)       = -100.00000000000004    // 强转 0，同 invert(0)
invert(±Infinity)  = NaN                    // 加权插值层先把无穷 y 变成 NaN log 空间
```

**ticks / tickFormat / nice 在负域完全正常**（探针 S7，且有大量测试锁定）：

- `domain([-100,-1]).ticks()` → 19 个值 `[-100,-90,…,-10,-9,-8,…,-1]`；`tickFormat(Infinity)` 输出带 Unicode 负号 `−`（U+2212，d3-format 默认）的标签 `["−100","−90",…,"−1"]`（与 `log-test.js:45-49` 一致）。
- 降序 domain `[-1,-10].ticks()` → `[-1,-2,…,-10]`（按 domain 方向返回，内部计算后 `reverse()`，`src/log.js:106`）。
- 小量级 `[-0.1,-0.01].ticks()` → `[-0.1,-0.09,…,-0.01]`。
- `nice()` 把负域端点向外扩展到 10 的幂：`[-123.1,-1.5] → [-1000,-1]`；`[-0.7,-0.011] → [-1,-0.01]`；三锚点 polylog `[-123.1,-1.5,-0.5] → [-1000,-1.5,-0.1]`（中间锚点不动，与 `log-test.js:195-196` 一致）。

> 数学层的一个有趣细节（本环境被插值层掩盖）：反射变换在 `x→0⁻` 时 `L→+∞`，对应反变换 `transformExpn(+∞) = -exp(-∞) = -0`（负零）。即若插值算术是无穷安全的，`invert(+∞)` 会回到 `-0`，与 `scale(0)` 的 `+∞` 构成扩展实数上的边界往返；在 d3-interpolate 3.0.2 加权形式下该路径端到端为 NaN（S6 实测 `invert(Infinity)=NaN`）。调用方不应依赖这一形态。

---

## 5. 触零域与跨零域矩阵（核心故障区，探针 S8 全量实测）

对 12 个 domain 各建一个全新尺度，探测正向输入 `[-10,-1,0,1,10]`、反变换 `y∈[-1,0,0.5,1]`、`ticks()`、`tickFormat(10)`，并另建实例跑 `.nice()`。下表为归档数据的蒸馏（`null/NaN` 输入在所有 case 下都走 unknown 返回 `undefined`，不再逐列列出）。

| domain | 进入模式 | 正向 `scale(x)`（-10 / -1 / 0 / 1 / 10） | 反变换 `invert(y)`（y=-1 / 0 / .5 / 1） | `ticks()` | `nice()` 后 domain |
|---|---|---|---|---|---|
| `[1,10]`（对照） | 正 | `NaN / NaN / NaN / 0 / 1`* | `0.10 / 1 / 3.16 / 10.00` | 10 个正常 tick | `[1,10]` |
| `[0,10]` | 正 | **全 NaN**（含端点 10 与内部 1,5） | `0 / 0 / 0 / NaN` | `[]` | `[0,10]`（不变） |
| `[10,0]` | 正（首端 10） | **全 NaN** | `+Infinity / NaN / 0 / 0` | `[]` | `[10,0]` |
| `[0,1]` | 正 | **全 NaN** | `0 / 0 / 0 / NaN` | `[]` | `[0,1]` |
| `[1,0]` | 正 | **全 NaN** | `+Infinity / NaN / 0 / 0` | `[]` | `[1,0]` |
| `[0,-10]` | 正（`0<0` 假） | **全 NaN** | 全 `NaN` | `[]` | **`[0, NaN]`** ⚠ |
| `[-10,0]` | 反射 | `0 / 0 / NaN / NaN / NaN`（有限负值全塌缩到 0） | `-Infinity / NaN / -0 / -0` | `[]` | `[-10, -0]` |
| `[-10,10]` | 反射 | **全 NaN**（含两端点） | 全 `NaN` | `[]` | **`[-10, NaN]`** ⚠ |
| `[10,-10]` | 正（首端 10） | **全 NaN** | 全 `NaN` | `[]` | **`[10, NaN]`** ⚠ |
| `[-1,1]` | 反射 | **全 NaN** | 全 `NaN` | `[]` | **`[-1, NaN]`** ⚠ |
| `[0,0]` | 正 | **全 NaN** | `NaN / NaN / 0 / NaN` | `[]` | `[0,0]`（测试锁定） |
| `[-0,-10]` | 正（`-0<0` 假） | 同 `[0,-10]`，全 NaN | 全 NaN | `[]` | **`[0, NaN]`** |

\* 对照行正向列只列出探测点；`scale(1)=0`、`scale(10)=1`，而 `0/-1/-10` 为 NaN（见表 §3.1）。

### 5.1 三种失效机制（都可由代码与数据复现）

**机制 A：跨零 → 变换端点含 NaN，`normalize` 退化为 `constant(NaN)`（`src/continuous.js:15`）。**
以 `[-10,10]`（反射模式）为例，`domain.map(transform)` = `[transformLogn(-10), transformLogn(10)]` = `[-ln10, -Math.log(-10)=NaN]`。`normalize(-2.3026, NaN)` 中 `b -= a` 得 `NaN`，三元判断为假，返回 `constant(NaN)`，于是 `bimap` 对任意输入都输出 NaN——**连 domain 端点 `-10` 本身都映射不到 0**（实测 `cross(-10)=NaN`）。`[10,-10]` 走正域模式时同理：`[ln10, Math.log(-10)=NaN]`。

**机制 B：零端点 → 变换端点为 ±Infinity，仿射归一化出现 `∞-∞` / `∞/∞` 型未定式，毒死全部内部映射。**
以 `[0,10]` 正向为例，变换后端点 `[Math.log(0)=-∞, ln10]`：`normalize(-∞, ln10)` 算出分母 `b = ln10 - (-∞) = +∞`，归一化函数为 `(L - (-∞))/∞ = (L+∞)/∞`。对任意有限 `L`，`L+∞=∞`，而 `∞/∞=NaN`——所以 `scale(1)`、`scale(5)`、`scale(10)` 全部 NaN（S8 实测）。这解释了一个反直觉现象：**domain 里只要放一个 0，连本来合法的正数输入也全部不可映射**。`[-10,0]` 反射模式方向相反（端点 `[-ln10, +∞]`），分母为 ∞，有限负输入的归一化结果全部是 `0/∞=0`（塌缩到 range 起点），只有 `x=0` 对应的 `L=+∞` 触发 `∞/∞=NaN`。

反变换侧的怪异组合（如 `[0,10]` 的 `invert(0.5)=0`、`[10,0]` 的 `invert(-1)=+Infinity`、`[-10,0]` 的 `invert(0.5)=-0`）来自同一根源：反变换的 range 插值器是在**含无穷值的变换端点**上构建的，叠加 d3-interpolate 加权式对无穷 t 的非安全算术，产生 `0 * ±∞ = NaN`、`±∞ + 有限 = ±∞` 等组合。这些值没有业务含义，调用方不应据此做任何判断。

**机制 C：ticks 链路对非有限 log 边界必然返回空数组。**
`scale.ticks()`（`src/log.js:70-107`）先算 `i=logs(u)`、`j=logs(v)`；整数 base 且 `j-i < n` 的 mantissa 生成分支（`src/log.js:85-101`）在 `i/j` 为 NaN/±Infinity 时条件为假（`NaN < n` 为 false；`∞ < n` 为 false），落入 `ticks(i, j, Math.min(j-i,n)).map(pows)` 兜底（`src/log.js:103-105`）。d3-array 3.2.5 的 `ticks` 在 `count<=0` 或 `!(i2>=i1)` 时直接返回 `[]`（`d3-array/dist/d3-array.js:620-625`）。仓库测试把这一行为**显式锁定**为契约：

```js
// test/log-test.js:449-457
it("log.ticks() returns the empty array when the domain is degenerate", () => {
  const x = scaleLog();
  assert.deepStrictEqual(x.domain([0, 1]).ticks(), []);
  assert.deepStrictEqual(x.domain([1, 0]).ticks(), []);
  assert.deepStrictEqual(x.domain([0, -1]).ticks(), []);
  assert.deepStrictEqual(x.domain([-1, 0]).ticks(), []);
  assert.deepStrictEqual(x.domain([-1, 1]).ticks(), []);
  assert.deepStrictEqual(x.domain([0, 0]).ticks(), []);
});
```

### 5.2 `nice()` 与边界的耦合：会把 NaN 写回 domain

`scale.nice()` 调用通用 `nice(domain, {floor, ceil})`（`src/log.js:125-130` + `src/nice.js:1-18`）：先按数值排序交换首尾，再用 `pows(Math.floor(logs(x)))` / `pows(Math.ceil(logs(x)))` 调整两端。问题在于 `logs` 是按 **`domain()[0]` 的符号选定的单一模式**：

- 跨零域 `[-10,10]`（反射模式）对正端点 `+10` 调 `ceil` 时，`logs(10) = -Math.log10(-10) = NaN` → `Math.ceil(NaN)=NaN` → `pows(NaN)=NaN` → nice 结果 `[-10, NaN]`（S8 实测）。
- `[10,-10]`（正域模式）对负端点 `-10` 做 floor 同理 → `[10, NaN]`；`[0,-10]`、`[-0,-10]` → `[0, NaN]`。
- `[-10,0]` 的 `ceil(0)`：反射 `logs(0)=+∞`，`pows(+∞)` 经 `pow10` 的非有限分支（`src/log.js:23-25`：`isFinite(x) ? … : x < 0 ? 0 : x`）得到 `0`，再经 reflect 取负 → **`-0`**，所以 nice 后 domain 是 `[-10, -0]`。
- `[0,0]` 两端 floor/ceil 都经 `pow10(-∞)→0` 回到 `[0,0]`（`log-test.js:185-190` 锁定）；`[0,10]` 的 floor(0)=0、ceil(10)=10，domain 不变。

**工程后果**：常见写法 `scaleLog().domain(d3.extent(data)).nice()` 在数据跨零时，第一步就得到全 NaN 尺度，nice 后 domain 还混入 `NaN`；此后任何读取 `scale.domain()` 的代码、`d3.extent` 式二次处理、轴域计算都会被 NaN 污染，且没有任何异常。

---

## 6. ticks / nice / tickFormat / unknown 如何共同影响图表

### 6.1 轴实际收到的数据（探针 S9，等价于 d3-axis 的取数路径）

d3-axis@3.0.0 的 `axis(context)` 中（`d3-axis/src/axis.js`）：

```js
var values = tickValues == null ? (scale.ticks ? scale.ticks.apply(scale, tickArguments) : scale.domain()) : tickValues,
    format = tickFormat == null ? (scale.tickFormat ? scale.tickFormat.apply(scale, tickArguments) : identity) : tickFormat,
...
path = selection.selectAll(".domain").data([null]);
tick = selection.selectAll(".tick").data(values, scale).order();
```

即轴的刻度数据就是 `scale.ticks(n)`，标签就是 `scale.tickFormat(n)` 的逐 tick 调用；`.domain` 轴线无条件创建。探针 S9 快照：

| domain | tickCount | 标签（节选） | 图表可见结果 |
|---|---|---|---|
| `[1,10]` | 10 | `1..10` | 完整对数轴 |
| `[0.1,100]` | 28 | SI 过滤后 `100m,200m,300m,1,2,3,10,20,30,100` 等 | 完整（带抽稀） |
| `[-100,-1]` | 19 | `−100, −50, −40,…,−1`（默认 count=10 抽稀） | 完整负对数轴 |
| `[-10,-1]` | 10 | `−10…−1` | 完整 |
| `[0,10]` / `[10,0]` / `[-10,0]` / `[-10,10]` / `[-1,1]` / `[0,0]` | **0** | `[]` | **只有 domain 轴线，没有任何刻度线与标签** |

因此触零/跨零域在图表上的典型表现不是“报错”，而是**一条没有刻度、没有标签的空轴**——读者无法判断比例尺类型，数据点同时因 `NaN` 坐标/颜色而缺失或错位，故障在视觉上高度静默。

### 6.2 `tickFormat` 在空 ticks 下的行为（S10 实测）

```js
const s = scaleLog().domain([-1, 1]);           // s.ticks() === []
const f = s.tickFormat(10);
f(0) === "";  f(-0) === "";  f(-1) === "−1";  f(1) === "";  f(5) === "";  f(NaN) === "";
const fi = s.tickFormat(Infinity);              // count===Infinity 时直接返回原始 formatter
fi(0)="0"; fi(-1)="−1"; fi(1)="1"; fi(-5)="−5";
```

机制：`tickFormat` 内 `const k = Math.max(1, base * count / scale.ticks().length)`（`src/log.js:117`）在 ticks 为空时得到 `Infinity`；返回的过滤器用 `i = d / pows(Math.round(logs(d)))` 求 mantissa，再以 `i <= k` 决定是否出标签。对 `d=0`，分母经反射幂运算为 `-0`，`0 / -0 = NaN`，比较失败返回 `""`；对 `d=-1`  mantissa 恰为 1，仍会格式化出 `"−1"`。真实轴渲染时 ticks 为空，formatter 根本不会被调用，所以这些直接调用的怪癖只影响“自行调用 formatter”的代码；而 `tickFormat(Infinity)` 绕过过滤、对任意数值（含 0/负）都产出普通数字标签，若调用方拿它配合自定义 tickValues，可能在失效域上显示出看似正常的标签。

### 6.3 四个机制的联合失效链（典型图表流水线）

```
数据含 0 或正负混合
  → d3.extent(data) 得到 [min≤0, max≥0]（或端点恰好 0）
  → scaleLog().domain(extent).nice()
       ├─ 构造时模式只看 domain[0] 符号；跨零端点变换出 NaN/±Inf
       └─ nice 可能把 NaN 写回 domain（§5.2）
  → scale.ticks() === []（测试锁定）
  → d3-axis 画出无刻度空轴（§6.1）
  → scale(d) 对绝大多数/全部数据返回 NaN（本依赖）或 ±Infinity
  → 位置属性非法 → 元素不渲染/停在初始位置；
    颜色 range 可能把 NaN 通道序列化为黑/端点色（§3.4）；
    scaleDivergingLog + 三色 range 甚至抛 TypeError（§7-B5）
  → .unknown(占位) 只对 null/undefined/非数值输入生效，对上述所有路径无效
```

这就是“ticks/nice 与未知值策略如何共同影响图表”的完整答案：**三者都没有覆盖对数定义域违规**——ticks 用空数组沉默、nice 可能污染 domain、unknown 守在更外层的输入强转守卫上；真正的防线只能在调用方的数据/domain 校验与输出有限性检查。

---

## 7. 数学定义限制 vs 实现错误（判别数据）

判别原则：**换任何正确实现都必然成立的是数学限制；同一数学输入下，本库本版本本依赖出现的、可由代码路径解释且与库自身测试/文档意图不一致的静默或崩溃行为，属于实现健壮性问题（部分被依赖算术放大）。** 探针 S17 账本 12/12 给出逐条证据，下表是可直接复现的判别数据集。

### 7.1 A 类：数学定义限制（不是 bug，任何实现都一样）

| # | 事实 | 复现数据（探针小节） |
|---|---|---|
| A1 | 实数对数 `ln/log10` 只定义在 `(0,+∞)`；`log(0)` 的极限是 `-∞`；`log(负数)=NaN` | S12：`Math.log(0)=-Infinity`、`Math.log(-0)=-Infinity`、`Math.log(-1)=NaN`、`Math.log10(-1)=NaN` |
| A2 | 单个单调对数变换无法覆盖跨零域：0 在对数坐标中位于 `-∞`，不存在“0 与有限正数等距映射”的有限仿射构造；domain 端点取 0 本身就是退化设定 | S13 分层追踪 + S8 矩阵 `[0,10]` 行 |
| A3 | 对**严格负域**做反射对数 `L(x)=-ln(-x)` 是数学上成立的扩展（等价于对 `|x|` 取 log 并反转方向），d3 的实现与公式一致 | S6/S7：`[-10,-1](-5)=0.3010299956639813` ≈ `log10(2)=0.3010299956639812`；端点精确映射 0/1 |
| A4 | 跨零数据的标准数学工具是对称对数 `sign(x)·log1p(|x|/c)`（在 0 处有限为 0）；仓库自带 `scaleSymlog` 正是此构造 | S14：`scaleSymlog().domain([-10,10])` 映射 `[-10,-1,0,1,10] → [0, 0.35547, 0.5, 0.64453, 1]`，`invert(0)=0`，ticks 含 0：`[-10,-8,…,10]` |
| A5 | `null/undefined/NaN/不可转数字符串` 不参与算术，需要 unknown/缺失值策略 | S2/S4：这些输入默认返回 `undefined`，设置 `.unknown` 后返回占位 |

### 7.2 B 类：实现行为 / 健壮性缺陷（数学不要求，可改进）

| # | 问题 | 复现数据 | 性质判定 |
|---|---|---|---|
| B1 | `scaleLog` 对 domain 不做任何合法性校验：`[0,10]`、`[-10,10]` 等不抛错，产出全 NaN 尺度；库测试只锁定了 `ticks()=[]`，未锁定 scale/invert 在这些域上的行为 | S8 矩阵 12 行；`test/log-test.js:449-457` 仅覆盖 ticks | **实现缺口（缺少 fail-fast 或文档化契约）**：数学上域已退化，静默 NaN/空轴而非明确拒绝 |
| B2 | 无穷变换端点经 `normalize` 的仿射算术产生 `∞/∞=NaN`，使 `[0,10]` 中**所有有限正输入**（含端点 10）都映射 NaN；`[-10,0]` 则把全部有限负值塌缩到 0 | S8 `[0,10]` 行：`(1)=NaN,(5)=NaN,(10)=NaN`；`[-10,0]` 行：`(-10)=0,(-1)=0` | **实现错误级别的算术处理**（或至少是未定义行为未防护）：若在归一化前对非有限变换端点显式拒绝/特殊处理，行为可预测得多 |
| B3 | `nice()` 与单符号模式耦合，跨零/异号 extent 会把 `NaN` 写入 domain：`[-10,10].nice() → [-10,NaN]`、`[10,-10].nice() → [10,NaN]`、`[0,-10].nice() → [0,NaN]`；`[-10,0].nice() → [-10,-0]` | S8 各 `nice() domain` 行；账本第 6 条 CONFIRMED | **明确的实现缺陷**：nice 应只在同号域上生效，或返回不含 NaN 的域/抛出可捕获错误 |
| B4 | 端到端零值产物的具体形态（NaN vs ±Infinity）依赖 d3-interpolate 插值算术：锁定的 3.0.2 加权 `number` 式把无穷 t 变 NaN，使合法正域上的 `scale(0)` 也是 NaN | S13：变换/归一化层为 `-Infinity`，`rangeOutput:NaN`；源码 `d3-interpolate.mjs:159-162`；对照经典式得 `-Infinity` | **依赖放大，非 log 定义错误**；调用方必须做 `Number.isFinite` 校验，不能假设 `scale(0)` 是 `-Infinity` 或 NaN |
| B5 | 兄弟尺度 `scaleDivergingLog` 在设置三色 range 后对负值输入**抛未捕获 TypeError**（d3-interpolate `piecewise` 用 NaN 算出的下标 `I[NaN]` 取值）；`clamp(true)` 也未能阻止（clamp 在 diverging transformer 中作用于映射后的 t，负值的变换 NaN 先产生 NaN 下标） | S15：`divergingLog.range3(-1) => THROW TypeError: I[i] is not a function`；`clamped(-1)` 同样 THROW；不设 range（identity 插值）时 `(-1)→NaN`、`(0)→-Infinity` | **实现健壮性 bug**：同属 loggish 生态，`scaleLog` 选择返回 NaN，`divergingLog` 却崩溃；图表管线若不 try/catch 会整图中断 |
| B6 | 接口不对称/边缘怪癖：`invert` 无 unknown 守卫，`invert(null)` 强转为 0 返回 domain 起点；空 ticks 时 `tickFormat(10)` 的 `k=Infinity`，直接调用对 `d=-1` 仍出标签；`tickFormat(Infinity)` 对 0/负值照常格式化 | S2 `invert(null)=1`；S10；S2 `tickFormat(Infinity)` 负域标签 | 轻微实现不一致，调用方若绕开轴直接用这些 API 需留意 |
| B7 | 颜色序列化把 NaN 通道夹成黑色、±Inf 夹成端点色，使违规输入得到“合法但错误”的颜色字符串 | S5：白→黑尺度 `scale(-1)="rgb(0, 0, 0)"`、`scale(0)="rgb(255,255,255)"`；d3-color 直测 | 库间行为叠加（d3-color 的字符串夹取），图表层风险点；需在进颜色尺度前拦截 |

**一句话判别**：`Math.log(0/-负数)` 的结果、跨零域不存在单一对数映射、负域需要反射——这些是**数学边界（A 类）**，d3 的反射负域与 symlog 是正确的数学扩展；而“不校验 domain、把 NaN 静默传播到所有映射、nice 注入 NaN、divergingLog 直接抛异常、非有限坐标在插值/颜色层被改写成 NaN 或端点色”是**本实现的工程边界（B 类）**，可以也应该由调用方用 §8 的闸门规避，未来库版本也可通过 domain 校验/有限性防护改进。

---

## 8. 调用方可直接采用的边界规则与代码模式

以下模式均在探针 S16 中实际运行通过（输出见 `repro/log-zero-boundary-output.txt` 的 S16）。

### 8.1 构造前校验 domain（fail-fast，替代静默 NaN）

```js
import {scaleLog, scaleSymlog} from "d3-scale"; // 仓库内复现用 "./src/index.js"

function createLogScale(domain, range = [0, 1]) {
  if (!Array.isArray(domain) || domain.length < 2) {
    throw new Error("log domain 需要至少两个端点");
  }
  for (const d of domain) {
    if (typeof d !== "number" || !Number.isFinite(d) || d === 0) {
      throw new Error(`scaleLog 端点必须是有限非零数，收到 ${d}`);
    }
  }
  const sign = Math.sign(domain[0]);
  if (!domain.every(d => Math.sign(d) === sign)) {
    // 跨零（含 [0, ...] 与异号）：单一对数尺度在数学上不成立
    return scaleSymlog().domain(domain).range(range); // 或按业务选 divergingSymlog
  }
  return scaleLog().domain(domain).range(range);
}
```

实测：`[1,10]`、`[-10,-1]` accepted（ticks 10）；`[0,10]` → REJECTED（got 0）；`[-10,10]`、`[-10,0]` → REJECTED 并改道 symlog。

### 8.2 数据点分类映射（把零/负/缺失挡在 log 管线外）

```js
const log = scaleLog().domain([1, 10]).unknown("N/A");

function mapLogPoint(x) {
  if (x == null || Number.isNaN(+x)) return "N/A";        // null/undefined/NaN/不可转数
  if (!(+x > 0)) return "ZERO_OR_NEGATIVE";               // 0、-n、NaN 均为 false
  return log(+x);                                         // 仅严格正数进入对数变换
}
// 实测序列 [-10,-1,0,0.5,1,5,10,20,null,NaN,"7"]:
//   ZERO_OR_NEGATIVE ×3, -0.30103, 0, 0.69897, 1, 1.30103, N/A ×2, 0.84510
```

图表渲染时对 `"N/A"` / `"ZERO_OR_NEGATIVE"` 使用独立的缺失/越界视觉编码（灰点、虚线、注释或剔除），不要把它们传给坐标/颜色属性。

### 8.3 跨零数据用 symlog，并保留有限的零

```js
const sym = scaleSymlog().domain([-10, 10]).constant(1); // c：零点附近线性区尺度
sym(0) === 0.5;                       // 零点落在 range 中点，有限且可逆
sym.ticks(10);                        // [-10,-8,-6,-4,-2,0,2,4,6,8,10]，含 0 刻度
sym.invert(0.5) === 0;                // 往返正确
```

若需要以 0 为中心的 diverging 配色，用 `scaleDivergingSymlog()`；不要把跨零 domain 传给 `scaleDivergingLog()`（其锚点语义要求全正，且负值当前会触发 B5 崩溃）。

### 8.4 轴与 nice 的防御

```js
const s = scaleLog().domain(extent).nice();
if (s.domain().some(d => !Number.isFinite(d))) {
  // nice 在跨零/触零 extent 上可能写入 NaN（见 §5.2）：放弃该 log 尺度，改 symlog 或清洗 extent
  throw new Error("log domain after nice contains non-finite endpoint");
}
const ticks = s.ticks(10);
if (ticks.length === 0) {
  // 触零/跨零域的必然结果（test/log-test.js:449 锁定）：
  // d3-axis 只会画空轴线；应换域/换尺度，或显式提供 tickValues
}
const fmt = s.tickFormat(10);
```

### 8.5 输出有限性闸门（任何尺度通用）

```js
const y = s(d);
if (!Number.isFinite(y)) {
  // NaN / ±Infinity 不得进入 SVG 属性、Canvas 坐标或颜色插值
  return renderMissing(d);
}
```

### 8.6 策略选择速查

| 数据特征 | 推荐尺度 / 处理 |
|---|---|
| 全正，含极小值但 >0 | `scaleLog()`，domain 取数据 min/max 或 nice 到幂；必要时 `.clamp(true)` 处理偶发越界 |
| 全负（指标本身为负，如亏损额） | `scaleLog().domain([min,max])`（自动反射）；ticks/格式正常；标签负号由 d3-format 处理 |
| 跨零（盈亏、差值、温度偏移） | `scaleSymlog()`（调 `constant` 控制线性带宽）或 `scaleDivergingSymlog()` |
| 含 0 但主体为正、且业务上 0 是“无” | 数据层把 0 归为缺失/基线类别；不要把 0 设为 log domain 端点 |
| 含 null/NaN/字符串脏数据 | `.unknown(占位)` + 渲染层占位；注意 `""`/`false` 会强转为 0 的陷阱，先清洗 |
| 只需要“越界值贴边” | `.clamp(true)`（语义是折叠到端点，会损失区分度；对退化 domain 无效） |

---

## 9. 诊断涉及的代码与数据索引

| 主题 | 位置 |
|---|---|
| 正/反射对数变换、`base`、`pow10` 非有限分支 | `src/log.js:7-42` |
| 符号模式选择（`domain()[0] < 0`） | `src/log.js:51-60` |
| ticks mantissa 生成与 d3-array 兜底 | `src/log.js:70-107` |
| tickFormat 过滤与 `k` 计算 | `src/log.js:109-123` |
| nice 端点调整 | `src/log.js:125-130`；`src/nice.js:1-18` |
| 输入守卫 / unknown / invert / normalize / bimap | `src/continuous.js:12-16, 26-31, 85-91, 113-115` |
| 负域行为与空 ticks 契约测试 | `test/log-test.js:43-51, 449-457` |
| nice 退化/负域测试 | `test/log-test.js:168-197` |
| 跨零替代尺度（symlog 变换） | `src/symlog.js:5-9, 27-35`；`test/symlog-test.js` |
| 复用 loggish 的 divergingLog 及其崩溃路径 | `src/diverging.js:10-60, 72-80`；d3-interpolate `piecewise`（`node_modules/.pnpm/d3-interpolate@3.0.2/.../dist/d3-interpolate.mjs:540-549`） |
| 全部复现数据与账本 | `repro/log-zero-boundary-probe.mjs`、`repro/log-zero-boundary-output.txt` |

参考文档（上游）：[Logarithmic scales — d3-scale](https://d3js.org/d3-scale/log) · [Symlog scales — d3-scale](https://d3js.org/d3-scale/symlog) · [d3-axis 源码（tick/domain 取数）](https://github.com/d3/d3-axis/blob/v3.0.0/src/axis.js)

---

*本报告所有数值均由仓库源码 + 锁定依赖在 Node v24.14.1 下实际运行得到；探针可重复执行，账本 12/12 通过。报告不修改 `src/` 任何实现；新增文件仅为 `log-zero-boundary.md` 与 `repro/` 下的复现脚本及输出。*
