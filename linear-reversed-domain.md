# 反向线性域能否承担画布镜像：d3-scale 接入分析与建议

> 面向二维矢量画布「普通视图 ⇄ 镜像视图」切换，以及缩放 / 平移 / 像素吸附 / 视口边界 / 辅助网格场景下的
> **绘制位置、拖拽拾取位置、网格位置三者同源**问题。
>
> 分析依据：本仓库 **d3-scale 4.0.3**（HEAD `69056cd`，分支 `task/486`）的 `src/linear.js`、`src/continuous.js`、
> `src/nice.js` 与 `test/linear-test.js`；缩放互逆性用真实的 **d3-zoom 3.0.1** `Transform.rescaleX/Y` 公式验证；
> 全部数值结论均由 Node 直接导入仓库 `src/` 源码实测得到（误差见附录），仓库全量测试 **19 个文件 / 436 项全部通过**
> （`TZ=America/Los_Angeles npx vitest run`，其中 `test/linear-test.js` 55 项全过）。

---

## 1. 结论速览

1. **反向输入域（reversed domain）足以独立承担「镜像」这一数学变换。**
   `scaleLinear().domain([xMax, xMin]).range([r0, r1])` 仍然是一个仿射映射，只是斜率符号为负；
   它与「正域 + 反向 range」逐点完全相等（实测最大差异 `0`），`scale.invert()` 是它的精确逆（往返误差
   `≤ 1.2e-13`）。d3 的 `ticks` / `nice` / `clamp` / `copy` 全部是方向感知的，降序域是一等公民，不是 hack。

2. **但「独立承担」的边界在比例尺内部。** 反向域只负责「图形坐标 ↔ 屏幕坐标」这一根仿射关系的方向；
   指针到画布局部坐标的换算、缩放平移相机、DPR/像素吸附、视口边界约束、网格生成都在比例尺之外或之上。
   三端一致的充要条件是：**绘制、拾取、网格消费同一个（或由同一基映射派生的）线性比例尺实例**，
   任何一层都不得自造带符号的位置公式。

3. **缩放 / 平移后的视口保持互逆的标准做法**：保留一个含镜像方向的不可变 `baseScale`，
   每次交互用相机变换派生 `viewScale = transform.rescaleX(baseScale)`（Y 同理），绘制与拾取分别走
   `viewScale(g)` 与 `viewScale.invert(pointerLocal)`。代数上恒有
   `view = T ∘ base`、`view.invert = base.invert ∘ T.invert`（实测误差 `≤ 1.4e-12`），
   因此镜像 + 缩放 + 平移任意组合后，绘制与拾取仍然严格互逆。

4. **像素吸附把严格互逆降级为有界量化互逆**，图形坐标误差上界为 `0.5 / |斜率|`（本报告用例实测最大
   `0.05` 单位，理论上界 `0.0625`）；**视口边界限制**若作用在相机变换上不破坏互逆，
   若用 `scale.clamp(true)` 或只在拾取路径夹取指针，则会产生饱和 / 路径分叉，实测可造成 `25 px` 错位。

5. **辅助网格只能改变密度，不能移动图元**：网格线位置必须是 `ticks(count)` 的每个 tick 值经同一个
   `viewScale(t)` 映射的结果；调整 tick 数量 / `tickValues` 只改变画哪些线，共享 tick 的位置在任何密度下
   完全相同（实测逐点一致）。

6. **操作定性（详见第 8 节判定表）**：
   - **只是改变观察方向**：普通 ⇄ 镜像切换（翻转某轴 domain 端点顺序）。它不修改任何图元的图形坐标，
     只替换映射的方向符号。
   - **改变当前画布的几何映射（活动仿射参数）**：镜像（斜率符号）、缩放（斜率绝对值）、平移（截距）、
     画布尺寸变化（range 跨度）。它们产生新的活动比例尺，且只要仍是纯仿射就保持严格互逆。
   - **不改变映射、只改变呈现**：网格密度 / 刻度格式、渲染层像素对齐。
   - **改变可逆性结构**：`clamp` 饱和、把吸附结果写回模型、不对称的边界夹取。
   - **改变画布内容几何（数据侧）**：图元拖拽 / 编辑——它修改文档坐标，而不是修改坐标映射。

---

## 2. 反向输入域的数学本质

### 2.1 线性比例尺就是一个仿射映射

两点线性比例尺把域 `[d0, d1]` 归一化到参数 `t ∈ [0,1]`，再插值到 range `[r0, r1]`：

```
t = (g - d0) / (d1 - d0)
s = r0 + t · (r1 - r0) = a · g + b
a = (r1 - r0) / (d1 - d0)          // 每单位图形坐标对应的屏幕像素数（带符号）
b = r0 - a · d0
```

逆映射为：

```
g = d0 + (s - r0) · (d1 - d0) / (r1 - r0)
```

**镜像在一维上的全部含义就是让斜率 `a < 0`**：图形坐标增大时屏幕坐标减小。令域端点降序
（`d0 = xMax > d1 = xMin`），分母 `d1 - d0 < 0`，而 range 保持屏幕正常顺序（`r0 < r1`），于是 `a < 0`。

以 `domain([100, 0]).range([40, 760])`（800 px 宽、左右各 40 px 边距）为例：

```
a = (760 - 40) / (0 - 100) = -7.2 px / 图形单位
S(100) = 40      // 图形最大端 → 屏幕左侧
S(0)   = 760     // 图形最小端 → 屏幕右侧
S(50)  = 400     // 中点仍在屏幕中央
```

### 2.2 源码如何处理降序域

`src/continuous.js` 的 `bimap` 对降序域有显式分支（`src/continuous.js:26-31`）：

