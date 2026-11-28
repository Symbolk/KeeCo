import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sparkles } from 'lucide-react';
import {
  AgentComposer,
  AgentComposerInput,
  AgentComposerToolbar,
  AgentComposerAction
} from '../../src/client/components/advanced/AgentComposer';
import { AgentInputComposer } from '../../src/client/components/advanced/AgentInputComposer';
import { Disclosure } from '../../src/client/components/basic/Disclosure';
import { createComponentThemeStyle } from '../../src/client/components/basic/themeStyle';
import { useCompactViewport } from '../../src/client/shared/hooks/useCompactViewport';
import { defaultThemePackageId, themePackagePalette } from '../../src/client/shared/theme';
import '../../src/client/components/advanced/AgentInputComposer.css';
import '../../src/client/app/kee/keeWorkspace.css';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') === 'dark' ? 'dark' : 'light';
const themeStyle = createComponentThemeStyle(
  themePackagePalette(defaultThemePackageId, mode),
  mode
);
for (const [key, value] of Object.entries(themeStyle))
  document.documentElement.style.setProperty(key, value);
document.documentElement.style.setProperty(
  '--ant-color-primary',
  themeStyle['--keeco-color-primary']
);

function Fixture() {
  const [value, setValue] = useState('');
  const mobile = useCompactViewport();
  if (params.has('add-menu'))
    return (
      <div style={{ width: 'min(640px, 90%)', margin: '150px auto 0' }}>
        <AgentInputComposer
          actionLayout="single"
          inputAriaLabel="message"
          value={value}
          onValueChange={setValue}
          onSubmit={() => {}}
          onFilesSelected={() => {}}
          capabilities={[
            {
              id: 'skill',
              label: '技能',
              description: '',
              icon: Sparkles,
              onToggle: () => {},
              items: Array.from({ length: 34 }, (_, index) => ({
                id: String(index),
                name: '示例技能 ' + (index + 1),
                selected: false
              }))
            }
          ]}
        />
      </div>
    );
  return (
    <main className="kee-home">
      <button id="outside" type="button">
        和 Kee 对话
      </button>
      <section className="kee-home-composer">
        <h2>你和 Kee</h2>
        <div
          className="agent-input-composer"
          data-layout="single"
          data-mobile={mobile ? '' : undefined}
        >
          <AgentComposer
            className="agent-home-composer-host"
            surfaceClassName="agent-home-composer"
          >
            <AgentComposerInput
              value={value}
              onValueChange={setValue}
              inputAriaLabel="message"
              placeholder="输入消息或任务…"
              wrapperClassName="agent-home-composer-input-stack"
            />
            <AgentComposerToolbar
              className="agent-home-composer-actions"
              start={
                <AgentComposerAction className="agent-home-circle-action" aria-label="添加">
                  +
                </AgentComposerAction>
              }
              end={<AgentComposerAction aria-label="发送">↑</AgentComposerAction>}
            />
          </AgentComposer>
        </div>
      </section>
      <Disclosure className="kee-more">
        <Disclosure.Summary>再看 2 条</Disclosure.Summary>
        <p>折叠内容</p>
      </Disclosure>
      <div className="agent-home-palette-options" role="listbox" aria-label="palette-options">
        <button type="button" role="option" aria-selected="true">
          <span>
            <b>已选项</b>
          </span>
        </button>
        <button type="button" role="option" aria-selected="false">
          <span>
            <b>普通项</b>
          </span>
        </button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
