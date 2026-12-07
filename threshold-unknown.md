# threshold-unknown.md — 阈值比例尺正向着色与图例反查的可逆性分析及接入方案

- 仓库 / 版本：`d3-scale@4.0.3`（分支 `task/502`，HEAD `69056cd`，含 #290「Diverging scale should treat null input as unknown」）
- 分析对象：`src/threshold.js`（`scaleThreshold`）、`src/init.js`、`test/threshold-test.js`
- 验证环境：Node `v24.14.1`；`corepack pnpm install --frozen-lockfile` 后，`TZ=America/Los_Angeles corepack pnpm vitest run` 全量 **19 个测试文件 / 436 个用例全部通过**；另用 Node ESM 脚本直接导入 `src/threshold.js` 对下文每条行为断言做了实测（断言全部通过）。
- 日期：2026-12-07

---

## 1. 结论（TL;DR）

1. **正向着色与反向筛选只在「等级 / 区域集合」层面互为逆操作，不可能在原始数值层面互逆**——分级本身就是多对一量化，同一区间内的具体数值在着色时已被丢弃，这是设计目的而非缺陷。
2. 但图例点击若通过 **颜色字符串反查** `scale.invertExtent(color)` 来恢复区间，则它**不是普遍可靠的逆操作**。该 API 的实现是 `range.indexOf(y)` 的**首次匹配**（`src/threshold.js:23`），并且：
   - 不感知 `n = min(domain.length, range.length - 1)` 的可达性截断；
   - 颜色重复时只返回第一个同色等级的区间；
   - 不经过 `unknown` 通道，也不做颜色归一化；
   - 查不到时返回 `[undefined, undefined]`，与「命中死颜色」同形，且 API 不抛错、不返回 `null`。
3. 题设设计稿允许的两个自由度——**多个等级共用一种颜色**、**只显示部分等级**——恰好破坏颜色反查所需的「颜色 ↔ 等级一一对应」前提；再叠加阈值数 / 颜色数错配、`null` 等无效输入走 `unknown`、DOM 颜色序列化差异，现状写法会出现**漏选区间、错绑档位、静默空选或把无效输入误当实际等级**。
4. **可达等级数**由阈值数 `m = domain.length` 与颜色数 `r = range.length` 共同决定：

   ```
   n = min(m, r - 1)
   可达等级数 L = n + 1 = min(m + 1, r)
   实际生效阈值数 = n；被忽略阈值数 = m - n；不可达（死）颜色数 = r - (n + 1)
   ```

   颜色少于「阈值 + 1」时，尾部阈值被二分搜索的上界 `n` 忽略，最后一个颜色吞并一大段尾部值域；颜色多于「阈值 + 1」时，尾部颜色永远不会被 `scale(x)` 产出。
5. **颜色重复后，区间信息丢失在「等级索引 → 颜色」这一多对一投影处**：颜色值只携带颜色相等类，不再携带等级索引与相邻阈值边界；`indexOf` 用「第一个同色项」武断消歧。若重复等级不相邻，该颜色的真实值域是**多个不相交区间的并**，而 `invertExtent` 只能返回单个区间。
6. **推荐接入方案（不改任何现有着色结果）**：地图渲染路径继续调用同一个 `scale(value)`；图例改为从 `domain()/range()/unknown()` **只读派生「等级描述符」** `{ id, kind, index, color, extent }`，点击事件携带描述符身份而不是回读颜色；筛选使用与 `bisectRight` 半开约定一致的谓词；重复色解析为「描述符数组 + 区间并集」；`unknown` 独立成项；任何解析不到描述符的点击进入**显式 invalid 状态**，绝不把 `[undefined, undefined]` 或撞色结果送入筛选。

---

## 2. 现有实现的精确语义

核心代码（`src/threshold.js`）：

```js
var domain = [0.5],
    range  = [0, 1],
    unknown,
    n = 1;

function scale(x) {
  return x != null && x <= x ? range[bisect(domain, x, 0, n)] : unknown; // :11
}

scale.domain = function(_) {
  return arguments.length
    ? (domain = Array.from(_), n = Math.min(domain.length, range.length - 1), scale) // :15
    : domain.slice();
};

scale.range = function(_) {
  return arguments.length
    ? (range = Array.from(_), n = Math.min(domain.length, range.length - 1), scale) // :19
    : range.slice();
};

scale.invertExtent = function(y) {
  var i = range.indexOf(y);          // :23 严格相等、只取第一个
  return [domain[i - 1], domain[i]]; // :24 不使用 n，不区分可达性
};

scale.unknown = function(_) {
  return arguments.length ? (unknown = _, scale) : unknown;
};
```

