import { Button, Input, Modal, Select, Space, Switch, Tag } from '@keeco/components/basic';
import { Layers3 } from 'lucide-react';
import { useState } from 'react';
import { SystemCard } from '@keeco/components/basic/SystemCard';
import './SystemAppearancePreview.css';

/** Uses the same production primitives as business pages, including portalled controls. */
export function SystemAppearancePreview() {
  const [open, setOpen] = useState(false);
  return (
    <SystemCard
      className="system-appearance-preview"
      title="组件预览"
      icon={<Layers3 size={17} />}
      action={<Tag>实时生效</Tag>}
    >
      <p>切换风格，查看卡片、输入框、按钮与弹窗的实际效果。</p>
      <div className="system-appearance-preview-controls">
        <Input aria-label="风格预览输入框" placeholder="输入一些文字，试试新的风格" />
        <Select
          aria-label="风格预览选择框"
          defaultValue="work"
          options={[
            { value: 'work', label: '工作空间' },
            { value: 'personal', label: '我的文件' }
          ]}
        />
        <Button type="primary" onClick={() => setOpen(true)}>
          预览弹窗
        </Button>
      </div>
      <Space className="system-appearance-preview-switch">
        <Switch defaultChecked aria-label="预览开关" />
        <span>开关与表单也使用统一风格</span>
      </Space>
      <Modal
        title="统一的应用体验"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => setOpen(false)}
        okText="完成"
        cancelText="关闭"
      >
        <p>弹窗、菜单和下拉选项会跟随当前应用风格。</p>
        <Input aria-label="弹窗预览输入框" placeholder="同一套组件，相同的使用习惯" />
      </Modal>
    </SystemCard>
  );
}
