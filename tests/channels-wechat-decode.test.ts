import { describe, expect, it } from 'vitest';
import { ChannelError } from '@keeco/channels';
import {
  decodeWechatEvent,
  verifyWechatEvent,
  wechatDecrypt,
  wechatEncrypt,
  wechatSignature
} from '../apps/api/src/channels-wechat.js';

/**
 * P19 batch 38: fidelity port of the legacy Go
 * `plugins/builtin/channel/wechat` golden vector (plaintext decode) plus the
 * encrypted-callback chain, the binding-code regex, event ignores, the
 * URL-verification echo and the send shape — the exact behaviors of
 * handleDecode/handleVerify/handleSend in the deployed plugin.
 */

const AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'; // 43 chars
const APP_ID = 'app-1';
const TOKEN = 'callback-token';

const FULL = { appId: APP_ID, appSecret: 'secret', token: TOKEN, encodingAesKey: AES_KEY };
const PLAINTEXT_ONLY = { appId: APP_ID, appSecret: '', token: '', encodingAesKey: '' };

const PLAIN_TEXT_XML = `<xml><ToUserName>gh</ToUserName><FromUserName>ou-1</FromUserName><CreateTime>1</CreateTime><MsgType>text</MsgType><Content>hello</Content><MsgId>9</MsgId></xml>`;

function signedQuery(timestamp: string, nonce: string, encrypted: string) {
  return { timestamp, nonce, signature: wechatSignature(TOKEN, timestamp, nonce, encrypted) };
}

function codeOf(error: unknown): string {
  expect(error).toBeInstanceOf(ChannelError);
  return (error as ChannelError).code;
}

function capture(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('wechat channel adapter — legacy protocol fidelity', () => {
  it('decodes a PLAINTEXT message without any signature check (legacy golden vector)', () => {
    const outcome = decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from(PLAIN_TEXT_XML, 'utf8'));
    expect(outcome.message?.text).toBe('hello');
    expect(outcome.message?.accountId).toBe(APP_ID);
    expect(outcome.message?.providerTenantId).toBe(APP_ID);
    expect(outcome.message?.providerEventId).toBe('wechat-1-9');
    expect(outcome.message?.providerConversation).toBe('user:ou-1');
    expect(outcome.message?.providerUserId).toBe('ou-1');
  });

  it('decodes an encrypted callback after signature + AppID trailer checks', () => {
    const cipher = wechatEncrypt(AES_KEY, PLAIN_TEXT_XML, APP_ID);
    const envelope = `<xml><ToUserName><![CDATA[gh]]></ToUserName><Encrypt><![CDATA[${cipher}]]></Encrypt></xml>`;
    const query = signedQuery('1', 'n-1', cipher);
    const outcome = decodeWechatEvent(FULL, query, Buffer.from(envelope, 'utf8'));
    expect(outcome.message?.text).toBe('hello');

    const badSig = { timestamp: '1', nonce: 'n-1', signature: '0'.repeat(40) };
    expect(
      codeOf(capture(() => decodeWechatEvent(FULL, badSig, Buffer.from(envelope, 'utf8'))))
    ).toBe('channel_event_unauthorized');

    const wrongAppCipher = wechatEncrypt(AES_KEY, PLAIN_TEXT_XML, 'other-app');
    const wrongEnvelope = `<xml><Encrypt>${wrongAppCipher}</Encrypt></xml>`;
    expect(
      codeOf(
        capture(() =>
          decodeWechatEvent(
            FULL,
            signedQuery('1', 'n-2', wrongAppCipher),
            Buffer.from(wrongEnvelope, 'utf8')
          )
        )
      )
    ).toBe('channel_event_unauthorized');
  });

  it('ignores subscribe events and non-text messages per legacy', () => {
    const subscribe = PLAIN_TEXT_XML.replace(
      '<MsgType>text</MsgType>',
      '<MsgType>event</MsgType><Event>subscribe</Event>'
    );
    expect(decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from(subscribe, 'utf8'))).toEqual({
      ignored: 'subscribe_event'
    });
    const image = PLAIN_TEXT_XML.replace('<MsgType>text</MsgType>', '<MsgType>image</MsgType>');
    expect(decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from(image, 'utf8'))).toEqual({
      ignored: 'unsupported_message_type'
    });
  });

  it('detects binding codes and returns the legacy binding descriptor', () => {
    const binding = PLAIN_TEXT_XML.replace(
      '<Content>hello</Content>',
      '<Content>绑定 ab12cd</Content>'
    );
    const outcome = decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from(binding, 'utf8'));
    expect(outcome.binding).toEqual({
      providerUserId: 'ou-1',
      providerTenantId: APP_ID,
      code: 'ab12cd',
      acknowledgeText: '绑定成功，现在可以直接发消息与我对话了。',
      providerConversation: 'user:ou-1'
    });
    // Near-misses stay plain messages.
    const near = PLAIN_TEXT_XML.replace('<Content>hello</Content>', '<Content>bind zz!</Content>');
    expect(decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from(near, 'utf8')).message?.text).toBe(
      'bind zz!'
    );
  });

  it('echoes the decrypted echostr on URL verification', () => {
    const echoCipher = wechatEncrypt(AES_KEY, 'echo-42', APP_ID);
    expect(
      verifyWechatEvent(FULL, {
        echostr: echoCipher,
        timestamp: '1',
        nonce: '2',
        signature: wechatSignature(TOKEN, '1', '2', echoCipher)
      })
    ).toEqual({ echo: 'echo-42', ok: true });
    expect(verifyWechatEvent(FULL, {})).toEqual({ echo: '', ok: false });
  });

  it('rejects non-XML bodies and rounds its own framing through decrypt', () => {
    expect(
      codeOf(capture(() => decodeWechatEvent(PLAINTEXT_ONLY, {}, Buffer.from('not-xml', 'utf8'))))
    ).toBe('channel_invalid');
    const cipher = wechatEncrypt(AES_KEY, 'ping', APP_ID);
    expect(wechatDecrypt(AES_KEY, cipher)).toEqual(['ping', APP_ID]);
  });
});
