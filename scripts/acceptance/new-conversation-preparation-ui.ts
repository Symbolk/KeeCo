import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { Page, Route } from 'playwright';

/** Controlled response timing over a real isolated attachment owner; no model calls. */
export async function verifyNewConversationPreparation(
  page: Page,
  origin: string,
  ownerId: string,
  evidence: string
) {
  const identity = await page.context().request.get(origin + '/api/v1/me');
  assert.equal(identity.status(), 200);
  const me = await identity.json();
  assert.equal(me.kind, 'local-owner');
  assert.equal(me.ownerId, ownerId);
  const draftUserId = me.scope.userId;
  assert.equal(typeof draftUserId, 'string');
  const uploaded = await page.context().request.post(origin + '/api/self/v1/agent-attachments', {
    headers: { origin },
    multipart: {
      file: {
        name: 'preparation.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4ZkAAAAASUVORK5CYII=',
          'base64'
        )
      }
    }
  });
  assert.equal(uploaded.status(), 201);
  const attachment = await uploaded.json();
  assert.equal(typeof attachment.id, 'string');
  const results: object[] = [];
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const failure of [false, true]) {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let requested!: () => void;
      const requestedPromise = new Promise<void>((resolve) => {
        requested = resolve;
      });
      const pattern = '**/api/self/v1/agent-attachments/detail?**';
      let closing = false;
      let routeFailed = false;
      const routeStates: string[] = [];
      const active = new Set<Promise<void>>();
      const handle = async (route: Route) => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('attachmentId') !== attachment.id) return route.continue();
        routeStates.push('requested');
        requested();
        await held;
        if (closing) {
          await route.abort().catch(() => {});
          return;
        }
        if (failure) {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ message: '隔离验收：附件读取暂不可用' })
          });
          routeStates.push('fulfilled_503');
        } else {
          const response = await route.fetch();
          await route.fulfill({ response });
          routeStates.push(`fulfilled_${response.status()}`);
        }
      };
      const intercept = (route: Route) => {
        const work = handle(route).catch(async () => {
          routeFailed = true;
          routeStates.push('handler_failed');
          await route.abort().catch(() => {});
        });
        active.add(work);
        void work.finally(() => active.delete(work));
        return work;
      };
      await page.route(pattern, intercept);
      try {
        await page.evaluate(
          ({ accountId, attachment }) => {
            localStorage.setItem(
              `keeco.session.attachments.${accountId}.new`,
              JSON.stringify([
                {
                  fileId: attachment.id,
                  name: attachment.name,
                  mimeType: attachment.mediaType,
                  sizeBytes: attachment.sizeBytes
                }
              ])
            );
            localStorage.setItem(`keeco.session.draft.${accountId}.new`, '准备前保留的旧草稿');
          },
          { accountId: draftUserId, attachment }
        );
        await page.goto(origin + '/');
        await page.reload();
        await Promise.race([
          requestedPromise,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Attachment restore was not requested')), 15000)
          )
        ]);
        const beforeNavigation = await page.evaluate(() => ({
          key: history.state?.key ?? null,
          intent: history.state?.usr?.newConversation === true
        }));
        if (width < 600) await page.getByRole('button', { name: '展开导航', exact: true }).click();
        await page
          .getByRole('link', { name: '新会话', exact: true })
          .filter({ visible: true })
          .click();
        const input = page.locator('textarea.agent-composer__input:visible');
        await input.waitFor();
        const afterNavigation = await page.evaluate(() => ({
          key: history.state?.key ?? null,
          intent: history.state?.usr?.newConversation === true
        }));
        const renderState = async () =>
          page.evaluate(() => ({
            route: {
              key: history.state?.key ?? null,
              intent: history.state?.usr?.newConversation === true
            },
            inputs: Array.from(
              document.querySelectorAll<HTMLTextAreaElement>('textarea.agent-composer__input')
            )
              .filter((el) => el.getClientRects().length)
              .map((el) => ({
                disabled: el.disabled,
                readOnly: el.readOnly,
                placeholder: el.placeholder,
                value: el.value,
                ancestors: Array.from(
                  (function* (node: Element | null) {
                    for (let i = 0; node && i < 8; i++, node = node.parentElement) yield node;
                  })(el.parentElement)
                ).map((el) => el.className)
              }))
          }));
        const immediate = await renderState();
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const painted = await renderState();
        await writeFile(
          join(evidence, `navigation-${width}-${failure}.json`),
          JSON.stringify({ beforeNavigation, afterNavigation, immediate, painted }, null, 2)
        );
        const navigationBlocked = await input.isEditable();
        if (navigationBlocked) {
          assert.deepEqual(
            afterNavigation,
            beforeNavigation,
            'Editable draft is valid only when navigation was refused'
          );
          await page
            .getByText('请等待附件上传或恢复完成；失败的附件请先重试或移除。', { exact: true })
            .filter({ visible: true })
            .waitFor();
          assert.equal(await input.inputValue(), '准备前保留的旧草稿');
          const closeNavigation = page
            .getByRole('button', { name: '收起导航', exact: true })
            .filter({ visible: true });
          if (width < 600 && (await closeNavigation.count())) await closeNavigation.click();
        } else {
          assert.equal(
            afterNavigation.intent,
            true,
            'Accepted new-conversation intent must own preparation'
          );
          assert.notEqual(afterNavigation.key, beforeNavigation.key);
        }
        assert.equal(await page.locator('.agent-home-send:visible').isDisabled(), true);
        const remove = page
          .getByRole('button', { name: '移除附件 preparation.png', exact: true })
          .filter({ visible: true });
        assert.equal(await remove.isEnabled(), true, 'Recovery actions must remain usable');
        if (width < 600) {
          const target = await remove.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return {
              opacity: getComputedStyle(element.parentElement!).opacity,
              width: rect.width,
              height: rect.height
            };
          });
          assert.equal(target.opacity, '1');
          assert(target.width >= 44 && target.height >= 44);
        }
        await page.screenshot({
          path: join(evidence, `preparing-${width}-${failure ? 'failure' : 'ready'}.png`),
          fullPage: true
        });
        const heldDraft = '恢复附件期间先补充发布检查安排。';
        if (navigationBlocked) await input.fill(heldDraft);
        release();
        if (failure) {
          await page.locator('.agent-home-attachment.is-error:visible').waitFor({ timeout: 30000 });
          assert.equal(await remove.isEnabled(), true);
          await remove.click();
        }
        await page.waitForFunction(() =>
          Array.from(
            document.querySelectorAll<HTMLTextAreaElement>('textarea.agent-composer__input')
          ).some((el) => el.getClientRects().length && !el.disabled && !el.readOnly)
        );
        if (navigationBlocked) {
          await page.waitForFunction(
            () => !document.querySelector('.agent-home-attachment.is-uploading')
          );
          assert.equal(
            await input.inputValue(),
            heldDraft,
            'Rejected navigation must not later clear accepted draft'
          );
          if (width < 600)
            await page.getByRole('button', { name: '展开导航', exact: true }).click();
          await page
            .getByRole('link', { name: '新会话', exact: true })
            .filter({ visible: true })
            .click();
          await page.waitForFunction(
            (previousKey) =>
              history.state?.key !== previousKey && history.state?.usr?.newConversation === true,
            beforeNavigation.key
          );
          await page.waitForFunction(() =>
            Array.from(
              document.querySelectorAll<HTMLTextAreaElement>('textarea.agent-composer__input')
            ).some(
              (el) => el.getClientRects().length && !el.disabled && !el.readOnly && el.value === ''
            )
          );
        }
        const text = '发布前先核对会话恢复记录，再确认会议录音证据。';
        await input.fill(text);
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        assert.equal(await input.inputValue(), text);
        await page.screenshot({
          path: join(evidence, `prepared-${width}-${failure ? 'removed' : 'ready'}.png`),
          fullPage: true
        });
        assert.equal(routeFailed, false, 'Attachment response handling failed');
        results.push({
          width,
          restoredMetadata: !failure,
          navigation: navigationBlocked
            ? 'refused_until_attachment_settled_then_explicit_retry'
            : 'accepted_intent_with_disabled_input',
          beforeNavigation,
          afterNavigation,
          preparationInputDisabled: !navigationBlocked,
          removeUsable: true,
          acceptedTextPreserved: true
        });
      } catch (error) {
        await page
          .screenshot({ path: join(evidence, `preparation-failure-${width}-${failure}.png`) })
          .catch(() => {});
        throw error;
      } finally {
        closing = true;
        release();
        await Promise.allSettled([...active]);
        await page.unroute(pattern, intercept);
      }
    }
  }
  return results;
}
