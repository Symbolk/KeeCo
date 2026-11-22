import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PrimaryActionButton } from '@keeco/components/basic';
import { ChoiceInput } from '@keeco/components/basic/SpecialFields';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { useId, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { HumanInputResult } from '@keeco/shared/api/types';
import './AskHumanHelpCard.css';

export type AskHumanHelpFieldType =
  'short_text' | 'long_text' | 'single_select' | 'multi_select' | 'date' | 'time' | 'datetime';

export interface AskHumanHelpOption {
  value: string;
  label: string;
  description?: string;
}

export interface AskHumanHelpField {
  id: string;
  type: AskHumanHelpFieldType;
  label: string;
  description?: string;
  required?: boolean;
  placeholder?: string;
  options?: AskHumanHelpOption[];
  allowOther?: boolean;
}

export interface AskHumanHelpSchema {
  version: '1';
  id: string;
  title: string;
  description?: string;
  fields: AskHumanHelpField[];
  submitLabel?: string;
}

type FieldAnswer = string | string[];

const OTHER_OPTION_VALUE = '__other__';
const UNAVAILABLE_ANSWER = '暂不清楚，无法提供这一项';
const schemaKeys = new Set(['version', 'id', 'title', 'description', 'fields', 'submitLabel']);
const fieldKeys = new Set([
  'id',
  'type',
  'label',
  'description',
  'required',
  'placeholder',
  'options',
  'allowOther'
]);
const optionKeys = new Set(['value', 'label', 'description']);

export function parseAskHumanHelpSchema(content: string): AskHumanHelpSchema | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, schemaKeys) ||
    value.version !== '1' ||
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    (value.description !== undefined && typeof value.description !== 'string') ||
    (value.submitLabel !== undefined &&
      (typeof value.submitLabel !== 'string' || !value.submitLabel.trim())) ||
    !Array.isArray(value.fields) ||
    !value.fields.length ||
    value.fields.length > 12
  )
    return undefined;

  const fields: AskHumanHelpField[] = [];
  for (const candidate of value.fields) {
    const field = parseField(candidate);
    if (!field) return undefined;
    fields.push(field);
  }
  if (new Set(fields.map((field) => field.id)).size !== fields.length) return undefined;
  return {
    version: '1',
    id: value.id.trim(),
    title: value.title.trim(),
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    fields,
    ...(typeof value.submitLabel === 'string' ? { submitLabel: value.submitLabel.trim() } : {})
  };
}

function parseField(value: unknown): AskHumanHelpField | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, fieldKeys) ||
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    typeof value.label !== 'string' ||
    !value.label.trim() ||
    typeof value.type !== 'string' ||
    !fieldTypes.has(value.type as AskHumanHelpFieldType) ||
    (value.description !== undefined && typeof value.description !== 'string') ||
    (value.required !== undefined && typeof value.required !== 'boolean') ||
    (value.placeholder !== undefined && typeof value.placeholder !== 'string') ||
    (value.allowOther !== undefined && typeof value.allowOther !== 'boolean')
  )
    return undefined;
  const type = value.type as AskHumanHelpFieldType;
  const needsOptions = type === 'single_select' || type === 'multi_select';
  if (!needsOptions && (value.options !== undefined || value.allowOther === true)) return undefined;

  let options: AskHumanHelpOption[] | undefined;
  if (needsOptions) {
    if (!Array.isArray(value.options) || value.options.length < 1 || value.options.length > 20)
      return undefined;
    options = [];
    for (const candidate of value.options) {
      const option = parseOption(candidate);
      if (!option) return undefined;
      options.push(option);
    }
    const optionValues = options.map((option) => option.value);
    if (
      optionValues.includes(OTHER_OPTION_VALUE) ||
      new Set(optionValues).size !== optionValues.length
    )
      return undefined;
  }
  return {
    id: value.id.trim(),
    type,
    label: value.label.trim(),
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    ...(typeof value.required === 'boolean' ? { required: value.required } : {}),
    ...(typeof value.placeholder === 'string' ? { placeholder: value.placeholder } : {}),
    ...(options ? { options } : {}),
    ...(typeof value.allowOther === 'boolean' ? { allowOther: value.allowOther } : {})
  };
}

