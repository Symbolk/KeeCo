import assert from 'node:assert/strict';

const xml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function caldavFixture(
  origin: string,
  title: string,
  clock = () => new Date('2026-10-22T04:00:00Z')
) {
  const state = {
    cancelled: false,
    moved: false,
    principal: '/principals/me/',
    failure: '',
    password: 'isolated-calendar-password',
    calls: [] as { method: string; path: string; body: string }[]
  };
  const date = (offset: number) =>
    new Date(clock().getTime() + offset)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
  function row(href: string, properties: string) {
    return `<D:response><D:href>${xml(href)}</D:href><D:propstat><D:prop>${properties}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  }
  const response = (rows: string) =>
    new Response(
      `<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${rows}</D:multistatus>`,
      { status: 207, headers: { 'content-type': 'application/xml' } }
    );
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    assert.equal(init?.redirect, 'manual');
    const headers = new Headers(init?.headers);
    assert.equal(
      headers.get('authorization'),
      `Basic ${Buffer.from(`calendar-user:${state.password}`).toString('base64')}`
    );
    const body = String(init?.body);
    state.calls.push({ method: init?.method ?? '', path: url.pathname, body });
    if (state.failure === 'unauthorized')
      return new Response('private server error', { status: 401 });
    if (state.failure === 'transient') return new Response('private server error', { status: 503 });
    if (state.failure === 'redirect')
      return new Response(null, {
        status: 307,
        headers: { location: 'https://attacker.invalid/steal' }
      });
    if (state.failure === 'dtd')
      return new Response('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x/>', {
        status: 207
      });
    if (state.failure === 'namespace')
      return new Response('<multistatus xmlns="evil"><response/></multistatus>', { status: 207 });
    if (init?.method === 'PROPFIND') {
      if (url.pathname === '/.well-known/caldav')
        return new Response(null, { status: 301, headers: { location: '/caldav/' } });
      if (url.pathname === '/caldav/')
        return response(
          row(
            '/caldav/',
            `<D:current-user-principal><D:href>${state.principal}</D:href></D:current-user-principal>`
          )
        );
      if (url.pathname === state.principal)
        return response(
          row(
            state.principal,
            '<C:calendar-home-set><D:href>/calendars/me/</D:href></C:calendar-home-set>'
          )
        );
      if (url.pathname === '/calendars/me/')
        return response(
          row('/calendars/me/', '<D:resourcetype><D:collection/></D:resourcetype>') +
            row(
              '/calendars/me/work/',
              `<D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>${xml(title)}</D:displayname><C:supported-calendar-component-set><C:comp name="VEVENT"/></C:supported-calendar-component-set>`
            ) +
            row(
              '/calendars/me/tasks/',
              '<D:resourcetype><C:calendar/></D:resourcetype><C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>'
            )
        );
    }
    assert.equal(init?.method, 'REPORT');
    assert.equal(url.pathname, '/calendars/me/work/');
    assert.match(body, /<C:expand start="\d{8}T\d{6}Z" end="\d{8}T\d{6}Z"/);
    assert.equal(headers.get('depth'), '1');
    if (state.failure === 'empty') return response('');
    if (state.failure === 'report') return new Response('private error', { status: 500 });
    if (state.failure === 'partial')
      return response(
        '<D:response><D:href>/calendars/me/work/secret.ics</D:href><D:propstat><D:prop><C:calendar-data/></D:prop><D:status>HTTP/1.1 403 Forbidden</D:status></D:propstat></D:response>'
      );
    const occurrence = (offset: number) =>
      [
        'BEGIN:VEVENT',
        'UID:series-id',
        `RECURRENCE-ID:${date(offset)}`,
        ...(state.cancelled
          ? ['STATUS:CANCELLED']
          : [
              `DTSTART:${date(offset + (state.moved ? 60000 : 0))}`,
              `DTEND:${date(offset + 3600000)}`,
              `SUMMARY:${title}`,
              'DESCRIPTION:会议\\,讨论\\nhttps://meeting.tencent.com/s/isolatedCalDAV',
              ...(state.failure === 'unexpanded' ? ['RRULE:FREQ=DAILY'] : [])
            ]),
        'END:VEVENT'
      ].join('\r\n');
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${occurrence(120000)}\r\n${occurrence(86520000)}\r\nEND:VCALENDAR\r\n`;
    const day =
      'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:holiday\r\nSUMMARY:全天\r\nDTSTART;VALUE=DATE:20261023\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const eventRow = row(
      '/calendars/me/work/series.ics',
      `<C:calendar-data>${xml(ics)}</C:calendar-data>`
    );
    return response(
      eventRow +
        (state.failure === 'duplicate'
          ? eventRow
          : row('/calendars/me/work/day.ics', `<C:calendar-data>${xml(day)}</C:calendar-data>`))
    );
  };
  return { state, fetcher, calendarId: `${origin}/calendars/me/work/` };
}
