# `continuous` 比例尺 `nice()` 对域端点的修改分析

分析对象：`d3-scale@4.0.3`（工作区当前分支 `task/510`），依赖 `d3-array@3.2.5`。
所有数值结论均通过在本仓库 `src/` 上直接运行脚本实测得到（脚本方法见文末 §10）。
行号均指当前工作区文件。

---

## 0. 结论速览

| 问题 | 结论 |
|---|---|
| nice 如何改端点 | 只改**首尾两个端点**（按数值的最小/最大值），中间 poly 断点原样不动；降序域通过**交换槽位下标**而非交换值来保持顺序。 |
| 反向域是否保持原顺序 | **是**。升序域仍升序，降序域仍降序，`nice` 从不翻转方向（覆盖 1e-12…1e12 的 225 个取值 × 双向域 × 9 种 count，约 45 万组，0 次翻转）。 |
| 重复调用影响 | **数值分支（linear/pow/symlog）与日期分支的"按 count 选步长"路径不幂等**：有一类域第二次 `nice()` 会把端点再往外扩（甚至从 `[0.0006,0.0008]` 跳到 `[0,0.001]`）。log 分支与"显式 interval"的 time 分支幂等。 |
| nice 后 forward/invert 一致性 | **端点级一致**：新端点恒映射到 range 端点，`invert(range端点)` 还原新端点（linear/pow/symlog/time 精确；log 有 ~4e-16 相对误差）。range 本身不被 `nice` 改动。 |
| 日期/数值分支是否同一契约 | **共享同一套端点重写契约**（`src/nice.js`：低端 `floor`、高端 `ceil`、交换槽位、中间不动）；但 ①`count` 的语义不同（数值=步长提示，日期=间隔选择提示，log=完全忽略），②退化域行为不同，③幂等性不同。 |

---

## 1. 三个 `nice` 内核与调用链

continuous 族里实际有三套实现，被不同比例尺复用：

1. **`linearish.nice(count)`** — `src/linear.js:19-55`。
   使用方：`linear`、`pow`（`src/pow.js` 调 `linearish`）、`symlog`（`src/symlog.js`）、`radial`/`quantize`/`diverging`/`sequential`（均经 `linearish`）。
   特点：**自包含迭代**，直接用 `tickIncrement` 求步长，不经过 `src/nice.js`。

2. **`calendar.nice(interval)`** — `src/time.js:56-60`。
   使用方：`time`、`utcTime`。
   特点：先把参数解析成"时间间隔"（对象/显式间隔/由 count 选出的 `tickInterval`），再委托给 `src/nice.js`。

3. **`loggish.nice()`** — `src/log.js:125-130`。
   使用方：`log`、`divergingLog`、`sequentialLog`。
   特点：**签名里没有 `count`**（`scale.nice.length === 0`），用 10 的幂做 `floor/ceil`，委托给 `src/nice.js`。

后两者共用的 `src/nice.js` 全文只有 18 行，是"日期/数值共享契约"的落点：

```js
export default function nice(domain, interval) {
  domain = domain.slice();
  var i0 = 0, i1 = domain.length - 1,
      x0 = domain[i0], x1 = domain[i1], t;
  if (x1 < x0) {            // 降序 → 只交换下标，不交换值
    t = i0, i0 = i1, i1 = t;
    t = x0, x0 = x1, x1 = t;
  }
  domain[i0] = interval.floor(x0);   // 数值最小值 → floor
  domain[i1] = interval.ceil(x1);    // 数值最大值 → ceil
  return domain;                     // 写回原槽位，保持原顺序
}
```

---

## 2. 端点修改算法（共享契约）

