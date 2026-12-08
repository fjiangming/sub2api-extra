'use strict';

const { load } = require('cheerio');

function fitViewport() {
  const root = document.documentElement, body = document.body;
  let pending = false;
  root.style.setProperty('overflow', 'hidden', 'important');
  body.style.setProperty('overflow', 'visible', 'important');
  root.style.setProperty('transform-origin', '0 0', 'important');

  function fit() {
    pending = false;
    root.style.setProperty('transform', 'none', 'important');
    let left = 0, top = 0;
    let right = Math.max(innerWidth, root.scrollWidth, body.scrollWidth);
    let bottom = Math.max(innerHeight, root.scrollHeight, body.scrollHeight);
    for (const child of body.children) {
      if (['SCRIPT', 'STYLE', 'LINK'].includes(child.tagName)) continue;
      const rect = child.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      left = Math.min(left, rect.left); top = Math.min(top, rect.top);
      right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom);
      observer.observe(child);
    }
    const width = right - left, height = bottom - top;
    const scale = Math.min(1, innerWidth / width, innerHeight / height);
    const x = (innerWidth - width * scale) / 2 - left * scale;
    const y = (innerHeight - height * scale) / 2 - top * scale;
    root.style.setProperty('transform', `translate(${x}px, ${y}px) scale(${scale})`, 'important');
  }
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(fit);
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(body);
  new MutationObserver(schedule).observe(body, { childList: true, subtree: true, characterData: true });
  addEventListener('resize', schedule);
  addEventListener('load', schedule);
  document.addEventListener('load', schedule, true);
  document.fonts?.ready.then(schedule);
  schedule();
}

function wallPoster(runId) {
  const send = (message, transfer = []) => parent.postMessage({ type: 'artwork-wall-poster', runId, ...message }, location.origin, transfer);
  const afterPaint = callback => requestAnimationFrame(() => requestAnimationFrame(callback));

  async function snapshot() {
    const width = innerWidth, height = innerHeight;
    if (!width || !height || document.getElementsByTagName('*').length > 5000) return;
    const scale = Math.min(1, 320 / width, 200 / height);
    const bitmap = document.createElement('canvas');
    bitmap.width = Math.max(1, Math.round(width * scale));
    bitmap.height = Math.max(1, Math.round(height * scale));
    // The template's inert document keeps copied images from requesting their sources again.
    const inertDocument = document.createElement('template').content.ownerDocument;
    const copy = inertDocument.importNode(document.documentElement, true);
    // The outer SVG clips at the viewport. Clipping the scaled HTML again would crop tall works.
    copy.style.setProperty('overflow', 'visible', 'important');
    copy.querySelectorAll('script, link, meta, base, picture source').forEach(node => node.remove());
    const media = document.querySelectorAll('canvas, img');
    copy.querySelectorAll('canvas, img').forEach((node, index) => {
      const original = media[index];
      const isCanvas = original.localName === 'canvas';
      if (!isCanvas) {
        node.removeAttribute('srcset');
        node.removeAttribute('loading');
        if (original.currentSrc.startsWith('data:')) { node.setAttribute('src', original.currentSrc); return; }
        node.removeAttribute('src');
      }
      const sourceWidth = isCanvas ? original.width : original.naturalWidth;
      const sourceHeight = isCanvas ? original.height : original.naturalHeight;
      if (!sourceWidth || !sourceHeight) return;
      const sample = document.createElement('canvas');
      const ratio = Math.min(1, 320 / sourceWidth, 200 / sourceHeight);
      sample.width = Math.max(1, Math.round(sourceWidth * ratio));
      sample.height = Math.max(1, Math.round(sourceHeight * ratio));
      sample.getContext('2d').drawImage(original, 0, 0, sample.width, sample.height);
      if (isCanvas) {
        node.style.setProperty('background-image', 'url(' + sample.toDataURL() + ')', 'important');
        node.style.setProperty('background-size', '100% 100%', 'important');
      } else {
        const style = getComputedStyle(original);
        node.style.width = style.width;
        node.style.height = style.height;
        node.setAttribute('src', sample.toDataURL());
      }
    });
    const markup = new XMLSerializer().serializeToString(copy);
    if (markup.length > 2 * 1024 * 1024) return;
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject width="100%" height="100%">' + markup + '</foreignObject></svg>');
    await image.decode();
    const context = bitmap.getContext('2d');
    const rootStyle = getComputedStyle(document.documentElement);
    const background = rootStyle.backgroundImage === 'none' && rootStyle.backgroundColor === 'rgba(0, 0, 0, 0)'
      ? getComputedStyle(document.body).backgroundColor : rootStyle.backgroundColor;
    context.fillStyle = background;
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(image, 0, 0, bitmap.width, bitmap.height);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const colors = new Uint32Array(pixels.data.buffer);
    if (colors.some(color => color !== colors[0])) return pixels;
  }

  let captured = false, attempts = 0, capturing = false, visible = false, revision = 0;
  async function capture() {
    if (!visible || captured || capturing || attempts >= 3) return;
    capturing = true;
    attempts++;
    try {
      const pixels = await snapshot();
      if (pixels) {
        send({ pixels, visible }, [pixels.data.buffer]);
        captured = true;
      }
    } catch { /* Some artwork cannot be read back as pixels in this browser. */ }
    finally { capturing = false; }
    if (!captured && attempts < 3) setTimeout(() => afterPaint(capture), 350 * attempts);
  }
  if (!window.IntersectionObserver) { visible = true; afterPaint(capture); return; }
  new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    const change = ++revision;
    if (!visible) { if (captured) send({ visible: false }); return; }
    afterPaint(() => {
      if (change !== revision) return;
      if (captured) send({ visible: true });
      else capture();
    });
  }).observe(document.documentElement);
}

function fittedArtwork(html, wallRunId) {
  const document = load(html);
  document('head').append(`<script data-artwork-fit>addEventListener('DOMContentLoaded', ${fitViewport.toString()}, { once: true });</script>`);
  if (Number.isSafeInteger(wallRunId) && wallRunId > 0) {
    document('head').append(`<script data-artwork-wall>addEventListener('load', () => (${wallPoster.toString()})(${wallRunId}), { once: true });</script>`);
  }
  return document.html();
}

module.exports = { fittedArtwork };
