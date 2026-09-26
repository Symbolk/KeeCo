import { describe, expect, it } from 'vitest';
import { apiProfile, platformProfile } from '../packages/plugins/src/profile.js';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';

describe('bundled Cordis plugin market projection', () => {
  it('lists each process capability once without claiming tenant installation rights', () => {
    const rows = [...platformProfile, ...apiProfile].map((entry) => ({
      id: entry.id,
      name: entry.name,
      active: ['keeco-monitor', 'keeco-office', 'keeco-agent-runs'].includes(entry.id)
    }));
    const documents = bundledPluginCatalog(rows);
    expect(new Set(documents.map((item) => item.product.packageKey)).size).toBe(documents.length);
    expect(documents).toHaveLength(rows.length);
    expect(documents.every((item) => item.product.sourceNamespace === 'bundled')).toBe(true);
    expect(documents.every((item) => item.release === null)).toBe(true);
    expect(documents.every((item) => item.actions.length === 0)).toBe(true);
    expect(documents.find((item) => item.product.packageKey === 'office')?.context.health).toBe(
      'available'
    );
    expect(documents.find((item) => item.product.packageKey === 'document')?.context.health).toBe(
      'unavailable'
    );
  });
});
