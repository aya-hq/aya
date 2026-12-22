/** The status bar's line-count badge: the signs and the words a screen reader hears. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LineCountBadge, lineCountText } from "../dist-test/components/LineCountBadge.js";

const render = (lines) => renderToStaticMarkup(createElement(LineCountBadge, { lines }));
const visible = (markup) => [...markup.matchAll(/aria-hidden="true">([^<]*(?:<!-- -->[^<]*)*)</g)].map((m) => m[1].replaceAll("<!-- -->", ""));

test("[US-1.2.1 US-1.8.1] the badge shows +N and −N and reads the counts in words", () => {
  const markup = render({ added: 12, removed: 3 });
  assert.deepEqual(visible(markup), ["+12", "−3"]);
  assert.match(markup, /class="aya-sr-only">, 12 lines added, 3 removed since the last commit</);
  assert.equal(lineCountText({ added: 1, removed: 1 }), "1 line added, 1 removed since the last commit");
});

test("[US-1.2.2 US-1.2.3 US-1.7.4] no badge while the count is unknown", () => {
  assert.equal(render(undefined), "");
});
