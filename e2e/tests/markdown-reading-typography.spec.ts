import { expect, test } from '@playwright/test';
import { productionStyles } from '../helpers/productionStyles';

const surfaces = [
  { name: 'viewer', className: 'page-viewer__content', padded: false },
  {
    name: 'editor preview',
    className: 'markdown-editor__preview box-content h-full w-full min-w-full overflow-auto',
    padded: true,
  },
  { name: 'history preview', className: 'page-history__preview-body', padded: false },
];
const paragraph =
  'Readable prose keeps a comfortable line length and enough space between ideas. '.repeat(8);
const content = `<h1>Reading typography</h1><p id="first">${paragraph}</p><p id="second">${paragraph}</p>
<h2 id="heading">A related section</h2><p id="following">${paragraph}</p>
<ul id="list"><li>Readable lists share the prose measure.</li></ul>
<blockquote id="quote"><p>Quoted prose remains readable.</p></blockquote>
<div class="markdown-code-block" id="code"><pre><code>${'wide_code_sample_'.repeat(140)}</code></pre></div>
<div class="table-wrapper" id="table"><table><tbody><tr>${Array.from({ length: 12 }, (_, i) => `<td>Column ${i} content</td>`).join('')}</tr></tbody></table></div>
<p id="media"><a href="#image"><img alt="Wide illustration" width="1000" height="60" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1000' height='60'/%3E"></a></p>`;

// Exercise the renderer's DOM contract against the built production stylesheet.
for (const surface of surfaces) {
  for (const theme of ['light', 'dark']) {
    for (const width of [1200, 375]) {
      test(`${surface.name} ${theme} ${width}: readable prose with wide technical content`, async ({
        page,
      }) => {
        const styles = await productionStyles(page);
        await page.setViewportSize({ width, height: 1000 });
        await page.route('**/__markdown-reading-typography', (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: `<!doctype html><html class="${theme}"><head>${styles}</head>
<body><main style="margin:24px auto;padding:0 16px"><article class="${surface.className}">${surface.padded ? `<div class="p-4">${content}</div>` : content}</article></main></body></html>`,
          }),
        );
        await page.goto('/__markdown-reading-typography');
        const prose = page.locator('#first');
        const fontSize = width > 640 ? 17 : 16;
        await expect(prose).toHaveCSS('font-size', `${fontSize}px`);
        await expect(prose).toHaveCSS('line-height', `${Number((fontSize * 1.65).toFixed(2))}px`);
        const layout = await page.evaluate(() => {
          const rect = (id: string) => document.getElementById(id)!.getBoundingClientRect();
          const first = rect('first');
          const second = rect('second');
          const heading = rect('heading');
          return {
            proseWidths: ['first', 'second', 'heading', 'list', 'quote'].map(
              (id) => rect(id).width,
            ),
            paragraphGap: second.top - first.bottom,
            beforeHeading: heading.top - second.bottom,
            afterHeading: rect('following').top - heading.bottom,
            wideWidths: ['code', 'table', 'media'].map((id) => rect(id).width),
            imageWidth: document.querySelector('img')!.getBoundingClientRect().width,
            scrollableBlocks: ['#code pre', '#table'].map((selector) => {
              const element = document.querySelector(selector)!;
              return element.scrollWidth > element.clientWidth;
            }),
            overflow: document.documentElement.scrollWidth,
          };
        });
        for (const measure of layout.proseWidths) {
          expect(measure).toBeLessThanOrEqual(680);
          expect(measure).toBeGreaterThanOrEqual(width > 640 ? 679 : 300);
        }
        expect(layout.paragraphGap).toBeGreaterThanOrEqual(fontSize);
        expect(layout.paragraphGap).toBeLessThanOrEqual(20);
        expect(layout.beforeHeading).toBeGreaterThanOrEqual(32);
        expect(layout.afterHeading).toBeGreaterThanOrEqual(8);
        expect(layout.afterHeading).toBeLessThanOrEqual(12);
        expect(layout.afterHeading).toBeLessThan(layout.beforeHeading);
        if (surface.name === 'viewer') {
          for (const measure of [...layout.wideWidths, layout.imageWidth]) {
            expect(measure).toBeLessThanOrEqual(680);
            expect(measure).toBeCloseTo(layout.proseWidths[0], 0);
          }
        } else if (width > 640) {
          for (const measure of layout.wideWidths) expect(measure).toBeGreaterThan(900);
          expect(layout.imageWidth).toBeGreaterThan(900);
        }
        if (surface.name === 'viewer' || width <= 640) {
          expect(layout.scrollableBlocks).toEqual([true, true]);
        }
        expect(layout.overflow).toBeLessThanOrEqual(width);
        await page.emulateMedia({ media: 'print' });
        await expect(prose).toHaveCSS('font-size', '16px');
        await expect(prose).toHaveCSS('line-height', '26px');
        expect(
          await prose.evaluate((element) => element.getBoundingClientRect().width),
        ).toBeGreaterThan(width > 640 ? 900 : 300);
        await expect(page.locator('#heading')).toHaveCSS('break-after', 'avoid');
      });
    }
  }
}

