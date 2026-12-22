# 海斗战记数据与机制核对

2026-12-22（北京时间）核对，当前游戏快照为 **26.24**，对应 Riot Data Dragon **16.24.1**。本次更新保留了 26.21 的所有英雄、装备和强化 ID。

## 这次变了什么

- [Riot 26.22 公告](https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-22-notes/)增加单曲红人和登峰造极境。吞噬灵魂每次定身获得 30 生命，第二次选择时的额外 300 生命独立计算。
- [Riot 26.23 公告](https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-23-notes/)增加坚不可破、秘术卫士、史莱姆时间、超坚定风采。两种固定抗性强化都先加 20 点对应属性，再放大 25% 额外属性。
- [Riot 26.24 公告](https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-24-notes/)调整多项伤害和生存效果。Big Shot 的攻击加成改为 40 点与 10% 额外攻击力，泰坦每 8 层成长一次。电涌力场改为持续 10 秒的区域技能。
- [资源版本索引](https://ddragon.leagueoflegends.com/api/versions.json)、[中文英雄数据](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/champion.json)和[中文装备数据](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/item.json)覆盖 173 位英雄和 198 件装备。与旧快照相比，8 位英雄基础属性变化，多兰之弓、霸王血铠、冰脉护手的属性更新。装备包括组件、任务奖励与进化装备，其中只有符合购买条件的条目出现在商店。

## 发牌与兼容

[ARAMKit 强化表](https://aramkit.cn/zh-CN/augments)标注 16.24，数据日期为 2026-12-20。采用表内 234 个有明确可选阶段的强化，另将明确标注“不分阶段”的潘朵拉的盒子开放给所有阶段。5 条没有阶段和有效统计的条目不导入，另有 2 个旧 ID 仅供存档读取。旧档中的鲨鱼暴风和冰雪爆裂可以继续解析，新的抽选不会发出。最终共 **235 个可抽取强化，237 个可解析 ID**。

| 强化顺序 | 白银 | 黄金 | 棱彩 |
| --- | ---: | ---: | ---: |
| 第一次 | 69 | 90 | 71 |
| 第二次 | 71 | 92 | 72 |
| 第三次 | 71 | 92 | 72 |
| 第四次 | 70 | 78 | 63 |

阶段数字代表本局第几次选择强化。比如超凡邪恶只能在前三次出现，男爵之手从第二次开始出现。阶段分布采用社区目录观察结果，具体抽取概率由本站设定。

[ARAM Mayhem 26.24 目录](https://arammayhem.com/augments/)用于核对英文名。两站的目录和部分名称有差别，发牌阶段和稀有度统一采用 ARAMKit 版本。35 项新增、补齐或调整的效果对照了中文详情页和补丁说明，其中 6 项为 26.22 和 26.23 官方新增。其余 202 项沿用旧说明，导入时清理重复单位。每项的 `sourcePatch` 标记效果说明的来源版本，`offerStages` 记录本次核对的阶段，空数组只用于存档兼容。

## 模拟边界

七波商店可购买 **185 件**物品。235 张可选强化中，有 **44 张**通过 `isModeledAugment` 标注为单独建模，涵盖面板、触发、成长和装备升级等不同类型。其余卡片按类别、稀有度和联动条件折算为简化效果。选择页面会区分两类卡片。

本局叠层按实际团战累计，尚无可核验的全服终局平均叠层。七波等级、伤亡、经济、压力、成就概率和封顶均属本站设计。基础属性没有覆盖每个模式专属修正。卡面展示参考规则，游戏中技能命中、距离和连锁反应会被简化。

保留的历史选取率通过 `historicalPickRatePatch` 标明版本，当前 `pickRate` 为空。选取率不参与抽取和胜负判定。

## 已核对的面板参数

| 项目 | 参考规则 | 本站处理 |
| --- | --- | --- |
| [钢化你心](https://arammayhem.com/zh-cn/augments/quest-steel-your-heart/) | 心之钢累计 300 点后，已有与后续叠层变为三倍 | 达标时只转换一次，之后每波只放大新增部分，本站上限 2200 点 |
| [王冠之重](https://aramkit.cn/zh-CN/augments/heavy-is-the-crown?dataset=high) | 参与击杀叠层，死亡损失一半 | 每波累计击杀和助攻，上限 20 层，阵亡保留一半并向下取整 |
| 灵巧 / 循环往复 | 60% 攻速 / 60 急速 | 原参数正确 |
| 歌利亚巨人 | 35% 生命、15% 适应之力 | 原参数正确 |
| 星界躯体 | 1500 生命、伤害降低 10% | 原参数正确 |
| 巫师式思考 | 随等级 20–80 法强 | 修复低等级直接得到 80；按 1–18 级线性折算 |
| 时光之杖 | 每层 10 生命、30 法力、3 法强，最多 10 层 | 修复旧的 20 法力 / 4 法强；额外等级由战役阶段规则处理 |
| 霸王血铠 | 额外生命的 2.5% 转攻击力 | 修复旧的 2% |
| 尤里卡 | 法强的 30% 转急速 | 队伍引擎单独处理，不在公共面板重复计入 |
| 扇巴掌 | 每次定身/缚地 10 适应之力，阵亡损失 50% | 历史社区攻略的 20 数值已过时 |
| 叠角龙 | 永久技能层数额外获得 100% | 不读取竞技场数据中不同的 75% |
| 质变：棱彩阶 / 混沌 | 获得一张随机棱彩 / 两张随机强化 | 不解释为升级之前所有强化 |

生命转法强、法强转急速等转换需要单次有界结算，避免代码递归导致无穷大。技能专属急速、距离触发、5 秒内刷新等机制不能统一当作永久面板数值。

## 彩蛋联动设计依据

下列“触发概率、成就名称和额外奖励”均为本站原创。机制依据和社区玩法灵感分开记录；玩家组合达成后可以概率解锁成就，每名英雄每局最多触发一次，收益封顶。长时间叠层应该付出经济、装备槽位或团战存活的代价。

| 组合及 ID | 依据与模拟建议 |
| --- | --- |
| 牛头 / 辛德拉 + 扇巴掌 + 尤里卡；`Alistar/Syndra + slap_around + eureka` | [扇巴掌社区组合](https://arammayhem.com/zh-cn/augments/slap-around/)和[尤里卡说明](https://arammayhem.com/zh-cn/augments/eureka/)支持“控制叠适应之力→法强转急速→更多控制”的反馈思路。该页旧数值与当前版本有差异，以 ARAMKit 当前描述为准。彩蛋可叫“左脚踩右脚”，不宣称必定无限控制。 |
| 小法 + 超凡邪恶 + 尤里卡；`Veigar + phenomenal_evil + eureka` | [超凡邪恶](https://arammayhem.com/zh-cn/augments/phenomenal-evil/)配合法强成长。每波按有效施法次数累积，急速设模拟上限，避免第一波就完全成型。 |
| 狗头 / 大虫子 / 小龙 + 叠角龙；`Nasus/Chogath/Smolder + stackosaurusrex` | [叠角龙适配与社区组合](https://arammayhem.com/zh-cn/augments/stackosaurusrex/)对应英雄自身的永久成长。狗头配 `3078` 三相可以做“千层酥”；不把所有临时战斗增益都当永久叠层。 |
| 火男 + 炼狱导管 + 兰德里；`Brand + infernal_conduit + 6653` | [炼狱导管](https://arammayhem.com/zh-cn/augments/infernal-conduit/)提供灼烧与冷却反馈，布兰德为相关适配英雄。适合持续战，敌方分散/强开可降低其输出窗口。 |
| 塞恩 / 大虫子 + 钢化你心 + 心之钢；`Sion/Chogath + quest_steel_your_heart + 3084` | [任务规则](https://arammayhem.com/zh-cn/augments/quest-steel-your-heart/)为 300 层门槛与倍增。模拟若压缩层数门槛需明确标示；应与“叠钢”战术、近身时间和存活相关。 |
| 娑娜 + 会心治疗 + 月石；`Sona + critical_healing + 6617` | [会心治疗页面](https://arammayhem.com/zh-cn/augments/critical-healing/)列出月石及娑娜适配。奖励全队续航，不直接变成无条件全队复活，重伤可以克制。 |
| 萨勒芬妮 + 冰杖 + 扇巴掌；`Seraphine + 3116 + slap_around` | [扇巴掌社区组合](https://arammayhem.com/zh-cn/augments/slap-around/)描述冰杖配 E 的强化控制思路。作为社区灵感彩蛋，不能把一次技能无限重复判定。 |
| 吸血鬼 + 巫妖大脑 + 裂隙；`Vladimir + lich_brain + 4633` | [26.21 官方新增说明](https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-21-notes/)确认额外生命转法强机制。围绕生命/法强互补创作“血法共鸣”；单次转换和收益封顶，不能声称官方支持无限互相转换。 |

另可用 `MasterYi/Jax + mystic_punch` 实现连击流彩蛋，[秘术冲拳说明](https://arammayhem.com/zh-cn/augments/mystic-punch/)支持普攻命中缩减冷却。`master_of_duality` 的双修增益持续 5 秒并刷新，跨波保留会改变机制，应仅作为团战内临时效果。

## 更新与验证

使用 Python 3.9 以上及 Node.js 22.15 以上运行 `python3 scripts/update-data.py`。Node 用于解析部分站点返回的 Brotli 或 Zstandard 压缩。脚本会读入旧目录以保留稳定 ID 和既有说明，并检查版本、名称、稀有度、阶段、数量和存档兼容性。临时缓存位于系统临时目录下的 `haidou-data-26-24/`。如需核实同版本热修，请使用新的临时目录并再次核对日期。

跨版本时先复核 Riot 公告、强化详情和旧 ID 去向，再更新脚本中的版本、`SUMMARY`、`NEW` 与 `COMPAT`。运行 `node --test tests/data-refresh.test.js` 核验目录、阶段、特殊装备、面板与成长换算。
