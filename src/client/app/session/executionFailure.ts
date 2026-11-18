import { interfaceCopy } from '@keeco/shared/interfaceCopy';
type FailurePayload = { failure?: { message?: string; code?: string } | null };

/** Only known diagnostic codes become product copy; arbitrary provider errors may contain secrets. */
export function toolFailureText(error: unknown, failureCode?: string): string | undefined {
  const raw =
    typeof error === 'string'
      ? error
      : error &&
          typeof error === 'object' &&
          'message' in error &&
          typeof error.message === 'string'
        ? error.message
        : '';
  // The legacy Session Office bridge appended argument guidance to every review error.
  const message = raw.replace(/\. Supply correct parameters before retrying\.$/, '');
  const [summary, finding] = message.split('\n已发现待修改内容：', 2);
  const timeout =
    /^内容核验超时，草稿已保存。已完成 (\d{1,7}) 条初核、(\d{1,7}) 条复核。继续导出将从这里接续。$/.exec(
      summary ?? message
    );
  if (timeout) {
    const status = interfaceCopy(
      '内容核验超时，草稿已保存。已完成 {{facts}} 条初核、{{relations}} 条复核。继续导出将从这里接续。',
      { facts: timeout[1], relations: timeout[2] }
    );
    // Only the Office owner's typed timeout can disclose a document finding.
    return failureCode === 'office.publication_review_timeout' && finding
      ? status + '\n' + finding.slice(0, 450)
      : status;
  }
  switch (failureCode) {
    case 'office.publication_review_timeout':
      return interfaceCopy('内容核验超时，草稿和进度已保存。请继续导出同一版文档。');
    case 'office.publication_review_rejected': {
      const excerpt =
        message.startsWith('内容核验未通过，草稿已保存但尚未发布。') &&
        message.split('\n')[1]?.match(/^[^「\n]{1,160}(「.{1,160}」：.{1,320})/u);
      if (excerpt) return excerpt[1]!;
      return interfaceCopy(
        '部分内容缺少原材料支持。请按核验指出的问题修改草稿或补充依据，再导出。'
      );
    }
    case 'office.publication_review_stalled':
      return interfaceCopy(
        '多次核验均无新进展，已停止自动重试。草稿已保存，可稍后在会话中继续导出。'
      );
    case 'office.publication_review_pending':
      return interfaceCopy('内容核验暂未完成，草稿已保存。请在同一文档上重试导出。');
    case 'office.not_found':
      return interfaceCopy('未找到文档或方案。请检查所选文档。');
    case 'office.version_conflict':
      return interfaceCopy('文档版本已变化。请打开最新版本后重试。');
    case 'office.permission_denied':
      return interfaceCopy('当前身份没有执行这项文档操作的权限。');
  }
  // Older receipts contain only the public message from the Office service.
  if (message === 'office: document or proposal not found')
    return interfaceCopy('未找到文档或方案。请检查所选文档。');
  if (/^生成已启动（generationId=/.test(message))
    return interfaceCopy('此文档已启动生成。请继续生成页面或修改大纲，无需重新创建文档。');
  if (message.includes('的占位符放不下这段内容。请改版式或拆页，不要删掉内容。'))
    return interfaceCopy('当前版式容纳不下内容。请调整版式或拆页，并保留原有内容。');
  if (message === 'Error: Native tool owner closed' || message === 'Native tool owner closed')
    return interfaceCopy('工具服务已关闭，请先核对本次操作的结果。');
  if (message === '内容核验暂未完成，草稿已保存。可对同一文档重试导出；不要重新创建文档。')
    return interfaceCopy('内容核验暂未完成，草稿已保存。请在同一文档上重试导出。');
  if (message.startsWith('内容核验未通过，草稿已保存但尚未发布。'))
    return interfaceCopy('部分内容缺少原材料支持。请按核验指出的问题修改草稿或补充依据，再导出。');
  if (message.startsWith('同一草稿的内容核验已连续中断三次，'))
    return interfaceCopy('连续三次核验中断，已停止自动重试。草稿已保存，可在会话中继续导出。');
  if (message.startsWith('同一草稿的内容核验已连续三次未取得进展，'))
    return interfaceCopy(
      '多次核验均无新进展，已停止自动重试。草稿已保存，可稍后在会话中继续导出。'
    );
  // Native schema refinements can arrive as a serialized Zod issue list.
  if (message.startsWith('[')) {
    try {
      const issues: unknown = JSON.parse(message);
      if (
        Array.isArray(issues) &&
        issues.length > 0 &&
        issues.every(
          (issue) =>
            issue?.code === 'custom' &&
            Array.isArray(issue.path) &&
            typeof issue.message === 'string'
        )
      )
        return interfaceCopy('工具调用参数不符合要求，未能完成此操作。');
    } catch {
      // Other diagnostics still use the known codes below.
    }
  }
  const code = message.split(':', 1)[0]?.trim();
  switch (code) {
    case 'data_source_changed':
      return interfaceCopy('读取资料时发现版本不一致。请在当前会话继续，以重新核对来源。');
    case 'native_history_context_timed_out':
      return interfaceCopy('读取会话历史超时。请稍后继续；已保存的文档和核验进度仍可使用。');
    case 'office_catalog_history_source_changed':
      return interfaceCopy(
        '会话引用的主题或模板版本未通过校验。可在新会话中打开已保存的文档继续。'
      );
    case 'office_history_source_unavailable':
    case 'office_history_evidence_unverifiable':
    case 'office_preference_history_ledger_unavailable':
      return interfaceCopy(
        '历史文档操作记录未通过校验，执行已暂停。已保存的文档仍保留，请复制问题信息供排查。'
      );
    case 'application_call_declaration_required':
    case 'application_dependency_declaration_required':
    case 'application_execution_subject_unavailable':
      return interfaceCopy('内部执行授权校验未通过，此操作尚未执行。请复制问题信息供排查。');
    case 'project_session_required':
      return interfaceCopy('这项操作需要访问项目资源。请将会话关联到对应的项目后重试。');
    case 'memory_history_envelope_unsupported':
      return interfaceCopy('读取历史工具记录时中断。请在本会话重新发送上一条消息。');
    case 'project_file_tools_unavailable':
    case 'data_project_files_unavailable':
      return interfaceCopy('项目文件服务当前不可用，此操作尚未执行。');
    case 'capability_permission_denied':
      return interfaceCopy('当前授权不允许此操作。请检查对应能力及资源的授权设置。');
    case '此文档或来源文件权限已关闭。':
      return interfaceCopy(
        '文档或来源文件的授权校验未通过。请先查看文档当前状态，避免重复创建或重复写入。'
      );
    case 'invalid arguments':
    case 'INVALID_ARGS':
    case 'invalid_request':
      return interfaceCopy('工具调用参数不符合要求，未能完成此操作。');
    default:
      return undefined;
  }
}

