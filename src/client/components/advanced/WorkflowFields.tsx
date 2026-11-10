import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  PromptEditor as FlowgramPromptEditor,
  JsonCodeEditor as FlowgramJsonEditor,
  useVariableTree,
  type VariableSelectorProps
} from '@flowgram.ai/form-materials';
import type { ComponentProps, ReactNode } from 'react';
import { TreeSelect } from '../basic';
import './WorkflowFields.css';

export function PromptEditor({
  expanded = false,
  ...props
}: Omit<ComponentProps<typeof FlowgramPromptEditor>, 'style'> & { expanded?: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="keeco-workflow-editor" data-expanded={expanded}>
      <FlowgramPromptEditor {...props} style={expanded ? { height: '100%' } : { minHeight: 156 }} />
    </div>
  );
}
export function JsonCodeEditor(props: ComponentProps<typeof FlowgramJsonEditor>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="keeco-workflow-editor">
      <FlowgramJsonEditor {...props} />
    </div>
  );
}

/** Keep Flowgram's schema/availability resolution; render selection with Ant Design. */
export function VariableSelector({
  value,
  config,
  onChange,
  includeSchema,
  excludeSchema,
  readonly,
  hasError
}: Omit<VariableSelectorProps, 'style' | 'triggerRender'>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const variables = useVariableTree({ includeSchema, excludeSchema });
  const paths = new Map<string, string[]>();
  const labels = new Map<string, ReactNode>();
  type Source = (typeof variables)[number];
  interface Entry {
    value: string;
    title: ReactNode;
    disabled?: boolean;
    children?: Entry[];
  }
  const convert = (node: Source): Entry => {
    const key = String(node.value ?? node.key);
    const path = Array.isArray(node.keyPath) ? node.keyPath.map(String) : key.split('.');
    paths.set(key, path);
    labels.set(
      key,
      node.isRoot ? node.label : `${node.rootMeta?.title ?? path[0]} · ${path.slice(1).join('.')}`
    );
    return {
      value: key,
      title: node.label,
      disabled: node.disabled,
      children: node.children?.map(convert)
    };
  };
  const treeData = variables.map(convert);
  const selected = value?.join('.');
  return (
    <TreeSelect
      className="keeco-workflow-variable-select"
      aria-label={config?.placeholder ?? interfaceCopy('选择变量')}
      value={
        selected
          ? {
              value: selected,
              label:
                labels.get(selected) ?? config?.notFoundContent ?? interfaceCopy('变量已不存在')
            }
          : undefined
      }
      labelInValue
      treeData={treeData}
      disabled={readonly}
      allowClear={!readonly}
      showSearch
      placeholder={config?.placeholder ?? interfaceCopy('选择变量')}
      treeNodeFilterProp="title"
      status={hasError ? 'error' : selected && !paths.has(selected) ? 'warning' : undefined}
      classNames={{ popup: { root: 'keeco-workflow-variable-popup' } }}
      onChange={(next) => onChange(next ? paths.get(next.value) : undefined)}
    />
  );
}