- 域是数组 `d`；端点定义为**数值最小处 `x0`** 与**数值最大处 `x1`**，与它们在数组中的位置无关。
- 若首槽 `x1 < x0`（降序），`i0/i1` 指向互换 → `floor` 仍作用在较小值、`ceil` 仍作用在较大值。
- floor 只减小最小值，ceil 只增大最大值 ⇒ 扩张方向恒为"向外"，方向不变。
- 结果写回 `d[i0]`/`d[i1]`，因此**原数组顺序被保留**；`d` 中间的 poly 断点 `d[1..n-2]` 完全不动。
- `domain = domain.slice()`：输入不被修改；调用方再 `domain(d)` 重新规范化（顺带 `Array.from(_ , number)` 转数值）。

因此对端点而言：**升序域 `[lo, hi] → [floor(lo), ceil(hi)]`；降序域 `[hi, lo] → [ceil(hi), floor(lo)]`**，两者是镜像关系。

---

## 3. `linear` 的迭代实现（数值分支）

```
src/linear.js:19-55
  if (count == null) count = 10;              // 缺省 10
  降序则交换下标（31-34 行），不交换值
  while (maxIter-- > 0) {                     // maxIter = 10
    step = tickIncrement(start, stop, count);
    if (step === prestep) { d[i0]=start; d[i1]=stop; return domain(d); } // 收敛
    else if (step > 0) { start = floor(start/step)*step; stop = ceil(stop/step)*step; }
    else if (step < 0) { start = ceil(start*step)/step;  stop = floor(stop*step)/step; } // 步长<1，走倒数
    else break;                               // step==0 / -Infinity / NaN
    prestep = step;
  }
  return scale;                               // 10 次未收敛：不改域，返回自身
```

要点：
- 收敛判据是"本轮步长与上一轮相同"，而不是"端点已落在整步上"。
- `step > 0`（步长 ≥ 1）走常规 `floor/ceil`；`step < 0`（步长 < 1，由 `tickIncrement` 以负数编码）走**倒数分支** `ceil(x*step)/step`。这两条分支的舍入性质差异是本报告大部分边界问题的根源（§6）。
- `tickIncrement` 是 `d3-array` 的 `tickSpec`，本身是一个关于 `(span / count)` 的**阶跃函数**（§5）。

---

## 4. 反向（降序）域

### 4.1 顺序保持 —— 实测

| 比例尺 | 输入域 | `nice()` 后 | 说明 |
|---|---|---|---|
| linear | `[96, 0]` | `[100, 0]` | 仍降序 |
| linear | `[0, -96]` | `[0, -100]` | 仍降序（首槽不动、尾槽向外） |
| linear | `[10.9, 1.1]` | `[11, 1]` | 仍降序 |
| linear | `[-0.9, -96]` | `[-0, -100]` | 仍降序，见 §9 的 `-0` |
| log | `[10.9, 1.1]` | `[100, 1]` | 仍降序 |
| log (负值 poly 降序) | `[-0.5, -1.5, -123.1]` | `[-0.1, -1.5, -1000]` | 中间断点不动，仍降序 |
| time | `[2009-01-02, 2009-01-01 00:17]` | `[2009-01-02 00:00, 2009-01-01 00:00]` | 仍降序 |

穷举校验：linear 在 1e-12…1e12 量级、正反两种方向、count∈{1,2,3,5,8,10,12,25,100} 下，**方向翻转 0 次**；升序与降序结果互为镜像（8 eps 容差内 23256 对全部通过）。
### 4.2 对 forward/invert 的影响

continuous 的映射核心是 `bimap`（`src/continuous.js:26-31`）：

```js
if (d1 < d0) d0 = normalize(d1, d0), r0 = interpolate(r1, r0);  // 降序域
else d0 = normalize(d0, d1), r0 = interpolate(r0, r1);
```

它按"`domain[0]` 与 `domain[1]` 谁大"决定 normalize 方向并翻 range。由于 `nice` 后**降序域仍是降序**，`d1 < d0` 的判断与之前一致，映射方向不会被 `nice` 意外翻转。实测降序域 nice 前后仍满足：

