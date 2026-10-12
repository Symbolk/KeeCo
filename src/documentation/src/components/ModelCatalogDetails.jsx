import React, { useState } from 'react';
import { ProtocolRouteGraphView } from '@keeco/components/advanced/ProtocolRouteGraphView';
import { buildModelDocumentationPresentation } from './modelDocumentationPresentation';

export function ModelDetails({ state }) {
  const [copied, setCopied] = useState(false);
  const model = state.model;

  if (state.status === 'loading') {
    return <DocsState message="正在按需加载模型文档…" />;
  }
  if (state.status === 'error' || !model) {
    return (
      <section className="model-docs-runtime">
        <DocsState tone="error" message={state.error || '未找到模型文档'} />
      </section>
    );
  }

  const presentation = buildModelDocumentationPresentation(model);
  const priceTiers = resolvePriceTiers(model);

  async function copyModelId() {
    if (!navigator.clipboard?.writeText) return;

    try {
      await navigator.clipboard.writeText(model.modelId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <article className="model-docs-runtime model-docs-detail">
      <header className="model-docs-title-block">
        <h1 className="model-docs-title">{presentation.title}</h1>
        <div className="model-docs-title-id">
          <span>模型 ID</span>
          <code>{model.modelId}</code>
          <button
            type="button"
            aria-label={`复制模型 ID ${model.modelId}`}
            onClick={() => void copyModelId()}
          >
            {copied ? '已复制' : '复制'}
          </button>
        </div>
        {presentation.summary ? <p className="model-docs-summary">{presentation.summary}</p> : null}
      </header>

      <DocsSection title="模型概览">
        <dl className="model-docs-overview-list" aria-label="模型概览">
          {presentation.rows.map((row) => (
            <div className="model-docs-overview-row" key={row.key}>
              <dt>{row.label}</dt>
              <dd>
                <OverviewValue row={row} />
              </dd>
            </div>
          ))}
          {presentation.traits.length > 0 ? (
            <div className="model-docs-overview-row">
              <dt>类型与能力</dt>
              <dd aria-label="类型与能力">{presentation.traits.join('、')}</dd>
            </div>
          ) : null}
        </dl>

        {presentation.assetMissing ? (
          <p className="model-docs-muted model-docs-asset-state">未关联标准模型资产</p>
        ) : null}

        {presentation.description ? (
          <div className="model-docs-description">
            <h3>说明</h3>
            <p>{presentation.description}</p>
          </div>
        ) : null}
      </DocsSection>

      <DocsSection
        title="价格与限流"
        meta={
          <span className="model-docs-section-meta">
            {model.priceCurrency || 'CNY'} · 1M Tokens
          </span>
        }
      >
        <div className="model-docs-pricing-scroll">
          <table className="model-docs-pricing-table" aria-label="模型价格">
            <thead>
              <tr>
                <th>输入 Token</th>
                <th>输出 Token</th>
                <th>输入</th>
                <th>输出</th>
                <th>隐式缓存命中</th>
                <th>显式缓存读取</th>
                <th>缓存创建</th>
                <th>推理输出</th>
                <th>图像输出</th>
              </tr>
            </thead>
            <tbody>
              {priceTiers.length > 0 ? (
                priceTiers.map((tier, index) => (
                  <tr key={tier.id || `${tier.minInputTokens || 0}-${index}`}>
                    <td>{formatTokenRange(tier.minInputTokens, tier.maxInputTokens)}</td>
                    <td>{formatTokenRange(tier.minOutputTokens, tier.maxOutputTokens)}</td>
                    <td>
                      {formatModelPrice(
                        tier.inputPricePer1k,
                        tier.inputPriceCentsPer1k,
                        model.inputPriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.outputPricePer1k,
                        tier.outputPriceCentsPer1k,
                        model.outputPriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.implicitCacheHitPricePer1k,
                        tier.implicitCacheHitPriceCentsPer1k,
                        model.cachePriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.explicitCacheReadPricePer1k,
                        tier.explicitCacheReadPriceCentsPer1k,
                        model.cachePriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.cacheCreationPricePer1k,
                        tier.explicitCacheCreate5mPriceCentsPer1k ??
                          tier.explicitCacheCreate1hPriceCentsPer1k,
                        model.cachePriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.reasoningOutputPricePer1k,
                        undefined,
                        model.outputPriceCurrency || model.priceCurrency
                      )}
                    </td>
                    <td>
                      {formatModelPrice(
                        tier.imageOutputPricePer1k,
                        undefined,
                        model.outputPriceCurrency || model.priceCurrency
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="model-docs-pricing-empty" colSpan={9}>
                    暂无定价
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="model-docs-limits" aria-label="调用限流">
          <div>
            <span>RPM</span>
            <strong>{formatNumber(model.rpmLimit)}</strong>
          </div>
          <div>
            <span>TPM</span>
            <strong>{formatNumber(model.tpmLimit)}</strong>
          </div>
        </div>
      </DocsSection>

      <DocsSection title="协议路由线路图">
        {state.graph?.edges?.length ? (
          <div className="model-docs-route-graph">
            <ProtocolRouteGraphView
              mode="readonly"
              graph={state.graph}
              providerName={model.providerName}
              providerBaseUrl={model.baseUrl}
            />
          </div>
        ) : (
          <p className="model-docs-muted">当前后端未返回协议路由线路图。</p>
        )}
      </DocsSection>
    </article>
  );
}

function OverviewValue({ row }) {
  if (row.code) return <code>{row.value}</code>;
  if (row.href) {
    return (
      <a className="model-docs-asset-link" href={row.href} target="_blank" rel="noreferrer">
        {row.value}
      </a>
    );
  }
  return row.value;
}

function DocsSection({ title, meta, children }) {
  return (
    <section className="model-docs-section">
      <header className="model-docs-section-heading">
        <h2>{title}</h2>
        {meta}
      </header>
      {children}
    </section>
  );
}

function DocsState({ message, tone = 'default' }) {
  return (
    <div
      className={`model-docs-state model-docs-state-${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {message}
    </div>
  );
}

function resolvePriceTiers(model) {
  if (Array.isArray(model.priceTiers) && model.priceTiers.length > 0) {
    return model.priceTiers;
  }
  const hasFlatPricing = [
    model.inputPricePer1k,
    model.outputPricePer1k,
    model.implicitCacheHitPricePer1k,
    model.explicitCacheReadPricePer1k,
    model.cacheCreationPricePer1k,
    model.reasoningOutputPricePer1k,
    model.imageOutputPricePer1k,
    model.inputPriceCentsPer1k,
    model.outputPriceCentsPer1k
  ].some(hasValue);
  if (!hasFlatPricing) return [];
  return [
    {
      minInputTokens: 0,
      maxInputTokens: null,
      minOutputTokens: 0,
      maxOutputTokens: null,
      inputPricePer1k: model.inputPricePer1k,
      outputPricePer1k: model.outputPricePer1k,
      implicitCacheHitPricePer1k: model.implicitCacheHitPricePer1k,
      explicitCacheReadPricePer1k: model.explicitCacheReadPricePer1k,
      cacheCreationPricePer1k: model.cacheCreationPricePer1k,
      reasoningOutputPricePer1k: model.reasoningOutputPricePer1k,
      imageOutputPricePer1k: model.imageOutputPricePer1k,
      inputPriceCentsPer1k: model.inputPriceCentsPer1k,
      outputPriceCentsPer1k: model.outputPriceCentsPer1k,
      implicitCacheHitPriceCentsPer1k: model.implicitCacheHitPriceCentsPer1k,
      explicitCacheReadPriceCentsPer1k: model.explicitCacheReadPriceCentsPer1k,
      explicitCacheCreate5mPriceCentsPer1k: model.explicitCacheCreate5mPriceCentsPer1k,
      explicitCacheCreate1hPriceCentsPer1k: model.explicitCacheCreate1hPriceCentsPer1k
    }
  ];
}

function formatModelPrice(per1k, legacyMinorPer1k, currency) {
  const per1kValue = optionalNumber(per1k);
  const legacyValue = optionalNumber(legacyMinorPer1k);
  const perMillion =
    per1kValue !== null
      ? per1kValue * 1000
      : legacyValue !== null
        ? (legacyValue / 100) * 1000
        : null;
  if (perMillion === null) return '—';
  const symbol = currency === 'USD' ? '$' : '￥';
  return `${symbol}${perMillion.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  })}/1M`;
}

function formatTokenRange(minimum, maximum) {
  const min = optionalNumber(minimum) ?? 0;
  const max = optionalNumber(maximum);
  return `${min.toLocaleString('zh-CN')} – ${max === null ? '∞' : max.toLocaleString('zh-CN')}`;
}

function formatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number.toLocaleString('zh-CN') : '—';
}

function optionalNumber(value) {
  if (!hasValue(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}