记阈值 `d₀ < d₁ < … < d_{m-1}`（**升序是调用方责任，scale 不排序 domain**），颜色 `c₀ … c_{r-1}`。`bisect` 来自 d3-array，即 `bisectRight`：返回「保持有序时 `x` 的插入点（位于相等元素右侧）」。因此阈值点本身归入**上一档**（`test/threshold-test.js:9` 锁定：默认域 `[0.5]` 时 `scale(0.5) === 1`）。

`scale(x)` 的真实分档（注意二分搜索上界就是 `n`，实际只比较前缀 `domain[0..n-1]` 这 `n` 个阈值）：

| 档位 `j` | 正向命中条件（真实着色语义） | 颜色 |
|---|---|---|
| `0` | `x < d₀` | `c₀` |
| `1 ≤ j ≤ n-1` | `d_{j-1} ≤ x < d_j` | `c_j` |
| `n`（末档） | `n=0` 时所有可排序 `x`；否则 `x ≥ d_{n-1}`（**上界为 +∞**） | `c_n` |
| —（旁路） | `x == null`（null/undefined）或 `!(x <= x)`（NaN/不可排序） | `unknown`（默认 `undefined`） |

而 `invertExtent(y)` 按 `range.indexOf(y)` 的下标 `i` 机械返回名义区间 `[d_{i-1}, d_i]`（越界下标取到 `undefined`，语义上即 ±∞）。它与上表在「规范对齐」时吻合，但在以下三种情况下偏离真实着色：

- **颜色不足（`n = r-1 < m`）**：对可达末色 `c_n`（`i=n`），它返回 `[d_{n-1}, d_n]`，上界是第一个**被忽略**的阈值 `d_n`；真实末档却是 `[d_{n-1}, +∞)`。
- **颜色过剩（`n = m`，`i > n` 的死颜色）**：`i ≥ m+1` 时 `d_{i-1}`、`d_i` 都越界为 `undefined`，返回 `[undefined, undefined]`。
- **颜色不在 range（含 unknown 色、DOM 归一化后不等的色串）**：`indexOf` 返回 `-1`，`[d_{-2}, d_{-1}]` 同样是 `[undefined, undefined]`。

无效输入的判定 `x != null && x <= x` 与 #290 给 diverging 修的是同一类问题：`null`/`undefined`/`NaN` 必须走 `unknown`，不得落进任何阈值档（threshold 早有此行为，`test/threshold-test.js:23-29` 锁定 `undefined/NaN/null → undefined`）。

---

## 3. 正向着色与反向筛选能否互为逆操作

### 3.1 两个层面的「逆」

设正向函数 `F(x) = scale(x)`。每个等级 `j` 的值域纤维是区间 `C_j = { x : F(x) = c_j }`，无效输入集合 `U = { x : 不可排序 } ↦ unknown`。

- **数值级逆**：`F⁻¹(c_j)` 作为单个数值不存在——同一区间内 `0.2` 与 `0.4` 在 `domain([1/3, 2/3])` 下都映射到 `"b"`（`test/threshold-test.js:13-21`）。任何图例都无法恢复原始值。这不是 bug，分级地图的图例本来就只承诺区间。
- **分类 / 集合级逆（图例筛选的真实需求）**：点击一个图例项后，筛选器应选出 `⋃_{j∈J} C_j`（若含 unknown 项再并上 `U`）。只要点击事件能拿到**正确的等级下标集合 `J`**，反向筛选与正向着色就在「区域等级分类」上互逆：

  ```
  对任意可排序 x：  matches(x, level(j))  ⇔  scale(x) === range[j]
  对任意无效 x：    matches(x, unknown)   ⇔  scale(x) === unknown
  ```

  于是「着色为某色的区域集合」与「点该图例筛出的区域集合」严格相等。

### 3.2 为什么「按颜色调 `invertExtent`」只是有条件的逆

现行常见接法是 `const [lo, hi] = scale.invertExtent(swatchColor)` 然后按 `lo ≤ value < hi` 过滤。它等价于 `J = { range.indexOf(color) }`，且区间用的是名义 `[d_{i-1}, d_i]`。它成为正确逆操作需要**同时**满足：

1. `r = m + 1`（阈值与档位一一对齐，`n = m`，无截断）；
2. 被点颜色在**可达前缀** `range[0..n]` 中**唯一**（无重复色）；
3. 点击拿到的颜色串与 `range` 中的 token **严格相等**（同一写法、同一色彩空间 / 透明度表示）；
4. 该颜色不是 `unknown` 旁路色；
5. 调用方把 `undefined` 边界正确解释为 ±∞，并采用与 `bisectRight` 一致的「下界含、上界不含」约定。

