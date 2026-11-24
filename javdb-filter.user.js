// ==UserScript==
// @name         JavDB Filter Panel
// @namespace    local.avfilter
// @version      0.2.5
// @description  Add dynamic filters and cross-page collector on javdb.com listings
// @match        https://javdb581.com/*
// @match        https://javdb582.com/*
// @match        https://javdb.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  console.log('[AVFilter] userscript loaded');

  const SELECTORS = {
    card: '.movie-list .item, .movie-list .movie-list-item, .item',
    cardLink: 'a[href*="/v/"]',
  };
  const SCRIPT_VERSION = '0.2.5';

  const STORAGE = {
    panelHidden: 'avf_panel_hidden',
  };

  function parseScoreAndVotes(text) {
    if (!text) return { score: null, votes: null };

    const cleaned = text.replace(/\s+/g, ' ').trim();
    const scoreMatch = cleaned.match(/(\d(?:\.\d+)?)\s*分/);
    const votesMatch = cleaned.match(/由\s*(\d+)\s*人?評價|([0-9]+)\s*人?評價|\((\d+)\)/);

    const score = scoreMatch ? Number(scoreMatch[1]) : null;
    const votes = votesMatch ? Number(votesMatch[1] || votesMatch[2] || votesMatch[3]) : null;

    return {
      score: Number.isFinite(score) ? score : null,
      votes: Number.isFinite(votes) ? votes : null,
    };
  }

  function hasTag(text, words) {
    return words.some((w) => text.includes(w));
  }

  function collectMetaFromText(text) {
    const { score, votes } = parseScoreAndVotes(text);
    return {
      score,
      votes,
      hasSubtitle: hasTag(text, ['含字幕', '字幕', '中字', 'sub']),
    };
  }

  function collectMeta(card) {
    const text = card.textContent || '';
    return collectMetaFromText(text);
  }

  function getCards(rootDocument) {
    const raw = Array.from(rootDocument.querySelectorAll(SELECTORS.card));
    return raw.filter((el) => el.querySelector(SELECTORS.cardLink));
  }

  function getCardInfo(card, baseOrigin) {
    const linkEl = card.querySelector(SELECTORS.cardLink);
    if (!linkEl) return null;

    const href = linkEl.getAttribute('href') || '';
    if (!href.includes('/v/')) return null;

    const url = new URL(href, baseOrigin).href;
    const title =
      (card.querySelector('strong') && card.querySelector('strong').textContent) ||
      linkEl.getAttribute('title') ||
      linkEl.textContent ||
      url;

    const text = card.textContent || '';
    const meta = collectMetaFromText(text);
    const coverEl = card.querySelector('img');
    const coverRaw =
      (coverEl && (coverEl.getAttribute('src') || coverEl.getAttribute('data-src') || coverEl.getAttribute('data-original'))) ||
      '';
    let coverUrl = '';
    if (coverRaw) {
      try {
        coverUrl = new URL(coverRaw, baseOrigin).href.replace(/^http:\/\//i, 'https://');
      } catch (_) {
        coverUrl = '';
      }
    }

    return {
      url,
      title: title.replace(/\s+/g, ' ').trim(),
      score: meta.score,
      votes: meta.votes,
      hasSubtitle: meta.hasSubtitle,
      coverUrl,
    };
  }

  function isMatch(meta, filter) {
    const passScore = meta.score === null ? filter.minScore <= 0 : meta.score >= filter.minScore;
    const passVotes = meta.votes === null ? filter.minVotes <= 0 : meta.votes >= filter.minVotes;
    const passSubtitle = filter.withSubtitle ? meta.hasSubtitle : true;
    return passScore && passVotes && passSubtitle;
  }

  function mountPanel(panel) {
    if (!document.body) return false;
    document.body.appendChild(panel);
    return true;
  }

  function buildPageUrl(page) {
    const url = new URL(window.location.href);
    url.searchParams.set('page', String(page));
    return url.href;
  }

  async function fetchPageDocument(page) {
    const res = await fetch(buildPageUrl(page), { credentials: 'include' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const html = await res.text();
    return new DOMParser().parseFromString(html, 'text/html');
  }

  function normalizeImageUrl(raw, baseUrl) {
    if (!raw) return '';
    let value = raw.trim();
    if (!value) return '';
    if (value.startsWith('//')) value = `https:${value}`;
    try {
      const out = new URL(value, baseUrl).href;
      return out.replace(/^http:\/\//i, 'https://');
    } catch (_) {
      return '';
    }
  }

  function extractCandidateUrl(el, baseUrl) {
    if (!el) return '';
    const direct =
      el.getAttribute('content') ||
      el.getAttribute('src') ||
      el.getAttribute('data-src') ||
      el.getAttribute('data-original') ||
      el.getAttribute('data-lazy-src');
    if (direct) return normalizeImageUrl(direct, baseUrl);

    const srcset = el.getAttribute('srcset') || el.getAttribute('data-srcset');
    if (!srcset) return '';
    const first = srcset.split(',')[0].trim().split(/\s+/)[0];
    return normalizeImageUrl(first, baseUrl);
  }

  async function fetchPreviewImage(detailUrl) {
    const res = await fetch(detailUrl, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const candidates = [
      'meta[property="og:image"]',
      'meta[name="twitter:image"]',
      '.video-cover img',
      '.column-video-cover img',
      '.samples img',
      '.tile-images img',
      'img',
    ];

    for (const selector of candidates) {
      const el = doc.querySelector(selector);
      if (!el) continue;
      const url = extractCandidateUrl(el, detailUrl);
      if (!url) continue;
      if (/logo|avatar|favicon/i.test(url)) continue;
      return new URL(url, detailUrl).href;
    }

    throw new Error('找不到預覽圖');
  }

  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'avfilter-panel';
    panel.innerHTML = `
      <div class="avf-row">
        <label>最低評分 (0-5)
          <input type="number" id="avf-min-score" min="0" max="5" step="0.1" value="4" />
        </label>
        <label>最低評價人數
          <input type="number" id="avf-min-votes" min="0" step="1" value="0" />
        </label>
        <label>
          <input type="checkbox" id="avf-with-subtitle" /> 含有字幕
        </label>
        <button id="avf-reset" type="button">重置</button>
        <button id="avf-hide" type="button">隱藏面板</button>
        <span id="avf-version"></span>
      </div>
      <div class="avf-row">
        <label>目標數量
          <input type="number" id="avf-target-count" min="1" step="1" value="300" />
        </label>
        <label>最多掃描頁數
          <input type="number" id="avf-max-pages" min="1" step="1" value="30" />
        </label>
        <button id="avf-collect" type="button">跨頁蒐集</button>
      </div>
      <div class="avf-row">
        <span id="avf-status"></span>
        <span id="avf-collect-status"></span>
      </div>
      <div id="avf-results"></div>
    `;

    const openBtn = document.createElement('button');
    openBtn.id = 'avf-open-btn';
    openBtn.type = 'button';
    openBtn.textContent = '開啟篩選器';

    const style = document.createElement('style');
    style.textContent = `
      #avfilter-panel {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 2147483646;
        margin: 0;
        padding: 10px 12px;
        border: 1px solid #1e6bb8;
        background: #0c1420;
        color: #d5e6ff;
        font-size: 14px;
        max-height: none;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
      #avfilter-panel .avf-row {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        align-items: center;
        margin-bottom: 8px;
      }
      #avfilter-panel input[type='number'] {
        width: 88px;
        margin-left: 6px;
      }
      #avfilter-panel button {
        background: #1e6bb8;
        color: #fff;
        border: none;
        padding: 4px 10px;
        cursor: pointer;
      }
      #avf-version {
        margin-left: auto;
        color: #8eb7e7;
        font-size: 12px;
        opacity: 0.95;
      }
      #avf-status,
      #avf-collect-status {
        color: #9bc8ff;
      }
      #avf-results {
        flex: 1;
        min-height: 0;
        max-height: none;
        overflow: auto;
        border-top: 1px solid #1e6bb8;
        padding-top: 10px;
      }
      .avf-hidden {
        display: none !important;
      }
      .avf-result-empty {
        color: #9bc8ff;
        padding: 8px 0;
      }
      .avf-result-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
        gap: 12px;
      }
      .avf-card {
        border: 1px solid #1e3f68;
        background: #081327;
        padding: 6px;
      }
      .avf-thumb {
        display: block;
        width: 100%;
        aspect-ratio: auto;
        background: #0c1d35;
        overflow: hidden;
        margin-bottom: 6px;
      }
      .avf-cover {
        width: 100%;
        height: auto;
        object-fit: contain;
        display: block;
        opacity: 0;
        transition: opacity 120ms ease;
      }
      .avf-cover.is-ready {
        opacity: 1;
      }
      .avf-cover.is-failed {
        opacity: 0.25;
      }
      .avf-title {
        display: block;
        color: #7fb8ff;
        text-decoration: none;
        line-height: 1.3;
        word-break: break-word;
        margin-bottom: 4px;
      }
      .avf-meta {
        color: #8eb7e7;
        font-size: 13px;
        line-height: 1.35;
      }
      #avf-open-btn {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 2147483647;
        border: none;
        padding: 8px 12px;
        background: #1e6bb8;
        color: #fff;
        cursor: pointer;
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(openBtn);

    return { panel, openBtn };
  }

  function run() {
    if (document.getElementById('avfilter-panel')) return;

    const { panel, openBtn } = createPanel();
    openBtn.style.display = '';
    if (!mountPanel(panel)) return;

    const minScoreInput = panel.querySelector('#avf-min-score');
    const minVotesInput = panel.querySelector('#avf-min-votes');
    const withSubtitleInput = panel.querySelector('#avf-with-subtitle');
    const resetBtn = panel.querySelector('#avf-reset');
    const hideBtn = panel.querySelector('#avf-hide');
    const versionEl = panel.querySelector('#avf-version');
    const status = panel.querySelector('#avf-status');

    const targetCountInput = panel.querySelector('#avf-target-count');
    const maxPagesInput = panel.querySelector('#avf-max-pages');
    const collectBtn = panel.querySelector('#avf-collect');
    const collectStatus = panel.querySelector('#avf-collect-status');
    const resultsBox = panel.querySelector('#avf-results');

    const coverCache = new Map();
    const coverInflight = new Map();

    function getFilterState() {
      return {
        minScore: Number(minScoreInput.value || 0),
        minVotes: Number(minVotesInput.value || 0),
        withSubtitle: withSubtitleInput.checked,
      };
    }

    function applyFilter() {
      const cards = getCards(document);
      const filter = getFilterState();
      let visible = 0;

      cards.forEach((card) => {
        const meta = collectMeta(card);
        if (isMatch(meta, filter)) visible += 1;
      });

      status.textContent = `本頁符合 ${visible} / ${cards.length} 筆（不改動主頁顯示）`;
    }

    async function getCoverUrl(videoUrl) {
      if (coverCache.has(videoUrl)) return coverCache.get(videoUrl);
      if (coverInflight.has(videoUrl)) return coverInflight.get(videoUrl);

      const request = fetchPreviewImage(videoUrl)
        .then((url) => {
          coverCache.set(videoUrl, url);
          return url;
        })
        .catch(() => {
          coverCache.set(videoUrl, '');
          return '';
        })
        .finally(() => {
          coverInflight.delete(videoUrl);
        });

      coverInflight.set(videoUrl, request);
      return request;
    }

    async function hydrateRenderedCovers() {
      const covers = Array.from(resultsBox.querySelectorAll('.avf-cover[data-video-url]'));
      if (!covers.length) return;

      let cursor = 0;
      const concurrency = 4;

      async function worker() {
        while (cursor < covers.length) {
          const current = covers[cursor];
          cursor += 1;
          if (!(current instanceof HTMLImageElement)) continue;
          if (current.dataset.bound !== '1') {
            current.dataset.bound = '1';
            current.addEventListener('load', () => {
              current.classList.add('is-ready');
            });
            current.addEventListener('error', async () => {
              if (current.dataset.fallbackTried === '1') {
                current.classList.add('is-failed');
                return;
              }
              current.dataset.fallbackTried = '1';
              const videoUrl = current.dataset.videoUrl || '';
              if (!videoUrl) return;
              const fallback = await getCoverUrl(videoUrl);
              if (!fallback || fallback === current.src) {
                current.classList.add('is-failed');
                return;
              }
              current.src = fallback;
            });
          }
          if (current.dataset.loaded === '1') continue;
          current.dataset.loaded = '1';
          const videoUrl = current.dataset.videoUrl || '';
          if (!videoUrl) continue;
          const initialUrl = current.dataset.initialUrl || '';
          if (initialUrl) {
            current.src = initialUrl;
            continue;
          }

          const coverUrl = await getCoverUrl(videoUrl);
          if (!coverUrl) {
            current.classList.add('is-failed');
            continue;
          }
          current.src = coverUrl;
          current.classList.add('is-ready');
        }
      }

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    }

    function renderResults(items) {
      if (!items.length) {
        resultsBox.innerHTML = '<div class="avf-result-empty">沒有符合的結果</div>';
        return;
      }

      const cardsHtml = items
        .map((item, idx) => {
          const scoreText = item.score === null ? '無評分' : `${item.score}分`;
          const votesText = item.votes === null ? '無評價數' : `${item.votes}人評價`;
          const tagText = item.hasSubtitle ? '含字幕' : '無字幕';
          const order = idx + 1;
          return `
            <article class="avf-card">
              <a class="avf-thumb" href="${item.url}" target="_blank" rel="noopener noreferrer">
                <img class="avf-cover" data-video-url="${item.url}" data-initial-url="${item.coverUrl || ''}" alt="${order}. ${item.title}" />
              </a>
              <a class="avf-title" href="${item.url}" target="_blank" rel="noopener noreferrer">${order}. ${item.title}</a>
              <div class="avf-meta">${scoreText}</div>
              <div class="avf-meta">${votesText}</div>
              <div class="avf-meta">${tagText}</div>
            </article>
          `;
        })
        .join('');

      resultsBox.innerHTML = `<div class="avf-result-grid">${cardsHtml}</div>`;
      void hydrateRenderedCovers();
    }

    function setPanelVisible(visible) {
      panel.style.display = visible ? '' : 'none';
      openBtn.style.display = visible ? 'none' : '';
      localStorage.setItem(STORAGE.panelHidden, visible ? '0' : '1');
    }

    let rafId = null;
    function scheduleApplyFilter() {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        applyFilter();
      });
    }

    [minScoreInput, minVotesInput, withSubtitleInput].forEach((el) => {
      el.addEventListener('input', scheduleApplyFilter);
      el.addEventListener('change', scheduleApplyFilter);
    });

    resetBtn.addEventListener('click', () => {
      minScoreInput.value = '4';
      minVotesInput.value = '0';
      withSubtitleInput.checked = false;
      scheduleApplyFilter();
    });

    hideBtn.addEventListener('click', () => {
      setPanelVisible(false);
    });

    openBtn.addEventListener('click', () => {
      setPanelVisible(true);
    });

    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey && e.shiftKey && (e.key === 'F' || e.key === 'f'))) return;
      const nowHidden = panel.style.display === 'none';
      setPanelVisible(nowHidden);
    });

    collectBtn.addEventListener('click', async () => {
      const filter = getFilterState();
      const targetCount = Math.max(1, Number(targetCountInput.value || 300));
      const maxPages = Math.max(1, Number(maxPagesInput.value || 30));
      const startPage = Math.max(1, Number(new URL(window.location.href).searchParams.get('page') || 1));

      const results = [];
      const seen = new Set();

      function pushMatchesFromDoc(doc) {
        const cards = getCards(doc);
        cards.forEach((card) => {
          const info = getCardInfo(card, window.location.origin);
          if (!info) return;
          if (seen.has(info.url)) return;
          if (!isMatch(info, filter)) return;
          seen.add(info.url);
          results.push(info);
        });
      }

      collectBtn.disabled = true;
      collectStatus.textContent = '跨頁蒐集中...';

      try {
        pushMatchesFromDoc(document);
        renderResults(results.slice(0, targetCount));

        for (let step = 1; step < maxPages && results.length < targetCount; step += 1) {
          const page = startPage + step;
          collectStatus.textContent = `跨頁蒐集中... 第 ${page} 頁`;
          const doc = await fetchPageDocument(page);
          const cards = getCards(doc);
          if (!cards.length) break;

          pushMatchesFromDoc(doc);
          renderResults(results.slice(0, targetCount));
        }

        const clipped = results.slice(0, targetCount);
        renderResults(clipped);
        collectStatus.textContent = `完成：找到 ${clipped.length} 筆（目標 ${targetCount}）`;
      } catch (err) {
        collectStatus.textContent = `跨頁失敗：${err instanceof Error ? err.message : String(err)}`;
      } finally {
        collectBtn.disabled = false;
      }
    });

    const observer = new MutationObserver((mutations) => {
      const shouldRecalc = mutations.some((m) => {
        if (m.type !== 'childList') return false;
        const added = Array.from(m.addedNodes || []);
        const removed = Array.from(m.removedNodes || []);
        return added.concat(removed).some((n) => {
          if (!(n instanceof Element)) return false;
          return !!(n.querySelector && n.querySelector(SELECTORS.cardLink));
        });
      });
      if (shouldRecalc) scheduleApplyFilter();
    });

    const listRoot = document.querySelector('.movie-list') || document.body;
    observer.observe(listRoot, {
      childList: true,
      subtree: true,
    });

    const isHidden = localStorage.getItem(STORAGE.panelHidden) === '1';
    versionEl.textContent = `版本 v${SCRIPT_VERSION}`;
    setPanelVisible(!isHidden);
    scheduleApplyFilter();
  }

  function boot() {
    if (document.getElementById('avfilter-panel')) return;
    run();
    if (document.getElementById('avfilter-panel')) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      run();
      if (document.getElementById('avfilter-panel') || tries > 20) {
        clearInterval(timer);
      }
    }, 300);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