// Include a long name even on desktop. Only the name may truncate, and
// opening the outline must not subtract a second inset from the toolbar.
const longTitle = 'A long current page title with several related details '.repeat(10);
const header = `<header class="app-layout__header">
  <div class="app-layout__header-inner" data-mode="view">
    <div class="app-layout__home">
      <button class="app-layout__sidebar-toggle-button" aria-label="Sidebar"></button>
    </div>
    <div class="app-layout__editor-title-bar-container">
      <div class="app-layout__document-bar">
        <div class="page-viewer__subheader" data-document>
          <div class="page-viewer__subheader-inner">
            <div class="page-viewer__subheader-main">
              <div class="page-viewer__subheader-copy">
                <div class="document-title">
                  <nav class="workspace-location" data-parent><span><a href="/">Reading</a></span></nav>
                  <button class="document-title-button" title="${longTitle}">
                    <span class="breadcrumbs-nav__current truncate">${longTitle}</span>
                    <svg width="13" height="13" aria-hidden="true"></svg>
                  </button>
                </div>
              </div>
              <button class="page-viewer__favorite-toggle" aria-label="Favorite">☆</button>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="app-layout__editor-toolbar-container">
      <div class="app-layout__page-actions">
        <div role="toolbar"><button aria-label="Page actions">…</button></div>
      </div>
    </div>
  </div>
</header><div class="app-layout__header-spacer"></div>`;