```
linear [96,0]  -> [100,0]  : fwd(domain) = [0, 1], invert(0)=100, invert(1)=0
linear [0,-96] -> [0,-100] : fwd(domain) = [0, 1], invert(0)=0,  invert(1)=-100
log    [10.9,1.1] -> [100,1]: fwd = [0,1], invert(0)=100.00000000000004, invert(1)=1
```

即：**降序域 `nice` 后端点仍映射到 range 的两个端点，`invert` 还原新端点并保持方向**。

---

## 5. 指定 tick 数（`count`）时的舍入边界

`count` **不是"恰好这么多刻度"**，而是交给 `tickIncrement` 的一个提示，`tickIncrement` 对 `span/count` 采用固定阈值（`d3-array` 的 `e10=√50, e5=√10, e2=√2`）取 1/2/5/10×10ᵏ 的步长。于是 `nice(count)` 是关于 `count` 的**阶跃函数**：

| `[12, 87]` 的 count | 入口 tickIncrement 步长 | nice 结果 |
|---|---|---|
| 1–2 | 50 | `[0, 100]` |
| 3–5 | 20 | `[0, 100]` |
| 6–10 | 10 | `[10, 90]` |
| 11–23 | 5 | `[10, 90]` |
| 24 | 2（迭代中升到 5，见下） | `[10, 90]` |
| ≥25 | 2 | `[12, 88]`（端点恰好已落整步，几乎不变） |

注意 count 24 与 25 的首轮步长都是 2、首轮都扩到 `[12,88]`，但后续分叉：count 24 在 `[12,88]` 上重新求 `tickIncrement` 得 **5**（`span=76` 见大），于是继续扩到 `[10,90]`；count 25 重新求仍得 2，收敛于 `[12,88]`。这说明步长由 `span/count` 决定，**域被扩宽后 `span` 变大，可能反过来把步长抬高**——`count` 只是一个入口提示，迭代会自行调整。

其它实测阶跃点：

- `[0, 100]`：`count` 由 `7.07 → 7.08` 时步长 `20 → 10`（阈值对应 `√(20·10)` 附近的 `span/count`）。
- `[0.1, 0.9]`：`count ≥ 6` 后步长降到 0.1，端点不再扩张。
- 测得的规律：`sqrt(step_a * step_b)` 是相邻档位切换点（与时间间隔选择同一套 bisector 规则，见 §7.2）。

**端点始终是刻度**：在 16 万组 `(domain, count)` 上，`nice(count).domain()` 的首尾端点 **100% 出现在同一 `ticks(count)` 里**（0 例缺失）。因此"对指定 tick 数"的语义可靠：nice 后的两个端点是该 count 下刻度序列的端点。

`count` 的退化取值：
- 数值分支：`count = 0 / NaN / -1 / Infinity` ⇒ `tickIncrement` 返回 0 或 ±Infinity ⇒ 循环 `break` 或未收敛 ⇒ **域保持不变**（且不写 NaN）。
- `count < 0.5` 等极小且配合极小量级（如 `[1e-12, 2e-12]`、count `0.5`）会导致 10 次 `maxIter` 耗尽 ⇒ **返回 scale 自身，域不变**。正常量级 + `count ≥ 1` 实测最多 5 轮收敛，`maxIter=10` 对常规输入不会耗尽。

---

## 6. 重复调用（幂等性）—— 本报告的核心风险点

### 6.1 log 分支：完全幂等，且忽略 count

`src/log.js:125` 签名 `nice = () => …` 没有 `count` 形参；步长只取决于 `domain()` 首尾的 10 次幂。实测：

```
log [1.1,10.9]  : nice() -> [1,100] -> [1,100] -> [1,100]      （稳定）
log  nice(3)=[1,100]  nice(10)=[1,100]  nice(100)=[1,100]        （count 被忽略）
log [10.9,1.1] -> [100,1]（降序保留）；负值 poly 亦稳定
```

### 6.2 time 的"显式 interval"分支：幂等

