# 文档地图与管理规则

## 1. 文档分层（每类信息只在一处是权威）

| 层 | 文件 | 回答什么问题 | 权威范围 |
|---|---|---|---|
| 路线图 | [TODO.md](TODO.md) | 还没做的、暂停的、不做的 | 后续计划 |
| 需求 | [REQUIREMENTS.md](REQUIREMENTS.md) | 做什么、完成标准、**里程碑进度（§7.1，唯一进度源）** | 需求、完成标准、进度 |
| 产品 | [PRODUCT-DECISIONS.md](PRODUCT-DECISIONS.md) | 为什么这样取舍；用户需求清单、独特体验定义、P-C 决策、拒绝项 | 产品取舍与定位 |
| 架构 | [ARCHITECTURE.md](ARCHITECTURE.md) | 怎么实现、模块、数据模型、路由、小应用框架、部署 | 工程方案（以代码为准） |
| 接口 | [API.md](API.md) | 核心接口字段、约定、未实现缺口 | 接口细节 |
| 设计 | `design/`：DESIGN-SYSTEM（token）、SCREENS（页面）、COPY（文案）、ACCESSIBILITY、VISUAL-UPGRADE、ART-ASSETS、ANDROID、mockups | 长什么样、怎么交互 | UI/UX、token、文案 |
| 模块说明 | `server|web|android/README.md` | 怎么本地跑/构建 | 模块内操作 |
| 入口 | 根 `README.md`、`update.sh` | 这是什么、如何启动与更新部署 | 只放简介 + 链接 |

## 2. 规则

1. **单一事实源**：进度只写在 `REQUIREMENTS.md §7.1`；其他文档只能链接。
2. **代码为准**：与代码冲突时先核对代码再改文档；不把计划写成已完成。
3. **不留快照**：结论合并进权威文档，快照/调研稿直接删除。
4. **精简**：一条信息只出现一处；不写流水账（谁在何时改了什么）。
5. **改代码同步改文档**：改接口同时改 `API.md`，改界面同时改 `design/`，改进度只改 `REQUIREMENTS.md §7.1`。
