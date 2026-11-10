// Import before any acceptance setup. Historical scripted model responses must
// never be used for current debugging or reported as real model validation.
throw new Error(
  'simulated_model_acceptance_disabled: 此历史验收入口使用脚本化模型响应，已按 2026-10-28 约束停用。请改用现有授权与计量链路中的真实模型；不得移除守卫或将历史结果当作当前验收。'
);
