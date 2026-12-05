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

## 待办：需 PCB 文档激活后补测

- 事务开启 → 提交 → 回滚完整链路（当前空编辑器无画布，报 UNSUPPORTED）
- `PCB_Drc.check()` 返回结构（违规数组字段）
- `startAutoRouting` 的 job 状态字段与 `state:'completed'` 判定
- `getGeometry()` 引脚坐标回读

> 这四项是第 2 步之后真实模式开发的前置，拿到真实 `.eprj3` 后立即补测。