传入 `timeDay`/`timeWeek`/`timeMonth`/`timeYear`/`timeDay.every(3)` 时，步长固定，`floor/ceil` 为幂等操作，重复调用不变：

```
timeDay   : [2009-01-01, 2009-01-02] -> 再调用仍相同
timeWeek  : [2008-12-28, 2009-01-04] -> 再调用仍相同
```

### 6.3 linear/pow/symlog（数值分支）的**倒数分支**：不幂等

当 `span/count < 1`（步长 < 1，`tickIncrement` 返回负值）时，`src/linear.js:45-47` 的倒数分支：

```js
start = Math.ceil(start * step) / step;
stop  = Math.floor(stop * step) / step;
```

与 `d3-array` 上游 `nice` 的写法不同，**这里漏掉了"边界修正"**（上游为
`start = (i - (i/s > start)) / s; stop = (j + (j/s < stop)) / s;`）。后果分三类，均实测复现：

**(a) 端点被收窄到原域之外（不再覆盖原端点）。**
```
nice [0.5, 0.7000000000000001] (count 10) -> [0.5, 0.7]
    0.7 < 0.7000000000000001  ⇒ 高端端点丢失（1 ULP）
    （上游 d3-array nice 此处返回 [0.5, 0.72]）
```
同类：`[0.4, 0.7000000000000001] → [0.4, 0.7]`；`[1e-6, 0.0009000000000000001] → [0, 0.0009]`（高端 0.0009 < 原值）。
扫描统计（1e-8…1e8、双方向、9 种 count）：与上游不一致 **1464 例**，其中**本地有 776 例端点未能覆盖原域**（上游同等输入 0 例）。

**(b) 非幂等：第二次 `nice()` 继续扩张。**
```
nice [0.000001, 0.0000049999999999999996] (count 25)
   1st -> [0.000001, 0.000005]
   2nd -> [0.000001, 0.0000052]      （稳定于第 3 次）
```
原因：`4.9999999999999996e-6 * -5000000 = -24.999999999999996`，`Math.floor → -25`，得到 5e-6；第二次再算时 `5e-6 * -5000000 = -25.000000000000004`，`Math.floor → -26`，得 5.2e-6。浮点误差让 floor 跨过整数边界。子单位量级统计：**354/25758 不幂等**；混合量级 14/35154；`≥0.1` 量级 0 例。

**(c) 1-ULP 触发的"全量重置"级漂移。**
```
nice [0.0006000000000000001, 0.0008] (count 1)
   1st -> [0.0006, 0.0008]
   2nd -> [0, 0.001]
```
首轮：`0.0006000000000000001 * -5000 = -3.0000000000000004`，`Math.ceil → -3`，端点落为双精度 `0.0006`；`0.0008 * -5000 = -4`，floor → -4，端点落为 `0.0008`。次轮从该 `0.0006`（其实际双精度值 `0.00059999999999999994…`）起步：`0.0006 * -5000 = -2.9999999999999996`，`Math.ceil → -2`，端点降到 `0.0004`，继而在 `-2000`、`-1000` 两档上扩到 `[0, 0.001]`。
若输入直接写 `0.0006`（与 `0.0006000000000000001` 是**相邻的两个双精度值**，只差 1 ULP），**首轮**就得到 `[0, 0.001]`——即结果对相邻的双精度输入**不连续**：`0.0006` 一轮就重置，`0.0006000000000000001` 两轮重置。

**(d) 描述性差异（非缺陷）：末端扩张方式与上游不同。**
`[0.5, 0.7000000000000001]` 上游给 `[0.5, 0.72]`、本地给 `[0.5, 0.7]`；`[0.4, 0.7000000000000001]` 上游 `[0.4, 0.75]`、本地 `[0.4, 0.7]`。这是同一漏修正导致的取值差异。

### 6.4 time 的"按 count 选间隔"分支：跨阈值时不幂等