for (const scenario of [
  { name: 'desktop', width: 1600, toc: 0 },
  { name: 'desktop with TOC', width: 1600, toc: 256 },
  { name: 'desktop with collapsed TOC', width: 1600, toc: 48 },
  { name: 'tablet', width: 768, toc: 0 },
  { name: 'phone', width: 375, toc: 0 },
]) {
  test(`viewer ${scenario.name}: full-width controls above centered metadata and prose`, async ({
    page,
  }) => {
    const styles = await productionStyles(page);
    await page.setViewportSize({ width: scenario.width, height: 1000 });
    await page.route('**/__markdown-centered-viewer', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${styles}</head><body>
      <!-- Match the portal marker set by attachDocumentBar on real pages. -->
      <div class="app-layout__workspace" data-library data-document-bar>
      ${header}
      <div class="app-layout__content-wrapper"><div class="app-layout__main-column">
      <div class="app-layout__content-row" id="scroll-container">
      <main class="app-layout__main-content-area">
      <!-- Keep metadata visible even at phone width to check its wrapping rules. -->
      <div class="page-viewer__metadata-bar"><div class="page-viewer__metadata-bar-inner"><div class="page-metadata page-metadata--two-col"><div class="page-metadata__tags"><div class="page-metadata__tags-list"><button class="page-metadata__tag-chip">reading</button></div></div><div class="page-metadata__properties"><button class="page-metadata__props-toggle" aria-expanded="true">Properties</button><dl class="page-metadata__props-list"><div class="page-metadata__prop-row"><dt class="page-metadata__prop-key">description</dt><dd class="page-metadata__prop-value">${paragraph}</dd></div><div class="page-metadata__prop-row"><dt class="page-metadata__prop-key">url</dt><dd class="page-metadata__prop-value">https://example.com/${'LongUnbrokenValue'.repeat(12)}</dd></div></dl></div></div></div></div>
      <div class="page-viewer"><div class="page-viewer__body"><article class="page-viewer__content">${content}
      <div id="mixed"><p id="mixed-prose">Raw HTML prose</p><img alt="Mixed illustration" width="960" height="60" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='960' height='60'/%3E"></div>
      <figure id="mixed-figure"><p id="figure-prose">Figure prose</p><img alt="Figure illustration" width="960" height="60" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='960' height='60'/%3E"></figure>
      <ul id="nested-list"><li><p id="list-paragraph">${paragraph}</p><ul id="inner-list"><li>Nested item</li></ul></li></ul>
      <blockquote id="nested-quote"><p id="quote-paragraph">A short quotation.</p></blockquote>
      <aside class="markdown-shoutout markdown-shoutout--info" id="callout"><p class="markdown-shoutout__title">Note</p><div class="markdown-shoutout__content"><p id="callout-paragraph">A short note.</p></div></aside>
      </article><div class="backlinks__pane"><div class="backlinks__content"><div class="backlinks__group"><div class="backlinks__group-title">Referenced by <span class="backlinks__badge">1</span></div><ul><li class="backlinks__item"><a href="#">Related page</a></li></ul></div></div></div></div></div></main>
      <div class="app-layout__toc-pane ${scenario.toc === 48 ? 'app-layout__toc-pane--collapsed' : ''}">${scenario.toc ? '<nav>TOC</nav>' : ''}</div>
      </div></div></div></div></body></html>`,
      }),
    );
    await page.goto('/__markdown-centered-viewer');
    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, center: (r.left + r.right) / 2 };
      };
      const inset = (parent: string, child: string) => {
        const element = document.querySelector(parent)!;
        const style = getComputedStyle(element);
        return (
          box(child).left -
          box(parent).left -
          parseFloat(style.paddingLeft) -
          parseFloat(style.borderLeftWidth)
        );
      };
      const header = document.querySelector('header')!.getBoundingClientRect();
      const title = document.querySelector('.breadcrumbs-nav__current')!;
      const buttons = Array.from(document.querySelectorAll('header button'), (button) =>
        button.getBoundingClientRect(),
      );
      const bar = box('.app-layout__document-bar');
      const row = box('.page-viewer__subheader-inner');
      return {
        main: box('main'),
        header: { width: header.width, height: header.height },
        tocWidth: box('.app-layout__toc-pane').width,
        rowInset: Math.max(Math.abs(row.left - bar.left), Math.abs(row.right - bar.right)),
        titleTruncates: title.clientWidth > 0 && title.scrollWidth > title.clientWidth,
        controlsFit: buttons.every(
          (button, index) =>
            button.width >= 32 &&
            button.top >= header.top &&
            button.bottom <= header.bottom &&
            button.left >= (buttons[index - 1]?.right ?? header.left) &&
            button.right <= header.right &&
            Math.abs(button.top + button.height / 2 - header.top - header.height / 2) <= 1,
        ),
        prose: [
          '#first',
          '#heading',
          '#list',
          '#quote',
          '#nested-list',
          '#nested-quote',
          '#callout',
        ].map(box),
        chrome: ['.page-viewer__metadata-bar-inner', '.page-viewer__body > .backlinks__pane'].map(
          box,
        ),
        metadataValuesFit: Array.from(
          document.querySelectorAll('.page-metadata__prop-value'),
        ).every(
          (element) =>
            element.scrollWidth <= element.clientWidth &&
            element.getBoundingClientRect().left >=
              box('.page-viewer__metadata-bar-inner').left - 1 &&
            element.getBoundingClientRect().right <=
              box('.page-viewer__metadata-bar-inner').right + 1,
        ),
        headerClearsMetadata:
          header.bottom <=
          document.querySelector('.page-viewer__metadata-bar-inner')!.getBoundingClientRect().top,
        wide: ['#code', '#table', '#media', '#mixed', '#mixed-figure'].map(box),
        mixedProse: ['#mixed-prose', '#figure-prose'].map(box),
        nestedInsets: [
          inset('#nested-list > li', '#list-paragraph'),
          inset('#nested-list > li', '#inner-list'),
          inset('#nested-quote', '#quote-paragraph'),
          inset('#callout', '#callout-paragraph'),
        ],
        overflow: document.documentElement.scrollWidth,
      };
    });
    expect(layout.tocWidth).toBe(scenario.toc);
    expect(layout.header.width).toBe(scenario.width);
    expect(layout.header.height).toBeLessThanOrEqual(62);
    expect(layout.rowInset).toBeLessThan(1);
    expect(layout.titleTruncates).toBe(true);
    expect(layout.controlsFit, 'Controls stay in one row without clipping or overlapping').toBe(
      true,
    );
    expect.soft(layout.headerClearsMetadata, 'Metadata starts below the header').toBe(true);
    expect
      .soft(layout.metadataValuesFit, 'Expanded property values wrap inside the metadata column')
      .toBe(true);
    for (const block of [...layout.prose, ...layout.wide]) {
      expect(Math.abs(block.center - layout.main.center)).toBeLessThan(1);
    }
    for (const block of layout.mixedProse) {
      expect(Math.abs(block.center - layout.main.center)).toBeLessThan(1);
      expect(block.width).toBeLessThanOrEqual(680);
    }
    for (const block of layout.prose) expect(block.width).toBeLessThanOrEqual(680);
    for (const block of layout.chrome) {
      expect(Math.abs(block.left - layout.prose[0].left)).toBeLessThan(1);
      // Chrome has no prose padding inside its aligned reading column.
      expect(block.width).toBeLessThanOrEqual(680);
    }
    for (const block of layout.wide) {
      expect(block.width).toBeLessThanOrEqual(680);
      expect(block.width).toBeCloseTo(layout.prose[0].width, 0);
    }
    for (const inset of layout.nestedInsets) expect(Math.abs(inset)).toBeLessThan(1);
    expect(layout.overflow).toBeLessThanOrEqual(scenario.width);
    await expect(page.locator('.breadcrumbs-nav__current')).toHaveCSS('text-overflow', 'ellipsis');
    const shortHeader = await page.evaluate(() => {
      document.querySelector('.breadcrumbs-nav__current')!.textContent = 'Current page';
      const header = document.querySelector('header')!.getBoundingClientRect();
      const copy = document.querySelector('.page-viewer__subheader-copy')!.getBoundingClientRect();
      return {
        height: header.height,
        centerOffset: (copy.top + copy.bottom - header.top - header.bottom) / 2,
      };
    });
    expect(shortHeader.height).toBe(layout.header.height);
    expect(Math.abs(shortHeader.centerOffset)).toBeLessThan(1);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('header')).toBeHidden();
    const printed = await page.locator('#first').boundingBox();
    const article = await page.locator('article').boundingBox();
    expect(Math.abs(printed!.x - article!.x)).toBeLessThan(1);
    expect(Math.abs(printed!.width - article!.width)).toBeLessThan(1);
    if (scenario.width >= 1600) expect(article!.width).toBeGreaterThan(680);
  });
}
