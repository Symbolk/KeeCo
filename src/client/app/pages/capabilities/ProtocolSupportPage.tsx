import { Check } from 'lucide-react';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import './CapabilityCatalog.css';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ProtocolSupportPage.css';

// Support declarations describe implemented adapters, never individual connection health.
const supportedProtocols = [
  {
    name: 'MCP',
    fullName: 'Model Context Protocol',
    description: '连接外部工具与数据，发现和调用服务提供的能力。',
    scope: '支持 stdio 和 Streamable HTTP 连接。'
  },
  {
    name: 'ACP',
    fullName: 'Agent Client Protocol',
    description: '连接智能体与客户端，交换任务、会话和执行结果。',
    scope: '支持客户端与智能体双向接入。'
  },
  {
    name: 'A2A',
    fullName: 'Agent2Agent Protocol',
    description: '让智能体之间发现彼此、委派任务并交换结果。',
    scope: '支持智能体客户端与服务端通信。'
  },
  {
    name: 'A2UI',
    fullName: 'Agent-to-User Interface',
    description: '在会话中呈现智能体生成的交互界面。',
    scope: '支持 A2UI v0.9 消息校验与界面渲染。'
  }
] as const;

export function ProtocolSupportPage() {
  useInterfaceLanguage();
  return (
    <section className="protocol-support" aria-labelledby="protocol-support-title">
      <header className="application-header">
        <div className="application-header-copy">
          <h1 id="protocol-support-title">{copy('协议')}</h1>
          <p>{copy('KeeCo 支持的工具连接、智能体协作与界面协议。')}</p>
        </div>
      </header>
      <ul className="application-list protocol-support-list">
        {supportedProtocols.map(({ name, fullName, description, scope }) => (
          <li className="application-row protocol-support-row" key={name}>
            <div className="application-row-main">
              <span className="application-row-mark">
                <img
                  className="capability-mark"
                  src={capabilityMarks[name.toLowerCase()]}
                  width={32}
                  height={32}
                  alt=""
                />
              </span>
              <div className="application-row-copy">
                <div className="application-row-title protocol-support-heading">
                  <h2>{name}</h2>
                  <span className="application-row-state">
                    <Check size={14} aria-hidden />
                    {copy('已支持')}
                  </span>
                </div>
                <p>{copy(description)}</p>
                <p className="protocol-support-name">{fullName}</p>
                <p className="protocol-support-scope">{copy(scope)}</p>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
