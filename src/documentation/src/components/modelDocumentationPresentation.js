const MODEL_NAME_SEPARATORS = /[\s._\p{Dash_Punctuation}]+/gu;

export function normalizeModelName(value) {
  return cleanText(value)
    .normalize('NFKC')
    .toLocaleLowerCase()
    .split(MODEL_NAME_SEPARATORS)
    .filter(Boolean)
    .join(' ');
}

export function buildModelDocumentationPresentation(model) {
  const asset = model.modelAsset || null;
  const title = cleanText(model.displayName || model.baseModelName || model.modelId);
  const aliases = uniqueValues(
    [model.upstreamModelName, model.baseModelName, asset?.officialName, asset?.baseModelName],
    normalizeModelName,
    [title]
  );
  const rows = [];

  appendRow(rows, 'provider', '渠道', model.providerName);
  appendRow(rows, 'upstreamModelId', '上游模型 ID', model.upstreamModelId, {
    code: true
  });
  appendRow(rows, 'aliases', '其他名称', aliases.join('、'));
  appendRow(rows, 'specification', '上下文 / 最大输出', buildSpecification(model, asset));

  if (asset) {
    appendRow(rows, 'assetId', '资产 ID', asset.id, { code: true });
    appendRow(rows, 'publisher', '发布方', asset.publisher || asset.vendor);
    appendRow(
      rows,
      'assetStatus',
      '资产状态 / 发布日期',
      [modelAssetStatusLabel(asset.status), cleanText(asset.releaseDate)]
        .filter(Boolean)
        .join(' / ')
    );
    appendRow(
      rows,
      'modalities',
      '模态',
      uniqueValues(asset.modalities, normalizeInlineValue).join('、')
    );
    appendRow(rows, 'documentation', '公开文档', asset.openDocUrl ? '查看官方文档' : '', {
      href: cleanText(asset.openDocUrl)
    });
  }

  const traits = uniqueValues(
    [
      ...(model.modelTypes || []),
      ...(asset?.modelTypes || []),
      ...(model.modelFeatures || []),
      ...(asset?.capabilities || []),
      modelSourceLabel(model.modelSource),
      modelSourceLabel(asset?.modelSource)
    ],
    normalizeInlineValue
  );

  return {
    title,
    summary: buildSummary(model.providerName, asset),
    aliases,
    rows,
    traits,
    description: cleanText(asset?.description),
    assetMissing: !asset
  };
}

function appendRow(rows, key, label, value, options = {}) {
  const normalizedValue = cleanText(value);
  if (!normalizedValue) return;

  rows.push({
    key,
    label,
    value: normalizedValue,
    ...(options.code ? { code: true } : {}),
    ...(options.href ? { href: options.href } : {})
  });
}

function buildSpecification(model, asset) {
  const channelContext = positiveNumber(model.contextLength);
  const assetContext = positiveNumber(asset?.contextWindow);
  const channelOutput = positiveNumber(model.maxOutputTokens);
  const assetOutput = positiveNumber(asset?.maxOutputTokens);
  const primary = formatSpecificationParts(
    channelContext ?? assetContext,
    channelOutput ?? assetOutput
  );
  if (!primary) return '';

  const assetDifferences = formatSpecificationParts(
    channelContext !== null && assetContext !== null && channelContext !== assetContext
      ? assetContext
      : null,
    channelOutput !== null && assetOutput !== null && channelOutput !== assetOutput
      ? assetOutput
      : null
  );

  return assetDifferences ? `${primary}；资产标称：${assetDifferences}` : primary;
}

function formatSpecificationParts(context, output) {
  return [
    context !== null ? `上下文 ${formatTokenWindow(context)}` : '',
    output !== null ? `最大输出 ${formatTokenWindow(output)}` : ''
  ]
    .filter(Boolean)
    .join(' / ');
}

function buildSummary(providerValue, asset) {
  const provider = cleanText(providerValue);
  const publisher = cleanText(asset?.publisher || asset?.vendor);
  let ownership = '';

  if (publisher && provider && normalizeInlineValue(publisher) === normalizeInlineValue(provider)) {
    ownership = `由 ${publisher} 提供`;
  } else if (publisher && provider) {
    ownership = `由 ${publisher} 发布，通过 ${provider} 渠道提供`;
  } else if (publisher) {
    ownership = `由 ${publisher} 发布`;
  } else if (provider) {
    ownership = `由 ${provider} 渠道提供`;
  }

  const details = [];
  const status = modelAssetStatusLabel(asset?.status);
  if (status) details.push(`${status}版本`);

  const modalities = uniqueValues(asset?.modalities, normalizeInlineValue).map(modalityLabel);
  if (modalities.length > 0) {
    details.push(`支持${joinNaturalList(modalities)}输入`);
  }

  const sentences = [ownership, details.join('，')].filter(Boolean);
  return sentences.length > 0 ? `${sentences.join('；')}。` : '';
}

function uniqueValues(values, normalizer, initialValues = []) {
  const seen = new Set(initialValues.map(normalizer).filter(Boolean));
  const result = [];

  for (const value of values || []) {
    const text = cleanText(value);
    const normalized = normalizer(text);
    if (!text || !normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(text);
  }

  return result;
}

function normalizeInlineValue(value) {
  return cleanText(value).normalize('NFKC').toLocaleLowerCase();
}

function modelSourceLabel(source) {
  return (
    {
      open: '开源',
      closed: '闭源',
      unknown: '未知'
    }[source] || ''
  );
}

function modelAssetStatusLabel(status) {
  return (
    {
      stable: '稳定',
      preview: '预览',
      deprecated: '已弃用'
    }[status] || ''
  );
}

function modalityLabel(modality) {
  return (
    {
      text: '文本',
      image: '图像',
      audio: '音频',
      video: '视频'
    }[normalizeInlineValue(modality)] || modality
  );
}

function joinNaturalList(values) {
  if (values.length < 2) return values[0] || '';
  return `${values.slice(0, -1).join('、')}与${values.at(-1)}`;
}

function formatTokenWindow(value) {
  if (value >= 1_000_000) return `${trimNumber(value / 1_000_000)}M`;
  if (value >= 1_000) return `${trimNumber(value / 1_000)}K`;
  return value.toLocaleString('zh-CN');
}

function trimNumber(value) {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 });
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function cleanText(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}