`time.nice(count)` 每次调用都基于**当前域**重新选间隔（`src/time.js:58` 调 `tickInterval(d[0], d[-1], count)`）。间隔选择是 `span/count` 的阶跃函数，切换点在相邻两个标准间隔的**几何平均**（≈ `√(step_a·step_b)`）。所以第一次 `nice` 把域变宽后，第二轮的 `span/count` 可能越过阈值，选中更大的间隔 → 再次扩张：

```
time [2009-01-01 01:35, 2009-01-02 12:13]  nice(20)
   原始 span = 34.633h, span/20 = 1.7317h < √3·1h  → 选 hour.every(1)
   1st -> [2009-01-01 01:00, 2009-01-02 13:00]   (span 变 36h)
   现 span/20 = 36/20 = 1.800h > √3·1h           → 改选 hour.every(3)
   2nd -> [2009-01-01 00:00, 2009-01-02 15:00]   (span 变 39h)
   现 span/20 = 39/20 = 1.950h > √3，仍 hour.every(3) → 端点已对齐
   3rd -> 稳定
```
原始 34.633/20 = 1.7317h 与阈值 `√3·1h ≈ 1.73205h` 只差约 0.02%，隔着一张"1h"与"3h"的档位边界；第一次 nice 把 span 从 34.633h 推到 36h 后，比值升到 1.8h，越过阈值改用 `hour.every(3)`，于是第二次继续扩张。这是**确定性**的两步收敛（不是随机），降序域同样复现。`utcTime` 同理。

### 6.5 小结：重复调用的可预期性

| 分支 | 幂等 | 覆盖原域 | 备注 |
|---|---|---|---|
| linear/pow/symlog 常规(step≥1) | ✅ | ✅ | 常规量级实测 0 例漂移 |
| linear/pow/symlog 倒数(step<1) | ❌（(b)(c)） | ❌（(a)） | 端点可能收窄/重置/二次扩张 |
| log | ✅ | ✅ | 忽略 count |
| time + 显式 interval | ✅ | ✅ | 推荐用法 |
| time + count | ❌（跨间隔阈值时两步收敛） | ✅ | 每次重算间隔 |

> 实务建议：需要稳定结果时，**优先 `time.nice(explicitInterval)`**；数值分支在子单位量级（`span < 1`）避免反复 `nice()`，或一次性记下结果复用。

---

## 7. `nice` 后 forward / invert 的一致性

### 7.1 每类变换端点映射（实测 `nice(10)`）

| 比例尺 | nice 后域 | `fwd(端点)` | `invert(fwd)` 误差 |
|---|---|---|---|
| linear | `[1, 11]` | `[0, 1]` | `0, 0`（精确） |
| pow(2) / pow(.5) | `[1, 11]` | `[0, 1]` | `0, 0`（精确） |
| symlog(c=1) | `[1, 11]` | `[0, 1]` | `0, 0`（精确） |
| time | `[2009-01-01 00:00, 2009-01-02 00:00]` | `[0, 1]` | 精确（Date 数值相等） |
| log | `[1, 100]` | `[0, 1]` | 尾端 `+4.26e-14`（相对 `4.3e-16`） |

- **range 不被 `nice` 触碰**：nice 只调用 `domain(...)`；`range` 保持原值（如 `range([10,20])` 在 `nice()` 后仍为 `[10,20]`，`invert(10)/invert(20)` 还原新端点）。
- **降序域同理**：新端点映射到 range 两端、`invert` 精确回到新端点（§4.2）。
- log 的 `4.26e-14` 来自 `exp(log(x))` 的浮点往返，绝对误差随量级变化（`[1,1000]` 为 `-2.3e-13`），**相对误差恒 ~4e-16**，属数值噪声，非逻辑不一致。

### 7.2 为什么"端点级一致"能成立

