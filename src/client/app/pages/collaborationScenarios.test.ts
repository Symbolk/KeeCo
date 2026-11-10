import { describe, expect, it } from 'vitest';
import { collaborationScenarios, fillScenarioPrompt } from './collaborationScenarios';

describe('scene shortcuts', () => {
  it('fills an empty composer directly and preserves an existing draft', () => {
    const prompt = collaborationScenarios[0].prompt;
    expect(fillScenarioPrompt('', prompt)).toBe(prompt);
    expect(fillScenarioPrompt('@资料员 研究问题：多模态检索', prompt)).toBe(
      '@资料员 研究问题：多模态检索\n\n' + prompt
    );
  });
  it('does not duplicate a preset and replaces only the previous unedited insertion when switching scenes', () => {
    const research = collaborationScenarios[0].prompt;
    const office = collaborationScenarios[1].prompt;
    const current = fillScenarioPrompt('原草稿', research);
    expect(fillScenarioPrompt(current, research, research)).toBe(current);
    expect(fillScenarioPrompt(current, research)).toBe(current);
    const switched = fillScenarioPrompt(current + '\n我补充的材料', office, research);
    expect(switched).toBe('原草稿\n\n' + office + '\n我补充的材料');
    expect(fillScenarioPrompt('用户改写的要求', office, research)).toBe(
      '用户改写的要求\n\n' + office
    );
  });
});