```js
function bimap(domain, range, interpolate) {
  var d0 = domain[0], d1 = domain[1], r0 = range[0], r1 = range[1];
  if (d1 < d0) d0 = normalize(d1, d0), r0 = interpolate(r1, r0); // 降序域：归一化改用升序端点，range 插值器反向
  else d0 = normalize(d0, d1), r0 = interpolate(r0, r1);
  return function(x) { return r0(d0(x)); };
}
```

也就是说，降序域并不会让归一化公式出现除零或反向异常，而是被重写为
「在升序域 `[d1, d0]` 上归一化 + 在反向 range 序 `[r1, r0]` 上插值」，复合结果正是负斜率仿射。
`normalize` 本身（`src/continuous.js:12-16`）在端点相等时返回常量 0.5 的常量函数，这是退化域的兜底。

逆映射在 `src/continuous.js:89-91` 构造，注意它**固定使用 `interpolateNumber`**（不使用可能被
`rangeRound` 替换的插值器），并且同样经过 `clamp`：

```js
scale.invert = function(y) {
  return clamp(untransform((input || (input = piecewise(range, domain.map(transform), interpolateNumber)))(y)));
};
```

对 `scaleLinear` 而言 `transform/untransform` 都是恒等函数（`src/continuous.js:123-125`
的 `continuous()` 以 `identity, identity` 调用 `transformer()`；`src/linear.js:60-70` 在此之上
加 `copy` 与 `linearish` 的 `ticks/nice`）。

### 2.3 三种写法等价，以及「双反抵消」

同一轴上表达反向有三种写法，前两种逐点等价，第三种（同轴 domain 与 range 同时反转）会抵消镜像：

| 写法（X 轴示例） | 斜率符号 | 语义 |
|---|---|---|
| `domain([xMin,xMax]).range([left, right])` | `+` | 普通视图（图形 +X 朝屏幕右） |
| `domain([xMax,xMin]).range([left, right])` | `−` | **推荐：反向输入域承担镜像** |
| `domain([xMin,xMax]).range([right, left])` | `−` | 等价的反向 range 写法 |
| `domain([xMax,xMin]).range([right, left])` | `+` | 两次反转抵消，**仍是普通方向** |

实测（脚本对 `[-50, …, 200]` 共 10 个含域外点）：

```
A reversed-domain vs reversed-range max diff: 0
A double-reversed: both(0)=40  both(100)=760  slope sign positive? true
```

**二维组合的注意事项**：「双反抵消」是**同一轴内**的规则。两个轴各自反转（X、Y 都镜像）在二维中是
行列式 `+1` 的 180° 旋转，不是抵消；只翻一个轴才是关于该轴的镜面反射。设计镜像开关时必须明确
它翻转哪一个 / 哪几个轴。

### 2.4 往返精度

对反向域比例尺做密集往返（域内 + 域外、正反向）：

```
B reverse-domain invert(scale(g))   max err: 5.68e-14
B reverse-domain scale(invert(p))    max err: 1.21e-13
```

这是 IEEE-754 双精度的正常量级，工程上可视为恒等。仓库自带测试也固化了这些行为，例如
`test/linear-test.js:81-97`（invert 基本映射、字符串 coerce、不可 coerce 返回 NaN）、
`test/linear-test.js:85-87`（退化 range 时 invert 回域中点，反向域同理）。

---

## 3. 反向域能否「独立」承担镜像：边界判定

**可以独立承担的部分（比例尺内部，已由源码与测试保证）：**

- 单轴方向翻转的完整仿射语义，包括域外值的线性外推（线性比例尺不裁剪，`scale(150)` 对
  `domain([100,0])` 仍给出 `0 - 7.2·(150-100)…` 的外推位置）；
- `ticks()` / `tickFormat()` 对降序域返回按域序排列的 tick（`test/linear-test.js:287-309`
  固化了 `domain([1,0])` 得到 `[1, 0.9, …, 0]`、`domain([100,-100])` 得到降序序列）；
- `nice()` 保留反向端点顺序（`test/linear-test.js:238-240`：
  `domain([10.9, 1.1]).nice(10).domain()` → `[11, 1]`；`domain([123.1, 6.7])` → `[130, 0]`）；
- `clamp(true)`、`copy()`（`src/continuous.js:56-63` 会复制 domain/range/interpolate/clamp/unknown，
  因此 `rescaleX` 产出的视图比例尺是完整可用的 linear scale，含 `ticks/nice`）。

**不能仅凭反向域保证的部分（必须在接入层统一）：**

1. **坐标空间换算**：指针事件给的是客户端坐标，必须先换算到与 scale range 相同的局部坐标空间
   （SVG 用户单位 / Canvas CSS 像素或物理像素），换算错误时 `invert` 再精确也无意义。
2. **缩放与平移状态**：反向域只定义「规范图形坐标 → 规范屏幕坐标」的基映射；视口相机 `{k, tx, ty}`
   是另一层仿射，需要按第 5 节派生视图比例尺。
3. **像素吸附**：渲染取整发生在比例尺之外（或通过 `rangeRound` 改变正向插值器），会改变严格互逆性。
4. **边界约束**：`clamp`、`translateExtent`、指针夹取、图元边界约束分属不同层，行为互不相同。
5. **网格与命中测试的消费方式**：网格若在屏幕空间自行按固定间距生成、拾取若另写一套符号公式，
   就会出现「图元按反向域画、网格按正向排、拖拽按第三套公式算」的三方分裂。

**因此接入原则是：镜像开关 = 切换基比例尺的域端点顺序；画布上一切坐标运算都只认派生出来的
视图比例尺。** 不建议用 CSS `transform: scaleX(-1)` 翻转承载图元的坐标层来实现镜像——那会把文字、
图标、网格标签一起镜像（字形反了），且 DOM/指针命中与 `getBoundingClientRect`、`getScreenCTM`
的交互需要额外补偿；在比例尺层反转域，每个 tick / 图元是**逐点映射**的，文字始终正常朝向，
拾取逆映射原生可得。若祖先节点上已存在 CSS transform（例如外层缩放容器），指针换算必须统一走
`getScreenCTM().inverse()` 或 `getBoundingClientRect()`，不要混用 `offsetX/offsetY`。

