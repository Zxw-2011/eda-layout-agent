# API 签名核验（P1 现场探针）

> 本机：嘉立创 EDA **专业版** v4.1.126.e878aa07（bridge `versionMatch:true`）  
> 探针脚本：`04-官方Skill与探针/probe_p1.py`（迁移包内），机器可读报告 `probe-p1-report.json`

---

## 核验结果

交接文档声明的稳定 API 在本机全部存在，7/7 命中：

| API | callPath | 本机核验 |
|---|---|---|
| `PCB_Document.importChanges` | `pcb_Document` | 存在 |
| `PCB_Document.startAutoRouting` | `pcb_Document` | 存在，作业模型 |
| `PCB_Document.getPrimitivesInRegion` | `pcb_Document` | 存在 |
| `PCB_PrimitiveComponent.create` | `pcb_PrimitiveComponent` | 存在 |
| `PCB_PrimitiveComponent.modify` | `pcb_PrimitiveComponent` | 存在 |
| `PCB_Drc.check` / `checkDetailed` | `pcb_Drc` | 存在 |
| `EPCB_LayerId` | 文档层枚举 | 存在（注意下节） |

### 官方文档签名（v0.9.3 GND 铺铜/地孔用，非本机实测）

以下签名取自嘉立创 EDA 专业版官方 API 文档，代码按此调用；真实工程导入后的 GUI 复验仍需在本地完成。

```js
// pro-api.pcb_document.autorouting.html / pro-api.ipcb_autoroutingprops.html
autoRouting(props?: {
  RoutingNets?: 'selected' | 'selectedComponents' | string[];
  ignoreNets?: string[];
  existingPrimitiveMode?: 'keep' | 'remove';
  optimization?: number;
  cornerStyle?: EPCB_AutoRoutingCornerStyle;
  layers?: TPCB_LayersOfCopper[];
}) -> Promise<{ success, successNetsCount, totalNetsCount, failedNets[], duration }>

// pro-api.pcb_primitivevia.create.html / .getall.html
pcb_PrimitiveVia.create(net, x, y, holeDiameter, diameter, viaType?, blindRuleName?, solderMaskExpansion?, primitiveLock?)
pcb_PrimitiveVia.getAll(net?, primitiveLock?) -> Promise<IPCB_PrimitiveVia[]>
// 读回：getState_X/Y/HoleDiameter/Diameter/Net

// pro-api.pcb_primitivepour.create.html / .getall.html / .rebuildallcopperregions.html
pcb_PrimitivePour.create(net, layer, complexPolygon, pourFillMethod, preserveSilos,
                         pourName, pourPriority, lineWidth, primitiveLock)
pcb_PrimitivePour.getAll(net?, layer?, primitiveLock?) -> Promise<IPCB_PrimitivePour[]>
pcb_PrimitivePour.rebuildAllCopperRegions() -> Promise<Array>

// pro-api.pcb_primitiveline.getall.html / pcb_primitivearc.getall.html
pcb_PrimitiveLine.getAll(net?, layer?, primitiveLock?) -> Promise<IPCB_PrimitiveLine[]>
// 读回：getState_StartX/Y、getState_EndX/Y、getState_LineWidth、getState_Layer、getState_Net
pcb_PrimitiveArc.getAll(net?, layer?, primitiveLock?) -> Promise<IPCB_PrimitiveArc[]>
// 读回：上述字段 + getState_ArcAngle()（只有起终点和夹角，无圆心）

// pro-api.epcb_layerid.html：TOP=1, BOTTOM=2, INNER_1=15, INNER_2=16, BOARD_OUTLINE=11
```

要点：`RoutingNets` / `ignoreNets` 同时给（`RoutingNets` 为主约束，`ignoreNets` 兜底）；地孔外径必须大于孔径；铺铜轮廓用显式顶点，`rebuildAllCopperRegions()` 返回空数组视为失败。

---

## 事务 API（实测签名）

```
beginCommandGroup(name?: string) -> Promise<{ groupId: string }>   // beta，v4.1.93+
commitCommandGroup(groupId: string) -> Promise<boolean>
rollbackCommandGroup(groupId: string) -> Promise<boolean>
```

官方示例：
```javascript
const { groupId } = await eda.pcb_Document.beginCommandGroup('批量铺铜');
// ... 写操作 ...
await eda.pcb_Document.commitCommandGroup(groupId);
await eda.pcb_Document.undoLastCommandGroup();
```

**两个必须注意的点（本次探针实测）**：

1. **全部是 async**：必须 `await`。不 await 时拿到 Promise，`JSON.stringify` 结果为 `{}`，会误判成"返回空对象"。
2. **需要激活的 PCB 画布**：在无 PCB 文档的空编辑器里调用会报
   `指定的主题消息在对应的画布内没有相关订阅`（`UNSUPPORTED`）。
   事务相关探针必须在打开并激活 `.eprj3` 的 PCB 文档后执行。

---

## 枚举 EPCB_LayerId

`EPCB_LayerId` 是**文档层枚举定义**，通过 `doc api --class-name EPCB_LayerId` 查询取值：

- `TOP = 1`、`BOTTOM = 2`、`BOARD_OUTLINE = 11` 等
- `writeAs` 字段给出写法，如 `EPCB_LayerId.TOP`