题设设计稿明确允许「多等级共用一种颜色」与「只显示部分等级」，第 2 条与图例身份承载方式不再有保证；数量错配、unknown 撞色、DOM 取色归一化则分别击穿第 1、4、3 条。**因此：现状的颜色反查写法在题设自由度下不能保证互为逆操作；把图例身份改为显式等级描述符后，交互层面可以恢复严格的集合级互逆，且不需要改动正向比例尺。**

---

## 4. 可达等级如何受阈值数与颜色数量影响

公式见 §1。实测计数表（脚本直接调用真实 `src/threshold.js` 验证）：

| 阈值数 `m` | 颜色数 `r` | `n=min(m,r-1)` | 可达等级 `L=n+1` | 生效阈值 | 被忽略阈值 `m-n` | 死颜色 `r-(n+1)` | 说明 |
|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 2 | 1 | 2 | 1 | 0 | 0 | 默认形态，完全对齐 |
| 3 | 4 | 3 | 4 | 3 | 0 | 0 | 标准 `r=m+1`，`invertExtent` 全档精确 |
| 5 | 3 | 2 | **3** | 2 | **3** | 0 | 颜色不足：后 3 个阈值失效，尾档吞并 |
| 2 | 4 | 2 | 3 | 2 | 0 | **1** | 颜色过剩：`range[3]` 永不产出 |
| 5 | 8 | 5 | 6 | 5 | 0 | 2 | 颜色过剩：`range[6..7]` 为死色 |
| 0 | 1 | 0 | 1 | 0 | 0 | 0 | 空 domain 边界：所有可排序值归唯一档 |

### 4.1 对齐情形 `r = m + 1`（可逆的基准）

`domain([10,20,30])` + `range(["#f00","#0f0","#00f","#000"])` 实测，四个颜色的 `invertExtent` 与逐值集合回环完全相等：

```
invertExtent(#f00) = [undefined, 10]  → 命中 [0, 5, 9.999]
invertExtent(#0f0) = [10, 20]         → 命中 [10, 10.0001, 15, 19.999]（x=10 归本档）
invertExtent(#00f) = [20, 30]         → 命中 [20, 20.0001, 25, 29.999]（x=20 归本档）
invertExtent(#000) = [30, undefined]  → 命中 [30, 31, 40, 50, 60]（x=30 归本档）
```

这是「颜色唯一 + 数量对齐」下集合级互逆成立的实证。

### 4.2 颜色不足 `r < m + 1`：尾部阈值被静默截断，反查区间错误

`domain([10,20,30,40,50])` + `range(["a","b","c"])`（`m=5, r=3, n=2`）实测：

```
scale(0)→a  scale(9)→a  scale(10)→b  scale(19)→b
scale(20)→c  scale(29)→c  scale(30)→c  scale(39)→c
scale(40)→c  scale(50)→c  scale(60)→c     # 阈值 30/40/50 完全不参与
invertExtent("a") = [undefined, 10]      # 正确
invertExtent("b") = [10, 20]            # 正确
invertExtent("c") = [20, 30]             # 与真实着色类 [20, +∞) 不符！
```

即：正向把所有 `x ≥ 20` 合并给 `c`（包括本该被 `30/40/50` 切开的三段），反向却返回 `[20,30)`。按该 extent 筛选会**漏掉 `[30,+∞)` 的整片区域**。根因是 `invertExtent` 直接用下标 `i=2` 取 `domain[2]=30` 当上界，完全不知道比例尺内部把搜索上界截到了 `n=2`。

### 4.3 颜色过剩 `r > m + 1`：存在不可达死颜色

`domain([10,20])` + `range(["a","b","c","d"])`（`m=2, r=4, n=2`）实测：

```
scale(0)→a  scale(10)→b  scale(20)→c  scale(30)→c     # "d" 从未出现
invertExtent("d")    = [undefined, undefined]          # 死颜色
invertExtent("nope") = [undefined, undefined]          # 根本不在 range
```

若图例直接遍历 `scale.range()` 生成色块，就会渲染出地图上永远不会出现的 `d` 色块；点击它与点击一个不存在的颜色得到完全相同的「空对」，调用方无法区分「这是一个配置了但不可达的等级」与「传入了非法颜色」。

### 4.4 颜色重复与数量正交

即使 `r = m+1` 完全对齐，只要 `range` 内有相同 token，可达的**等级数仍是 `L`**，但可区分的**颜色数 `D` 下降**：`D = |{ range[0..n] 中不同值 }| ≤ L`。设计稿「多个等级共用一种颜色」正是这种情况，见下节。

---

## 5. 颜色重复后，区间信息在哪里丢失

### 5.1 丢失发生在「等级索引 → 颜色」的投影（商化）这一步

信息链路上每个等级 `i` 原本携带两份信息：区间 `I_i`（由相邻阈值界定）与颜色 `c_i`。着色只保留 `c_i = range[i]`：

