import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Button } from '../basic/Controls';
import { Modal } from '../basic/Overlays';
import { ListRow, PageHeader } from './PageSkeletons';

afterEach(cleanup);

it('renders the title and actions without any extra wrapper', () => {
  render(<PageHeader title="插件" actions={<button type="button">新建</button>} />);
  const title = screen.getByRole('heading', { level: 1, name: '插件' });
  expect(title.parentElement).toBe(document.querySelector('.keeco-page-header-main'));
});

it('places a leading control on the title row, outside the heading', () => {
  const { container } = render(
    <PageHeader leading={<button type="button">返回</button>} title="插件" />
  );
  const title = screen.getByRole('heading', { level: 1, name: '插件' });
  const back = screen.getByRole('button', { name: '返回' });
  const row = container.querySelector('.keeco-page-header-heading');
  expect(row?.contains(back)).toBe(true);
  expect(back.parentElement).toBe(title.parentElement);
  expect(title.contains(back)).toBe(false);
});

it('uses the row appearance only for actions on the record', () => {
  render(
    <ListRow
      actions={
        <>
          <Button>导出</Button>
          <Button variant="outlined">安装</Button>
          <Modal open title="发布作品" footer={<Button>查看版本</Button>} />
        </>
      }
    >
      <span>我的作品</span>
    </ListRow>
  );
  expect(
    screen.getByRole('button', { name: '导出' }).classList.contains('ant-btn-variant-text')
  ).toBe(true);
  for (const name of ['安装', '查看版本']) {
    expect(
      screen.getByRole('button', { name }).classList.contains('ant-btn-variant-outlined')
    ).toBe(true);
  }
});
