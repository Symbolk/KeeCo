import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConversationalConfigPanel } from '@keeco/plugins/builtin/authoring/client/agentWorkflow/components/ConversationalConfigPanel';
import { createInitialAgentSpec } from '@keeco/plugins/builtin/authoring/client/agentWorkflow/model/agentDraftFactory';
import { AssetLocalizationEditor } from '../components/advanced/AssetLocalizationEditor';
import type { AgentSpec } from '@keeco/plugins/builtin/agents/client/lifecycle';

afterEach(cleanup);
const dictionary = {
  defaultLocale: 'en',
  translations: {
    en: { name: 'English', summary: 'Keep summary' },
    fr: { name: 'Français' },
    'zh-CN': { name: '中文' }
  }
};
function initialSpec() {
  const spec = createInitialAgentSpec({
    key: 'i18n-test',
    name: 'standard',
    goal: 'help',
    sandbox: false,
    i18n: dictionary
  });
  spec.conversation = {
    greeting: 'Standard greeting',
    suggestedQuestions: ['First', 'Second'],
    followUp: { enabled: true, instruction: 'Keep instruction' },
    i18n: {
      defaultLocale: 'en',
      translations: {
        en: {
          greeting: 'Hello',
          'suggestedQuestions.0': 'First translation',
          'suggestedQuestions.1': 'Second translation'
        },
        fr: { greeting: 'Bonjour', 'suggestedQuestions.1': 'Deuxième' }
      }
    }
  };
  return spec;
}
function panel(spec: AgentSpec, onChange: (spec: AgentSpec) => void, syncKey = 'first') {
  return (
    <ConversationalConfigPanel
      spec={spec}
      agentName="standard"
      syncKey={syncKey}
      tenantId="t"
      models={[]}
      plugins={[]}
      skills={[]}
      avatarUrl=""
      workflowEditorHref={() => ''}
      onPluginCatalogRequest={() => {}}
      onAvatarChange={() => {}}
      onChange={onChange}
      onModelChange={() => {}}
      onSave={() => {}}
      onPublish={() => {}}
      hidePlugins
      hideModel
      hideSystemPrompt
    />
  );
}
it('edits a translation and reopens the full draft without losing hidden locales, fields or conversation', () => {
  const spec = initialSpec();
  const onChange = vi.fn();
  const view = render(panel(spec, onChange));
  fireEvent.change(screen.getByLabelText('显示名称 · English'), {
    target: { value: 'Edited name' }
  });
  let saved = onChange.mock.calls.at(-1)![0] as AgentSpec;
  expect(saved.metadata.name).toBe('standard');
  expect(saved.metadata.i18n).toEqual({
    ...dictionary,
    translations: {
      ...dictionary.translations,
      en: { ...dictionary.translations.en, name: 'Edited name' }
    }
  });
  expect(saved.conversation).toEqual(spec.conversation);
  fireEvent.change(screen.getByLabelText('欢迎语 · 标准字段'), {
    target: { value: 'Updated greeting' }
  });
  saved = onChange.mock.calls.at(-1)![0] as AgentSpec;
  expect(saved.conversation).toEqual({ ...spec.conversation, greeting: 'Updated greeting' });
  view.rerender(panel(saved, onChange, 'reopened'));
  expect((screen.getByLabelText('显示名称 · English') as HTMLInputElement).value).toBe(
    'Edited name'
  );
  expect((screen.getByLabelText('欢迎语 · 标准字段') as HTMLInputElement).value).toBe(
    'Updated greeting'
  );
  fireEvent.change(screen.getByLabelText('欢迎语 · English'), {
    target: { value: 'Welcome back' }
  });
  expect(onChange.mock.calls.at(-1)![0].conversation.i18n.translations.fr.greeting).toBe('Bonjour');
});
it('reindexes every language when removing a suggested question', () => {
  const onChange = vi.fn();
  render(panel(initialSpec(), onChange));
  fireEvent.click(screen.getAllByRole('button', { name: '移除' })[0]!);
  const saved = onChange.mock.calls.at(-1)![0] as AgentSpec;
  expect(saved.conversation?.suggestedQuestions).toEqual(['Second']);
  expect(saved.conversation?.i18n?.translations.en).toEqual({
    greeting: 'Hello',
    'suggestedQuestions.0': 'Second translation'
  });
  expect(saved.conversation?.i18n?.translations.fr).toEqual({
    greeting: 'Bonjour',
    'suggestedQuestions.0': 'Deuxième'
  });
});
it('applies the shared metadata editor without dropping unregistered translation keys', async () => {
  const apply = vi.fn();
  render(
    <AssetLocalizationEditor value={{ name: 'standard', i18n: dictionary }} onApply={apply} />
  );
  fireEvent.click(screen.getByRole('button', { name: '名称与描述' }));
  fireEvent.change(screen.getByLabelText('显示名称 · English'), { target: { value: 'Updated' } });
  fireEvent.click(screen.getByRole('button', { name: '应用到草稿' }));
  await waitFor(() => expect(apply).toHaveBeenCalled());
  expect(apply.mock.calls[0]![0].i18n.translations).toMatchObject({
    fr: dictionary.translations.fr,
    en: { name: 'Updated', summary: 'Keep summary' }
  });
});