function parseOption(value: unknown): AskHumanHelpOption | undefined {
  if (typeof value === 'string') {
    const normalized = value.trim();
    return normalized ? { value: normalized, label: normalized } : undefined;
  }
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, optionKeys) ||
    typeof value.value !== 'string' ||
    !value.value.trim() ||
    typeof value.label !== 'string' ||
    !value.label.trim() ||
    (value.description !== undefined && typeof value.description !== 'string')
  )
    return undefined;
  return {
    value: value.value.trim(),
    label: value.label.trim(),
    ...(typeof value.description === 'string' ? { description: value.description } : {})
  };
}

const fieldTypes = new Set<AskHumanHelpFieldType>([
  'short_text',
  'long_text',
  'single_select',
  'multi_select',
  'date',
  'time',
  'datetime'
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: Set<string>) {
  return Object.keys(value).every((key) => allowed.has(key));
}

function hasAnswer(answer: FieldAnswer | undefined) {
  return Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim());
}

function lastFillableValue(field: AskHumanHelpField) {
  return field.options?.[field.options.length - 1]?.value;
}

function answerLabel(
  field: AskHumanHelpField,
  answer: FieldAnswer | undefined,
  other: string,
  note = ''
) {
  if (!answer) return '';
  const values = Array.isArray(answer) ? answer : [answer];
  const fillable = lastFillableValue(field);
  return values
    .map((value) => {
      if (value === OTHER_OPTION_VALUE) return other.trim();
      const label = field.options?.find((option) => option.value === value)?.label ?? value;
      if (value === fillable && note.trim()) return `${label}：${note.trim()}`;
      return label;
    })
    .filter(Boolean)
    .join('、');
}

const askHumanHelpReplyPattern = /^我已完成[“「"](.+?)[”」"]的补充：(?:\n([\s\S]*))?$/u;

export function formatAskHumanHelpReply(title: string, lines: string[]): string {
  return `我已完成“${title}”的补充：\n${lines.join('\n')}`;
}

export function parseAskHumanHelpReply(
  content: string
): { title: string; items: Array<{ label: string; value: string }> } | undefined {
  const match = content.trim().match(askHumanHelpReplyPattern);
  if (!match) return undefined;
  const items = (match[2] ?? '').split('\n').flatMap((line) => {
    const item = line.match(/^- (.+?)：(.+)$/u);
    return item ? [{ label: item[1]!, value: item[2]! }] : [];
  });
  return { title: match[1]!, items };
}

export function collectedHumanInputResult(prompt: string, result?: HumanInputResult) {
  if (!result || result.version !== '1') return undefined;
  const bodies = [
    prompt,
    ...Array.from(prompt.matchAll(/```ask-human-help[^\n]*\n([\s\S]*?)```/gu), (match) => match[1]!)
  ];
  const schema = bodies.map(parseAskHumanHelpSchema).find((item) => item?.id === result.schemaId);
  if (!schema) return undefined;
  return {
    title: schema.title,
    items: schema.fields.flatMap((field) => {
      const answer = result.answers[field.id];
      if (!answer) return [];
      const value = answer.unavailable
        ? UNAVAILABLE_ANSWER
        : answerLabel(field, answer.value, answer.other ?? '', answer.note ?? '');
      return value ? [{ label: field.label, value }] : [];
    })
  };
}

export function isAskHumanHelpReply(content: string): boolean {
  return Boolean(parseAskHumanHelpReply(content));
}