`continuous.scale()` 的映射是 `piecewise(domain.map(transform), …)`；端点被 `nice` 改写后重新 `rescale/重建`，端点仍落在域边界，故映射结果仍为 range 两端。`invert`（`src/continuous.js:89-91`）是同一 piecewise 的逆，端点自然互逆。唯一的偏差来自非线性 `transform/untransform` 的浮点往返（log 最明显，pow/symlog 在整数端点处恰好精确）。

---

## 8. 日期 / 数值刻度分支是否共享同一契约？

### 8.1 共享的部分（"端点重写契约"）

time 与 log 都走 `src/nice.js`，契约完全一致：
1. 取数值最小/最大为端点；2. 降序交换**槽位**；3. 低端 `floor`、高端 `ceil`；4. 中间断点不动；5. 写回原顺序。

因此**"保持原顺序 + 只动首尾 + 向外扩张"** 这一核心行为，日期（time/utcTime）与数值（log）完全相同；linear 虽独立实现，但通过同样的"降序交换下标 + floor 低 / ceil 高 + 中间不动"达成了同一契约。

### 8.2 不共享的部分（各分支各自的语义）

| 维度 | linear / pow / symlog | time / utcTime | log |
|---|---|---|---|
| `count` 参数 | 形参（`nice.length===1`），作 `tickIncrement` 步长提示 | 形参；作**间隔选择**提示，或直接收显式 interval | **无 `count`**（`nice.length===0`），完全忽略 |
| `count` 缺省 | 10 | 10 | 不适用 |
| 退化域 `[x,x]` | 保持（`[0.5,0.5]→[0.5,0.5]`） | 按 count：保持；按显式 interval：**扩张**（`[00:12,00:12].nice(timeDay)→[day, day+1]`） | `[0,0]→[0,0]`；`[0.5,0.5]→[0.1,1]`（扩到所在十进制区间） |
| 幂等 | 常规 ✅ / 倒数 ❌ | 显式 interval ✅ / count ❌ | ✅ |
| `-0` 端点 | 可出现（§9） | 不会（Date 无 `-0`） | 一般不会（幂运算结果） |
| 步长来源 | `tickIncrement`（1/2/5/10 阶跃） | `tickInterval`（1/2/5/10/15/30、时分秒、周月年等） | 10 次幂 |
| poly 中间 | 不动 | 不动 | 不动 |

**一句话**：三类分支共享 `nice` 的"端点几何契约"，但 `count` 的语义、退化域处理与幂等性并不统一——这正是"看起来同一 API、行为却分叉"的来源。

---

## 9. 数值分支特有：`-0` 端点

`tickIncrement > 0` 的常规分支里 `Math.ceil(负值)` 会得到 **`-0`**（`Math.ceil(-0.9) === -0`）。当负值区间的较大量恰好"取整到 0"时：

```
linear [-0.9, -0.04]  nice() -> [-0.9, -0]    // 尾槽 -0（升序）
linear [-96, -0.9]    nice() -> [-100, -0]    // 尾槽 -0
linear [-0.9, -96]    nice() -> [-0,   -100]  // 首槽 -0（降序）
```

影响与性质：
- `-0 === 0` 为真，`-0 < 0` 为假 ⇒ **映射/比较逻辑不受影响**；`invert` 也正常。
- 但 `Object.is(-0, 0)` 为假，`assert.deepStrictEqual([-0],[0])` **会失败**；而 `JSON.stringify(-0)` 输出 `"0"` ⇒ 序列化/快照测试可能掩盖它。
- 该 `-0` 在重复调用下**稳定**（`[-96,-0.9]→[-100,-0]` 三次不变）。
- 只在"负值 + 最大值 ceil 到 0"时出现；正值侧、或域本就含 0 时不出现。

> 规避：需要严格的端点相等断言或可重复序列化时，对负值域的 0 端点做 `x === 0 ? 0 : x` 归一（或比较时用 `===`/数值而非 `Object.is`/deepStrictEqual）。

---

## 10. 缺陷 / 陷阱清单（按影响排序）

