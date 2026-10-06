import { expect, it } from 'vitest';
import { scenarioPluginSelections } from './officeScenarios';
import type { ExecutionPluginCatalogItemView } from '../../shared/api/types';

const office = {
  packageKey: 'office',
  installationHandle: 'installed-office',
  installationControlVersion: 4,
  selectable: true,
  availability: 'ready',
  abilities: [
    { id: 'inspect', kind: 'tool' },
    { id: 'compose', kind: 'tool' },
    { id: 'generatepage', kind: 'tool' },
    { id: 'undo', kind: 'tool' }
  ]
} as ExecutionPluginCatalogItemView;
it('selects only real advertised operations and keeps unrelated plugin pins', () => {
  const manual = { installationId: 'calendar', controlVersion: 2, operations: ['read'] };
  expect(scenarioPluginSelections('document', [office], [manual])).toEqual([
    manual,
    { installationId: 'installed-office', controlVersion: 4, operations: ['inspect', 'compose'] }
  ]);
  const slides = scenarioPluginSelections('presentation', [office], []);
  expect(slides[0]?.operations).toEqual(['inspect', 'compose', 'generatepage']);
  expect(scenarioPluginSelections('document', [office], slides)[0]?.operations).toEqual([
    'inspect',
    'compose'
  ]);
});
it('does not invent an installation or enable unavailable plugins', () => {
  expect(scenarioPluginSelections('document', [], [])).toEqual([]);
  expect(scenarioPluginSelections('document', [{ ...office, selectable: false }], [])).toEqual([]);
  expect(
    scenarioPluginSelections('document', [{ ...office, installationControlVersion: undefined }], [])
  ).toEqual([]);
});