> 关于 Y 轴的既有方向约定：屏幕坐标 `y` 向下为正，而不少图形文档坐标 `y` 向上为正，
> 所以普通视图的 Y 轴通常已经隐含一次方向反转（常见写法是 `range([height, 0])`）。
> 建议统一约定：**所有轴的 `range` 都写屏幕正常顺序（X：`[left, width-right]`；Y：`[top, height-bottom]`），
> 方向（含 Y 的屏幕向下约定与镜像开关）一律只通过 `domain` 端点顺序表达。** 这样每个轴的方向符号
> 只有一个来源，镜像切换只是翻转被选中轴的域顺序，不会与既有的 Y 反转叠加成意外抵消。

---

## 4. 推荐接入架构

### 4.1 状态分层

```
文档模型（永不因视图操作而改写）
  elements: [{ id, gx, gy, ... }]          // 图形坐标，画布的几何事实
        │
视图状态
  mirror: { x: boolean, y: boolean }       // 观察方向：只决定基域端点顺序
  camera: { k, tx, ty }                    // 缩放/平移相机（d3-zoom 的 ZoomTransform 同构）
  viewport: { width, height, margin }      // 画布 CSS 尺寸与边距
  snap: { pixel: boolean, gridStep?: number }
        │
映射工厂（每次渲染 / 交互事件时派生）
  baseX / baseY : scaleLinear               // 含镜像方向的不可变基映射
  viewX / viewY = camera.rescaleX/Y(base)  // 当前视口的活动映射，绘制与拾取共用
        │
消费方
  渲染图元      viewX(el.gx), viewY(el.gy)
  辅助网格      viewX.ticks(n) → viewX(t) ；viewY.ticks(n) → viewY(t)
  坐标轴        d3.axisBottom(viewX) / d3.axisLeft(viewY)（直接消费同一 scale）
  拖拽拾取      pointerLocal → viewX.invert(p.x), viewY.invert(p.y)
```

关键约束：**`baseScale` 不可变**。d3-zoom 的事件对象自带累计 `transform`，标准用法是
`event.transform.rescaleX(baseX)` 每次从同一个 base 派生；不要把上一次派生的 view scale
再当作 base 反复 `rescale`（浮点误差会累积，且镜像方向的归属会变得不清晰）。

### 4.2 映射工厂参考实现

```js
// mapping.js
import scaleLinear from "d3-scale";          // 本仓库内可直接 import 仓库 src/linear.js
import { zoomIdentity } from "d3-zoom";

export function createViewMapping(state) {
  const { width, height, margin, mirror, docBounds, camera = zoomIdentity } = state;

  // 1) 基映射：range 永远是屏幕正常顺序；方向只由 domain 顺序决定
  const baseX = scaleLinear()
    .domain(mirror.x ? [docBounds.xmax, docBounds.xmin]
                     : [docBounds.xmin, docBounds.xmax])
    .range([margin.left, width - margin.right]);

  const baseY = scaleLinear()
    .domain(mirror.y ? [docBounds.ymax, docBounds.ymin]
                     : [docBounds.ymin, docBounds.ymax])
    .range([margin.top, height - margin.bottom]);

  // 2) 视口映射：相机（缩放/平移）叠加在基映射上
  //    d3-zoom 事件里直接用 event.transform；自有相机则用同公式的 rescale()
  const viewX = camera.rescaleX(baseX);
  const viewY = camera.rescaleY(baseY);

  return { baseX, baseY, viewX, viewY };
}

// 不使用 d3-zoom、只有自有 {k, x, y} 相机时的等价派生：
export function rescale(base, t) {
  return base.copy().domain(
    base.range()
      .map((p) => (p - t.x) / t.k)   // T.invertX：屏幕局部 → 基映射屏幕坐标
      .map(base.invert)              // 基映射 invert：→ 图形坐标
  );
}
```

`rescaleX` 的官方实现（d3-zoom 3.0.1 `dist/d3-zoom.js:57-58`）正是上述公式：

```js
rescaleX: function(x) {
  return x.copy().domain(x.range().map(this.invertX, this).map(x.invert, x));
},
```

### 4.3 指针坐标换算（与 scale range 同一坐标空间）

```js
// SVG 画布：getScreenCTM 已涵盖 CSS 尺寸、viewBox、祖先 CSS transform
function pointerLocalSVG(event, svg) {
  const pt = new DOMPoint(event.clientX, event.clientY)
    .matrixTransform(svg.getScreenCTM().inverse());
  return { x: pt.x, y: pt.y };          // 单位 = SVG 用户单位（须与 scale range 一致）
}

// Canvas 画布（二选一，取决于 scale range 用哪套单位）
function pointerLocalCanvas(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  // 约定 A：绘图前 ctx.setTransform(dpr, 0, 0, dpr, 0, 0)，scale range 用 CSS 像素：
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  // 约定 B：不做 DPR 变换，scale range 用物理像素 [0, canvas.width]：
  // return {
  //   x: (event.clientX - rect.left) * canvas.width  / rect.width,
  //   y: (event.clientY - rect.top) * canvas.height / rect.height,
  // };
}
```

必须保证三件事在同一单位体系：**scale 的 range、绘制时使用的坐标、指针换算的结果**。
推荐在高 DPI 下采用约定 A（逻辑 CSS 像素），DPR 只作用于 Canvas 的位图后端
（`canvas.width = cssWidth * dpr` 后 `ctx.setTransform(dpr,…)`），比例尺与拾取都不感知 DPR。

