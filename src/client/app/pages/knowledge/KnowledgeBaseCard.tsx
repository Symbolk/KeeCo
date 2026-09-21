import { Button, Tag } from 'antd';
import { Database, Trash2 } from 'lucide-react';
import type { KnowledgeBase } from '@tlaic/shared/api';
import { formatFullDateTime } from '@tlaic/shared/domain';

export function KnowledgeBaseCard({
  base,
  canManage,
  onOpen,
  onDelete
}: {
  base: KnowledgeBase;
  canManage: boolean;
  onOpen: (base: KnowledgeBase) => void;
  onDelete: (base: KnowledgeBase) => void;
}) {
  return (
    <article className="knowledge-base-card" onClick={() => onOpen(base)}>
      <header className="knowledge-base-card-header">
        <span className="knowledge-base-card-icon" aria-hidden="true">
          <Database size={18} />
        </span>
        <div className="knowledge-base-card-heading">
          <h3 className="knowledge-base-card-title" title={base.name}>
            {base.name}
          </h3>
          {!base.enabled && <Tag variant="filled">已停用</Tag>}
        </div>
        {canManage && (
          <span onClick={(event) => event.stopPropagation()}>
            <Button
              type="text"
              size="small"
              danger
              aria-label={`删除知识库：${base.name}`}
              icon={<Trash2 size={15} />}
              onClick={() => onDelete(base)}
            />
          </span>
        )}
      </header>

      <p className="knowledge-base-card-description">
        {base.description?.trim() ? base.description : '暂无描述'}
      </p>

      <footer className="knowledge-base-card-footer">
        <span>{base.itemCount} 个文档</span>
        <span>更新于 {formatFullDateTime(base.updatedAt)}</span>
      </footer>
    </article>
  );
}
