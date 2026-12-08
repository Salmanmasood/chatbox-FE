import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../chat.js', import.meta.url), 'utf8');
const { createMohChatSession, mountMohChat, tokenizeReplyLinks, appendReplyLinks } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const reply = (token, body = { reply: 'Reply', referencedServices: [] }, status = 200) => new Response(
  JSON.stringify(body), { status, headers: token == null ? {} : { 'X-MohBot-Conversation': token } },
);

test('uses the newest token and preserves it when a reply has no replacement', async () => {
  const sent = [];
  const responses = [reply('first'), reply('rotated'), reply(), reply(''), reply('last')];
  const session = createMohChatSession({ fetchImpl: async (url, options) => {
    assert.equal(options.credentials, 'omit');
    sent.push(JSON.parse(options.body));
    return responses.shift();
  } });
  for (let i = 0; i < 5; i++) await session.send(`turn ${i}`);
  assert.deepEqual(sent.map(body => body.conversationId), [undefined, 'first', 'rotated', 'rotated', 'rotated']);
});

test('failed or invalid replies do not overwrite the last successful token', async () => {
  const sent = [];
  const responses = [reply('good'), reply('bad', { error: 'Try again' }, 503),
    reply('invalid', { reply: '' }), new TypeError('Network failure'), reply()];
  const session = createMohChatSession({ fetchImpl: async (url, options) => {
    sent.push(JSON.parse(options.body).conversationId);
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response;
  } });
  await session.send('first');
  await assert.rejects(session.send('retry'), /Try again/);
  await assert.rejects(session.send('retry'), /invalid or empty/);
  await assert.rejects(session.send('retry'), /Network failure/);
  await session.send('retry');
  assert.deepEqual(sent, [undefined, 'good', 'good', 'good', 'good']);
});

// Minimal DOM fixture exercises the mounted submit handlers and rendering.
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.queries = new Map();
    this.value = '';
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  querySelector(selector) {
    if (!this.queries.has(selector)) this.queries.set(selector, new Element(selector));
    return this.queries.get(selector);
  }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  focus() {}
  setCustomValidity() {}
  requestSubmit() { return this.listeners.get('submit')({ preventDefault() {} }); }
}

test('separate mounted widgets keep independent tokens and preserve reply formatting', async () => {
  const savedFetch = globalThis.fetch;
  const savedDocument = globalThis.document;
  const requests = [];
  globalThis.document = { createElement: tag => new Element(tag), createTextNode: text => ({ textContent: text }), body: new Element('body') };
  globalThis.fetch = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    requests.push([url, JSON.parse(options.body).conversationId]);
    return reply(`${url}-${requests.length}`, { reply: '### How to apply\n1. Apply online\n2. Attend appointment',
      referencedServices: [{ serviceName: 'Premarital Medical Examination Service', serviceCode: 'MOH-IND-06' }] });
  };
  try {
    const first = new Element();
    const second = new Element();
    mountMohChat(first, { endpoint: '/first' });
    mountMohChat(second, { endpoint: '/second' });
    async function submit(container) {
      const shell = container.children[0];
      shell.querySelector('textarea').value = 'Show me how to apply';
      await shell.querySelector('form').listeners.get('submit')({ preventDefault() {} });
    }
    const welcome = first.children[0].querySelector('.chat-thread').children[0];
    assert.match(welcome.className, /chat-welcome/);
    assert.equal(requests.length, 0);
    assert.equal(welcome.children[3].children.length, 2);
    welcome.children[2].listeners.get('click')();
    assert.equal(welcome.children[1].dir, 'rtl');
    assert.equal(welcome.children[3].children[1].textContent, 'تحقق من حالة طلباتي');
    welcome.children[2].listeners.get('click')();
    assert.equal(welcome.children[1].dir, 'ltr');
    await submit(first);
    assert.equal(welcome.children[3].hidden, true);
    await submit(second);
    await submit(first);
    await submit(second);
    assert.deepEqual(requests, [['/first', undefined], ['/second', undefined], ['/first', '/first-1'], ['/second', '/second-2']]);
    const botEntry = first.children[0].querySelector('.chat-thread').children[2];
    const body = botEntry.children[1];
    assert.equal(body.children[0].tagName, 'H3');
    assert.equal(body.children[1].tagName, 'OL');
    assert.equal(body.children[1].children.length, 2);
    assert.equal(botEntry.children[2].className, 'chat-services');
  } finally {
    globalThis.fetch = savedFetch;
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test('official PDF links open safely in a new tab', () => {
  const url = 'https://moh.gov.om/media/wzuluqgt/%D9%84%D9%82%D8%A7%D8%AD%D8%A7%D8%AA.pdf';
  assert.deepEqual(tokenizeReplyLinks('User manual: [Open PDF](' + url + ')'),
    [{ text: 'User manual: ' }, { text: 'Open PDF', href: url }]);
  assert.ok(tokenizeReplyLinks('https://moh.gov.om.example.com/file.pdf').every(t => !t.href));
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag), createTextNode: text => ({ textContent: text }) };
  try {
    const body = new Element();
    appendReplyLinks(body, url);
    assert.equal(body.children[0].target, '_blank');
    assert.equal(body.children[0].rel, 'noopener noreferrer');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});