### 4.4 绘制与拖拽拾取

```js
// 渲染：图元锚点（图形坐标）经同一 view scale 定位
function renderElements(elements, { viewX, viewY }, svg) {
  const sel = d3.select(svg).select("g.elements");
  const node = sel.selectAll("g.element").data(elements, (d) => d.id);
  node.join((enter) => enter.append("g").attr("class", "element"))
      .attr("transform", (d) => `translate(${viewX(d.gx)},${viewY(d.gy)})`);
  // 如需渲染层像素对齐（见第 6 节）：
  // .attr("transform", d => `translate(${Math.round(viewX(d.gx))},${Math.round(viewY(d.gy))})`);
}

// 拖拽：pointerdown 记录图形空间抓取偏移，pointermove 用 invert 求新图形坐标
let drag = null;

elementNode.addEventListener("pointerdown", (e) => {
  const { viewX, viewY } = currentMapping;          // 当前帧的派生映射
  const p = pointerLocalSVG(e, svg);
  const gx = viewX.invert(p.x), gy = viewY.invert(p.y);
  const el = elementById(e.target.closest("[data-id]").dataset.id);
  drag = { el, grabGX: el.gx - gx, grabGY: el.gy - gy, pid: e.pointerId };
  elementNode.setPointerCapture(e.pointerId);
});

svg.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const { viewX, viewY } = currentMapping;
  const p = pointerLocalSVG(e, svg);
  // 镜像时符号自动正确：屏幕向右移动（dp>0），反向域下 invert 出的 gx 减小，
  // 但 viewX(新 gx) 恰好回到指针位置——图元严格跟随指针。
  drag.el.gx = viewX.invert(p.x) + drag.grabGX;
  drag.el.gy = viewY.invert(p.y) + drag.grabGY;
  render();                                        // 用同一 mapping 重绘
});

window.addEventListener("pointerup", () => { drag = null; });
```

要点：

- 抓取偏移在 **pointerdown 时用 `invert` 折算到图形空间**，之后全程在图形坐标里加减；
  不要在屏幕空间保存 `dx` 再手工乘「带镜像符号的系数」——符号应由比例尺斜率唯一决定。
- 拖拽背景做平移时交给 d3-zoom（或自有相机更新），不要与图元拖拽混用同一组 pointer 监听；
  用 `event.stopPropagation()` / 滤镜（d3-zoom 的 `filter`）区分「按在图元上」与「按在空白处」。
- 触摸场景给画布 / 图元设置 `touch-action: none`，否则浏览器会接管滚动手势。

### 4.5 镜像切换的接法与相机策略

```js
function toggleMirror(axis /* "x" | "y" */) {
  state.mirror[axis] = !state.mirror[axis];
  render();   // 内部重新 createViewMapping(state)：base 域端点顺序翻转，camera 不变
}
```

镜像切换只改 `state.mirror`，**不遍历、不改写任何 `elements[*].gx/gy`**。切换后网格、坐标轴、
图元、拾取全部通过新的 `viewScale` 自然一致。

相机是否随镜像一起处理，有两种明确策略（实测关系见附录 I）：

- **策略 A（推荐默认）：相机 `{k,tx,ty}` 保持不变。** 设某轴基映射 range 端点为 `[r0,r1]`、
  中点 `c/2=(r0+r1)/2`，镜像后基映射满足 `B_new(g) = (r0+r1) - B_old(g)`。在相机 `T` 下，
  切换前后同一图元的屏幕位置满足

  ```
  s_new = 2 · T.apply(c/2) - s_old
  ```

  即镜像轴是「**当前相机映射后的绘图区中心**」`T.applyX((r0+r1)/2)`。
  无缩放无平移（`T = identity` 且边距对称）时，这就是绕画布几何中心的干净镜面翻转；
  缩放 / 平移后则绕当前视图的绘图中心翻转，符合「镜像当前视图」的直觉。
- **策略 B：要求无论相机状态如何都绕物理画布中心 `W/2` 翻转。** 切换镜像时同步补偿相机：
  对 X 轴令 `T_new = new Transform(k, W - tx - k·(r0+r1), ty)`（Y 轴把 `W` 换成 `H`、
  `r0+r1` 换成 Y range 两端之和、分量取 `y`），即可使 `V_new(g) = (W - V_old(g))`。
  也可以在切换镜像时把相机重置为 fit-view（`zoomIdentity` 或按文档范围 fit），用最简单的
  恒等相机获得居中翻转。

无论哪种策略，都只是**视图状态**的选择，文档模型不动。

---

## 5. 缩放和平移后如何保持绘制与拾取互逆

### 5.1 代数保证

记不可变基比例尺为 `S`（镜像已编码在其域顺序里），相机仿射变换为 `T(p) = k·p + t`
（d3-zoom 的 `ZoomTransform.applyX`，`dist/d3-zoom.js:42-47`）。`rescaleX` 产出的
`V = T.rescaleX(S)` 满足（第 2 节公式可直接推出）：

```
V(g)      = T(S(g))                 （绘制路径 = 基映射后再叠加相机）
V.invert(s) = S.invert(T.invert(s))（拾取路径 = 相机逆后再走基映射逆）
```

因此 `V` 自身就是一个新的、斜率为 `k·a`（镜像时 `a<0`，缩放后符号不变）的线性比例尺，
`V.invert(V(g)) = g`、`V(V.invert(s)) = s` 在浮点精度内成立。**绘制与拾取互逆不是靠约定，
而是同一个比例尺对象的一对内置函数。**

实测（镜像基 `domain([100,0]).range([40,760])`，相机 `k=2.5, tx=120`）：

