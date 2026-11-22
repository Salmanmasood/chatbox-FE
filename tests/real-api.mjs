// Run the actual client transport against the live API, without a cookie jar.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const endpoint = process.argv[2] || 'http://localhost:5223/api/moh/chat';
const source = await readFile(new URL('../chat.js', import.meta.url), 'utf8');
const { createMohChatSession } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const viaProxy = process.argv.includes('--proxy') || new URL(endpoint).port === '8080';
const origin = viaProxy ? new URL(endpoint).origin : 'https://separate-chat-client.example';
const transcript = { endpoint, cookies: 'omitted', turns: [] };

if (!viaProxy) {
  const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: {
    Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST|\*/i);
  assert.match(preflight.headers.get('access-control-allow-headers'), /content-type|\*/i);
}

function newChat() {
  let previousToken;
  return createMohChatSession({ endpoint, fetchImpl: async (url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(request.conversationId, previousToken, 'Each turn must send the latest token.');
    const response = await fetch(url, { ...options, headers: { ...options.headers, Origin: origin } });
    assert.equal(response.status, 200);
    if (!viaProxy) assert.equal(response.headers.get('access-control-allow-origin'), '*');
    const exposed = (response.headers.get('access-control-expose-headers') || '').toLowerCase().split(',').map(s => s.trim());
    assert.ok(exposed.includes('x-mohbot-conversation'), 'Cross-origin JS must be able to read the token.');
    const token = response.headers.get('X-MohBot-Conversation');
    const body = await response.text();
    transcript.turns.push({ message: request.message, sentToken: !!request.conversationId,
      receivedToken: !!token, tokenRotated: !!token && token !== previousToken, ...JSON.parse(body) });
    previousToken = token || previousToken;
    // Simulate browser CORS filtering: do not expose Set-Cookie or unexposed headers.
    return new Response(body, { status: response.status, headers: token ? { 'X-MohBot-Conversation': token } : {} });
  } });
}

const chat = newChat();
assert.match((await chat.send('hi')).reply, /Hello|Hi/i);
const suggestion = await chat.send('i am using premartial service');
assert.match(suggestion.reply, /Did you mean/);
assert.match(suggestion.reply, /Premarital Medical Examination Service/);
assert.ok(transcript.turns.at(-1).receivedToken);

for (const [message, pattern] of [
  ['Yes', /The service you need is/],
  ['Show me how to apply', /### How to apply/],
  ['1', /### How to apply/],
  ['3.Explain the full process', /### Required documents/],
]) {
  const result = await chat.send(message);
  assert.equal(result.referencedServices.length, 1, message);
  assert.equal(result.referencedServices[0].serviceCode, 'MOH-IND-06', message);
  assert.equal(result.referencedServices[0].serviceName, 'Premarital Medical Examination Service', message);
  assert.match(result.reply, pattern, message);
  assert.ok(transcript.turns.at(-1).sentToken, message);
}

const isolated = newChat();
assert.equal((await isolated.send('1')).referencedServices.length, 0, 'A fresh widget must not inherit the service.');
const resumed = await chat.send('Show me how to apply');
assert.equal(resumed.referencedServices[0].serviceCode, 'MOH-IND-06', 'The first chat must still have its own selection.');

await writeFile(new URL(viaProxy ? './real-api-proxy-results.json' : './real-api-results.json', import.meta.url),
  JSON.stringify(transcript, null, 2) + '\n');
for (const turn of transcript.turns) console.log(`${turn.message}: ${turn.referencedServices.map(s => s.serviceCode).join(', ') || '(no selected reference)'}; token ${turn.sentToken ? 'sent' : 'absent'} -> ${turn.receivedToken ? 'received' : 'absent'}`);
console.log(`PASS: Exact six-turn sequence and isolation passed without cookies (${endpoint}).`);
