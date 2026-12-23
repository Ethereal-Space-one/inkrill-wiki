import { expect, type Page } from '@playwright/test';
import { toAppPath } from '../pages/appPath';

// A production build can split the entry styles across multiple CSS files.
// Mirror the document's order so these fixture pages use the same cascade.
export async function productionStyles(page: Page) {
  const response = await page.request.get(toAppPath('/'));
  expect(response.ok()).toBe(true);
  const links = await page.evaluate(
    ({ html, url }) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'), (link) => {
        link.setAttribute('href', new URL(link.getAttribute('href')!, url).href);
        return link.outerHTML;
      });
    },
    { html: await response.text(), url: response.url() },
  );
  expect(links.length, 'The served frontend includes production styles').toBeGreaterThan(0);
  return links.join('\n');
}