```
等级 i  ──(range[i])──▶  颜色 c
I_i、阈值边界 d_{i-1}/d_i、索引 i        颜色相等类 G(c) = { j : range[j] === c }
        ▲ 投影是多对一；重复色导致碰撞
        └── invertExtent 用 indexOf 取 min G(c)，只恢复 i_min = 首个同色项
```

颜色值本身无法区分 `G(c)` 中的不同等级；`indexOf` 的「第一个」是一个**任意消歧规则**，不是从数据中恢复的。被丢弃的是：

1. **其余同色等级的索引与其区间边界**——这些阈值在地图上已被同色覆盖，图面没有任何视觉线索；
2. **颜色类的完整值域（可能是不相交并）**。实测 `domain([10,20])` + `range(["red","blue","red"])`：

   ```
   正向：  0,5 → red；10,15 → blue；20,25,30 → red
   真实 red 颜色类 = {0, 5} ∪ {20, 25, 30} = (-∞,10) ∪ [20,+∞)   # 两个不相交区间
   invertExtent("red") = [undefined, 10]                          # 只恢复第一段
   用反查区间筛选得到 {0, 5}，漏掉 {20,25,30}                     # 实测断言
   ```

   单个 `[lo, hi]` 结构连「并集」都表达不了；相邻重复（如 `["a","a","b"]` 的前两档）虽可合并成一个连续区间，但 `invertExtent` 仍只返回第一档的窄区间 `[undefined,d₀]`，而非合并后的 `[undefined,d₁)`。
3. **图例渲染方式对丢失的放大**：
   - 若图例按**等级逐行**渲染（设计稿的等级表天然如此，允许两行同色），DOM 行节点本来持有行身份；只要用 `data-id` / 闭包把索引带到点击处理，信息就没有丢。**真正丢信息的是「点击后又去读颜色字符串反查」这一步**——把节点上已有的身份弃之不用。
   - 若图例按**颜色去重**成一个色块，色块与等级是 `1:N`，正确语义必须是 `⋃_{j∈G(c)} I_j`，需要显式分组，`invertExtent` 给不了。

### 5.2 颜色词法 / 序列化差异是另一条「 lookup 失败」通道

`indexOf` 是字符串严格相等。生产环境图例点击拿到的颜色往往来自 `getComputedStyle(el).backgroundColor` 或 SVG `fill` 的序列化结果，与 `range` 里的手写 token 不同写法：

```
range = ["#ff0000", "#00ff00"]
invertExtent("#f00")            → [undefined, undefined]   # 简写 ≠ 完整 hex
invertExtent("rgb(255, 0, 0)")  → [undefined, undefined]   # CSS 计算值格式
```

实测 `d3-color@3.1.1` 可把 `#f00`、`#ff0000`、`red`、`rgb(255, 0, 0)` 统一归一为 `rgb(255, 0, 0)`，对不可解析字符串返回 `null`；`rgba(...)` 会保留 alpha。**建表与点击必须使用同一个归一化函数**，否则同色也匹配不上。

### 5.3 `unknown` 旁路与撞色：无效输入被误当实际等级的直接路径

- `null / undefined / NaN` 不经过 `range`，直接返回 `unknown`（默认 `undefined`，在 SVG 中表现为 fill 属性被移除 / 继承默认填充）。
- 若配置了 `unknown("#ccc")` 而 `#ccc` **不在 range**：`invertExtent("#ccc")` 仍是 `[undefined, undefined]`——反查不到，图例若给「无数据」色块也走颜色反查就会落空。
- 更危险的是**撞色**：`range = ["#ccc", "b", "c"]` 且 `unknown = "#ccc"` 时实测：

  ```
  scale(null) === "#ccc"                       # 缺失输入被染成与第 0 档相同的颜色
  invertExtent("#ccc") === [undefined, 10]     # 颜色反查把它绑到实际第 0 档
  ```

  于是点这个颜色，筛选出的是「`x < 10` 的区域」而**不是**「无数据区域」——无效输入被误当作某个实际等级，正是本任务要求杜绝的情形。这与 #290 在 diverging 上修复的原则一致：**null 必须显式走 unknown 语义，不能混入任何数值档位。**

### 5.4 `[undefined, undefined]` 的语义过载

`invertExtent` 在「颜色不在 range」「命中死颜色下标」时都返回同一对 `[undefined, undefined]`。朴素调用方有两种错误处理：

- 直接进谓词 `value >= undefined && value < undefined`：比较结果为 `false`，**静默筛出空集**，用户看到「点了没反应」；
- 自行把 `undefined` 当 ±∞：两个边界都无界，**退化为全选**，把无效点击当成「显示全部」。

两种行为都把「无效输入」错误地映射成了某个确定的筛选结果。

