import { expect, test } from '@playwright/test';
import { createPageViaApi, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';

const paragraph =
  'A paragraph that fills the available width so the page is long enough to scroll. '.repeat(8);

// Scrolling metadata and article share one column. The single toolbar
// above that column must stay stationary when a scrollbar appears.
test('scrollbar gutters never shift the toolbar or misalign the reading column', async ({
  page,
}) => {
  const api = await loggedIn();
  const slug = `scrollbar-alignment-${Date.now()}`;
  await createPageViaApi(api, {
    title: 'Scrollbar Alignment',
    slug,
    content: `# Scrollbar Alignment\n\n## First heading\n\n${paragraph}\n\n## Second heading\n\n${paragraph}\n`,
  });
  await api.dispose();

  // Short viewport: the seeded page is guaranteed to scroll, so the container
  // gets a vertical scrollbar.
  await page.setViewportSize({ width: 1600, height: 600 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await page.goto(toAppPath(`/${slug}`));
  await expect(page.locator('article>h1')).toHaveText('Scrollbar Alignment');

  // The TOC pane animates its width
  // (index.css); measuring mid-transition compares two different frames.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) => !(animation instanceof CSSTransition) || animation.playState !== 'running',
      ),
  );

  const measure = () =>
    page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const scroller = document.querySelector('#scroll-container')!;
      return {
        gutter: box('#scroll-container').width - scroller.clientWidth,
        title: box('.document-title-button').x,
        offset: box('.page-viewer__metadata-bar-inner').x - box('.page-viewer__content').x,
        article: box('.page-viewer__content').x,
      };
    });
  const before = await measure();
  expect(Math.abs(before.offset)).toBeLessThan(1);
  // Force a second gutter even on machines with overlay scrollbars.
  await page.locator('#scroll-container').evaluate((el) => {
    el.style.borderInlineEnd = '16px solid transparent';
  });
  const after = await measure();
  expect(after.gutter - before.gutter).toBeCloseTo(16, 1);
  expect(after.title).toBeCloseTo(before.title, 1);
  expect(before.article - after.article).toBeCloseTo(8, 1);
  expect(Math.abs(after.offset)).toBeLessThan(1);
});
