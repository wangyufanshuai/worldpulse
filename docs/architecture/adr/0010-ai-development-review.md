# ADR-0010：AI 复核与正式人审隔离

Status: accepted for the explicitly requested offline development workflow, 2026-09-10.

## 背景与决定

用户明确选择“AI 复核、仅开发使用”。原有 12 案 Pilot 的 36 项真人决定仍未完成，不能将模型建议写为真人批准，也不能用开发实验放行正式历史基准。因此新增一个**独立的离线 AI 评审制品**，而不是放宽现有 human Worksheet、Source Plan、Manifest 或发布条件。

新入口为 `python -m app.manage ai-review create|validate|refresh|seal`。它只在 `WORLDPULSE_ENV=development` 运行，不调用 Provider、网络、数据库或身份认证。实际 AI 查阅与判断是后续独立工作：记录真实 provider/model/source_id/rubric_version，依据不足时保持未解决，不预先填满。

## 合同与权威边界

- `ai-development-review.v1` 绑定已校验的原始 Dossier/Worksheet Hash、24 个 Evidence 合同/URL Hash 和 12 个 Scenario Hash。
- 来源为明确的 `LLM_JUDGE`，所有制品固定 `review_mode=ai_development`、`purpose=development_only`、`human_verified=false`、`release_eligible=false`、`archive_authorized=false`。
- AI 材料意见和 `proposed_labels` 存于开发文件，不能复制为人工 `decision`、`rights_review` 或正式 ground truth。
- 结构/Hash 校验与模型语义意见分开。`unreviewed`、`unresolved`、`needs_revision` 都不能封存为完成；只有全部 36 项为 `reviewed` 且满足原文引用等合同才能生成开发 bundle。
- `ai-development-review-bundle.v1` 只表示当前 AI 开发评审已形成可校验快照。`development_ready` 不表示科学有效、材料获授权、人工通过或正式发布。
- 仅元数据/搜索摘要不足以宣称原文复核完成；案例标签建议必须有同案 input/outcome 原文引用和三项假设理由。Hash 不证明 AI 身份、模型确实执行、引用真实或材料权利，仍依赖真实操作记录及人工治理。
- 输出只写在 `benchmarks/historical-benchmark.v1/work/ai-development/`，默认 Git 忽略；新输出不能覆盖输入或已有文件。validate 只读；refresh 可对编辑稿重新算 Hash，但必须输出新文件且保持所有开发标记。

## 防止标记被静默丢弃

部分既有 validator 会重建允许字段的字典，Pydantic 也可能忽略 extra 字段。因此在正式人审、source-plan、manifest、rights、label-pack 的原始输入归一化之前拒绝明确 AI 开发标记；密封标签解密后也做同样检查。既有无 AI 标记的人审数据继续兼容，正式 `split=development` 不等于 AI 模式，不受误伤。

此防护阻止受支持入口将带标记制品“洗成”人审数据，不声称可以识别恶意删除所有来源标记或人工重写的内容。本轮不建设跨文件防伪/内容查重系统。

加密标签包的外层来源标记在模型解析前检查；密文内的标记只有在解密后才能识别，并在用于评估前拒绝。不能声称对未解密内容在导入阶段已完成来源核验。

## 保留的门禁

不改变 V1–V11 HTTP/OpenAPI 字段、数据库迁移、确定性数值权威、Rule Pack、Run Diff 或 provider-free Replay。不会生成 Source Plan、下载材料、入库、打包盲标签、创建 Evaluation Batch、解除 Phase 4D 或创建发布 Tag。AI 对许可的分析只是建议，材料归档仍遵守既有真实人审与访问条件。

## 开源参考（借设计，不复制实现或增加依赖）

| 参考 | 采用机制 | 不采用 |
| --- | --- | --- |
| [MLflow AssessmentSource](https://github.com/mlflow/mlflow/blob/master/mlflow/entities/assessment_source.py) / [Feedback](https://mlflow.org/docs/latest/genai/assessments/feedback/) | HUMAN、LLM_JUDGE、CODE 来源区分和明确 source_id | 宽松默认身份或把结构通过当模型准确 |
| [Label Studio Prediction/Annotation](https://github.com/HumanSignal/label-studio/blob/develop/label_studio/tasks/models.py) / [Predictions](https://labelstud.io/guide/predictions) | 机器预测与人工标注分开，保留原始来源 | 自动把 prediction 复制成人工 annotation 或 ground truth |
| [promptfoo llmRubric（固定 ref）](https://github.com/promptfoo/promptfoo/blob/56ee7306/src/assertions/llmRubric.ts) / [Judge 指南](https://www.promptfoo.dev/docs/guides/llm-as-a-judge/) | 确定性断言、模型判断、评审器失败分开 | 将失败/缺证据/解析失败记为通过 |

来源于 2026-09-10 的 3 次 Exa 检索（请求结果数合计 15）及 GitHub 连接器读取的 3 份源码。只借鉴机制；本次不是完整许可证审计。Label Studio 文件头注明 Apache-2.0；未来实际复制源码或引入依赖仍须核对各项目 LICENSE/NOTICE 及传递依赖，开源许可也不替代输入材料许可。

## 回退

停用 `ai-review` 入口即可停止新增开发评审；正式人审流程无需数据迁移。不要删除或修改既有人工 Dossier/Worksheet。未经过真人确认的 AI 文件不能通过格式转换提升为正式基准。