---

## 6. 可逆性判定矩阵

| # | 场景 | 正向着色 | 颜色反查 `invertExtent` | 集合级互逆？ | 实测后果 |
|---|---|---|---|---|---|
| 1 | `r=m+1`、颜色唯一、图例项绑定自身索引或色串严格一致 | 每档独立颜色 | 精确 `I_i` | ✅ 成立 | §4.1 回环集合相等 |
| 2 | `r=m+1` 但相邻等级共用色 | 同色档合并 | 仅首个同色档区间 | ❌ | 漏掉其余同色档区域 |
| 3 | 重复色且不相邻（`[red,blue,red]`） | 颜色类为不相交并 | 仅首档单区间 | ❌ 严重漏选 | red 类 5 个样本，反查只选 2 个（§5.1） |
| 4 | 只显示部分等级，每项携带自身等级身份 | 全部等级照常着色 | 不依赖颜色反查 | ✅ | 显示子集逐项精确可逆；隐藏档仅无入口 |
| 5 | 只显示部分等级，但点击靠颜色反查；可见色与未显示档重复 | 颜色类含隐藏档 | `indexOf` 落到首个（可能是隐藏）档 | ❌ 错档 | 筛选区间与着色集合不一致 |
| 6 | `r < m+1` 颜色不足 | 尾档吞并被忽略阈值 | 尾档 extent 被截到 `d_n` | ❌ | `m=5,r=3` 时 `c` 真实为 `[20,∞)`，反查 `[20,30)`（§4.2） |
| 7 | `r > m+1` 颜色过剩 | 尾部颜色不可达 | 死色 → `[undefined,undefined]` | ⚠️ 空结果 | 遍历 range 会产出无效图例块（§4.3） |
| 8 | `null/NaN` → 默认 `unknown=undefined` | 返回 `undefined` | 无对应 range 项 | ⚠️ 需显式 unknown 项与兜底配色 | 否则无效数据无定义视觉 |
| 9 | `unknown` 颜色与某 range 色相同 | 缺失值并入该色 | 反查绑定到该实际档 | ❌ 无效输入误当实际等级 | `#ccc` 撞色实测（§5.3） |
| 10 | 点击色来自 DOM 计算值 / 简写 / 命名色 | 地图用 range 原始 token | 严格 `indexOf` 失败 | ❌ 空选 | `#f00`、`rgb(255,0,0)` 均失败（§5.2） |

---

## 7. 图例接入方案：保留现有着色，身份与颜色解耦

### 7.1 原则

1. **正向链路零改动**：地图仍用现有 `scale`（同一 `domain/range/unknown`）执行 `path.attr("fill", f => scale(f.value))`；不调整 palette、不去重、不重排阈值。
2. **图例模型是 scale 的只读派生**：可达档位、区间、颜色全部从 `domain()/range()/unknown()` 计算，与 `src/threshold.js` 的 `n` 公式保持同式，杜绝另起一套对齐规则。
3. **身份随图例节点走**：每个可点击项持有稳定 `id` 与完整描述符；颜色只是展示样式。点击处理**不再调用 `invertExtent` 反查颜色**（该 API 保留给唯一色规范场景的调试 / 测试）。
4. **重复色显式分组、区间取并集**；**unknown 独立成项**，永不走颜色匹配（即使颜色撞车）。
5. **无效输入是显式状态**：解析不到描述符时不改变筛选、给出可访问的错误反馈；「清除筛选」与「无效点击」是两个不同动作。
6. 筛选只作用于**可见性 / 强调层**（class、opacity 或数据过滤），不重新着色——现有着色结果在任何交互下都保持不变。

### 7.2 参考实现：图例模型 + 归一化 + 安全谓词

以下逻辑与 §8 验证脚本中断言通过的原型等价：

