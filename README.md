# MOH Service Chat

## Run locally

1. Start your MOH API at `http://localhost:5223`.
2. Extract the ZIP and open PowerShell in the folder containing `server.mjs`.
3. With Node.js 20+ installed, run `node server.mjs`.
4. Open <http://127.0.0.1:8080> and send a message.

Press **Enter** to send and **Shift+Enter** for a new line. The browser shows the
reply and any referenced services. The display keeps messages until the page
reloads. Each mounted widget keeps its own conversation token in memory, sends
it as `conversationId` with the next message, and replaces it with the latest
`X-MohBot-Conversation` response header. Replies without a new token preserve
the existing token. Cookies are omitted so widgets cannot inherit each other's
conversation. Reloading or mounting a new widget starts a new conversation.

The local Node server serves the page and forwards the chat request to the MOH
API. The browser calls the Node server on the same origin, so this setup needs
no CORS changes or npm install.

## Embed in an existing site

Copy `chat.js` and `chat.css` into the site's static assets. Serve the module
over HTTP or HTTPS. For an ASP.NET Core site serving the same API, place these
files in a served static folder such as `wwwroot/moh-chat` and use the
same-origin endpoint:

```html
<link rel="stylesheet" href="/moh-chat/chat.css">
<div id="moh-chat"></div>
<script type="module">
  import { mountMohChat } from '/moh-chat/chat.js';
  mountMohChat(document.querySelector('#moh-chat'));
</script>
```

If your site uses a different same-origin route, pass it as
`mountMohChat(container, { endpoint: '/your/chat/route' })`. A direct call to
a different origin requires that the API allow the site's origin via CORS and
expose `X-MohBot-Conversation` so JavaScript can read it. The inspected MOH API
already configures this in `Program.cs`:

```csharp
p.AllowAnyOrigin().AllowAnyMethod().AllowAnyHeader()
 .WithExposedHeaders(MohConversation.ResponseHeader)
```

## Updating an existing client

Replace **`chat.js`** (the module exporting `mountMohChat`) with this folder's
updated `chat.js`. No HTML or CSS changes are needed. If using this folder's
Node proxy, also replace `server.mjs` and restart `node server.mjs`; the proxy
must forward both the request token and response header.

## Checks

Run `node --test tests/chat.test.mjs` for token rotation, missing headers,
error recovery, and widget isolation. With the real API running at port 5223,
run `node tests/real-api.mjs`. With the updated Node proxy running, also run
`node tests/real-api.mjs http://127.0.0.1:8080/api/moh/chat`.


## Optional demo login

Merge and run the backend authentication changes in
[ChatBox PR #69](https://github.com/Salmanmasood/ChatBox/pull/69) first.
Start this frontend with `node server.mjs` and open
`http://127.0.0.1:8080/`. Choose Login or continue chatting as a guest.
Use the demo username `salman` and the demo password configured in the
backend PR. The internal account ID is separate from the username, and
the navigation displays the account's full name.

The Node proxy forwards the login, account and logout endpoints and the
protected demo authentication cookie. Chat widget conversation tokens
remain independent of authentication cookies. Login and logout reload
the chat and start a fresh widget session. No real MOH account access
is provided. Demo authentication must remain disabled in production.

Official MOH and Gov.om HTTPS links in assistant replies open in new
tabs. Existing embedded widget setup remains compatible.

Run `node --test tests/chat.test.mjs` for widget and link regression tests.
With the updated API and Node server running, run
`node --test tests/auth.test.mjs` for authentication integration checks
(the demo password can be supplied via the DEMO_PASSWORD environment variable).
