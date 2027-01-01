/* ==========================================================================
   Samarth Pai — Anime Wrap
   Dual-Engine Artwork Fetcher: Batched AniList GraphQL + Jikan v4 Fallback
   ========================================================================== */

(function () {
  'use strict';

  const DATA = window.ANIME_WRAP_DATA;
  if (!DATA) return;

  const CACHE_KEY = 'samarth_anime_wrap_cache_v6';
  const MODE_KEY = 'samarth_anime_wrap_mode';
  const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

  const state = {
    year: '2026',
    musicTab: 'all',
    awardTab: 'all',
    charTab: 'all'
  };

  function freshCache() {
    return { anime: {}, chars: {}, producers: {}, ts: Date.now() };
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return freshCache();
      const parsed = JSON.parse(raw);
      if (!parsed.ts || Date.now() - parsed.ts > CACHE_TTL_MS) return freshCache();
      return {
        anime: parsed.anime || {},
        chars: parsed.chars || {},
        producers: parsed.producers || {},
        ts: parsed.ts
      };
    } catch {
      return freshCache();
    }
  }

  let cache = loadCache();
  let saveTimer = null;
  function saveCacheSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      } catch {}
    }, 350);
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function monogram(str) {
    const clean = String(str || '').replace(/[\[\]"'!?]/g, '').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'AN';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function norm(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function isPlaceholderImg(url) {
    if (!url) return true;
    const s = String(url).toLowerCase();
    return s.includes('default.jpg') || s.includes('questionmark') || s.includes('qm_50');
  }

  function charKey(item) {
    return norm(item.search || item.name);
  }

  function paintImage(imgEl, url, fallbackUrl) {
    if (!imgEl || !url) return;
    if (imgEl.dataset.paintedUrl === url && imgEl.classList.contains('is-loaded')) return;

    const markReady = () => {
      imgEl.classList.add('is-loaded');
      const fb = imgEl.parentElement && imgEl.parentElement.querySelector('.art-fallback');
      if (fb) fb.classList.add('is-hidden');
    };

    imgEl.referrerPolicy = 'no-referrer';
    imgEl.dataset.paintedUrl = url;
    imgEl.onload = markReady;
    imgEl.onerror = () => {
      if (fallbackUrl && imgEl.src !== fallbackUrl) {
        imgEl.onerror = null;
        imgEl.dataset.paintedUrl = fallbackUrl;
        imgEl.src = fallbackUrl;
      }
    };
    imgEl.src = url;
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      markReady();
    }
  }

  function paintAllAnime(malId, imgUrl) {
    if (!imgUrl) return;
    document.querySelectorAll(`img[data-anime-id="${malId}"]`).forEach(img => {
      paintImage(img, imgUrl);
    });
    document.querySelectorAll(`img[data-fallback-id="${malId}"]`).forEach(img => {
      if (!img.classList.contains('is-loaded') && !img.dataset.paintedUrl) {
        paintImage(img, imgUrl);
      }
    });
  }

  function paintCharacterCard(cKey, charData) {
    if (!charData) return;
    document.querySelectorAll(`a[data-char-key="${cKey}"]`).forEach(card => {
      if (charData.malUrl) {
        card.href = charData.malUrl;
      }
      const img = card.querySelector('img.art-img');
      if (!img) return;
      const locked = card.dataset.lockedImg;
      const targetUrl = locked || charData.img;
      if (targetUrl) {
        paintImage(img, targetUrl, charData.malImg || null);
      }
    });
  }

  function paintProducer(producerId, imgUrl) {
    if (!imgUrl) return;
    document.querySelectorAll(`img[data-producer-id="${producerId}"]`).forEach(img => {
      paintImage(img, imgUrl);
    });
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  async function anilistPost(query, variables) {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);
    return res.json();
  }

  function collectYearAnimeIds(y) {
    const ids = new Set();
    const add = (m, fb) => {
      if (m) ids.add(Number(m));
      if (fb) ids.add(Number(fb));
    };
    y.bestSeries.forEach(i => add(i.malId, i.fallbackMalId));
    y.longest.forEach(i => add(i.malId, i.fallbackMalId));
    y.openings.forEach(i => add(i.malId, i.fallbackMalId));
    y.endings.forEach(i => add(i.malId, i.fallbackMalId));
    y.animeCategories.forEach(c => c.items.forEach(i => add(i.malId, i.fallbackMalId)));
    y.studios.forEach(s => (s.sampleMalIds || []).forEach(id => add(id)));
    return Array.from(ids);
  }

  function collectYearCharacters(y) {
    const map = new Map();
    (y.characterCategories || []).forEach(cat => {
      cat.items.forEach(item => {
        const k = charKey(item);
        if (!map.has(k)) map.set(k, item);
      });
    });
    return Array.from(map.values());
  }

  async function hydrateAnimePosters(y) {
    const allIds = collectYearAnimeIds(y);

    const uncached = [];
    allIds.forEach(id => {
      const hit = cache.anime[id];
      if (hit && hit.img) {
        paintAllAnime(id, hit.img);
      } else {
        uncached.push(id);
      }
    });

    if (uncached.length === 0) return;

    const stillMissing = new Set(uncached);
    for (let i = 0; i < uncached.length; i += 45) {
      const chunk = uncached.slice(i, i + 45);
      const gql = `
        query ($ids: [Int]) {
          Page(page: 1, perPage: 50) {
            media(idMal_in: $ids, type: ANIME) {
              idMal
              coverImage { extraLarge large }
            }
          }
        }
      `;
      try {
        const json = await anilistPost(gql, { ids: chunk });
        const list = (json && json.data && json.data.Page && json.data.Page.media) || [];
        list.forEach(m => {
          const img = m.coverImage && (m.coverImage.extraLarge || m.coverImage.large);
          if (m.idMal && img) {
            cache.anime[m.idMal] = { img };
            stillMissing.delete(m.idMal);
            paintAllAnime(m.idMal, img);
          }
        });
        saveCacheSoon();
      } catch {}
    }

    if (stillMissing.size > 0) {
      queueJikanJobs(
        Array.from(stillMissing).map(id => ({
          key: `anime:${id}`,
          url: `https://api.jikan.moe/v4/anime/${id}`,
          onData: (json) => {
            const d = json && json.data;
            const img = d && d.images && (
              (d.images.webp && (d.images.webp.large_image_url || d.images.webp.image_url)) ||
              (d.images.jpg && (d.images.jpg.large_image_url || d.images.jpg.image_url))
            );
            if (img) {
              cache.anime[id] = { img };
              saveCacheSoon();
              paintAllAnime(id, img);
            }
          }
        }))
      );
    }
  }

  function scoreAniListCharacter(cand, item) {
    let score = 0;
    const nodes = (cand.media && cand.media.nodes) || [];
    const targetIds = new Set(item.franchiseMalIds || []);
    if (nodes.some(n => targetIds.has(n.idMal))) score += 120;

    const kw = norm(item.animeKeyword || item.anime);
    if (kw && nodes.some(n => {
      const t = norm(`${(n.title && n.title.romaji) || ''} ${(n.title && n.title.english) || ''}`);
      return t.includes(kw);
    })) {
      score += 70;
    }

    const candName = norm(cand.name && cand.name.full);
    const searchNorm = norm(item.search || item.name);
    if (candName === searchNorm) score += 50;
    else if (candName.includes(searchNorm) || searchNorm.includes(candName)) score += 25;

    const hasImg = cand.image && (cand.image.large || cand.image.medium);
    if (hasImg && !String(hasImg).includes('default.jpg')) score += 15;

    return score;
  }

  async function runAniListCharBatch(items, useAlt) {
    const missing = [];
    for (let i = 0; i < items.length; i += 12) {
      const chunk = items.slice(i, i + 12);
      const parts = chunk.map((item, idx) => {
        const q = (useAlt ? item.altSearch : item.search) || item.name;
        const safeQ = JSON.stringify(q);
        return `c${idx}: Page(page: 1, perPage: 6) {
          characters(search: ${safeQ}) {
            id
            name { full }
            image { large medium }
            media(perPage: 10) {
              nodes { idMal title { romaji english } }
            }
          }
        }`;
      });
      const gql = `query { ${parts.join('\n')} }`;
      try {
        const json = await anilistPost(gql, {});
        const data = (json && json.data) || {};
        chunk.forEach((item, idx) => {
          const k = charKey(item);
          const list = (data[`c${idx}`] && data[`c${idx}`].characters) || [];
          if (!list.length) {
            missing.push(item);
            return;
          }
          const ranked = [...list].sort((a, b) => scoreAniListCharacter(b, item) - scoreAniListCharacter(a, item));
          const best = ranked[0];
          const img = best && best.image && (best.image.large || best.image.medium);
          if (img && !String(img).includes('default.jpg')) {
            const prev = cache.chars[k] || {};
            if (!item.malCharId || !prev.malImg) {
              cache.chars[k] = Object.assign({}, prev, { img });
              paintCharacterCard(k, cache.chars[k]);
            }
          } else {
            missing.push(item);
          }
        });
        saveCacheSoon();
      } catch {
        chunk.forEach(item => missing.push(item));
      }
      if (i + 12 < items.length) await sleep(220);
    }
    return missing;
  }

  async function hydrateCharacters(y) {
    const chars = collectYearCharacters(y);
    if (!chars.length) return;

    const needImg = [];
    const needMalUrl = [];

    chars.forEach(item => {
      const k = charKey(item);
      const hit = cache.chars[k];
      if (hit) paintCharacterCard(k, hit);
      if (item.malCharId && (!hit || !hit.malImg || isPlaceholderImg(hit.malImg))) {
        queueJikanJobs([{
          key: `charId:${item.malCharId}`,
          url: `https://api.jikan.moe/v4/characters/${item.malCharId}`,
          onData: (json) => {
            const d = json && json.data;
            if (!d) return;
            const candJpg = d.images && d.images.jpg && d.images.jpg.image_url;
            const candWebp = d.images && d.images.webp && d.images.webp.image_url;
            const malImg = (!isPlaceholderImg(candJpg) && candJpg) || (!isPlaceholderImg(candWebp) && candWebp) || '';
            const malUrl = item.malUrl || d.url || `https://myanimelist.net/character/${item.malCharId}`;
            if (malImg) {
              const finalImg = item.img || malImg;
              cache.chars[k] = { img: finalImg, malImg, malUrl };
              saveCacheSoon();
              paintCharacterCard(k, cache.chars[k]);
            } else {
              queueJikanJobs([{
                key: `charPics:${item.malCharId}`,
                url: `https://api.jikan.moe/v4/characters/${item.malCharId}/pictures`,
                onData: (picJson) => {
                  const pics = (picJson && Array.isArray(picJson.data)) ? picJson.data : [];
                  const firstPic = pics.map(p => p && p.jpg && p.jpg.image_url).find(u => !isPlaceholderImg(u));
                  if (firstPic) {
                    cache.chars[k] = { img: firstPic, malImg: firstPic, malUrl };
                    saveCacheSoon();
                    paintCharacterCard(k, cache.chars[k]);
                  }
                }
              }]);
            }
          }
        }]);
      }
      if (!hit || !hit.img) needImg.push(item);
      if (!hit || !hit.malUrl) needMalUrl.push(item);
    });

    if (needImg.length) {
      const stillNoImg = await runAniListCharBatch(needImg, false);
      const withAlt = stillNoImg.filter(it => it.altSearch);
      if (withAlt.length) {
        await runAniListCharBatch(withAlt, true);
      }
    }

    if (needMalUrl.length) {
      queueJikanJobs(
        needMalUrl.map(item => {
          const k = charKey(item);
          const q = item.search || item.name;
          return {
            key: `char:${k}`,
            url: `https://api.jikan.moe/v4/characters?q=${encodeURIComponent(q)}&limit=5&order_by=favorites&sort=desc`,
            onData: (json) => {
              const list = (json && Array.isArray(json.data)) ? json.data : [];
              if (!list.length) return;
              const targetTokens = norm(q).split(' ').filter(Boolean);
              const picked = list.find(c => {
                const n = norm(c.name);
                return targetTokens.every(t => n.includes(t));
              }) || list[0];
              if (!picked) return;
              const malImg = picked.images && (
                (picked.images.webp && picked.images.webp.image_url) ||
                (picked.images.jpg && picked.images.jpg.image_url)
              );
              const malUrl = picked.url || (picked.mal_id ? `https://myanimelist.net/character/${picked.mal_id}` : '');
              const prev = cache.chars[k] || {};
              cache.chars[k] = {
                img: prev.img || malImg || '',
                malImg: malImg || prev.malImg || '',
                malUrl: malUrl || prev.malUrl || ''
              };
              saveCacheSoon();
              paintCharacterCard(k, cache.chars[k]);
            }
          };
        })
      );
    }
  }

  function hydrateStudios(y) {
    const missing = [];
    (y.studios || []).forEach(st => {
      const hit = cache.producers[st.producerId];
      if (hit && hit.img) {
        paintProducer(st.producerId, hit.img);
      } else {
        missing.push(st);
      }
    });
    if (!missing.length) return;

    queueJikanJobs(
      missing.map(st => ({
        key: `producer:${st.producerId}`,
        url: `https://api.jikan.moe/v4/producers/${st.producerId}`,
        onData: (json) => {
          const d = json && json.data;
          const img = d && d.images && d.images.jpg && d.images.jpg.image_url;
          if (img) {
            cache.producers[st.producerId] = { img };
            saveCacheSoon();
            paintProducer(st.producerId, img);
          }
        }
      }))
    );
  }

  const jikanQueue = [];
  const jikanSeen = new Set();
  let jikanRunning = false;

  function queueJikanJobs(jobs) {
    jobs.forEach(job => {
      if (jikanSeen.has(job.key)) return;
      jikanSeen.add(job.key);
      jikanQueue.push({ ...job, retries: 0 });
    });
    runJikanQueue();
  }

  async function runJikanQueue() {
    if (jikanRunning) return;
    jikanRunning = true;

    while (jikanQueue.length > 0) {
      const job = jikanQueue.shift();
      try {
        const res = await fetch(job.url);
        if (res.status === 429 && job.retries < 3) {
          job.retries += 1;
          jikanQueue.push(job);
          await sleep(1400 * job.retries);
          continue;
        }
        if (res.ok) {
          const json = await res.json();
          job.onData(json);
        }
      } catch {
        if (job.retries < 1) {
          job.retries += 1;
          jikanQueue.push(job);
          await sleep(1000);
          continue;
        }
      }
      jikanSeen.delete(job.key);
      if (jikanQueue.length > 0) await sleep(430);
    }

    jikanRunning = false;
  }

  function posterImgHtml(malId, fallbackMalId, title) {
    return `
      <div class="art-fallback">
        <span class="art-mono">${esc(monogram(title))}</span>
        <span class="art-label">${esc(title)}</span>
      </div>
      <img class="art-img" data-anime-id="${malId}" data-fallback-id="${fallbackMalId || malId}" alt="${esc(title)}" />
    `;
  }

  function posterItemHtml(item) {
    return `
      <a class="poster-item" href="https://myanimelist.net/anime/${item.malId}" target="_blank" rel="noopener noreferrer" title="Open ${esc(item.title)} on MyAnimeList">
        <div class="poster-box">
          ${posterImgHtml(item.malId, item.fallbackMalId, item.title)}
        </div>
        <div class="poster-caption">
          <div class="caption-top">
            <span class="rank-num">${pad2(item.rank)}</span>
            <span class="mal-arrow" style="margin:0">MAL ↗</span>
          </div>
          <div class="poster-name">${esc(item.title)}</div>
          ${item.sub ? `<div class="poster-sub">${esc(item.sub)}</div>` : ''}
        </div>
      </a>
    `;
  }

  function repaintCachedPostersIn(rootEl) {
    rootEl.querySelectorAll('img[data-anime-id]').forEach(img => {
      const id = img.dataset.animeId;
      const fb = img.dataset.fallbackId;
      const hit = (cache.anime[id] && cache.anime[id].img) || (cache.anime[fb] && cache.anime[fb].img);
      if (hit) paintImage(img, hit);
    });
  }

  function renderYear(yearKey) {
    const y = DATA.years[yearKey];
    state.year = yearKey;
    state.musicTab = 'all';
    state.awardTab = 'all';
    state.charTab = 'all';

    document.documentElement.setAttribute('data-issue', yearKey);

    document.getElementById('issueLabel').textContent = y.issueLabel;
    document.getElementById('jpYear').textContent = y.jpYear;
    document.getElementById('coverYear').textContent = y.year;
    document.getElementById('coverBlurb').textContent = y.blurb;
    document.getElementById('titlesWatchedBadge').textContent = y.titlesNote;

    const hasChars = (y.characterCategories || []).length > 0;
    const sections = [
      { id: 'sec-series', key: 'series', label: 'Best Series' },
      { id: 'sec-longest', key: 'longest', label: 'Longest Animes' },
      { id: 'sec-music', key: 'music', label: y.endings.length ? 'Openings & Endings' : 'Openings' },
      { id: 'sec-awards', key: 'awards', label: 'Category Picks' },
      ...(hasChars ? [{ id: 'sec-characters', key: 'characters', label: 'Characters' }] : []),
      { id: 'sec-studios', key: 'studios', label: 'Best Studios' }
    ];

    sections.forEach((sec, idx) => {
      const el = document.querySelector(`[data-sec-num="${sec.key}"]`);
      if (el) el.textContent = pad2(idx + 1);
    });

    document.getElementById('tocLinks').innerHTML = sections.map((sec, idx) => `
      <a class="toc-item" href="#${sec.id}"><span>${pad2(idx + 1)}</span>${esc(sec.label)}</a>
    `).join('');

    const top3 = y.bestSeries.slice(0, 3);
    document.getElementById('coverCollage').innerHTML = top3.map((item, idx) => `
      <a class="collage-card c${idx + 1}" href="https://myanimelist.net/anime/${item.malId}" target="_blank" rel="noopener noreferrer" title="Open ${esc(item.title)} on MyAnimeList">
        <div class="collage-art">
          ${posterImgHtml(item.malId, item.fallbackMalId, item.title)}
        </div>
        <div class="collage-caption">
          <span class="collage-rank">${pad2(item.rank)}</span>
          <span class="collage-name">${esc(item.title)}</span>
        </div>
      </a>
    `).join('');

    const first = y.bestSeries[0];
    const duo = y.bestSeries.slice(1, 3);
    const rest = y.bestSeries.slice(3);

    document.getElementById('seriesFeatured').innerHTML = `
      <a class="feature-card" href="https://myanimelist.net/anime/${first.malId}" target="_blank" rel="noopener noreferrer">
        <div class="feature-art">${posterImgHtml(first.malId, first.fallbackMalId, first.title)}</div>
        <div class="feature-body">
          <div>
            <div class="feature-num">01</div>
            <div class="feature-kicker">ANIME OF THE YEAR</div>
            <h3 class="feature-title">${esc(first.title)}</h3>
            <p class="feature-sub">${esc(first.sub || '')}</p>
          </div>
          <span class="mal-arrow">Open on MyAnimeList ↗</span>
        </div>
      </a>
      ${duo.map(item => `
        <a class="duo-card" href="https://myanimelist.net/anime/${item.malId}" target="_blank" rel="noopener noreferrer">
          <div class="duo-art">${posterImgHtml(item.malId, item.fallbackMalId, item.title)}</div>
          <div class="feature-body">
            <div>
              <div class="duo-num">${pad2(item.rank)}</div>
              <h3 class="duo-title">${esc(item.title)}</h3>
              <p class="feature-sub">${esc(item.sub || '')}</p>
            </div>
            <span class="mal-arrow">MAL ↗</span>
          </div>
        </a>
      `).join('')}
    `;

    document.getElementById('seriesShelf').innerHTML = rest.map(posterItemHtml).join('');

    const maxEp = Math.max(...y.longest.map(x => x.episodes), 1);
    document.getElementById('longestList').innerHTML = y.longest.map(item => {
      const pct = Math.max(6, Math.round((item.episodes / maxEp) * 100));
      return `
        <a class="longest-row" href="https://myanimelist.net/anime/${item.malId}" target="_blank" rel="noopener noreferrer" title="Open ${esc(item.title)} on MyAnimeList">
          <span class="longest-rank">${pad2(item.rank)}</span>
          <div class="longest-thumb">${posterImgHtml(item.malId, item.fallbackMalId, item.title)}</div>
          <div class="longest-info">
            <div class="longest-title">${esc(item.title)}</div>
            <div class="longest-bar-track"><div class="longest-bar-fill" style="width:${pct}%"></div></div>
          </div>
          <span class="longest-eps">${item.episodes} ep</span>
        </a>
      `;
    }).join('');

    const edBtn = document.querySelector('#musicFilter [data-music="ed"]');
    if (edBtn) edBtn.hidden = y.endings.length === 0;
    document.querySelectorAll('#musicFilter .text-tab').forEach(b => b.classList.toggle('is-active', b.dataset.music === 'all'));
    renderMusic(y);

    document.getElementById('awardFilter').innerHTML = [
      `<button class="text-tab is-active" data-award="all">All</button>`,
      ...y.animeCategories.map(c => `<button class="text-tab" data-award="${c.id}">${esc(c.title)}</button>`)
    ].join('');
    renderAwards(y);

    const charSection = document.getElementById('sec-characters');
    if (!hasChars) {
      charSection.hidden = true;
    } else {
      charSection.hidden = false;
      document.getElementById('charFilter').innerHTML = [
        `<button class="text-tab is-active" data-char="all">All</button>`,
        ...y.characterCategories.map(c => `<button class="text-tab" data-char="${c.id}">${esc(c.label)}</button>`)
      ].join('');
      renderCharacters(y);
    }

    document.getElementById('studioList').innerHTML = y.studios.map(st => `
      <a class="studio-plaque" href="https://myanimelist.net/anime/producer/${st.producerId}" target="_blank" rel="noopener noreferrer" title="Open ${esc(st.name)} on MyAnimeList">
        <div>
          <div class="studio-head">
            <div class="studio-logo-box">
              <div class="art-fallback"><span class="art-mono" style="font-size:1rem;margin:0">${esc(monogram(st.name))}</span></div>
              <img class="art-img" data-producer-id="${st.producerId}" alt="${esc(st.name)}" />
            </div>
            <div>
              <span class="rank-num">${pad2(st.rank)}</span>
              <h3 class="studio-name">${esc(st.name)}</h3>
            </div>
          </div>
        </div>
        <div class="studio-thumbs">
          ${(st.sampleMalIds || []).map(mid => `
            <div class="studio-mini-poster">${posterImgHtml(mid, mid, st.name)}</div>
          `).join('')}
        </div>
        <div class="studio-works">${esc(st.works.join(' · '))}</div>
      </a>
    `).join('');

    hydrateAnimePosters(y);
    hydrateCharacters(y);
    hydrateStudios(y);
  }

  function renderMusic(y) {
    let songs = [];
    if (state.musicTab === 'all') songs = [...y.openings, ...y.endings];
    else if (state.musicTab === 'op') songs = y.openings;
    else songs = y.endings;

    const container = document.getElementById('musicList');
    container.innerHTML = songs.map(song => {
      const ytUrl = `https://www.youtube.com/watch?v=${song.youtubeId}`;
      const thumbUrl = `https://i.ytimg.com/vi/${song.youtubeId}/hqdefault.jpg`;
      const malUrl = `https://myanimelist.net/anime/${song.malId}`;
      return `
        <article class="track-card">
          <a class="track-video" href="${ytUrl}" target="_blank" rel="noopener noreferrer" title="Watch TV-size ${song.type} on YouTube">
            <img class="track-thumb" src="${thumbUrl}" alt="${esc(song.song)}" referrerpolicy="no-referrer" />
            <div class="track-play">
              <span class="play-disc" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              </span>
            </div>
            <span class="track-badge">${song.type} ${pad2(song.rank)} · TV SIZE</span>
          </a>
          <div class="track-body">
            <a class="track-poster" href="${malUrl}" target="_blank" rel="noopener noreferrer" title="Open ${esc(song.anime)} on MyAnimeList">
              ${posterImgHtml(song.malId, song.fallbackMalId, song.anime)}
            </a>
            <div class="track-meta">
              <div class="track-song" title="${esc(song.song)}">${esc(song.song)}</div>
              <div class="track-artist">${esc(song.artist)}</div>
              <div class="track-anime">${esc(song.anime)}</div>
            </div>
          </div>
          <div class="track-foot">
            <a class="track-yt-link" href="${ytUrl}" target="_blank" rel="noopener noreferrer">Play TV Version ↗</a>
            <a class="track-mal-link" href="${malUrl}" target="_blank" rel="noopener noreferrer">MAL ↗</a>
          </div>
        </article>
      `;
    }).join('');

    repaintCachedPostersIn(container);
  }

  function renderAwards(y) {
    const groups = state.awardTab === 'all'
      ? y.animeCategories
      : y.animeCategories.filter(c => c.id === state.awardTab);

    const container = document.getElementById('awardsStack');
    container.innerHTML = groups.map((cat, idx) => `
      <div class="award-group">
        <div class="award-group-head">
          <h3 class="award-group-title">${esc(cat.title)}</h3>
          <span class="award-group-idx">${pad2(idx + 1)} / ${pad2(groups.length)}</span>
        </div>
        <div class="poster-shelf">
          ${cat.items.map(posterItemHtml).join('')}
        </div>
      </div>
    `).join('');

    repaintCachedPostersIn(container);
  }

  function renderCharacters(y) {
    const groups = state.charTab === 'all'
      ? y.characterCategories
      : y.characterCategories.filter(c => c.id === state.charTab);

    const container = document.getElementById('charactersStack');
    container.innerHTML = groups.map(cat => `
      <div class="char-group">
        <div class="award-group-head">
          <h3 class="award-group-title">${esc(cat.label)}</h3>
          <span class="award-group-idx">TOP 5 · MAL CHARACTERS</span>
        </div>
        <div class="char-grid">
          ${cat.items.map(item => {
            const k = charKey(item);
            const cached = cache.chars[k];
            const href = item.malUrl
              ? item.malUrl
              : item.malCharId
              ? `https://myanimelist.net/character/${item.malCharId}`
              : (cached && cached.malUrl)
              ? cached.malUrl
              : `https://myanimelist.net/character.php?q=${encodeURIComponent(item.search || item.name)}`;
            return `
              <a class="char-plate" href="${href}" target="_blank" rel="noopener noreferrer" data-char-key="${esc(k)}"${item.img ? ` data-locked-img="${esc(item.img)}"` : ''} title="Open ${esc(item.name)} on MyAnimeList">
                <div class="char-art">
                  <div class="art-fallback">
                    <span class="art-mono">${esc(monogram(item.name))}</span>
                    <span class="art-label">${esc(item.name)}</span>
                  </div>
                  <img class="art-img" alt="${esc(item.name)}" />
                </div>
                <div class="char-caption">
                  <div class="caption-top">
                    <span class="rank-num">${pad2(item.rank)}</span>
                    <span class="mal-arrow" style="margin:0">MAL ↗</span>
                  </div>
                  <div class="char-name">${esc(item.name)}</div>
                  <div class="char-series">${esc(item.anime)}</div>
                </div>
              </a>
            `;
          }).join('')}
        </div>
      </div>
    `).join('');

    groups.forEach(cat => cat.items.forEach(item => {
      const k = charKey(item);
      if (item.img) {
        const cachedUrl = cache.chars[k] && cache.chars[k].malUrl;
        paintCharacterCard(k, { img: item.img, malImg: item.img, malUrl: item.malUrl || cachedUrl || (item.malCharId ? `https://myanimelist.net/character/${item.malCharId}` : '') });
      } else if (cache.chars[k]) {
        paintCharacterCard(k, cache.chars[k]);
      }
    }));
  }

  const mediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolveEffectiveMode(pref) {
    if (pref === 'paper' || pref === 'sumi') return pref;
    return mediaQuery && mediaQuery.matches ? 'sumi' : 'paper';
  }

  function applyMode(pref, persist = true) {
    const effective = resolveEffectiveMode(pref);
    document.documentElement.setAttribute('data-mode', effective);
    document.getElementById('modeLabel').textContent = effective === 'sumi' ? 'Paper' : 'Sumi';
    if (persist) {
      try { localStorage.setItem(MODE_KEY, pref); } catch {}
    }
  }

  let modePref = 'system';
  try {
    const savedMode = localStorage.getItem(MODE_KEY);
    if (savedMode === 'sumi' || savedMode === 'paper') modePref = savedMode;
  } catch {}
  applyMode(modePref, false);

  if (mediaQuery) {
    const onSystemChange = () => {
      if (modePref === 'system') applyMode('system', false);
    };
    if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', onSystemChange);
    else if (mediaQuery.addListener) mediaQuery.addListener(onSystemChange);
  }

  document.getElementById('modeToggle').addEventListener('click', () => {
    const currentEffective = document.documentElement.getAttribute('data-mode') || resolveEffectiveMode('system');
    modePref = currentEffective === 'sumi' ? 'paper' : 'sumi';
    applyMode(modePref, true);
  });

  document.querySelectorAll('.issue-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const yr = btn.dataset.year;
      document.querySelectorAll('.issue-btn').forEach(b => {
        const active = b.dataset.year === yr;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderYear(yr);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.getElementById('musicFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.text-tab');
    if (!btn) return;
    state.musicTab = btn.dataset.music;
    document.querySelectorAll('#musicFilter .text-tab').forEach(b => b.classList.toggle('is-active', b === btn));
    renderMusic(DATA.years[state.year]);
  });

  document.getElementById('awardFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.text-tab');
    if (!btn) return;
    state.awardTab = btn.dataset.award;
    document.querySelectorAll('#awardFilter .text-tab').forEach(b => b.classList.toggle('is-active', b === btn));
    renderAwards(DATA.years[state.year]);
  });

  document.getElementById('charFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.text-tab');
    if (!btn) return;
    state.charTab = btn.dataset.char;
    document.querySelectorAll('#charFilter .text-tab').forEach(b => b.classList.toggle('is-active', b === btn));
    renderCharacters(DATA.years[state.year]);
  });

  document.getElementById('refreshArtBtn').addEventListener('click', () => {
    try { localStorage.removeItem(CACHE_KEY); } catch {}
    cache = freshCache();
    renderYear(state.year);
  });




  renderYear('2026');
})();
