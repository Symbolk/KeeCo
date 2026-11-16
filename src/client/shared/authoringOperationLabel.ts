import { interfaceCopy } from './interfaceCopy';

const labels = new Map([
  ['catalog', '查看可用资源'],
  ['create', '保存草稿'],
  ['read', '读取进度'],
  ['record_requirements', '记录需求'],
  ['revise', '修订草稿'],
  ['test', '测试草稿'],
  ['prepare_publication', '准备发布确认'],
  ['configure', '配置优化']
]);

export function authoringOperationLabel(operation: string, language?: string) {
  const label = labels.get(operation.replaceAll(' ', '_'));
  return label && interfaceCopy(label, {}, language);
}