```
C V(g) ≈ T(S(g))                    max err 1.36e-12
C V.invert(p) ≈ S.invert(T.inv(p))  max err 4.26e-14
C V ∘ V.invert(p)                   max err 4.05e-13
C V.invert ∘ V(g)                   max err 3.51e-14
C viewX(0)=2020  viewX(100)=220    （放大平移后方向仍为负）
C 指针 400→420（右移 20px）→ g 90.0000→88.8889（dg=-1.1111，符号正确），且 viewX(新g)=420
```

最后一行说明：镜像下直接拖拽图元时，图形坐标随屏幕指针**反向**变化，但图元的屏幕位置
`V(g)` 与指针严格重合——用户看到的是图元紧贴指针，镜像方向只体现在底层坐标数值上。

### 5.2 滚轮以光标为锚点在镜像下依然成立

d3-zoom 滚轮缩放的锚点算法（`dist/d3-zoom.js:329-336` 与辅助函数 `translate`，`221-224` 行）是：

```
q = T0.invert(p)            // 指针 p 对应的基映射坐标（= 光标下图形点的 S(g)）
T1 = Transform(k1, p - k1·q) // 使 T1.apply(q) = p
```

由于 `q = S(g*)`，而 `V1 = T1 ∘ S`，有 `V1(g*) = T1(q) = p`：**缩放前后光标下的同一个图形点
始终留在光标下**。该推导只用到仿射复合，与 `S` 的斜率符号无关，所以反向域镜像不会破坏
光标锚定缩放，也不需要为镜像写任何特殊分支。拖拽空白平移同理：d3-zoom 在屏幕空间更新 `T`，
`V` 随之改变截距，内容按「抓住画布拖动」的屏幕直觉移动；坐标轴 tick 经 `V` 重排后方向自动正确。

### 5.3 两种落地形态（二选一，不要混用）

- **形态一：rescale 重绘（推荐，与本报告架构一致）**。zoom 监听里只更新相机状态并调用
  `createViewMapping()`，所有图元 / 网格 / 轴用新 `viewScale` 重绘；画布上**不要**再对内容组
  设置 `transform={event.transform}`，否则同一变换被施加两次。
- **形态二：组变换 + 基比例尺**。图元始终用 `baseScale` 绘制在 `<g transform={event.transform}>`
  内；拾取时不直接用 `base.invert`，而要走 `view.invert`（等价于
  `base.invert(T.invert(p))`）。网格 / 坐标轴若放在变换组内可用 base，若放在组外则必须用 view。
  两种形态的坐标数学完全等价，团队内选一种并把「拾取统一走 view.invert」作为铁律。

若不使用 d3-zoom，自己实现滚轮缩放时，最稳妥的是维护 `{k, tx, ty}` 并用 4.2 的 `rescale()`
派生比例尺；以光标 `p` 为锚点时直接套用 5.2 的 `tx' = p.x - k'·(p.x - tx)/k`
（Y 同理），不要直接改 domain 端点后再单独维护一套屏幕偏移。

---

## 6. 像素吸附怎样改变可逆性

### 6.1 `rangeRound` 是「正向量化、逆向连续」

`scale.rangeRound([0, W])` 把正向插值器换成 `interpolateRound`（输出四舍五入到整数像素），
但 `invert` 仍用 `interpolateNumber`（`src/continuous.js:90` 硬编码）。因此：

- 绘制输出是整数像素；
- `invert(round(S(g)))` 返回的是「该整数像素所对应的连续图形坐标」，等价于把图形坐标量化到
  像素网格；
- 单次量化的屏幕误差 `≤ 0.5 px`，折算到图形坐标的误差上界为 `0.5 / |a|`。

实测（`domain([100,0]).rangeRound([0,800])`，`|a| = 8 px/单位`，`g` 步长 0.1 采样）：

```
E rangeRound outputs are integers? true
E max |invert(roundScale(g)) - g| = 0.050000 单位   （理论上界 0.5/8 = 0.0625）
E 未取整比例尺 invert(scale(37.3)) = 37.299999999999997（严格往返）
```

### 6.2 三种吸附策略

| 策略 | 做法 | 可逆性 | 适用 |
|---|---|---|---|
| **A. 仅渲染层对齐（推荐默认）** | 逻辑比例尺始终用普通 `range`；写 SVG `transform` / Canvas 坐标时 `Math.round`，或用 `shape-rendering: crispEdges` / `ctx` 像素对齐 | 逻辑映射严格互逆；显示位置与拾取位置最多差 `≤0.5 px`（在 `0.5/|a|` 图形单位内） | 绝大多数矢量画布；拖拽流畅、坐标连续 |
| **B. 用 `rangeRound` 作为活动比例尺** | 直接 `viewX.rangeRound(...)` 后既绘制又拾取 | 正向量化；`invert` 给出像素对应坐标，往返是有界量化近似 | 希望所有锚点天然落在整数像素、且接受量化语义 |
| **C. 吸附写回模型（编辑约束）** | 拖拽候选坐标 `g* = view.invert(p)` 后，做 `g' = Math.round(view(g*))` 再 `view.invert(...)`（像素吸附）或按网格步长取整（网格吸附），把 `g'` 写入文档模型 | 活动映射不变；模型坐标被显式量化，之后绘制与拾取在量化网格上互逆 | 产品明确要求「对齐像素 / 对齐辅助网格」；应可见、可撤销 |

注意：

- 策略 A 下**拾取应使用未取整的 `view.invert`**，不要对指针坐标先取整再 invert，否则拾取分辨率
  无故下降到像素级；
- 1 px 描边在整数坐标上常因抗锯齿发虚，通常把线条坐标偏移 `0.5`（SVG 或 Canvas 变换层面），
  这属于渲染栅格化细节，不要用移动图元坐标的方式解决；
- 高 DPI 下「整数像素」指**设备像素**还是 CSS 像素要先定义清楚（见 4.3 的 DPR 约定），
  否则不同缩放比的屏幕上吸附语义不一致。

---

