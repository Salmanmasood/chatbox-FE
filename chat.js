let chatCount = 0;

// One session per mounted widget; keep the latest token between submissions.
export function createMohChatSession({ endpoint = '/api/moh/chat', fetchImpl = globalThis.fetch, authenticated = false } = {}) {
  let conversationId;
  return {
    async send(message) {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        // The API also accepts cookies. Omit them so separate widgets stay isolated,
        // including the first turn before this widget has its own token.
        credentials: authenticated ? 'same-origin' : 'omit',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ message, conversationId }),
        signal: AbortSignal.timeout(130_000),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.error || `The API returned HTTP ${response.status}.`);
      }

      const result = await response.json().catch(() => null);
      if (typeof result?.reply !== 'string' || !result.reply.trim()) {
        throw new Error('The API returned an invalid or empty reply.');
      }

      conversationId = response.headers.get('X-MohBot-Conversation') || conversationId;
      return result;
    },
  };
}

export function mountMohChat(container, { endpoint = '/api/moh/chat', authenticated = false } = {}) {
  const session = createMohChatSession({ endpoint, authenticated });
  const inputId = `moh-chat-message-${++chatCount}`;
  const shell = document.createElement('section');
  shell.className = 'moh-chat';
  shell.innerHTML = `
    <header class="chat-header">
      <h1>MOH Service Chat</h1>
      <p>Ask about Ministry of Health services in Oman.</p>
    </header>
    <div class="chat-thread" role="log" aria-label="Chat messages" tabindex="0"></div>
    <p class="chat-status" role="status"></p>
    <form class="chat-form">
      <label for="${inputId}">Your message</label>
      <div class="chat-compose">
        <textarea id="${inputId}" rows="2" maxlength="4000" required
          dir="auto" placeholder="How do I apply for a pharmacist license?"></textarea>
        <button type="submit">Send</button>
      </div>
    </form>
  `;
  container.replaceChildren(shell);

  const form = shell.querySelector('form');
  const thread = shell.querySelector('.chat-thread');
  const status = shell.querySelector('.chat-status');
  const input = shell.querySelector('textarea');
  const send = shell.querySelector('button');

  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit();
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    const message = input.value.trim();
    if (!message) {
      input.setCustomValidity('Enter a message.');
      input.reportValidity();
      return;
    }

    addMessage('You', message);
    input.value = '';
    send.disabled = true;
    const waitingMessages = [
      'Thinking',
      'Finding helpful information',
      'Thanks for waiting. I am still working on your reply',
    ];
    let waitingStep = 0;
    status.className = 'chat-status is-thinking';
    status.textContent = waitingMessages[waitingStep];
    const waitingTimer = setInterval(() => {
      status.textContent = waitingMessages[++waitingStep];
      if (waitingStep === waitingMessages.length - 1) clearInterval(waitingTimer);
    }, 5_000);

    try {
      const result = await session.send(message);
      addMessage('MOH', result.reply, result.referencedServices);
      status.textContent = '';
    } catch (error) {
      if (!input.value) input.value = message;
      status.textContent = error.name === 'TimeoutError'
        ? 'The request timed out. Press Send to try again.'
        : error instanceof TypeError
          ? 'Could not reach the chat API. Check that it is running, then try again.'
          : error.message;
    } finally {
      clearInterval(waitingTimer);
      status.className = 'chat-status';
      send.disabled = false;
      if (document.activeElement === document.body || document.activeElement === send) {
        input.focus();
      }
    }
  });

  function addMessage(author, text, services) {
    const entry = document.createElement('article');
    entry.className = author === 'You' ? 'chat-message chat-message-user' : 'chat-message';
    appendText(entry, 'strong', author, 'chat-author');
    const body = document.createElement('div');
    body.dir = 'auto';
    entry.append(body);
    if (author === 'You') appendText(body, 'p', text, 'chat-user-text');
    else renderReply(body, text);

    if (Array.isArray(services) && services.some((service) => service?.serviceCode || service?.serviceName)) {
      const details = document.createElement('section');
      details.className = 'chat-services';
      appendText(details, 'h2', 'Referenced services');
      const list = document.createElement('ul');
      for (const service of services) {
        if (!service?.serviceCode && !service?.serviceName) continue;
        const label = [service.serviceName, service.serviceCode, service.serviceType]
          .filter((value) => typeof value === 'string' && value.trim())
          .join(' · ');
        appendText(list, 'li', label);
      }
      details.append(list);
      entry.append(details);
    }

    thread.append(entry);
    thread.scrollTop = thread.scrollHeight;
  }
}

function appendText(parent, tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  parent.append(element);
  return element;
}

// Only official HTTPS MOH/Gov.om URLs are interactive. Use DOM text nodes, never HTML.
// Export tokenization separately so the exact response format can be regression tested.
export function tokenizeReplyLinks(text) {
  const pattern = /\[([^\]\r\n]+)\]\((https:\/\/[^\s<>]+?)\)|https:\/\/[^\s<>"'\u060c\u061b]+/gi;
  const tokens = [];
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const url = match[2] || match[0].replace(/[.,;:!?…)\]]+$/g, '');
    let parsed;
    try { parsed = new URL(url); } catch { continue; }
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || !(host === 'moh.gov.om' || host.endsWith('.moh.gov.om') || host === 'gov.om' || host === 'www.gov.om')
        || parsed.username || parsed.password || parsed.port) continue;
    if (match.index > offset) tokens.push({ text: text.slice(offset, match.index) });
    tokens.push({ text: match[1] || url, href: parsed.href });
    offset = match.index + (match[2] ? match[0].length : url.length);
  }
  if (offset < text.length) tokens.push({ text: text.slice(offset) });
  return tokens;
}

export function appendReplyLinks(element, text) {
  for (const token of tokenizeReplyLinks(text)) {
    if (!token.href) {
      element.append(document.createTextNode(token.text));
      continue;
    }
    const link = appendText(element, 'a', token.text, 'chat-manual-link');
    link.href = token.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'Open link in a new tab';
  }
}

function appendReplyText(parent, tag, text, className) {
  const element = appendText(parent, tag, '', className);
  appendReplyLinks(element, text);
  return element;
}

function renderReply(container, reply) {
  let list = null;
  for (const line of reply.split(/\r?\n/)) {
    const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
    const item = line.match(/^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/);
    if (item) {
      const tag = item[1] ? 'OL' : 'UL';
      if (list?.tagName !== tag) {
        list = document.createElement(tag);
        if (item[1]) list.start = Number(item[1]);
        container.append(list);
      }
      appendReplyText(list, 'li', item[2]);
      continue;
    }

    list = null;
    if (heading) appendReplyText(container, heading[1].length <= 2 ? 'h2' : 'h3', heading[2]);
    else if (line.trim()) appendReplyText(container, 'p', line);
  }
}