```js
// legend-model.js —— 从 threshold scale 只读派生图例模型
// d3-color 已在 d3-scale 的依赖树中；若 palette 只有 hex，也可自写 hex/rgb 归一化
import {color as d3Color} from "d3-color";

export function buildLegendModel(scale) {
  const domain = scale.domain();
  const range = scale.range();
  const n = Math.min(domain.length, range.length - 1); // 与 src/threshold.js:15/19 同式

  const levels = [];
  for (let i = 0; i <= n; i++) {
    levels.push({
      id: `bin:${i}`,                 // 稳定身份，与颜色字符串无关
      kind: "bin",
      index: i,
      color: range[i],                // 与地图 scale(x) 取色同源、同序
      extent: [
        i === 0 ? null : domain[i - 1],
        i === n ? null : domain[i]   // 末档上界恒为 +∞（含 r<m+1 的截断情形）
      ]
    });
  }

  const unknownColor = scale.unknown();
  const unknownItem = unknownColor === undefined
    ? null
    : {id: "unknown", kind: "unknown", color: unknownColor};

  return {
    levels,
    unknown: unknownItem,
    byId: new Map(levels.map((l) => [l.id, l])),
    // 归一化颜色键 -> 所有共享该颜色的可达等级（重复色可能有多项）
    groupsByColor: groupLevelsByColor(levels)
  };
}

// 建议用 d3-color 归一化；只支持 hex 时也可自写 hex/rgb 归一化
export function normalizeColor(c) {
  if (c == null) return null;
  const parsed = d3Color(c); // 接受 #f00 / #ff0000 / red / rgb(...) / rgba(...)
  return parsed ? parsed.formatRgb() : null; // 不可解析 -> null（无效）
}

function groupLevelsByColor(levels) {
  const groups = new Map();
  for (const level of levels) {
    const key = normalizeColor(level.color);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(level);
  }
  return groups;
}

// 外部只给得出颜色字符串时的解析入口：0 个命中即无效颜色
export function resolveColor(model, clickedColor) {
  const key = normalizeColor(clickedColor);
  if (key === null) return [];
  return model.groupsByColor.get(key) ?? [];
}

// 与 src/threshold.js:11 的有效性判定完全对齐
const isOrderable = (x) => x != null && x <= x;

// 半开区间 [lo, hi)，null 表示无界；阈值点归上一档（bisectRight 约定）
export function matchesDescriptor(x, d) {
  if (d.kind === "unknown") return !isOrderable(x); // null / undefined / NaN / 不可排序
  if (!isOrderable(x)) return false;               // 无效输入永不落入实际等级
  const [lo, hi] = d.extent;
  return (lo === null || x >= lo) && (hi === null || x < hi);
}

export function makeFilter(descriptors) {
  return (x) => descriptors.some((d) => matchesDescriptor(x, d)); // 多选 = 区间并集
}
```

等价性（已用脚本断言）：对任意样本值，`matchesDescriptor(x, model.levels[i])` 与 `scale(x) === range[i]` 同真同假；重复色分组的并集谓词选出的集合与 `scale(x) === 该色` 的区域集合逐一相等；`unknown` 描述符恰好捕获 `null/undefined/NaN`。

### 7.3 三种图例形态的接入方式

**形态 A —— 逐等级图例（首选；天然支持「只显示部分等级」）**

图例按设计稿给出的等级子集渲染，每个等级一个按钮，即使颜色与相邻行相同也各自成项（身份由 `id` / 标签 / `aria-label` 承载，必要时加边框或 tooltip 区分同色行）：

```js
const model = buildLegendModel(scale);
const visibleIds = new Set(["bin:0", "bin:2"]); // 设计稿规定展示的等级；缺省展示全部可达档

const selected = new Set(); // 存放 descriptor id

d3.select("#legend")
  .selectAll("button.legend-item")
  .data(model.levels.filter((l) => visibleIds.has(l.id)), (d) => d.id)
  .join("button")
  .attr("class", "legend-item")
  .attr("data-id", (d) => d.id)
  .attr("aria-pressed", false)
  .attr("aria-label", (d) => `等级 ${d.index + 1}：${formatExtent(d.extent)}`)
  .html((d) => `<span class="swatch" style="background:${d.color}"></span>
                <span class="legend-label">${formatExtent(d.extent)}</span>`)
  .on("click", (event, d) => {
    selected.has(d.id) ? selected.delete(d.id) : selected.add(d.id);
    d3.select(event.currentTarget).attr("aria-pressed", selected.has(d.id));
    applyFilter();
  });

// 「无数据 / unknown」单独一个按钮，id 固定为 "unknown"，不参与颜色匹配
if (model.unknown) { /* 渲染 <button data-id="unknown">，色块用 model.unknown.color */ }

function applyFilter() {
  const descriptors = [...selected].map((id) =>
    id === "unknown" ? model.unknown : model.byId.get(id)).filter(Boolean);

  if (descriptors.length === 0) {
    mapPaths.classed("is-filtered-out", false); // 无选中 = 显示全部（显式清除）
    return;
  }
  const keep = makeFilter(descriptors);
  mapPaths.classed("is-filtered-out", (f) => !keep(f.value)); // 只改可见性，不改 fill
}
```

要点：图例可见子集与比例尺可达性是两件事——未展示的等级在地图上仍正常着色，只是没有图例入口；筛选时选中集合只包含用户点过的描述符。代码中的 `formatExtent(extent)` 是纯展示辅助，把 `[lo, hi]`（`null` 表示无界）格式化为「`< 10`」「`10 – 20`」「`≥ 20`」之类的文案，不参与筛选逻辑。

**形态 B —— 按颜色去重的图例（设计稿要求一色一块时）**