## 7. 视口边界限制怎样改变可逆性

边界限制有四个不同层级，对可逆性的影响完全不同：

### 7.1 指针坐标换算层：不夹取

`pointerLocal*` 只做坐标系换算，**不要把指针夹到 `[0, width]`**。线性比例尺天然支持域外外推，
指针在画布边缘外（例如拖出窗口、触摸滑动到边）时仍应得到连续的图形坐标，图元可以部分位于
视口外——这正是矢量画布的常态。错误夹取的实测后果：

```
H 原始指针 p = -25 → g = 103.125 → 重绘 p = -25（严格一致）
H 若先把指针夹到 [0,800]：p'=0 → g=100，图元画在 p=0，与真实指针 -25 相差 25 px
```

只要「拾取用夹取后的 p、绘制用未夹取的 g」或反过来，就必然产生路径分叉。

### 7.2 相机约束层：不破坏互逆（推荐的边界手段）

d3-zoom 的 `extent`（手势/指针所在视口范围）、`translateExtent`（相机平移允许范围）与
`scaleExtent`（缩放 k 范围）通过 `defaultConstrain`（`dist/d3-zoom.js:117-126`）约束的是
**相机变换 `T` 本身**：它在基映射坐标里计算 `T.invertX(extent)` 与 `translateExtent` 的偏差，
再用 `Transform.translate` 修正。约束后的 `T` 仍是仿射变换，`rescaleX` 出的 `V` 仍严格双射、
`invert` 仍精确。也就是说：**视口不能再拖 / 不能再放大，只是相机参数到达了允许集合的边界，
绘制与拾取的互逆关系不受影响。** 自建相机时应把同类约束写成「修正 `{k,tx,ty}`」而不是
「改某一条消费路径的坐标」。

### 7.3 比例尺 `clamp(true)` 层：映射变为饱和，域外失去可逆

`scale.clamp(true)` 后，`rescale()` 用 `clamper(domain[0], domain[n-1])` 构造夹取器
（`src/continuous.js:79`；`clamper` 会先交换端点保证升序，`18-22` 行），并同时包裹正向输入
（`86` 行）与 `invert` 输出（`90` 行）。对反向域 `domain([100,0]).range([0,800])` 实测：

```
D clamp(true): scale(-50)=800   scale(150)=0
D              invert(900)=0     invert(-100)=100
D 域内 [0,100] 往返最大误差 2.13e-14
D 域外 invert(scale(150)) = 100（不是 150；已饱和到域边界）
```

因此 `clamp(true)` 的语义是「域外图形值一律贴到端点屏幕位置 / 域外屏幕值一律回映到域边界」，
映射在域外不再单射，`invert ∘ scale` 对域外输入不再是恒等。仓库测试也固化了正向 clamp 与
invert clamp 的对应（`test/linear-test.js:201-202`：`clamp(true).range([10,20]).invert(30) === 1`、
`.invert(0) === 0`）。

接入建议：**画布主映射默认不要开 `clamp`**，让线性外推支撑「图元部分出界、拖到视口外」；
若某类坐标（例如必须落在 `[0,1]` 的归一化参数）确实需要硬边界，优先在**文档模型的约束函数**里
处理（拖拽候选值 → 约束 → 写回模型），而不是让共享比例尺变成饱和映射——因为网格、轴、拾取都会
继承饱和语义。若业务坚持在比例尺上 clamp，必须在交互规格中写明：域外拖拽会在边界「黏住」，
且此时拾取返回的是边界图形坐标。

### 7.4 文档约束层与尺寸变化

- **图元边界 / 对齐约束**：例如「矩形不得超出文档页面」「节点吸附到画布内」，应作用在
  拖拽算出的候选图形坐标上（模型层约束），约束后再经同一 `viewScale` 渲染。约束是显式、可撤销、
  可提示的编辑规则，与映射互逆无关。
- **视口 resize**：更新 `viewport.width/height`（即 range 端点）后重建 `viewScale`；相机
  `tx/ty` 是像素量，尺寸变化后可按需用 4.5 的反射 / fit 逻辑调整，但新映射本身立即恢复互逆。
- **退化配置守卫**：域跨度为 0 或 range 跨度为 0（画布宽 / 高为 0、文档范围未初始化）时，
  d3 会把映射塌缩为常量（实测 `domain([50,50])` 时 `scale(任意)=400`、`invert(400)=50`；
  `range([300,300])` 时 `scale(任意)=300`、`invert(300)=50`）。此时空间拾取无意义，
  应在布局完成前禁用交互或给出默认域 / 默认尺寸，避免首帧 0 宽容器产生异常定位。

---

## 8. 辅助网格：只改密度，不移动图元

网格与图元必须是**同一映射的两个消费者**。正确生成方式：

```js
function renderGrid({ viewX, viewY }, gridG, { targetSpacingPx = 96 } = {}) {
  // 密度 = 期望的刻度数量；缩放后可按 plotWidth / targetSpacingPx 动态选择 count，
  // 也可以用 viewX.tickValues(customStep) 指定固定图形步长。
  const count = Math.max(2, Math.round((viewX.range()[1] - viewX.range()[0]) / targetSpacingPx));
  const xTicks = viewX.ticks(count);          // 反向域时返回降序 tick，不影响定位
  const yTicks = viewY.ticks(count);

  gridG.selectAll("line.x").data(xTicks).join("line")
    .attr("class", "grid-x")
    .attr("x1", (t) => viewX(t)).attr("x2", (t) => viewX(t))
    .attr("y1", viewY.range()[0]).attr("y2", viewY.range()[1]);

  gridG.selectAll("line.y").data(yTicks).join("line")
    .attr("class", "grid-y")
    .attr("y1", (t) => viewY(t)).attr("y2", (t) => viewY(t))
    .attr("x1", viewX.range()[0]).attr("x2", viewX.range()[1]);
}
```

