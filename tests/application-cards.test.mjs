import test from 'node:test';
import assert from 'node:assert/strict';
import { renderApplications } from '../chat.js';

function node(tag) {
  return { tag, children: [], append(...children) { this.children.push(...children); },
    addEventListener(name, fn) { this[name] = fn; } };
}
function all(element) { return [element, ...element.children.flatMap(all)]; }
for (const language of ['en', 'ar']) {
  test('application cards preserve direction and render data as text: ' + language, () => {
    globalThis.document = { createElement: node };
    const root = node('div');
    const status = language === 'ar' ? 'موافق' : 'Approved';
    assert.equal(renderApplications(root, { language, total: 2, rows: [
      { number: 'TEST001', status, serviceName: '<script>synthetic</script>' },
      { number: 'TEST002', status, serviceName: 'Test service' }
    ] }), true);
    const elements = all(root);
    assert.equal(root.children[0].dir, language === 'ar' ? 'rtl' : 'ltr');
    assert.equal(elements.filter(x => x.className === 'application-card').length, 2);
    assert.equal(elements.find(x => x.tag === 'bdi').dir, 'ltr');
    assert.ok(elements.some(x => x.textContent === '<script>synthetic</script>'));
    assert.equal(elements.filter(x => x.className === 'application-pill application-pill-approved').length, 2);
  });
}
test('invalid response falls back to text', () => {
  assert.equal(renderApplications(node('div'), null), false);
  assert.equal(renderApplications(node('div'), { rows: [{ number: 1 }] }), false);
});
