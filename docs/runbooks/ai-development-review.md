# AI 复核：仅开发使用

这是独立的机器评审工作流，无需创建 `benchmark-reviewer` 账户，也不借用真人身份。它保存 AI 对材料的评估、案例假设和标签建议，**不是人工审批、数据归档授权、正式历史标签或发布凭证**。[设计与开源参考](../architecture/adr/0010-ai-development-review.md)

原有[真人 Pilot 复核导航](v1.12-pilot-review-navigation.md)及[整理手册](v1.12-benchmark-curation.md)仍服务于正式人审；不要将 AI 文件作为那两个流程的输入。原始 36 项人工决定可以继续为空，开发模式使用自己的 36 项机器评审状态。

## 1. 创建独立草稿

在仓库根目录使用 PowerShell：

```powershell
$env:WORLDPULSE_ENV = "development"
python -m app.manage ai-review create --source-id "你的AI评审标识" --provider "实际提供方" --model "实际模型标识" --rubric-version "pilot-ai-rubric.v1" --output benchmarks/historical-benchmark.v1/work/ai-development/review.draft.json
```

将中文占位值替换为实际拟使用的评审者、provider/model；不要填入 API Key、密码、URL 或真人用户名来冒充认证。命令只创建空模板，不发起模型调用、不收费、不读取外部材料，也不代表模型已完成评审。

默认只读绑定原 `pilot-curation-dossier.json` 和 `pilot-review.pilot.json`；可用 `--dossier`、`--worksheet` 指定匹配输入。完整 12 案/24 Evidence、身份与 Hash 不一致时拒绝，不能通过关闭验证或覆盖原文件来修复。

## 2. 记录真实的 AI 意见

在 AI 草稿里记录实际分析结果，绝不编辑人工 Worksheet。所有条目初始为 `unreviewed`；可记录：

- `reviewed`：AI 已依据有定位的来源完成该项开发评审，不等于真人批准。
- `needs_revision`：AI 发现需要修订或补证的问题。
- `unresolved`：材料不可得、信息不足、判断失败或仍不能解决。

每项记录 `review_basis`（`metadata_only` 或 `source_content`）、`basis`、`references`。原文引用记录本项/同案的 `evidence_id`、准确的 `source_url`、具体 `locator`、带时区的 `accessed_at`；若确实掌握内容字节摘要可记录 `content_sha256`，不要编造 Hash。机器生成的定位和时间也是声明，不是由校验器独立证实的事实。

仅元数据、标题或搜索摘要不能将条目标为 `reviewed`。案例 `proposed_labels` 必须使用已有国家/链路/动作合同，有同案 input 和 outcome 的原文引用、三项假设理由和有限的 `label_confidence`；否则保留 unresolved/needs_revision，不凑答案。confidence 是 AI 的意见，不是校准过的现实概率。

AI 草稿允许保存机器判断，但不提供“转换成人工批准”功能。材料能在线访问不自动等于获准归档；本工作流不调用下载器，后续材料访问/归档仍须遵守具体许可和原有治理。

## 3. 校验、刷新与封存

纯校验，不更改输入：

```powershell
python -m app.manage ai-review validate --file benchmarks/historical-benchmark.v1/work/ai-development/review.draft.json
```

编辑草稿后，旧 Hash 不再匹配。必须刷新到**新的文件**，不得覆盖输入或已有输出：

```powershell
python -m app.manage ai-review refresh --file benchmarks/historical-benchmark.v1/work/ai-development/review.draft.json --output benchmarks/historical-benchmark.v1/work/ai-development/review.r1.json
python -m app.manage ai-review validate --file benchmarks/historical-benchmark.v1/work/ai-development/review.r1.json
```

refresh 会校验全部字段与原始输入绑定，再为当前内容重新计算 Hash；它不是对 AI 意见的背书，也不会去除来源和开发限制。每次修订使用新文件名，保留先前版本以便人工比对。

只有全部 36 项完成有效的 AI 原文评审，才允许生成开发 bundle：

```powershell
python -m app.manage ai-review seal --file benchmarks/historical-benchmark.v1/work/ai-development/review.r1.json --output benchmarks/historical-benchmark.v1/work/ai-development/review.bundle.r1.json
python -m app.manage ai-review validate --file benchmarks/historical-benchmark.v1/work/ai-development/review.bundle.r1.json
```

`seal` 只打包当前开发评审及其 Hash，不加密、不签名、不生成正式 Label Pack。任何待审、缺证据或待修订项都会阻止 seal；因此一个结构合法的 draft 可以 validate 成功，但不能 seal。`development_ready` 仅表示开发评审记录满足本模式合同。

## 4. 始终保留的限制

每份草稿和 bundle 都保持 `source_type=LLM_JUDGE`、`review_mode=ai_development`、`purpose=development_only`，以及 `human_verified=false`、`release_eligible=false`、`archive_authorized=false`。

- 仅 `WORLDPULSE_ENV=development` 可用；production、staging 或拼错环境值均拒绝。
- 输出必须是 `work/ai-development/` 下的新 JSON 文件；该目录默认被 Git 忽略。CLI 摘要不输出完整案例标签和评审正文。
- 人审、正式 source-plan、manifest、rights-review、label-pack 等入口拒绝 AI 标记，标记在归一化前检查；没有自动晋升开关。
- 不触发数据库写入、外部采集、模拟、Evaluation Batch、盲标签消费、Phase 4D 解冻、Tag、push 或部署。
- 如后续需要正式人审，应从原始材料重新判断并按既有独立身份流程办理，不能只改 `human_verified` 或删除标记提升权威。

本实现只提供离线机器评审的记录、完整性校验和开发封存能力；尚未自动执行 36 项实际 AI 原文复核，也未证明任何历史预测效果。
