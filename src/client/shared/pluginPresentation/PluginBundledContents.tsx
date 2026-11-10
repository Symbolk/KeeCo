import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { FileText, Focus, PenTool } from 'lucide-react';
import type { PluginDisplayDocument } from './display';
import './PluginBundledContents.css';

export function PluginBundledContents({ product }: { product: PluginDisplayDocument['product'] }) {
  if (product.sourceNamespace !== 'bundled' || product.packageKey !== 'whiteboard') return null;
  return (
    <div className="plugin-bundled-contents">
      {[
        { icon: PenTool, title: '图形与连线', description: '绘制文字、图形、箭头和便签。' },
        {
          icon: Focus,
          title: '选区协作',
          description: '将选中的内容分享给会话，再进行读取和编辑。'
        },
        {
          icon: FileText,
          title: '图文笔记',
          description: '将选区整理为可独立编辑、保留图示的笔记。'
        }
      ].map(({ icon: Icon, title, description }) => (
        <div key={title} className="plugin-bundled-content">
          <span className="plugin-bundled-content-icon" aria-hidden>
            <Icon size={21} strokeWidth={1.6} />
          </span>
          <div>
            <strong>{interfaceCopy(title)}</strong>
            <p>{interfaceCopy(description)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