实测反向域 `domain([100,0]).range([40,760])` 下不同密度的网格位置：

```
ticks(2)  → tick [100,50,0]      屏幕 x [40, 400, 760]，等距
ticks(5)  → [100,80,…,0]         屏幕 x [40,184,…,760]，间距 144 = 20×7.2
ticks(10) → [100,90,…,0]         屏幕 x [40,112,…,760]，间距 72  = 10×7.2
ticks(20) → [100,95,…,0]         屏幕 x [40,76,…,760]，间距 36  = 5×7.2
共享 tick（如 0/50/100）在 ticks(5) 与 ticks(20) 下位置差 < 1e-12
```

由此得到网格铁律：

1. 每条网格线的几何位置 = `view(tickValue)`，**不允许**在屏幕空间按固定像素间距重新铺线后
   再「对齐」到图元，也不允许为了美观给网格线加独立偏移；
2. 调密度只改 `ticks(count)` 的步长 / 数量（或 `tickValues`），映射不动，已有 tick 的位置不动，
   图元更不会动；
3. 网格线自身可以做渲染层像素对齐（第 6 节策略 A），但那是栅格化取整，误差 ≤0.5 px，
   且不得反过来用网格线的屏幕坐标去修正图元坐标；
4. 「吸附到网格」是**编辑行为**（第 6.2 节策略 C）：它把图元的图形坐标量化到网格步长并写回模型，
   属于显式的几何修改，应与「网格显示密度」在 UI 和代码上分开。

---

## 9. 操作分类结论

判定任意操作属于哪一类，依次问三个问题：

1. **图元的图形坐标（文档模型）变了吗？**
2. **`g ↔ s` 仿射参数 `s = a·g + b` 的符号 / 斜率 / 截距 / range 跨度被替换了吗？**
3. **新映射是否仍为双射、`invert` 是否严格互逆（还是量化 / 饱和）？**

| 操作 | 作用层 | 修改文档坐标？ | 对活动映射的影响 | 绘制↔拾取互逆性 | 定性 |
|---|---|---|---|---|---|
| **普通 ⇄ 镜像切换**（翻转选中轴 domain 端点顺序） | 视图映射配置 | 否 | 该轴 `a` 变号（反射），仍仿射 | 严格互逆（实测误差 ~1e-13） | **只改变观察方向**；镜像的唯一正确实现 |
| 网格密度 / tick 数量、刻度格式、网格显隐 | 呈现层 | 否 | 无 | 无影响 | 只改变显示密度 |
| 渲染层像素对齐 / `shape-rendering` / DPR 栅格化 | 渲染边界 | 否 | 仅正向输出量化 | 有界量化近似（≤0.5/\|a\| 单位） | 呈现细节，不改逻辑映射 |
| **滚轮 / 双指缩放** | 相机 `k` | 否 | `a_view = k·a_base`（斜率绝对值变） | 严格互逆（`V=T∘S`，实测 ≤1.4e-12） | **改变当前几何映射的尺度** |
| **拖拽空白平移 / 程序化 pan** | 相机 `tx,ty` | 否 | 截距 `b` 变 | 严格互逆 | **改变当前几何映射的原点 / 视口** |
| 视口 resize | viewport range | 否 | range 跨度 / 端点变 | 重建后严格互逆 | 映射随画布尺寸更新 |
| 镜像切换时相机补偿 / fit-view | 相机 + 方向 | 否 | 显式重设 `T` | 严格互逆 | 观察方向策略的一部分 |
| d3-zoom `scaleExtent/extent/translateExtent` 约束 | 相机约束 | 否 | 限制可取的 `T` 集合 | 约束后的 `T/V` 仍严格互逆 | 边界限制（推荐层） |
| **图元拖拽 / 缩放手柄 / 编辑坐标** | 文档模型 | **是** | 映射不变，被映射的数据变 | 同一 `V` 绘制与 `V.invert` 拾取，一致 | **改变画布内容的几何**，不是视图操作 |
| 吸附到像素 / 网格并写回模型 | 文档模型 + 编辑约束 | 是（量化） | 映射不变 | 在量化网格上互逆 | 显式编辑约束，需可撤销 |
| `scale.clamp(true)` | 映射本身 | 否 | 域外变为饱和分段映射 | 域内精确；域外 `invert` 只回边界 | **改变可逆性结构** |
| 只在拾取路径夹取指针 / 只在绘制路径夹取坐标 | 接入层 | — | 两条路径使用不同映射 | 路径分叉（实测 25 px 错位） | 错误接法，必须禁止 |
| 退化域 / 零尺寸 range | 配置异常 | — | 映射塌缩为常量 | invert 退化为中点 / 常量 | 需初始化守卫 |

**对题述问题的最终回答：**

- **反向输入域能独立承担镜像变换**：它用一个负斜率仿射映射完成单轴反射，与反向 range 等价、
  与 `invert` 严格互逆，且 d3-scale 的刻度 / 美化 / 夹取 / 复制全链路方向感知；接入时把镜像开关
  实现为 `domain(mirrored ? [hi, lo] : [lo, hi])`，并让 range 保持屏幕正常顺序，即可让图元位置、
  拾取位置、网格位置指向同一几何位置。
- **缩放和平移不破坏互逆**：只要从不可变基比例尺经相机 `rescaleX/Y` 派生唯一的视图比例尺，
  绘制用 `view(g)`、拾取用 `view.invert(pointerLocal)`，二者是同一仿射映射的正逆函数；
  镜像方向与缩放平移任意组合都成立，光标锚定缩放也与方向无关。
- **像素吸附与边界限制是可逆性的两个真实变量**：渲染取整带来有界量化误差；`clamp` 饱和与
  不对称夹取会让互逆在域外失效或产生路径分叉。对策是吸附只放在渲染边界或显式写回模型、
  边界约束优先作用于相机、主映射保持不夹取。
