import type { ProductDisplayProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { FileText, Focus, PenTool } from 'lucide-react';
export const whiteboardProductDetail: ProductDisplayProvider = (product) => {
  if (product.sourceNamespace !== 'bundled' || product.packageKey !== 'whiteboard') return;
  return {
    permission: '仅访问你明确分享的白板范围；锁定对象不会被修改。',
    features: [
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
    ]
  };
};