// Native runs settle with the provider's message only, so codes alone miss them.
const PROVIDER_FAILURES: readonly { code: string; message: RegExp; text: string }[] = [
  {
    code: 'model_dlp_input_denied',
    message: /^(?:model_dlp_input_denied|Model content policy denied the input)$/,
    get text() {
      return interfaceCopy('本次输入未通过所用模型资源的内容检查，尚未发送给模型。');
    }
  },
  {
    code: 'model_dlp_output_denied',
    message: /^(?:model_dlp_output_denied|Model content policy denied the output)$/,
    get text() {
      return interfaceCopy('模型响应未通过内容检查，未展示或作为后续工具输入。');
    }
  },
  {
    code: 'model_dlp_transport_unsupported',
    message:
      /^(?:model_dlp_transport_unsupported|Model content policy requires inspectable text input and output)$/,
    get text() {
      return interfaceCopy(
        '所用模型资源启用了内容检查，当前音频或媒体通道尚不能完成该检查，已拒绝本次调用。'
      );
    }
  },
  {
    code: 'model_dlp_policy_unavailable',
    message: /^(?:model_dlp_policy_unavailable|Model content policy unavailable)$/,
    get text() {
      return interfaceCopy('无法读取所用模型资源的内容规则，已暂停本次调用。请稍后重试。');
    }
  },
  {
    code: 'provider_authentication_failed',
    message: /^(?:provider_authentication_failed|model provider HTTP 401)$/i,
    get text() {
      return interfaceCopy(
        '模型服务认证失败，未能生成回复。请检查该模型服务的 API Key；如果使用企业提供的模型，请联系管理员更新凭据。也可以在输入框选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_permission_denied',
    message: /^(?:provider_permission_denied|model provider HTTP 403)$/i,
    get text() {
      return interfaceCopy(
        '模型服务拒绝了访问。请检查该服务账号是否有权使用所选模型；企业提供的模型请联系管理员处理，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_rate_limited',
    message: /^(?:provider_rate_limited$|model provider HTTP 429$|quota exceeded for )/i,
    get text() {
      return interfaceCopy(
        '模型服务限制了本次请求。请稍后重新发送，或选择其他可用模型；若持续发生，请检查该服务的额度与调用限制。'
      );
    }
  },
  {
    code: 'provider_service_unavailable',
    message: /^(?:provider_service_unavailable|model provider HTTP 5\d\d)$/i,
    get text() {
      return interfaceCopy(
        '模型服务返回了服务端错误。请稍后重新发送，或在输入框选择其他可用模型。'
      );
    }
  },
  {
    code: 'provider_http_error',
    message: /^(?:provider_http_error|model provider HTTP \d{3})$/i,
    get text() {
      return interfaceCopy(
        '模型服务未接受本次请求，当前记录没有更具体的原因。请换一个可用模型，或请模型配置负责人检查服务端调用日志。'
      );
    }
  },
  {
    code: 'provider_unreachable',
    message: /^(?:provider_unreachable|Model provider request failed)$/i,
    get text() {
      return interfaceCopy(
        '无法连接模型服务。请检查网络与服务地址后重新发送，或选择其他可用模型。'
      );
    }
  },
  {
    code: 'provider_subscription_invalid',
    message: /^provider_subscription_invalid$/,
    get text() {
      return interfaceCopy(
        '模型服务的订阅或额度不可用。请由该模型配置负责人检查订阅状态，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'provider_context_exceeded',
    message: /^provider_context_exceeded$/,
    get text() {
      return interfaceCopy(
        '本次请求超出了模型的上下文容量。请减少附件或内容，或选择支持更长上下文的模型。'
      );
    }
  },
  {
    code: 'device_access_revoked',
    message: /device_access_revoked/,
    get text() {
      return interfaceCopy(
        '此设备的企业授权已撤销。已有聊天保留，请重新连接账号或选择其他模型后发送。'
      );
    }
  },
  {
    code: 'connected_model_not_authorized',
    message: /connected_model_not_authorized/,
    get text() {
      return interfaceCopy('此企业模型已停止授权，请检查企业连接或选择其他模型。');
    }
  },
  {
    code: 'connected_model_invalid_response',
    message: /^connected_model_invalid_response$/,
    get text() {
      return interfaceCopy(
        '模型连接返回了无法识别的响应。请检查连接服务是否正常，或选择其他可用模型后重新发送。'
      );
    }
  },
  {
    code: 'connected_model_unavailable',
    message: /connected_model_unavailable/,
    get text() {
      return interfaceCopy(
        '模型服务未能完成回复，未返回具体错误。请重新发送，或选择其他可用模型；若仍失败，请联系支持人员检查模型调用日志。'
      );
    }
  },
  {
    code: 'connected_model_request_too_large',
    message: /connected_model_request_too_large/,
    get text() {
      return interfaceCopy(
        '当前消息与工具说明超出了企业服务的接收限额，请减少附件或工具后重新发送。'
      );
    }
  },
  {
    code: 'connected_model_media_unsupported',
    message: /connected_model_media_unsupported/,
    get text() {
      return interfaceCopy('此企业连接暂不支持媒体附件，请使用文字或选择支持附件的模型。');
    }
  },
  {
    code: '企业模型暂时无法响应，请稍后重试。',
    message: /^企业模型暂时无法响应/,
    get text() {
      return interfaceCopy(
        '模型服务未能完成回复，未返回具体错误。请重新发送，或选择其他可用模型；若仍失败，请联系支持人员检查模型调用日志。'
      );
    }
  },
  {
    code: 'provider_timeout',
    message: /model provider timed out after \d+ms/,
    get text() {
      return interfaceCopy('模型响应超时，请重新发送。');
    }
  },
  {
    code: 'provider_empty_completion',
    message: /model provider finished without an answer or tool call/,
    get text() {
      return interfaceCopy('模型没有返回回复或工具调用。请重新发送，或换一个模型。');
    }
  },
  {
    code: 'provider_invalid_response',
    message: /model provider response carried no message/,
    get text() {
      return interfaceCopy(
        '模型返回的内容无法解析为有效回复或工具调用。请重新发送，或换一个模型。'
      );
    }
  },
  {
    code: 'provider_stream_interrupted',
    message: /model provider stream ended before the completion finished/,
    get text() {
      return interfaceCopy('模型的输出在完成前中断。请重新发送。');
    }
  },
  {
    code: 'provider_truncated',
    message: /model provider truncated the completion/,
    get text() {
      return interfaceCopy('模型输出达到长度上限，回复不完整。');
    }
  },
  {
    code: 'provider_refused',
    message: /model provider refused the completion/,
    get text() {
      return interfaceCopy('模型拒绝了这次请求。');
    }
  }
];

export function providerFailure(payload: FailurePayload) {
  const code = payload.failure?.code;
  const message = payload.failure?.message ?? '';
  return PROVIDER_FAILURES.find(
    (failure) =>
      failure.code === code ||
      failure.message.test(message) ||
      // Older native settlements incorrectly stored the error message as code.
      failure.message.test(code ?? '') ||
      message === failure.code
  );
}

export function failureText(payload: FailurePayload, enterpriseProvided?: boolean): string {
  if (payload.failure?.message?.includes('decision_blocked:tool_recovery_exhausted'))
    return interfaceCopy(
      '同一操作多次失败，已停止自动重试。请查看最后一条错误，检查已保存内容后继续。'
    );
  if (payload.failure?.code === 'task_blocked')
    return interfaceCopy('任务仍有未完成事项，请查看回复中的具体原因。已有内容已保留。');
  const executionFailure =
    toolFailureText(payload.failure?.message) ?? toolFailureText(payload.failure?.code);
  if (executionFailure) return executionFailure;
  const known = providerFailure(payload);
  if (known?.code === 'provider_authentication_failed' && enterpriseProvided !== undefined)
    return enterpriseProvided
      ? interfaceCopy(
          '企业提供的模型认证失败，未能生成回复。请联系管理员检查模型服务凭据，或在输入框选择其他可用模型后重新发送。'
        )
      : interfaceCopy(
          '模型服务认证失败，未能生成回复。请检查该模型服务的 API Key，或在输入框选择其他可用模型后重新发送。'
        );
  return known?.text ?? interfaceCopy('本次执行未完成，请检查运行记录后重新发送。');
}
