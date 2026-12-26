import { attentionFromHtml } from './schedule.mjs';

export function findAnnouncement() {
  const loaded = Boolean(document.querySelector('header') && document.querySelector('footer'));
  const known = document.querySelector('.m-attention__text');

  if (known) return { html: known.innerHTML, source: 'block', loaded };

  const selector = '[id*="attention"], .micromodal-slide, [role="dialog"], [class*="modal"], [class*="popup"]';
  const popups = [...document.querySelectorAll(selector)].filter(
    (node) => node !== document.body
      && !node.parentElement.closest(selector.replace('[id*="attention"], ', ''))
      && !node.querySelector('form, input, select, textarea, iframe, [class*="loading"]')
      && !node.matches('[class*="loading"]')
      && !/опитуванн/i.test(node.textContent),
  );

  const popup = popups.find((node) => node.matches('[id*="attention"], [class*="attention"]'))
    ?? popups.find((node) => node.matches('.is-open, [aria-hidden="false"], dialog[open]'))
    ?? popups.find((node) => /відключен|Укренерго|знеструмлен|електропостачанн/i.test(node.textContent));

  if (!popup) return { html: null, source: null, loaded };

  const copy = popup.cloneNode(true);
  copy
    .querySelectorAll('button, svg, script, style, h1, h2, h3, h4, h5, h6, [class*="title"], [class*="close"]')
    .forEach((node) => node.remove());

  return { html: copy.innerHTML, source: 'popup', loaded };
}

export function announcementText({ html, loaded }) {
  if (html === null && !loaded) {
    throw new Error('страница Attention загружена не полностью');
  }

  return attentionFromHtml(html);
}