- **网格是映射的消费者而非并行坐标系**：密度可调，位置必须由 tick 值经同一比例尺算出。
- **操作归属清晰**：镜像切换（以及网格密度）只改变观察 / 呈现；缩放、平移、resize 改变活动
  几何映射的参数但保持互逆；拖拽编辑改变的是图元自身的几何坐标；吸附与 clamp 才会改变
  （或量化）可逆性本身。

---

## 10. 落地检查清单

- [ ] 每个轴只有一个线性比例尺来源；`range` 统一为屏幕正常顺序（X 左→右、Y 上→下），
      方向（含 Y 向下约定与镜像）只由 `domain` 端点顺序表达。
- [ ] 镜像开关只翻转 `mirror.x/y` 并重建映射，**不修改图元坐标**；明确切换的轴集合
      （单轴反射 vs 双轴 180°）。
- [ ] 保留不可变 `baseScale`；缩放 / 平移事件中用 `event.transform.rescaleX/Y(base)`
      （或同公式自有相机派生）得到 `viewScale`；不在已派生 scale 上反复派生。
- [ ] 绘制图元、网格线、坐标轴、拖拽预览全部使用当前 `viewScale`；拾取统一使用
      `viewScale.invert(pointerLocal)`。
- [ ] 指针换算与 scale range 同一坐标空间；SVG 用 `getScreenCTM().inverse()` /
      `d3.pointer`，Canvas 明确 DPR 约定；不使用 `offsetX/offsetY` 处理带变换的容器。
- [ ] 拖拽抓取偏移在图形空间计算；`touch-action: none` + Pointer Capture。
- [ ] 渲染像素对齐只作用于输出属性 / 画布栅格化；拾取走未取整映射；若吸附写回模型，
      作为独立可撤销编辑操作。
- [ ] 主映射不开启 `clamp`；视口边界用 d3-zoom 的 `scaleExtent/extent/translateExtent`
      或等价相机约束；图元边界用模型层约束；禁止对指针单独夹取。
- [ ] 网格由 `view.ticks(count)` / `tickValues` 驱动，密度随缩放自适应；
      无独立屏幕间距公式、无额外偏移。
- [ ] 对零宽 / 零高容器、空文档范围、`domain` 两端相等做初始化守卫；
      对 `null/NaN` 图形坐标走 scale 的 `unknown` 语义或在数据层过滤。
- [ ] 加一组回归测试：镜像下 `view.invert(view(g)) ≈ g`、`view(view.invert(p)) ≈ p`；
      镜像 + 缩放 + 平移组合后同样成立；网格 tick 位置等于 `view(t)`；
      镜像切换前后共享图形点满足反射关系。

---

## 附录 A：本次实证的方法与关键数据

- 运行环境：Node.js `v24.14.1`，直接以 ESM 导入仓库 `src/linear.js`（依赖 `d3-array`、
  `d3-interpolate` 由 npm 安装），缩放公式对照 `d3-zoom@3.0.1` 的 `Transform.rescaleX`
  （`node_modules/d3-zoom/dist/d3-zoom.js:57-58`）用真实 `zoomIdentity` 实例执行。
- 仓库测试：`TZ=America/Los_Angeles npx vitest run` → **19 files / 436 tests 全部通过**；
  `test/linear-test.js` 单独运行 **55/55 通过**（不设 `TZ` 时两个 Date 相关用例因时区失败，
  属仓库脚本既定要求）。
- 关键实测输出（摘要）：

| 检查 | 结果 |
|---|---|
| 反向域 vs 反向 range（10 个含域外点） | 最大差 `0` |
| 同轴 domain+range 双反 | 斜率恢复为正，镜像抵消 |
| 反向域 `invert(scale(g))` 往返（g ∈ [-200,300]，步长 0.37） | 最大误差 `5.68e-14` |
| 反向域 `scale(invert(p))` 往返（p ∈ [0,800]，步长 0.13） | 最大误差 `1.21e-13` |
| 镜像 + 相机 `k=2.5,tx=120`：`V(g)≈T(S(g))` | 最大误差 `1.36e-12` |
| 同场景 `V.invert(p)≈S.invert(T.invert(p))` | 最大误差 `4.26e-14` |
| 同场景 view 正逆往返 | 最大误差 `4.05e-13` / `3.51e-14` |
| 镜像拖拽符号：指针 +20 px → 图形 Δg | `-1.1111`（= `-20 / (2.5×7.2)`），且 `V(新g)=指针` |
| `clamp(true)` 反向域 | `scale(-50)=800`、`scale(150)=0`、`invert(900)=0`、`invert(-100)=100`；域内往返误差 `2.13e-14` |
| `rangeRound([0,800])` 量化 | 输出均为整数；`max|invert(round(S(g)))-g| = 0.05`（上界 `0.0625`） |
| 网格密度 2/5/10/20 | 屏幕位置均匀；共享 tick 跨密度位置差 `< 1e-12` |
| 退化 `domain([50,50])` / `range([300,300])` | 映射分别塌缩为常量 `400` / `300`，invert 回中点 `50` |
| 指针越界未夹取 vs 夹取 | 未夹取往返精确（p=-25 ↔ g=103.125）；夹取导致拾取/绘制分叉 `25 px` |
| 镜像切换反射关系 `s_new = 2·T.apply(c/2) − s_old` | 最大误差 `9.09e-13`；`g=0` 位置 220↔2020 互换 |

以上数值可由第 2、5–7 节给出的公式与源码行号独立复算；仓库自带的
`test/linear-test.js` 中反向域 tick（287–309 行）、反向 nice（238–240 行）、
clamp invert（201–202 行）、退化 range invert（85–87 行）用例是长期回归保证。