1. **倒数分支缺边界修正（`src/linear.js:45-47`）** — 最大问题：
   - 端点可能**不再覆盖原始端点**（`[0.5,0.7]` 丢 1 ULP 的 `0.7000000000000001`）；
   - **非幂等**（重复调用继续扩张，子单位量级 354/25758）；
   - 与上游 `d3-array.nice` 1464 例分歧；
   - 1 ULP 字面量差可触发 `[0.0006,0.0008] → [0,0.001]` 的跨档重置。
2. **time + count 每次重算间隔** — 跨几何平均阈值时两步扩张（确定性、可收敛）。
3. **`-0` 端点（数值分支）** — 断言/序列化陷阱，不影响映射。
4. **自定义 interval 守卫与 `nice` 契约不一致（`src/time.js:58` vs `src/nice.js:15-16`）**：守卫只检查 `typeof interval.range === "function"`，但 `nice` 需要 `interval.floor`/`interval.ceil`。传入"有 `.range` 但没有 `.floor`"的对象会抛 `interval.floor is not a function`。d3-time 的真实间隔两者齐全，故正常使用不触发。
5. **`maxIter=10` 耗尽时静默不改域**（极小量级 + 分数 count），返回 scale 本身；不抛错、不写 NaN——需使用方意识到"什么都没发生"。
6. **`count≤0 / NaN / Infinity` 静默无效**（数值分支保持原域）。
7. **pow/symlog 按"原始数值空间"而非变换后空间取整**：`pow(.5) [1.1,10.9] → [1,11]`（在 x 空间取整，而非 √x 空间）。

---

## 附：本次验证

- `TZ=America/Los_Angeles npx vitest run test/linear-test.js test/log-test.js test/time-test.js test/utcTime-test.js` → **196 passed**。
  （直接 `npx vitest` 在不带项目 TZ 时，有 4 个**与 nice 无关**的 Date 数值强转用例失败，属测试环境时区敏感性，非本报告结论。）
- 所有表格/示例均由对 `src/index.js` 的直接调用实测（见下）。

<details>
<summary>复现脚本（节选，直接运行于仓库根目录）</summary>

```js
import {scaleLinear, scaleLog, scaleTime, scalePow, scaleSymlog} from "./src/index.js";
const J = v => JSON.stringify(v, (k, x) => x instanceof Date ? x.toISOString() : (Object.is(x, -0) ? "-0" : x));
const row = (tag, s) => console.log(tag, J(s.domain()), "fwd", J(s.domain().map(x => s(x))), "inv", J([s.invert(0), s.invert(1)]));

// 反向域 + 顺序
row("linear [96,0]", scaleLinear().domain([96, 0]).nice(10));
row("log [10.9,1.1]", scaleLog().domain([10.9, 1.1]).nice());
row("time rev", scaleTime().domain([new Date(2009, 0, 2), new Date(2009, 0, 1, 0, 17)]).nice());

// 倒数分支：收窄 + 非幂等 + 跨档重置
console.log(scaleLinear().domain([0.5, 0.7000000000000001]).nice(10).domain());       // [0.5, 0.7]
const s = scaleLinear().domain([0.000001, 0.0000049999999999999996]);
console.log(J(s.nice(25).domain()), J(s.nice(25).domain()));                            // [1e-6,5e-6] -> [1e-6,5.2e-6]
const t = scaleLinear().domain([0.0006000000000000001, 0.0008]);
console.log(J(t.nice(1).domain()), J(t.nice(1).domain()));                              // [0.0006,0.0008] -> [0,0.001]

// time + count 跨阈值
const tt = scaleTime().domain([new Date(2009, 0, 1, 1, 35), new Date(2009, 0, 2, 12, 13)]);
console.log(J(tt.nice(20).domain()), J(tt.nice(20).domain()));                          // 36h -> 39h

// -0
const z = scaleLinear().domain([-96, -0.9]); z.nice(); console.log(J(z.domain()), 1 / z.domain()[1]); // [-100,"-0"] -Infinity
```
</details>