用 `model.groupsByColor` 渲染去重色块，块上记录归一化键；点击后取整组描述符，筛选是组内所有区间的并：

```js
for (const [colorKey, levels] of model.groupsByColor) {
  // 渲染一个色块；data-color-key = colorKey；标签可列出该色覆盖的所有区间
  swatch.on("click", () => activateDescriptors(levels));
}
```

实测 `["red","blue","red"]` 场景下，`red` 组解析为 `[bin:0, bin:2]`，并集谓词对样本 `[0,5,10,15,20,25,30,null]` 选出 `[0,5,20,25,30]`，与地图上所有红色区域完全一致；若只点其中一个等级行（形态 A），则精确选出 `[0,5]`。

**形态 C —— 静态 / 第三方图例只能回传颜色字符串**

在边界做归一化 + 白名单分组解析，走统一入口；**不要**把回传颜色直接交给 `scale.invertExtent` 生成谓词：

```js
function activateFromColor(clickedColor) {
  const hits = resolveColor(model, clickedColor);
  if (hits.length === 0) return reportInvalid(clickedColor); // 见 7.4
  activateDescriptors(hits);                                // 1 个=单档；多个=同色并集
}
```

若存量代码短期无法替换 `invertExtent`，至少加两道闸门：(a) 校验 `n === domain.length`（无截断）；(b) 校验 `range.indexOf(y) === range.lastIndexOf(y)`（颜色唯一）。任一不满足即改走描述符模型，不得使用其返回区间。

### 7.4 无效输入的显式状态机（满足「无效输入不会被误当作某个实际等级」）

图例激活统一分为三种结果：

```js
function activateLegend(payload) {
  let descriptors;
  if (payload?.kind === "id") {                 // 形态 A：节点自带身份
    descriptors = payload.id === "unknown"
      ? (model.unknown ? [model.unknown] : [])
      : [model.byId.get(payload.id)].filter(Boolean);
    if (descriptors.length === 0) return reportInvalid(`未知图例 id: ${payload.id}`);
  } else if (payload?.kind === "color") {      // 形态 B/C：只有颜色
    descriptors = resolveColor(model, payload.color);
    if (descriptors.length === 0)
      return reportInvalid(`颜色未对应任何可达等级: ${String(payload.color)}`);
  } else {
    return reportInvalid("图例载荷缺失或格式错误"); // null / undefined / 非字符串等
  }
  toggleGroup(descriptors);
}

function reportInvalid(reason) {
  // 关键：不修改 selected、不调用筛选、不把 [undefined,undefined] 当区间
  console.warn("[legend] invalid activation:", reason);
  d3.select("#legend-status").text("未找到该图例对应的等级，筛选未变更").attr("role", "alert");
  // 可选：给被点节点一个短暂的错误态样式；不要自动选中任何档位
}
```

配套约束：

- **注册表随 scale 生命周期重建**：每次 `domain()/range()/unknown()` 或替换 scale 后重新 `buildLegendModel` 并重绘图例；过期节点的 `data-id` 在注册表中查不到 → 走 invalid，而不是沿用旧区间。
- **只注册可达档**（下标 `0..n`）与显式 `unknown`；`range[n+1..]` 死颜色不生成图例项；外部传入死色 / 不可解析色 → `resolveColor` 返回空 → invalid。
- **unknown 项永远用 id 通道**：渲染时 `data-id="unknown"`，点击走 `kind:"id"` 分支；即使 `unknown` 颜色恰好等于某个 bin 颜色也不会撞绑（§5.3 的撞色问题在结构上被消除）。
- **建议显式配置 `scale.unknown("#e5e7eb")` 之类的缺失色**，让 null 数据有确定的视觉桶；否则 `scale(null)` 为 `undefined`，着色依赖 SVG 默认行为，也没有合法的 unknown 图例项可接。
- **区分「无效点击」与「清除筛选」**：清除由专门按钮或再次点击已选组触发，状态回到 `selected = 空` → 显示全部；invalid 点击保持原筛选不变并给出反馈。
- **可访问性**：色块之外保留文字区间标签与 `aria-pressed`；颜色不是唯一信息载体（设计稿本身有等级文案）。
- 若还需要「点击地图区域反向高亮图例」，同样用 `scale(value)` 的结果映射到 `bin:<index>`（或重算 `bisect`），不要用区域填充色反查。

### 7.5 落地后的数据一致性自检

可在应用中加一条开发期断言（与 §8 实验同构）：

```js
for (const f of features) {
  const color = scale(f.value);
  const descriptor = model.levels.find((l) => l.color === color)
                  ?? (model.unknown && color === model.unknown.color ? model.unknown : null);
  console.assert(descriptor, "着色结果必须能在图例模型中找到描述符", f, color);
}
```

