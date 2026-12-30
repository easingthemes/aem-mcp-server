import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../dist/utils/html.js';

test('htmlToText strips nested and broken tags completely', () => {
  assert.equal(htmlToText('<scr<b>ipt>alert(1)</script>'), 'alert(1)');
  assert.equal(htmlToText('a <<b>i>b</i> c'), 'a b c');
  assert.equal(/[<>]/.test(htmlToText('<div id="Message">x < y</div>')), false);
});

test('htmlToText decodes entities once', () => {
  assert.equal(htmlToText('Tom &amp; Jerry'), 'Tom & Jerry');
  assert.equal(htmlToText('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(htmlToText('a&nbsp;b &quot;c&quot; &#39;d&#39;'), 'a b "c" \'d\'');
});
