import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadPackage } from './workPackages';

afterEach(() => vi.restoreAllMocks());

it('saves a package as one zip holding every file under its path', async () => {
  // The anchor leaves the document as soon as it was clicked, so keep what it carried.
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    downloads.push(this.download);
  });
  let blob: Blob | undefined;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: (value: Blob) => {
      blob = value;
      return 'blob:package';
    }
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => {} });
  downloadPackage('周报助手: 第一版', {
    'keeco.yaml': 'kind: Skill\n',
    'SKILL.md': '---\nname: a\n---\n'
  });
  expect(downloads).toEqual(['周报助手- 第一版.zip']);
  expect(document.querySelector('a[download]')).toBeNull();
  // Read the archive back with the library that wrote it.
  const names = Object.keys(unzipSync(new Uint8Array(await blob!.arrayBuffer()))).sort();
  expect(names).toEqual(['SKILL.md', 'keeco.yaml']);
});
