import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ResourceDocument } from '../../../src/client/components/advanced/resourceDocument/ResourceDocument';
import '../../../src/client/components/advanced/ResourceMarkdown.css';

const doc = createRoot(document.getElementById('document')!);
const controls = createRoot(document.getElementById('controls')!);
const sample =
  '## 使用方式\n\n根据提供的资料整理研究结论，保留出处并说明尚未验证的假设。\n\n- 第一步：检查输入\n- 第二步：核对来源\n- 第三步：输出结果\n\n| 项目 | 结果 |\n| --- | --- |\n| 来源 | 已核对 |\n\n```json\n{"enabled": true, "mode": "review"}\n```\n\n';
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function run() {
  const results = [];
  controls.render(<p>正在测试正式构建的组件…</p>);
  for (const targetBytes of [5_000, 25_000, 100_000]) {
    const repeats = Math.ceil(targetBytes / new TextEncoder().encode(sample).length);
    const markdown = '# 文档性能测试\n\n' + sample.repeat(repeats);
    const times: Record<string, number[]> = { before: [], after: [] };
    for (let iteration = 0; iteration < 10; iteration++) {
      for (const variant of iteration % 2 ? ['after', 'before'] : ['before', 'after']) {
        flushSync(() => doc.render(null));
        await nextFrame();
        const start = performance.now();
        flushSync(() =>
          doc.render(
            variant === 'before' ? (
              <div className="resource-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
              </div>
            ) : (
              <ResourceDocument markdown={markdown} />
            )
          )
        );
        document.getElementById('document')!.getBoundingClientRect();
        const duration = performance.now() - start;
        if (iteration >= 2) times[variant].push(duration);
      }
    }
    const stats = (values: number[]) => ({
      median: [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)],
      max: Math.max(...values)
    });
    results.push({
      bytes: new TextEncoder().encode(markdown).length,
      before: stats(times.before),
      after: stats(times.after)
    });
  }
  controls.render(
    <>
      <h1>文档渲染实测</h1>
      <p>正式构建；本机浏览器；解析、React 挂载与同步布局；两轮预热、八轮采样；不含网络与图片。</p>
      <pre id="results">{JSON.stringify(results, null, 2)}</pre>
    </>
  );
}
controls.render(
  <>
    <h1>文档渲染对比</h1>
    <button onClick={() => void run()}>开始测试</button>
  </>
);