import { act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SessionStart from '../app/session/SessionStart';
import { setupI18n } from './i18n';
import { assetDisplayView } from './assetLocalization';
it('renders per-field session fallbacks and submits the displayed suggested question', async () => {
  const i18n = setupI18n();
  const select = vi.fn();
  const conversation = {
    greeting: 'Standard hello',
    suggestedQuestions: ['Standard question'],
    i18n: {
      defaultLocale: 'zh-CN',
      translations: {
        en: { greeting: 'English hello', 'suggestedQuestions.0': ' ' },
        'zh-CN': { greeting: '中文欢迎', 'suggestedQuestions.0': '中文问题' }
      }
    }
  };
  try {
    await i18n.changeLanguage('en-US');
    const view = render(
      <MemoryRouter>
        <SessionStart conversation={conversation} onSelect={select} />
      </MemoryRouter>
    );
    expect(screen.getByText('English hello')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '中文问题' }));
    expect(select).toHaveBeenCalledWith('中文问题');
    await act(async () => {
      await i18n.changeLanguage('de');
    });
    expect(screen.getByText('中文欢迎')).toBeTruthy();
    view.rerender(
      <MemoryRouter>
        <SessionStart
          conversation={{
            ...conversation,
            i18n: { defaultLocale: 'fr', translations: { en: { greeting: '  ' } } }
          }}
          onSelect={select}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('Standard hello')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Standard question' })).toBeTruthy();
  } finally {
    await act(async () => {
      await i18n.changeLanguage('zh-CN');
    });
  }
});
it('renders optional descriptions from i18n even when the standard field is absent', () => {
  expect(
    assetDisplayView(
      {
        name: 'standard',
        i18n: {
          defaultLocale: 'en',
          translations: { en: { description: 'Translated description' } }
        }
      },
      'fr'
    )
  ).toMatchObject({ name: 'standard', description: 'Translated description' });
});

it('changes the configured locale without losing translations', async () => {
  const onChange = vi.fn();
  render(panel(initialSpec(), onChange));
  fireEvent.mouseDown(screen.getAllByRole('combobox', { name: '回退语言' })[0]!);
  fireEvent.click(await screen.findByTitle('简体中文'));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  const saved = onChange.mock.calls.at(-1)![0] as AgentSpec;
  expect(saved.metadata.i18n?.defaultLocale).toBe('zh-CN');
  expect(saved.metadata.i18n?.translations).toEqual(dictionary.translations);
  expect(saved.conversation?.followUp).toEqual(initialSpec().conversation?.followUp);
});
