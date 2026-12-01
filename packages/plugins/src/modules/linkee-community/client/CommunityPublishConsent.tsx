import { Disclosure, Checkbox } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function CommunityPublishConsent({
  value,
  onChange
}: {
  value?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <div>
      <Disclosure>
        <Disclosure.Summary>{copy('灵玑社区内容授权声明')}</Disclosure.Summary>
        <p>
          同时确认您授权“灵玑OS”社区对本次提交发布的内容进行公开展示、分享和分发。以单位/团队名义提交的，确认您为授权代表。授权声明包括：
        </p>
        <ol>
          <li>
            所提交的Skills/能力内容及相关材料为您或所在单位自主开发，或已合法取得完整授权，不侵犯任何第三方的知识产权、商业秘密及其他合法权益；
          </li>
          <li>
            授权通明湖中心作为社区管理方对所提交的内容进行存储、展示、复制、发布、传播、整合及后续维护管理，授权“灵玑OS”社区对所提交的内容进行公开展示、分享和分发。
          </li>
          <li>保证所填写信息真实、准确，并愿意承担因内容权利瑕疵或信息不实产生的相应责任。</li>
        </ol>
      </Disclosure>
      <Checkbox checked={value ?? false} onChange={(event) => onChange?.(event.target.checked)}>
        {copy('我已阅读并同意内容授权声明')}
      </Checkbox>
    </div>
  );
}
