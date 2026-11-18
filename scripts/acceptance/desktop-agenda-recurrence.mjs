import assert from 'node:assert/strict';
import { join } from 'node:path';
import { URLSearchParams } from 'node:url';

const path = '/api/v1/meeting-agenda';
const title = 'Isolated Monday review';
const updatedTitle = 'Isolated weekly team review';
const dayMs = 86_400_000;
const dateAt = (epoch) => new Date(epoch).toISOString().slice(0, 10);
const scopeNames = ['Only this occurrence', 'This and following occurrences', 'Entire series'];
async function setInput(dialog, name, value) {
  const input = dialog.getByRole('textbox', { name, exact: true });
  await input.fill(value);
  await input.press('Tab');
}
async function select(page, dialog, name, option) {
  await dialog.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function setTime(dialog, day, hour) {
  await setInput(dialog, 'Start time', day + ' ' + hour + ':00');
  await setInput(dialog, 'End time', day + ' ' + hour + ':30');
}
async function snapshot(request, range, rootId) {
  const data = await request(path + '?' + new URLSearchParams(range));
  return data.events
    .filter((event) => event.recurrence?.seriesId === rootId)
    .sort((a, b) => a.recurrence.occurrenceDate.localeCompare(b.recurrence.occurrenceDate));
}
async function waitForRows(read, matches) {
  const end = Date.now() + 15000;
  let rows;
  while (Date.now() < end) {
    rows = await read();
    if (matches(rows)) return rows;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail('Unexpected stored occurrences: ' + JSON.stringify(rows));
}
function atHour(rows, dates, hours, name) {
  return (
    rows.length === dates.length &&
    rows.every(
      (e, index) =>
        e.status === 'scheduled' &&
        e.title === name &&
        e.startsAt === new Date(dates[index] + 'T' + hours[index] + ':00:00+08:00').toISOString()
    )
  );
}
async function detail(page, origin, event) {
  await page.goto(
    origin +
      '/session/agenda?' +
      new URLSearchParams({
        event: event.id,
        day: event.recurrence.occurrenceDate
      })
  );
  const drawer = page.getByRole('dialog', { name: 'Event details', exact: true });
  await drawer.waitFor({ state: 'visible' });
  return drawer;
}
async function edit(page, origin, event) {
  const drawer = await detail(page, origin, event);
  await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
  return page.getByRole('dialog', { name: 'Edit event', exact: true });
}
async function chooseScope(page, scope, deleting = false) {
  const dialog = page.getByRole('dialog', {
    name: deleting ? 'Cancel recurring event' : 'Edit recurring event',
    exact: true
  });
  await dialog.getByText(scopeNames[scope], { exact: true }).click();
  return dialog;
}
async function capture(page, evidence, report, name) {
  const file = name + '.png';
  await page.screenshot({ path: join(evidence, file), animations: 'disabled' });
  report.screenshots.push(file);
}

export async function firstLaunch({ page, origin, request, evidence, report }) {
  const now = new Date();
  const first =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) +
    (7 + ((8 - now.getUTCDay()) % 7)) * dayMs;
  const dates = Array.from({ length: 5 }, (_, index) => dateAt(first + index * 7 * dayMs));
  const range = { from: dates[0], until: dateAt(first + 29 * dayMs) };
  await page.goto(origin + '/session/agenda?day=' + dates[0] + '&create=1');
  const create = page.getByRole('dialog', { name: 'New event', exact: true });
  await create.waitFor({ state: 'visible' });
  await setInput(create, 'Title', title);
  await setInput(create, 'Time zone', 'UTC+08:00');
  await setTime(create, dates[0], '10');
  await select(page, create, 'Repeat', 'Weekly');
  await select(page, create, 'End repeat', 'End on a date');
  await setInput(create, 'Last occurrence date', dates.at(-1));
  await create.getByText('New event', { exact: true }).click();
  await capture(page, evidence, report, 'recurrence-weekly-end-date');
  await create.getByRole('button', { name: 'Create event', exact: true }).click();
  await create.waitFor({ state: 'hidden' });
  const data = await request(path);
  const rootId = data.events.find((event) => event.title === title)?.recurrence?.seriesId;
  assert.ok(rootId);
  const read = () => snapshot(request, range, rootId);
  let rows = await waitForRows(read, (entries) =>
    atHour(entries, dates, ['10', '10', '10', '10', '10'], title)
  );
  const ids = rows.map((e) => e.id);

  const second = await edit(page, origin, rows[1]);
  await setTime(second, dates[1], '11');
  await second.getByRole('button', { name: 'Save', exact: true }).click();
  const one = await chooseScope(page, 0);
  await capture(page, evidence, report, 'recurrence-edit-scope');
  await one.getByRole('button', { name: 'Save', exact: true }).click();
  await second.waitFor({ state: 'hidden' });
  rows = await waitForRows(read, (entries) =>
    atHour(entries, dates, ['10', '11', '10', '10', '10'], title)
  );

  const third = await edit(page, origin, rows[2]);
  await setTime(third, dates[2], '09');
  await third.getByRole('button', { name: 'Save', exact: true }).click();
  const following = await chooseScope(page, 1);
  await following.getByRole('button', { name: 'Save', exact: true }).click();
  await third.waitFor({ state: 'hidden' });
  rows = await waitForRows(read, (entries) =>
    atHour(entries, dates, ['10', '11', '09', '09', '09'], title)
  );

  const entire = await edit(page, origin, rows[0]);
  await setInput(entire, 'Title', updatedTitle);
  await entire.getByRole('button', { name: 'Save', exact: true }).click();
  const all = await chooseScope(page, 2);
  await all.getByRole('button', { name: 'Save', exact: true }).click();
  await entire.waitFor({ state: 'hidden' });
  rows = await waitForRows(read, (entries) =>
    atHour(entries, dates, ['10', '11', '09', '09', '09'], updatedTitle)
  );

  const changeRule = await edit(page, origin, rows[0]);
  await select(page, changeRule, 'Repeat', 'Monthly');
  await changeRule.getByRole('button', { name: 'Save', exact: true }).click();
  const warning = await chooseScope(page, 2);
  const only = warning.getByRole('radio', { name: /Only this occurrence/ });
  assert.equal(await only.isDisabled(), true);
  await warning.getByRole('button', { name: 'Save', exact: true }).click();
  await warning.getByText(/new rule removes 1 individual change/).waitFor({ state: 'visible' });
  await capture(page, evidence, report, 'recurrence-exception-impact');
  await warning.getByRole('button', { name: 'Back', exact: true }).click();
  await changeRule.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(
    (await read()).map((e) => [e.id, e.startsAt, e.title]),
    rows.map((e) => [e.id, e.startsAt, e.title])
  );

  report.recurrence = {
    checks: [
      'weekly_bounded_create',
      'single_edit',
      'following_edit',
      'whole_series_rename',
      'rule_change_disables_single_scope_and_warns_before_save'
    ],
    dates,
    ids,
    starts: rows.map((e) => e.startsAt)
  };
  return { rootId, range, dates, ids };
}

export async function relaunch({ page, origin, request, evidence, report, state }) {
  const { rootId, range, dates, ids } = state;
  const read = () => snapshot(request, range, rootId);
  const rows = await read();
  assert.ok(atHour(rows, dates, ['10', '11', '09', '09', '09'], updatedTitle));
  assert.deepEqual(
    rows.map((event) => event.id),
    ids
  );
  const second = await edit(page, origin, rows[1]);
  assert.match(
    await second.getByRole('textbox', { name: 'Start time', exact: true }).inputValue(),
    /11:00:00$/
  );
  await capture(page, evidence, report, 'recurrence-reopened-exception');
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  report.recurrence.checks.push('relaunch_preserves_times_titles_and_ids');

  for (const [index, scope, remaining] of [
    [1, 0, [0, 2, 3, 4]],
    [3, 1, [0, 2]],
    [2, 2, []]
  ]) {
    const drawer = await detail(page, origin, rows[index]);
    await drawer.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Cancel event', exact: true }).click();
    const dialog = await chooseScope(page, scope, true);
    if (scope === 1) await capture(page, evidence, report, 'recurrence-delete-scope');
    await dialog.getByRole('button', { name: 'Cancel event', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const expected = remaining.map((slot) => ids[slot]);
    await waitForRows(
      read,
      (entries) =>
        JSON.stringify(
          entries.filter((event) => event.status === 'scheduled').map((event) => event.id)
        ) === JSON.stringify(expected)
    );
    report.recurrence.checks.push('cancel_scope_' + scope);
  }
}