注意重复色时 `find` 只取首个，自检应使用 `groupsByColor` 的完整分组或直接比较 `scale(f.value)` 与谓词；正式的集合等价性以 §7.2 的 `matchesDescriptor` 为准。

---

## 8. 验证记录与复现实验

**环境与基线**

```bash
corepack pnpm install --frozen-lockfile
TZ=America/Los_Angeles corepack pnpm vitest run
# Test Files  19 passed (19)；Tests  436 passed (436)
```

> 注：直接运行 `vitest run` 而不带 `TZ=America/Los_Angeles` 时，`linear/log/pow` 中 6 个涉及 `new Date(y, 0, 1)` 数值化的用例会因本机时区非洛杉矶而失败，与本次分析无关；`package.json` 的 `test` 脚本固定了该时区。`test/threshold-test.js` 8/8 通过。

**行为实测摘要**（Node v24 ESM 直接导入 `src/threshold.js`，全部 `assert` 通过）：

| 编号 | 验证的结论 | 关键实测结果 |
|---|---|---|
| A | 规范对齐 + 唯一色时集合级互逆 | 4 个颜色的 `invertExtent` 区间筛选集合与 `scale(x)===色` 集合逐一 `deepStrictEqual`；`x=10/30` 归上一档 |
| B | 重复色 + `indexOf` 首匹配丢区间 | `range(["red","blue","red"])`：red 真实类 `[0,5,20,25,30]`，`invertExtent("red")=[undefined,10]` 只选出 `[0,5]` |
| C | 颜色不足导致截断且反查区间错误 | `m=5,r=3`：`scale(50)="c"`；`invertExtent("c")=[20,30]`，真实类为 `[20,+∞)` |
| D | 颜色过剩产生死色与空对歧义 | `m=2,r=4`：`"d"` 不可达；`invertExtent("d")` 与 `invertExtent("nope")` 均为 `[undefined,undefined]` |
| E | unknown 旁路与撞色误绑 | `unknown="#ccc"` 时 null/undefined/NaN 均得 `#ccc`；若 `range[0]="#ccc"`，`invertExtent("#ccc")=[undefined,10]` |
| F | 颜色串序列化不等价 | `#f00`、`rgb(255, 0, 0)` 对 `["#ff0000","#00ff00"]` 反查均得 `[undefined,undefined]`；`d3-color` 归一后可命中 |
| G | 描述符模型 + 分组 + 安全谓词正确 | red 组解析为 `[bin:0,bin:2]`，并集筛选精确得到 `[0,5,20,25,30]`；非法色组为空且匹配 0 项；unknown 谓词捕获全部 null/undefined/NaN；归一化 DOM 色串命中 `bin:0` |
| H | 可达等级计数公式 | 覆盖 `(m,r)=(1,2),(3,4),(5,3),(2,4),(5,8),(0,1)`，与 §4 表格一致 |

**复现方式**：将 §7.2 的 `buildLegendModel / normalizeColor / resolveColor / matchesDescriptor` 与一个遍历上述场景的断言脚本放在仓库外目录（如 `/tmp/threshold-verify/`），通过绝对路径 `import threshold from "<项目根>/src/threshold.js"` 即可让其内部的 `d3-array` 裸导入按 `src/` 位置解析到项目 `node_modules`；运行 `node verify.mjs` 应输出 `ALL ASSERTIONS PASSED`。

---

## 9. 给实现者的最小迁移清单

1. 保持地图填色代码与 `threshold()` 配置不变；如需缺失数据兜底，补一个显式 `.unknown(<中性色>)`。
2. 新增只读 `buildLegendModel(scale)`（§7.2），所有图例渲染与点击解析改走它。
3. 逐等级图例用 `data-id` + 闭包绑定描述符；去重图例用 `groupsByColor` 的整组并集；外部颜色入口先 `normalizeColor` 再 `resolveColor`。
4. 筛选谓词统一用 `matchesDescriptor`（半开区间、null 无界、无效输入不进 bin、unknown 独立）。
5. 点击解析失败走 `reportInvalid`：不改选择、不筛选、给 `role="alert"` 反馈；清除筛选单独实现。
6. 为图例模型补单测：重复相邻 / 不相邻色的并集、`r<m+1` 末档上界为 `null`、`r>m+1` 死色不进模型、非法色 / null 载荷 → 空组、unknown 撞色仍走 unknown 描述符。
7. 可选的库层面后续：为 `scaleThreshold` 增加返回全部可达档 `{index, color, extent}` 的 `levels()`（或让 `invertExtent` 接受等级下标 / 返回全部同色 extent），从 API 侧消除「首匹配 + 不感知 n」的陷阱；本方案不依赖该上游改动即可落地。
