# 并集 Union · 领域词汇（GLOSSARY）

架构评审与设计讨论使用的领域词汇。权威规则见 `docs/ARCHITECTURE.md` §2.5 与 `docs/PRODUCT-DECISIONS.md`。

| 词汇 | 含义 |
|---|---|
| **条目（entry）** | `entries` 表的一行：`kind` 为 `memo` / `capsule` / `comment` 等。所有读路径的基本单位。 |
| **评论（comment）** | `kind='comment'` 的条目，可见性恒等于其根条目（通过 `parent_uid` 解析）；列表与回顾类接口不单独展示评论。 |
| **时空胶囊（capsule）** | `kind='capsule'` 的条目，只允许 `couple` / `private` 可见性。锁定期间只有作者能读全文，伴侣看到**封存信封**；解锁后按 `couple` 级正常展示。 |
| **封存信封（envelope）** | 伴侣对锁定胶囊的展示形态：`locked: true` 与 `locked_until`，不下发标题、正文与附件。 |
| **可见性（visibility）** | 三档：`public`（需登录）/ `couple` / `private`（仅作者）。 |
| **可见性策略（visibilityPolicy）** | Web 端 `web/src/composables/visibility.ts` 的纯函数：输入 `{bound, capsule, requested, preference, only}`，输出 `{allowed, hidden, locked, effective}`。发布器、条目卡改可见性、共享安排、旧照片导入、默认可见性设置都只用它决定「哪些档位能选 / 该收敛到哪档」。 |
| **情侣归属（couple_id）** | 情侣级条目发布时所属的那一对情侣；解绑后新伴侣看不到旧情侣的内容；发布时未绑定（`couple_id` 为空）的只有作者可见。 |
| **屏蔽（block）** | `user_blocks` 中任一方向的记录。被屏蔽的双方互相不可见（等级 -1），但不改变 `couples.status`，因此「屏蔽后仍是活动情侣」是常见状态。 |
| **回顾（recap）** | 按月 / 年 / 里程碑聚合条目生成的回顾，只呈现可读全文的条目；未解锁胶囊不计入（即使作者本人）。 |
| **周期摘要（periodDigest）** | `server/src/modules/rituals/digest.ts` 里的统一聚合：给定查看者与时间区间，按 `entryScope` 口径算条目、照片、标签、置顶与引语；月刊、年刊、里程碑回顾都只是它的适配器（各自挑选字段与截断长度）。 |
| **那年今日（on this day）** | 按「月-日」匹配历史条目的回忆功能。 |
| **可见性范围（entryScope）** | 以 `entryViewMode` 为边界的集合式可见性判定：一次求出查看者状态下可出现在结果里的条目（含信封）或可读全文的条目。内容生命周期过滤（`state`、`kind`、是否显示评论）不属于它。 |
