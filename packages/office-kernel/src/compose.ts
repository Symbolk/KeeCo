import {
  OfficeError,
  type DocumentCommand,
  type InsertSlideCommand,
  type SetNotesCommand,
  type SetTextBodyCommand
} from './protocol.js';
import { isDeckTheme, isSlideLayout, type DeckTheme, type SlideLayout } from './templates.js';

export interface SlideSpec {
  title: string;
  bullets?: string[];
  notes?: string;
  clientRef: string;
  layout?: SlideLayout;
  /** Exact source page to clone when following an uploaded template. */
  templateSlideId?: string;
  /** Exact source text objects to replace after cloning. These remove any
   * dependence on placeholder names in atypical uploaded templates. */
  titleElementId?: string;
  bodyElementId?: string;
}

export interface DeckPlan {
  title: string;
  audience?: string;
  theme?: DeckTheme;
  replaceExisting?: boolean;
  /** preserveTemplate is the safe default for an existing deck without an
   * explicit theme/layout request; newTheme intentionally creates new styles. */
  designMode?: 'preserveTemplate' | 'newTheme';
  slides: SlideSpec[];
}

export function composeDeck(
  plan: DeckPlan,
  afterSlideId?: string,
  existingSlideIds: string[] = []
): DocumentCommand[] {
  if (
    !plan ||
    typeof plan.title !== 'string' ||
    Object.keys(plan).some(
      (key) =>
        !['title', 'audience', 'slides', 'theme', 'replaceExisting', 'designMode'].includes(key)
    ) ||
    (plan.audience !== undefined && typeof plan.audience !== 'string') ||
    (plan.theme !== undefined && !isDeckTheme(plan.theme)) ||
    (plan.replaceExisting !== undefined && typeof plan.replaceExisting !== 'boolean') ||
    (plan.designMode !== undefined &&
      !['preserveTemplate', 'newTheme'].includes(plan.designMode)) ||
    !Array.isArray(plan.slides) ||
    !plan.slides.length ||
    plan.slides.length > 30
  ) {
    throw new OfficeError('operationInvalid', 'DeckPlan requires 1–30 slides.');
  }
  const requestedNewStyle =
    plan.theme !== undefined || plan.slides.some((spec) => spec?.layout !== undefined);
  const preserveTemplate =
    plan.designMode === 'preserveTemplate' ||
    (plan.designMode !== 'newTheme' && existingSlideIds.length > 0);
  if (requestedNewStyle && plan.designMode !== 'newTheme') {
    throw new OfficeError(
      'operationInvalid',
      'A generated theme/layout requires the explicit designMode=newTheme boundary. Existing and uploaded presentations otherwise preserve their real template by default.'
    );
  }
  if (preserveTemplate && requestedNewStyle) {
    throw new OfficeError(
      'operationInvalid',
      "preserveTemplate cannot apply a new theme or generated layout. Use the uploaded template's source slides, or set designMode=newTheme only when the user explicitly requests a new style."
    );
  }
  const commands: DocumentCommand[] = [];
  // Generated shapes reference scheme colors. Install the requested theme in
  // the package too, including when create() used the default Office theme.
  if (!preserveTemplate && plan.theme) commands.push({ type: 'applyTheme', theme: plan.theme });
  let previous = afterSlideId;
  for (const [index, spec] of plan.slides.entries()) {
    if (
      !spec ||
      typeof spec.title !== 'string' ||
      typeof spec.clientRef !== 'string' ||
      Object.keys(spec).some(
        (key) =>
          ![
            'title',
            'clientRef',
            'bullets',
            'notes',
            'layout',
            'templateSlideId',
            'titleElementId',
            'bodyElementId'
          ].includes(key)
      ) ||
      (spec.notes !== undefined && typeof spec.notes !== 'string') ||
      (spec.layout !== undefined && !isSlideLayout(spec.layout)) ||
      [spec.templateSlideId, spec.titleElementId, spec.bodyElementId].some(
        (value) => value !== undefined && (typeof value !== 'string' || !value)
      )
    ) {
      throw new OfficeError('operationInvalid', 'Invalid slide plan fields.');
    }
    if (
      spec.bullets !== undefined &&
      (!Array.isArray(spec.bullets) || spec.bullets.some((line) => typeof line !== 'string'))
    )
      throw new OfficeError('operationInvalid', 'Slide bullets must be text.');
    if (preserveTemplate) {
      const sourceSlideId =
        spec.templateSlideId ?? existingSlideIds[index % existingSlideIds.length];
      if (!sourceSlideId || !existingSlideIds.includes(sourceSlideId))
        throw new OfficeError(
          'operationInvalid',
          'Template composition requires a valid inspected templateSlideId for every slide.'
        );
      commands.push({
        type: 'duplicateSlide',
        sourceSlideId,
        clientRef: spec.clientRef,
        afterSlideId: previous,
        titleElementId: spec.titleElementId,
        bodyElementId: spec.bodyElementId
      });
      commands.push(bodyCommand(spec.clientRef + ':title', [spec.title], true));
      if (spec.bullets !== undefined)
        commands.push(
          bodyCommand(spec.clientRef + ':body', spec.bullets.length ? spec.bullets : [''], true)
        );
      previous = spec.clientRef;
      if (spec.notes)
        commands.push({
          type: 'setNotes',
          slideId: spec.clientRef,
          text: spec.notes
        });
      continue;
    }
    const insert: InsertSlideCommand = {
      type: 'insertSlide',
      clientRef: spec.clientRef,
      title: spec.title,
      afterSlideId: previous
    };
    commands.push(insert);
    const styled = plan.theme !== undefined || spec.layout !== undefined;
    if (styled) {
      insert.theme = plan.theme ?? 'business';
      insert.layout = spec.layout ?? 'bullets';
      insert.bullets = spec.bullets ?? [];
    }
    if (spec.bullets !== undefined) {
      if (!styled)
        commands.push(
          bodyCommand(spec.clientRef + ':body', spec.bullets.length ? spec.bullets : [''])
        );
    }
    previous = spec.clientRef;
    if (spec.notes) {
      const notes: SetNotesCommand = {
        type: 'setNotes',
        slideId: spec.clientRef,
        text: spec.notes
      };
      commands.push(notes);
    }
  }
  // Insert first so the package always has at least one slide. Replacement is
  // explicit, atomic and bound to the caller's current document baseline.
  if (plan.replaceExisting)
    commands.push(
      ...existingSlideIds.map((slideId) => ({
        type: 'deleteSlide' as const,
        slideId
      }))
    );
  return commands;
}

function bodyCommand(
  elementId: string,
  lines: string[],
  inheritTemplateStyle = false
): SetTextBodyCommand {
  return {
    type: 'setTextBody',
    elementId,
    ...(inheritTemplateStyle ? { stylePolicy: 'inheritFirstRun' as const } : {}),
    paragraphs: lines.map((line) => ({ runs: [{ text: line }] }))
  };
}

export function composePageBody(elementId: string, spec: SlideSpec): SetTextBodyCommand {
  return bodyCommand(elementId, [spec.title, ...(spec.bullets ?? [])]);
}