export function messageContainsAskHumanHelp(content: string): boolean {
  const fencePattern = /```ask-human-help[^\n]*\n([\s\S]*?)```/g;
  let match = fencePattern.exec(content);
  while (match) {
    if (parseAskHumanHelpSchema(match[1]?.trim() ?? '')) return true;
    match = fencePattern.exec(content);
  }
  return false;
}

function fieldComplete(field: AskHumanHelpField, answer: FieldAnswer | undefined, other: string) {
  if (!hasAnswer(answer)) return !field.required;
  const usesOther = Array.isArray(answer)
    ? answer.includes(OTHER_OPTION_VALUE)
    : answer === OTHER_OPTION_VALUE;
  return usesOther ? Boolean(other.trim()) : true;
}

function AskHumanHelpOutline({ items }: { items: Array<{ label: string; value?: string }> }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!items.length) return null;
  return (
    <ol className="ask-human-help-list">
      {items.map((item, index) => (
        <li className="ask-human-help-item" key={`${index}:${item.label}`}>
          <span className="ask-human-help-index" aria-hidden>
            {index + 1}.
          </span>
          <h4>{item.label}</h4>
          {item.value ? <p className="ask-human-help-item-body">{item.value}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export function AskHumanHelpCollectedCard({
  title,
  items
}: {
  title: string;
  items: Array<{ label: string; value: string }>;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(true);
  return (
    <div className="ask-human-help-collected">
      <ControlButton
        htmlType="button"
        className="ask-human-help-collected-header"
        aria-expanded={open}
        aria-label={interfaceCopy('{{v0}}，信息收集', { v0: title })}
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronDown
          className={`ask-human-help-collected-chevron${open ? '' : ' is-closed'}`}
          size={16}
          aria-hidden
        />
        <h3>{title}</h3>
        <span className="ask-human-help-collected-tag">{interfaceCopy('信息收集')}</span>
      </ControlButton>
      {open ? (
        <div className="ask-human-help-collected-body">
          <AskHumanHelpOutline items={items} />
        </div>
      ) : null}
    </div>
  );
}

export function AskHumanHelpNestedReply({ content }: { content: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const parsed = parseAskHumanHelpReply(content);
  if (!parsed) return null;
  return (
    <aside className="ask-human-help-reply" aria-label={interfaceCopy('你的补充')}>
      <AskHumanHelpCollectedCard title={parsed.title} items={parsed.items} />
    </aside>
  );
}

function FieldControl({
  field,
  answer,
  other,
  note,
  disabled,
  describedBy,
  onAnswer,
  onOther,
  onNote
}: {
  field: AskHumanHelpField;
  answer: FieldAnswer | undefined;
  other: string;
  note: string;
  disabled: boolean;
  describedBy?: string;
  onAnswer: (next: FieldAnswer) => void;
  onOther: (next: string) => void;
  onNote: (next: string) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const groupId = useId();
  const multiple = field.type === 'multi_select';
  const fillableValue = lastFillableValue(field);

  function toggle(value: string) {
    if (field.type === 'single_select') {
      onAnswer(value);
      return;
    }
    const selected = new Set(Array.isArray(answer) ? answer : []);
    if (selected.has(value)) selected.delete(value);
    else selected.add(value);
    onAnswer([...selected]);
  }

  function renderChoice(option: AskHumanHelpOption) {
    const selected = Array.isArray(answer)
      ? answer.includes(option.value)
      : answer === option.value;
    const showNote =
      option.value === fillableValue && selected && option.value !== OTHER_OPTION_VALUE;
    return (
      <div className="ask-human-help-option-block" key={option.value}>
        <ChoiceInput
          presentation="card"
          className={`ask-human-help-option${selected ? ' is-selected' : ''}`}
          type={multiple ? 'checkbox' : 'radio'}
          name={multiple ? undefined : groupId}
          checked={selected}
          disabled={disabled}
          onChange={() => toggle(option.value)}
        >
          <span className="ask-human-help-option-copy">
            <b>{option.label}</b>
            {option.description ? <small>{option.description}</small> : null}
          </span>
        </ChoiceInput>
        {showNote ? (
          <TextInput
            className="ask-human-help-option-note"
            aria-label={interfaceCopy('{{v0}}的补充说明', { v0: option.label })}
            value={note}
            placeholder={interfaceCopy('可选，补充文件、链接或其他说明')}
            disabled={disabled}
            onChange={(event) => onNote(event.target.value)}
          />
        ) : null}
      </div>
    );
  }

  if (field.type === 'single_select' || field.type === 'multi_select') {
    const otherSelected = Array.isArray(answer)
      ? answer.includes(OTHER_OPTION_VALUE)
      : answer === OTHER_OPTION_VALUE;
    return (
      <>
        <div
          className="ask-human-help-options"
          role={multiple ? 'group' : 'radiogroup'}
          aria-label={field.label}
        >
          {field.options?.map((option) => renderChoice(option))}
          {field.allowOther
            ? renderChoice({ value: OTHER_OPTION_VALUE, label: interfaceCopy('其他') })
            : null}
        </div>
        {otherSelected ? (
          <TextInput
            className="ask-human-help-blank ask-human-help-other"
            aria-label={interfaceCopy('{{v0}}的其他补充', { v0: field.label })}
            value={other}
            placeholder={interfaceCopy('请补充具体内容')}
            disabled={disabled}
            onChange={(event) => onOther(event.target.value)}
          />
        ) : null}
      </>
    );
  }

  return (
    <TextInput
      className="ask-human-help-blank"
      aria-label={field.label}
      aria-required={field.required}
      aria-describedby={describedBy}
      type={
        field.type === 'short_text' || field.type === 'long_text'
          ? 'text'
          : field.type === 'datetime'
            ? 'datetime-local'
            : field.type
      }
      value={typeof answer === 'string' ? answer : ''}
      placeholder={field.placeholder ?? interfaceCopy('填写…')}
      disabled={disabled}
      onChange={(event) => onAnswer(event.target.value)}
    />
  );
}

export function AskHumanHelpCard({
  schema,
  disabled,
  dismissOnSubmit = true,
  onSubmit,
  onSubmitResult
}: {
  schema: AskHumanHelpSchema;
  disabled?: boolean;
  dismissOnSubmit?: boolean;
  onSubmit?: (answer: string) => void;
  onSubmitResult?: (answer: string, result: HumanInputResult) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const descriptionId = useId();
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, FieldAnswer>>({});
  const [otherAnswers, setOtherAnswers] = useState<Record<string, string>>({});
  const [optionNotes, setOptionNotes] = useState<Record<string, string>>({});
  const [unavailable, setUnavailable] = useState<Record<string, boolean>>({});
  const interactionDisabled = disabled || (!onSubmit && !onSubmitResult);
  const field = schema.fields[step];
  if ((!onSubmit && !onSubmitResult) || submitted || !field) return null;

  const last = step === schema.fields.length - 1;
  const canAdvance =
    unavailable[field.id] || fieldComplete(field, answers[field.id], otherAnswers[field.id] ?? '');
  const completedItems = schema.fields.slice(0, step).flatMap((item) => {
    const value = unavailable[item.id]
      ? UNAVAILABLE_ANSWER
      : answerLabel(
          item,
          answers[item.id],
          otherAnswers[item.id] ?? '',
          optionNotes[item.id] ?? ''
        );
    return value ? [{ label: item.label, value }] : [];
  });
  const itemDescriptionId = `${descriptionId}-${field.id}`;

  function finish() {
    const lines = schema.fields.flatMap((item) => {
      const label = unavailable[item.id]
        ? UNAVAILABLE_ANSWER
        : answerLabel(
            item,
            answers[item.id],
            otherAnswers[item.id] ?? '',
            optionNotes[item.id] ?? ''
          );
      return label ? [`- ${item.label}：${label}`] : [];
    });
    if (dismissOnSubmit) setSubmitted(true);
    const summary = formatAskHumanHelpReply(schema.title, lines);
    if (onSubmitResult) {
      onSubmitResult(summary, {
        version: '1',
        schemaId: schema.id,
        answers: Object.fromEntries(
          schema.fields.map((item) => [
            item.id,
            unavailable[item.id]
              ? { unavailable: true }
              : {
                  value: answers[item.id] ?? (item.type === 'multi_select' ? [] : ''),
                  ...(otherAnswers[item.id]?.trim() ? { other: otherAnswers[item.id].trim() } : {}),
                  ...(optionNotes[item.id]?.trim() ? { note: optionNotes[item.id].trim() } : {})
                }
          ])
        )
      });
    } else onSubmit?.(summary);
  }

  function advance() {
    if (!canAdvance) return;
    if (last) finish();
    else setStep((current) => current + 1);
  }

  return (
    <section className="ask-human-help-card" aria-label={schema.title}>
      <header>
        <h3>{schema.title}</h3>
        {schema.description ? <p className="ask-human-help-note">{schema.description}</p> : null}
      </header>
      {completedItems.length ? (
        <div className="ask-human-help-filled">
          <AskHumanHelpOutline items={completedItems} />
        </div>
      ) : null}
      <ol className="ask-human-help-list" key={field.id}>
        <li className="ask-human-help-item">
          <span className="ask-human-help-index" aria-hidden>
            {step + 1}.
          </span>
          <h4>{field.label}</h4>
          <div className="ask-human-help-item-body">
            {field.description ? <p id={itemDescriptionId}>{field.description}</p> : null}
            <FieldControl
              field={field}
              answer={answers[field.id]}
              other={otherAnswers[field.id] ?? ''}
              note={optionNotes[field.id] ?? ''}
              disabled={interactionDisabled}
              describedBy={field.description ? itemDescriptionId : undefined}
              onAnswer={(next) => {
                setUnavailable((current) => ({ ...current, [field.id]: false }));
                setAnswers((current) => ({ ...current, [field.id]: next }));
              }}
              onOther={(next) => {
                setUnavailable((current) => ({ ...current, [field.id]: false }));
                setOtherAnswers((current) => ({ ...current, [field.id]: next }));
              }}
              onNote={(next) => {
                setUnavailable((current) => ({ ...current, [field.id]: false }));
                setOptionNotes((current) => ({ ...current, [field.id]: next }));
              }}
            />
            {unavailable[field.id] ? (
              <StatusNotice as="p" tone="warning" role="status">
                {UNAVAILABLE_ANSWER}
              </StatusNotice>
            ) : null}
          </div>
        </li>
      </ol>
      <footer>
        <ControlButton
          className="is-secondary"
          htmlType="button"
          disabled={interactionDisabled}
          aria-pressed={Boolean(unavailable[field.id])}
          onClick={() =>
            setUnavailable((current) => ({ ...current, [field.id]: !current[field.id] }))
          }
        >
          {interfaceCopy('暂不清楚')}
        </ControlButton>
        {step > 0 ? (
          <ControlButton
            className="is-secondary"
            htmlType="button"
            disabled={interactionDisabled}
            onClick={() => setStep((current) => current - 1)}
          >
            <ChevronLeft className="ask-human-help-navigation-icon" size={14} aria-hidden />
            {interfaceCopy('上一步')}
          </ControlButton>
        ) : null}
        <PrimaryActionButton
          className="ask-human-help-primary"

          htmlType="button"
          disabled={interactionDisabled || !canAdvance}
          onClick={advance}
        >
          {last ? (schema.submitLabel ?? interfaceCopy('提交并继续')) : interfaceCopy('下一步')}
          <ChevronRight className="ask-human-help-navigation-icon" size={14} aria-hidden />
        </PrimaryActionButton>
      </footer>
    </section>
  );
}