它不是 `eda` 运行时对象上的属性：实测 `eda.EPCB_LayerId` 为 `null`。
真实代码用枚举对应的数字值或 `writeAs` 字符串，不要写 `eda.EPCB_LayerId.TOP`。

---

## 运行时对象实测

```
eda.pcb_Document       object
eda.pcb_Drc            object
eda.pcb_Drc.check      function
eda.pcb_Document.startAutoRouting  function
```

---

## 客户端打开后重新勘查（2026-12-16）

用户打开嘉立创 EDA 专业版客户端并载入 `Li555 Breathing LED` 工程（bridge 4.1.126.e878aa07，
会话 `7c3dcd22`，origin=user，`doctor` connected/versionMatch/resultChannel 全 true）。
用 `lceda-pro doc api` 静态查询得到关键结论：

**此前"卡探针"的差分对/等长组写回 API 不在 `DMT_Board`，而在 `PCB_Drc`。**
`DMT_Board` 只有 7 个板子管理方法（createBoard/copyBoard/getBoardInfo/...），无规则写回。
`PCB_Drc` 实际提供（签名已核对）：

```
createDifferentialPair(name, positiveNet, negativeNet) -> boolean
deleteDifferentialPair(name) / modifyDifferentialPairName / ...PositiveNet / ...NegativeNet
getAllDifferentialPairs() -> Array<IPCB_DifferentialPairItem>
createEqualLengthNetGroup(name, nets:Array<string>, color:null|{r,g,b,alpha}) -> boolean
deleteEqualLengthNetGroup / modifyEqualLengthNetGroupName
addNetToEqualLengthNetGroup(name, net:string|Array<string>) -> boolean
removeNetFromEqualLengthNetGroup / getAllEqualLengthNetGroups()
createNetClass(name, nets:Array<string>, color) / deleteNetClass / ...Name
addNetToNetClass / removeNetFromNetClass / getAllNetClasses()
getNetRules() / overwriteNetRules(netRules:Array<object>) -> boolean
getNetByNetRules / overwriteNetByNetRules / getRegionRules / overwriteRegionRules
createPadPairGroup / getAllPadPairGroups / getPadPairGroupMinWireLength
checkDetailed({includeGroups:true}) -> IPCB_DrcResult
getDrcResult() -> 最近一次 DRC 结果
```

→ 加分项 #5「差分对/等长组规则写回」、#6「阻抗驱动布线约束」的探针前置已解除，改为可做（待写回实测）。

**实测状态**：用户在真实工程打开后，`lceda-pro invoke` 的只读探针两次 `REQUEST_TIMEOUT`
（60s / 120s，`executionState:UNKNOWN_OR_STILL_RUNNING`），未能取到返回值；
故下列运行时项仍待补测，不能据静态签名假定通过。

## 待办：需真实工程 + invoke 成功返回后补测

- 事务开启 → 提交 → 回滚完整链路（此前空编辑器无画布报 UNSUPPORTED）
- `PCB_Drc.check()` / `checkDetailed()` 返回结构（违规数组字段、分组字段）
- `startAutoRouting` 的 job 状态字段与 `state:'completed'` 判定
- `getGeometry()` 引脚坐标回读
- 上述差分对/等长组/网络类写回方法的真实写入与回读（静态签名已有，缺运行时验证）

> invoke 超时原因待查（可能是 invoke 通道在该会话上未响应，或工程正忙）；
> 静态 `doc api` 查询不受影响，已确认签名可用。

---

## 位号（丝印文字）实测（0.9.0，PCB 画布激活时）

`pcb_PrimitiveText` 不存在，`pcb_PrimitiveString` 是**自由文本**（`create/delete/modify` + `getState_Text`），
而**器件位号**是挂在器件下的**属性图元**：

```js
// 类：PCB_PrimitiveAttribute / IPCB_PrimitiveAttribute
const list = await eda.pcb_PrimitiveAttribute.getAll();        // 可传 layer，建议不传后自己过滤
// 关键 getter：
//   getState_PrimitiveId / getState_ParentPrimitiveId（所属器件）
//   getState_Key（"Designator"）/ getState_Value（"R1"）
//   getState_KeyVisible / getState_ValueVisible
//   getState_X / getState_Y / getState_AlignMode / getState_FontSize / getState_Rotation / getState_Layer
// modify(primitiveId, { x, y, alignMode, valueVisible, fontSize, rotation, ... })
// delete(primitiveId | [ids])
```

实测一台 18 元件板：

| 项 | 值 |
|---|---|
| 属性总数 | 54（每件 Footprint / Device / Designator 三条） |
| Designator 条数 | 18 |
| 字号 | 45 mil |
| 层 | 3（顶层丝印） |
| alignMode | 3（左下）/ 随旋转变化 |
| `modify(id,{x,y,alignMode:5})` | 生效，回读坐标一致 |
| `modify(id,{rotation:0/90})` | 生效，`getState_Rotation` 回读一致；方向统一依赖该字段 |
| `modify(id,{valueVisible:false})` | 生效，`getAll` 里仍有该属性（可恢复） |
| 命令组回滚 | 坐标与可见性都恢复 |

`alignMode` 是**列优先**：1~3 左列（上/中/下），4~6 中列，7~9 右列。
文字外框中心 = 锚点 + 半宽/半高，方向由该枚举决定；算错会让位号框整体偏一个字宽（见 8.21）。
