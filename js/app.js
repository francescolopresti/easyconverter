/* EasyConverter — tutte le conversioni avvengono nel browser. */
(() => {
  'use strict';

  // ---------- utilità ----------
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k);
    return n;
  };
  const sleep = (ms = 0) => new Promise(r => setTimeout(r, ms));
  const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  const baseName = n => n.replace(/\.[^.]+$/, '') || 'file';
  const extOf = n => (n.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
  const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const loaded = {};
  const loadScript = src => loaded[src] || (loaded[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('Impossibile caricare ' + src)); };
    document.head.append(s);
  }));
  // Librerie da CDN con versioni bloccate (salvate in cache dal service worker per l'uso offline)
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const LIBS = {
    pdfjs: CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js',
    pdfworker: CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js',
    jspdf: CDN + 'jspdf@2.5.1/dist/jspdf.umd.min.js',
    mammoth: CDN + 'mammoth@1.13.1/mammoth.browser.min.js',
    html2canvas: CDN + 'html2canvas@1.4.1/dist/html2canvas.min.js',
    jszip: CDN + 'jszip@3.10.2/dist/jszip.min.js',
    docx: CDN + 'docx@9.18.0/dist/index.iife.min.js',
    tracer: CDN + 'imagetracerjs@1.2.6/imagetracer_v1.2.6.min.js',
  };
  const need = async (...names) => { for (const n of names) await loadScript(LIBS[n]); };

  const canvasToBlob = (c, type = 'image/png', q = 0.92) =>
    new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Conversione canvas fallita')), type, q));

  const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  function flatten(canvas, color = '#ffffff') {
    const c = newCanvas(canvas.width, canvas.height);
    const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(canvas, 0, 0);
    return c;
  }

  async function loadImage(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode().catch(() => new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Immagine non leggibile')); }));
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  // Disegna un'immagine (o svg) su canvas, con lato massimo opzionale.
  async function imageToCanvas(file, { maxDim = 0, svgScale = 1 } = {}) {
    let blob = file;
    let isSvg = extOf(file.name) === 'svg' || file.type === 'image/svg+xml';
    let w, h, img;
    if (isSvg) {
      let txt = await file.text();
      const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
      const svg = doc.documentElement;
      let sw = parseFloat(svg.getAttribute('width')), sh = parseFloat(svg.getAttribute('height'));
      const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      if (!(sw > 0 && sh > 0)) {
        if (vb.length === 4 && vb[2] > 0) { sw = vb[2]; sh = vb[3]; } else { sw = 1024; sh = 1024; }
      }
      if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${sw} ${sh}`);
      svg.setAttribute('width', sw * svgScale); svg.setAttribute('height', sh * svgScale);
      blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
      img = await loadImage(blob);
      w = sw * svgScale; h = sh * svgScale;
    } else {
      img = await loadImage(blob);
      w = img.naturalWidth; h = img.naturalHeight;
    }
    if (maxDim && Math.max(w, h) > maxDim) { const k = maxDim / Math.max(w, h); w *= k; h *= k; }
    const c = newCanvas(w, h);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  // ---------- rimozione sfondo ----------
  // Rapida: flood fill dai bordi sul colore di sfondo dominante.
  function removeBgFast(canvas, tolerance = 40) {
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const id = ctx.getImageData(0, 0, w, h), d = id.data;
    // colore dominante dei bordi (istogramma a 4 bit per canale)
    const hist = new Map();
    const sample = i => { const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4); hist.set(k, (hist.get(k) || 0) + 1); };
    for (let x = 0; x < w; x++) { sample(x * 4); sample(((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { sample(y * w * 4); sample((y * w + w - 1) * 4); }
    let best = 0, bestN = -1;
    for (const [k, n] of hist) if (n > bestN) { best = k; bestN = n; }
    // media dei pixel di bordo che cadono nel bucket dominante
    let sr = 0, sg = 0, sb = 0, sn = 0;
    const acc = i => { const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4); if (k === best) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; sn++; } };
    for (let x = 0; x < w; x++) { acc(x * 4); acc(((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { acc(y * w * 4); acc((y * w + w - 1) * 4); }
    const br = sr / sn, bg = sg / sn, bb = sb / sn;
    const tol2 = tolerance * tolerance * 3;
    const isBg = p => { const i = p * 4; if (d[i + 3] < 10) return true; const dr = d[i] - br, dg = d[i + 1] - bg, db = d[i + 2] - bb; return dr * dr + dg * dg + db * db <= tol2; };
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let sp = 0;
    const push = p => { if (!seen[p] && isBg(p)) { seen[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const p = stack[--sp];
      d[p * 4 + 3] = 0;
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < w * (h - 1)) push(p + w);
    }
    // ammorbidisce leggermente i bordi del soggetto
    for (let p = 0; p < w * h; p++) {
      if (seen[p]) continue;
      const x = p % w;
      let n = 0;
      if (x > 0 && seen[p - 1]) n++;
      if (x < w - 1 && seen[p + 1]) n++;
      if (p >= w && seen[p - w]) n++;
      if (p < w * (h - 1) && seen[p + w]) n++;
      if (n) d[p * 4 + 3] = Math.round(d[p * 4 + 3] * (1 - n * 0.15));
    }
    ctx.putImageData(id, 0, 0);
    return canvas;
  }

  // AI: modello di segmentazione eseguito nel browser (scaricato al primo uso).
  let bgAi = null;
  async function removeBgAI(canvas, onProgress) {
    if (!bgAi) {
      bgAi = import('https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm')
        .catch(e => { bgAi = null; throw new Error('Modello AI non raggiungibile (serve connessione). ' + e.message); });
    }
    const mod = await bgAi;
    const fn = mod.removeBackground || (mod.default && mod.default.removeBackground) || mod.default;
    const blob = await canvasToBlob(canvas, 'image/png');
    const out = await fn(blob, {
      output: { format: 'image/png' },
      progress: (key, cur, tot) => { if (onProgress && tot) onProgress(`Scarico il modello AI… ${Math.round(cur / tot * 100)}%`); },
    });
    const img = await loadImage(out);
    const c = newCanvas(canvas.width, canvas.height);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  async function applyBg(canvas, opts, report) {
    if (opts.bg === 'fast') return removeBgFast(canvas, opts.tolerance);
    if (opts.bg === 'ai') {
      try { return await removeBgAI(canvas, report); }
      catch (e) {
        console.warn(e);
        toast('AI non disponibile: uso la rimozione rapida');
        return removeBgFast(canvas, opts.tolerance);
      }
    }
    return canvas;
  }

  // ---------- vettorializzazione (raster → SVG) ----------
  const DETAIL = {
    low: { max: 700, ltres: 2, qtres: 2, pathomit: 16, blurradius: 1 },
    medium: { max: 1100, ltres: 1, qtres: 1, pathomit: 8, blurradius: 0 },
    high: { max: 1800, ltres: 0.5, qtres: 0.5, pathomit: 3, blurradius: 0 },
  };
  async function traceCanvas(canvas, opts) {
    await need('tracer');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = id.data;
    const det = DETAIL[opts.detail] || DETAIL.medium;
    const o = {
      ltres: det.ltres, qtres: det.qtres, pathomit: det.pathomit,
      rightangleenhance: true, colorsampling: 2, colorquantcycles: 3, mincolorratio: 0,
      blurradius: det.blurradius, blurdelta: 20,
      strokewidth: opts.mode === 'bw' ? 0 : 1, linefilter: false, scale: 1, roundcoords: 1, viewbox: true, desc: false,
      layering: 0,
    };
    if (opts.mode === 'bw') {
      const t = opts.threshold;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const ink = d[i + 3] > 127 && lum < t;
        d[i] = d[i + 1] = d[i + 2] = ink ? 0 : 255; d[i + 3] = ink ? 255 : 0;
      }
      o.pal = [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 0 }];
      o.blurradius = 0;
    } else {
      // alpha binaria: evita livelli semi-trasparenti
      let transparent = false;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 0; transparent = true; } else d[i + 3] = 255;
      }
      o.numberofcolors = opts.colors + (transparent ? 1 : 0);
      if (transparent) o.blurradius = 0; // la sfocatura sporcherebbe i bordi trasparenti
    }
    await sleep(30);
    let svg = window.ImageTracer.imagedataToSVG(id, o);
    // pulizia: rimuove i tracciati completamente trasparenti e gli attributi superflui
    svg = svg.replace(/<path[^>]*opacity="0"[^>]*\/>/g, '')
      .replace(/ stroke="[^"]*" stroke-width="0"/g, '')
      .replace(/ opacity="1"/g, '');
    return svg;
  }

  // ---------- impaginazione documenti (HTML → pagine A4) ----------
  const A4 = { w: 794, h: 1123, m: 64 };
  async function htmlToPages(html, scale = 2) {
    await need('html2canvas');
    const host = el('div', { class: 'render-host' });
    host.innerHTML = html;
    host.querySelectorAll('script').forEach(s => s.remove());
    document.body.append(host);
    try {
      await Promise.all([...host.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const full = await window.html2canvas(host, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: A4.w });
      return paginate(full, scale);
    } finally { host.remove(); }
  }

  function paginate(full, scale) {
    const pageW = A4.w * scale, pageH = A4.h * scale, m = A4.m * scale, contentH = pageH - 2 * m;
    const ctx = full.getContext('2d', { willReadFrequently: true });
    const H = full.height, W = full.width;
    const pages = [];
    let y = 0;
    while (y < H - 2) {
      let end = Math.min(y + contentH, H);
      if (end < H) {
        // cerca una riga bianca per non tagliare a metà una riga di testo
        const look = Math.floor(contentH * 0.22);
        const top = end - look;
        const data = ctx.getImageData(0, top, W, look).data;
        for (let r = look - 1; r >= 0; r--) {
          let blank = true;
          const o = r * W * 4;
          for (let x = 0; x < W; x += 2) { const i = o + x * 4; if (data[i] < 238 || data[i + 1] < 238 || data[i + 2] < 238) { blank = false; break; } }
          if (blank) { end = top + r; break; }
        }
        if (end <= y) end = Math.min(y + contentH, H);
      }
      const p = newCanvas(pageW, pageH);
      const px = p.getContext('2d');
      px.fillStyle = '#fff'; px.fillRect(0, 0, pageW, pageH);
      px.drawImage(full, 0, y, W, end - y, 0, m, W, end - y);
      pages.push(p);
      y = end;
    }
    return pages.length ? pages : [flatten(newCanvas(pageW, pageH))];
  }

  async function pagesToPdf(pages) {
    await need('jspdf');
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    pages.forEach((c, i) => {
      if (i) pdf.addPage('a4', 'p');
      pdf.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    });
    return pdf.output('blob');
  }

  async function canvasesToImages(pages, fmt, base, quality) {
    const type = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      const c = fmt === 'jpg' ? flatten(pages[i]) : pages[i];
      out.push({ name: pages.length > 1 ? `${base}-pagina-${i + 1}.${fmt}` : `${base}.${fmt}`, blob: await canvasToBlob(c, type, quality) });
    }
    return out;
  }

  // ---------- testo → HTML / DOCX ----------
  function mdToHtml(md) {
    const inline = s => escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    let html = '', list = null, para = [], code = null;
    const flushP = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
    const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
    for (const line of lines) {
      if (code !== null) {
        if (/^```/.test(line)) { html += `<pre>${escapeHtml(code)}</pre>`; code = null; } else code += line + '\n';
        continue;
      }
      if (/^```/.test(line)) { flushP(); flushL(); code = ''; continue; }
      let m;
      if ((m = line.match(/^(#{1,6})\s+(.*)/))) { flushP(); flushL(); const n = m[1].length; html += `<h${n}>${inline(m[2])}</h${n}>`; }
      else if ((m = line.match(/^\s*[-*+]\s+(.*)/))) { flushP(); if (list !== 'ul') { flushL(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (list !== 'ol') { flushL(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
      else if (/^\s*$/.test(line)) { flushP(); flushL(); }
      else if (/^(---|\*\*\*)\s*$/.test(line)) { flushP(); flushL(); html += '<hr>'; }
      else { flushL(); para.push(line); }
    }
    if (code !== null) html += `<pre>${escapeHtml(code)}</pre>`;
    flushP(); flushL();
    return html;
  }
  const textToHtml = (txt, isMd) => isMd ? mdToHtml(txt) : `<pre style="font-family:inherit;font-size:15px">${escapeHtml(txt)}</pre>`;

  const wrapHtmlDoc = (title, body) => `<!DOCTYPE html>
<html lang="it"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{max-width:800px;margin:40px auto;padding:0 20px;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1a1a1a}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}pre{white-space:pre-wrap}</style>
</head><body>
${body}
</body></html>`;

  // Converte un frammento HTML in blocchi semplici per il DOCX.
  function htmlToBlocks(html) {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const blocks = [];
    const runsOf = (node, style = {}) => {
      const runs = [];
      node.childNodes.forEach(n => {
        if (n.nodeType === 3) { if (n.textContent) runs.push({ text: n.textContent, ...style }); }
        else if (n.nodeType === 1) {
          const t = n.tagName;
          if (t === 'BR') runs.push({ br: true });
          else runs.push(...runsOf(n, { ...style, bold: style.bold || t === 'STRONG' || t === 'B', italics: style.italics || t === 'EM' || t === 'I', underline: style.underline || t === 'U' }));
        }
      });
      return runs;
    };
    const walk = node => {
      node.childNodes.forEach(n => {
        if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) blocks.push({ type: 'p', runs: [{ text: t }] }); return; }
        if (n.nodeType !== 1) return;
        const t = n.tagName;
        if (/^H[1-6]$/.test(t)) blocks.push({ type: 'h', level: +t[1], runs: runsOf(n) });
        else if (t === 'P') blocks.push({ type: 'p', runs: runsOf(n) });
        else if (t === 'PRE') n.textContent.replace(/\n$/, '').split('\n').forEach(l => blocks.push({ type: 'p', runs: [{ text: l, mono: true }] }));
        else if (t === 'LI') blocks.push({ type: 'li', runs: runsOf(n) });
        else if (t === 'TR') blocks.push({ type: 'p', runs: [{ text: [...n.children].map(c => c.textContent.trim()).join('\t') }] });
        else if (t === 'HR') blocks.push({ type: 'p', runs: [] });
        else if (['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META'].includes(t)) return;
        else walk(n);
      });
    };
    walk(doc.body.firstChild);
    return blocks;
  }

  async function blocksToDocx(blocks) {
    await need('docx');
    const D = window.docx;
    const H = [null, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3, D.HeadingLevel.HEADING_4, D.HeadingLevel.HEADING_5, D.HeadingLevel.HEADING_6];
    const children = blocks.map(b => {
      if (b.type === 'break') return new D.Paragraph({ children: [new D.PageBreak()] });
      const runs = (b.runs || []).map(r => r.br ? new D.TextRun({ text: '', break: 1 })
        : new D.TextRun({ text: r.text, bold: r.bold, italics: r.italics, underline: r.underline ? {} : undefined, font: r.mono ? 'Consolas' : undefined }));
      const p = { children: runs };
      if (b.type === 'h') p.heading = H[b.level] || H[3];
      if (b.type === 'li') p.bullet = { level: 0 };
      return new D.Paragraph(p);
    });
    const doc = new D.Document({
      styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
      sections: [{ children: children.length ? children : [new D.Paragraph('')] }],
    });
    return D.Packer.toBlob(doc);
  }

  // ---------- PDF ----------
  async function openPdf(file) {
    await need('pdfjs');
    const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    if (!lib.GlobalWorkerOptions.workerSrc) {
      // un worker non può essere caricato da un altro dominio: lo passo come blob locale
      const code = await (await fetch(LIBS.pdfworker)).text();
      lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    }
    return lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  }
  async function renderPdfPage(pdf, n, dpi) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: dpi / 72 });
    const c = newCanvas(vp.width, vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    page.cleanup();
    return c;
  }
  async function pdfText(pdf) {
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      let s = '', lastY = null;
      for (const it of tc.items) {
        const y = it.transform ? it.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !s.endsWith('\n')) s += '\n';
        s += it.str;
        if (it.hasEOL) s += '\n';
        lastY = y;
      }
      pages.push(s.replace(/[ \t]+\n/g, '\n').trim());
    }
    return pages;
  }
  function parsePages(spec, max) {
    if (!spec || !spec.trim()) return Array.from({ length: max }, (_, i) => i + 1);
    const set = new Set();
    for (const part of spec.split(',')) {
      const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
      if (!m) continue;
      const a = +m[1], b = m[2] ? +m[2] : a;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= max) set.add(i);
    }
    return [...set].sort((a, b) => a - b);
  }

  // ---------- tipi e destinazioni ----------
  const KIND = {
    png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', bmp: 'image', avif: 'image',
    svg: 'svg', pdf: 'pdf', docx: 'docx', doc: 'doc', txt: 'text', md: 'text', markdown: 'text', html: 'html', htm: 'html',
  };
  const TARGETS = {
    image: ['png', 'jpg', 'webp', 'pdf', 'svg'],
    svg: ['png', 'jpg', 'webp', 'pdf'],
    pdf: ['png', 'jpg', 'svg', 'docx', 'txt'],
    docx: ['pdf', 'png', 'jpg', 'html', 'txt'],
    text: ['pdf', 'docx', 'html', 'png'],
    html: ['pdf', 'png', 'jpg', 'docx', 'txt'],
    doc: [],
  };
  const kindOf = f => KIND[extOf(f.name)] || (f.type.startsWith('image/') ? 'image' : f.type === 'application/pdf' ? 'pdf' : null);

  // ---------- stato ----------
  const state = { files: [], target: null, results: [], opts: {} };
  const defaults = () => ({
    quality: 0.9, dpi: 150, pages: '', page: 1, merge: true, fit: 'a4',
    bg: 'none', tolerance: 40, mode: 'color', colors: 16, detail: 'medium', threshold: 140, svgScale: 2,
  });
  state.opts = defaults();

  const fileInput = $('#file'), drop = $('#drop'), list = $('#files');

  function addFiles(fileList) {
    const arr = [...fileList];
    for (const f of arr) {
      const k = kindOf(f);
      if (!k) { toast(`Formato non supportato: ${f.name}`); continue; }
      if (k === 'doc') { toast('I file .doc (Word 97-2003) non sono supportati: salvali come .docx'); continue; }
      state.files.push({ file: f, kind: k, id: Math.random().toString(36).slice(2) });
    }
    fileInput.value = '';
    renderFiles();
  }

  function badgeFor(f, kind) {
    const b = el('div', { class: `badge t-${kind}` });
    if (kind === 'image' || kind === 'svg') {
      const u = URL.createObjectURL(f);
      const im = el('img', { src: u, alt: '' });
      im.onload = im.onerror = () => setTimeout(() => URL.revokeObjectURL(u), 500);
      b.append(im);
    } else b.textContent = extOf(f.name) || kind;
    return b;
  }

  function renderFiles() {
    list.replaceChildren(...state.files.map(({ file, kind, id }) => el('li', { class: 'file' },
      badgeFor(file, kind),
      el('div', { class: 'meta' }, el('div', { class: 'name' }, file.name), el('div', { class: 'size' }, fmtSize(file.size))),
      el('button', { class: 'x', 'aria-label': 'Rimuovi', onclick: () => { state.files = state.files.filter(x => x.id !== id); renderFiles(); } }, '×'),
    )));
    renderTargets();
  }

  function availableTargets() {
    if (!state.files.length) return [];
    const sets = state.files.map(f => TARGETS[f.kind]);
    return sets.reduce((a, s) => a.filter(t => s.includes(t)));
  }

  function renderTargets() {
    const step = $('#step2');
    const t = availableTargets();
    step.hidden = !state.files.length;
    if (!t.includes(state.target)) state.target = null;
    const box = $('#targets');
    box.replaceChildren(...t.map(x => el('button', {
      class: 'target', role: 'radio', 'aria-checked': String(state.target === x),
      onclick: () => { state.target = x; renderTargets(); },
    }, x.toUpperCase())));
    const hint = $('#hint');
    if (state.files.length && !t.length) hint.textContent = 'Questi file hanno tipi diversi senza un formato di destinazione in comune: convertili separatamente.';
    else if (!state.target) hint.textContent = 'Scegli il formato di destinazione.';
    else hint.textContent = '';
    renderOptions();
    $('#go').disabled = !state.target;
  }

  // ---------- opzioni contestuali ----------
  function seg(label, key, choices, note) {
    return el('div', { class: 'opt' },
      el('div', { class: 'lab' }, label),
      el('div', { class: 'seg' }, ...choices.map(([v, txt]) => el('button', {
        type: 'button', 'aria-pressed': String(state.opts[key] === v),
        onclick: () => { state.opts[key] = v; renderOptions(); },
      }, txt))),
      note ? el('small', {}, note) : null);
  }
  function range(label, key, min, max, step, fmt = v => v) {
    const val = el('span', { class: 'val' }, fmt(state.opts[key]));
    const input = el('input', { type: 'range', min, max, step, value: state.opts[key] });
    input.addEventListener('input', () => { state.opts[key] = +input.value; val.textContent = fmt(+input.value); });
    return el('div', { class: 'opt' }, el('label', {}, label, val), input);
  }
  function text(label, key, placeholder) {
    const input = el('input', { type: 'text', value: state.opts[key], placeholder, inputmode: 'numeric', style: 'border:1px solid var(--line);border-radius:11px;padding:10px 12px;background:var(--card)' });
    input.addEventListener('input', () => { state.opts[key] = input.value; });
    return el('div', { class: 'opt' }, el('label', {}, label), input);
  }
  function check(label, key) {
    const input = el('input', { type: 'checkbox' });
    input.checked = !!state.opts[key];
    input.addEventListener('change', () => { state.opts[key] = input.checked; });
    return el('label', { class: 'check' }, input, label);
  }

  function renderOptions() {
    const box = $('#options');
    const t = state.target, o = state.opts;
    const kinds = new Set(state.files.map(f => f.kind));
    const out = [];
    if (!t) { box.replaceChildren(); return; }
    const raster = ['png', 'jpg', 'webp'].includes(t);
    const fromImage = kinds.has('image') || kinds.has('svg');

    if (t === 'svg') {
      out.push(seg('Stile', 'mode', [['color', 'A colori'], ['bw', 'Bianco e nero']],
        o.mode === 'bw' ? 'Solo tracciati neri su sfondo trasparente: ideale per loghi, plotter, laser e Cricut.' : null));
      if (o.mode === 'color') out.push(range('Numero di colori', 'colors', 2, 48, 1));
      else out.push(range('Soglia del nero', 'threshold', 20, 240, 1));
      out.push(seg('Dettaglio', 'detail', [['low', 'Basso'], ['medium', 'Medio'], ['high', 'Alto']]));
    }
    if ((t === 'svg' && o.mode === 'color') || (fromImage && (t === 'png' || t === 'webp'))) {
      out.push(seg('Rimuovi sfondo', 'bg', [['none', 'No'], ['fast', 'Rapida'], ['ai', 'AI']],
        o.bg === 'fast' ? 'Per sfondi uniformi (bianco, tinta unita). Istantanea e offline.'
          : o.bg === 'ai' ? 'Per foto con sfondi complessi. Al primo uso scarica il modello (~40 MB), poi resta in cache.' : null));
      if (o.bg === 'fast') out.push(range('Tolleranza colore', 'tolerance', 5, 120, 1));
    }
    if (kinds.has('pdf')) {
      if (t === 'svg') out.push(range('Pagina da vettorializzare', 'page', 1, 50, 1));
      else if (raster) out.push(text('Pagine (vuoto = tutte)', 'pages', 'es. 1-3, 5'));
    }
    if (raster && (kinds.has('pdf'))) out.push(seg('Risoluzione', 'dpi', [[96, '96 dpi'], [150, '150 dpi'], [300, '300 dpi']]));
    if (kinds.has('svg') && raster) out.push(seg('Dimensione', 'svgScale', [[1, '1×'], [2, '2×'], [4, '4×']]));
    if (t === 'jpg' || t === 'webp') out.push(range('Qualità', 'quality', 0.5, 1, 0.01, v => Math.round(v * 100) + '%'));
    if (t === 'pdf' && fromImage) {
      out.push(seg('Pagina', 'fit', [['a4', 'A4'], ['image', 'Come l\'immagine']]));
      if (state.files.length > 1) out.push(check('Unisci tutte le immagini in un unico PDF', 'merge'));
    }
    box.replaceChildren(...out);
  }

  // ---------- conversioni ----------
  async function convert(item, target, o, report) {
    const { file, kind } = item;
    const base = baseName(file.name);
    const rasterType = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

    // Immagini e SVG
    if (kind === 'image' || kind === 'svg') {
      if (target === 'svg') {
        let c = await imageToCanvas(file, { maxDim: (DETAIL[o.detail] || DETAIL.medium).max, svgScale: 1 });
        if (o.mode === 'color') c = await applyBg(c, o, report);
        report('Vettorializzo…');
        const svg = await traceCanvas(c, o);
        return [{ name: base + '.svg', blob: new Blob([svg], { type: 'image/svg+xml' }) }];
      }
      let c = await imageToCanvas(file, { svgScale: kind === 'svg' ? o.svgScale : 1 });
      if (target === 'pdf') return [{ name: base + '.pdf', canvas: c }]; // gestito a livello di batch
      if (target === 'png' || target === 'webp') c = await applyBg(c, o, report);
      if (target === 'jpg') c = flatten(c);
      return [{ name: `${base}.${target}`, blob: await canvasToBlob(c, rasterType[target], o.quality) }];
    }

    // PDF
    if (kind === 'pdf') {
      const pdf = await openPdf(file);
      if (target === 'txt') {
        const pages = await pdfText(pdf);
        return [{ name: base + '.txt', blob: new Blob([pages.join('\n\n')], { type: 'text/plain;charset=utf-8' }) }];
      }
      if (target === 'docx') {
        const pages = await pdfText(pdf);
        const blocks = [];
        pages.forEach((p, i) => {
          if (i) blocks.push({ type: 'break' });
          p.split(/\n/).forEach(line => blocks.push({ type: 'p', runs: [{ text: line }] }));
        });
        return [{ name: base + '.docx', blob: await blocksToDocx(blocks) }];
      }
      if (target === 'svg') {
        const n = Math.min(Math.max(1, o.page), pdf.numPages);
        let c = await renderPdfPage(pdf, n, 150);
        const max = (DETAIL[o.detail] || DETAIL.medium).max;
        if (Math.max(c.width, c.height) > max) {
          const k = max / Math.max(c.width, c.height), s = newCanvas(c.width * k, c.height * k);
          s.getContext('2d').drawImage(c, 0, 0, s.width, s.height); c = s;
        }
        if (o.mode === 'color') c = await applyBg(c, o, report);
        report('Vettorializzo…');
        const svg = await traceCanvas(c, o);
        return [{ name: `${base}${pdf.numPages > 1 ? '-pagina-' + n : ''}.svg`, blob: new Blob([svg], { type: 'image/svg+xml' }) }];
      }
      const nums = parsePages(o.pages, pdf.numPages);
      if (!nums.length) throw new Error('Nessuna pagina valida selezionata');
      const out = [];
      for (const n of nums) {
        report(`Pagina ${n} di ${pdf.numPages}…`);
        const c = await renderPdfPage(pdf, n, o.dpi);
        out.push({ name: nums.length > 1 || pdf.numPages > 1 ? `${base}-pagina-${n}.${target}` : `${base}.${target}`, blob: await canvasToBlob(c, rasterType[target], o.quality) });
      }
      return out;
    }

    // Documenti (DOCX / testo / HTML) → passano per l'HTML
    let html, plain;
    if (kind === 'docx') {
      await need('mammoth');
      const buf = await file.arrayBuffer();
      if (target === 'txt') {
        const r = await window.mammoth.extractRawText({ arrayBuffer: buf });
        return [{ name: base + '.txt', blob: new Blob([r.value], { type: 'text/plain;charset=utf-8' }) }];
      }
      html = (await window.mammoth.convertToHtml({ arrayBuffer: buf })).value;
    } else if (kind === 'text') {
      plain = await file.text();
      html = textToHtml(plain, /^(md|markdown)$/.test(extOf(file.name)));
    } else if (kind === 'html') {
      const raw = await file.text();
      const d = new DOMParser().parseFromString(raw, 'text/html');
      d.querySelectorAll('script, iframe, object, embed').forEach(n => n.remove());
      const styles = [...d.querySelectorAll('style')].map(s => s.outerHTML).join('');
      html = styles + d.body.innerHTML;
      if (target === 'txt') {
        const txt = htmlToBlocks(d.body.innerHTML).map(b => (b.type === 'li' ? '• ' : '') + (b.runs || []).map(r => r.br ? '\n' : r.text).join('')).join('\n');
        return [{ name: base + '.txt', blob: new Blob([txt], { type: 'text/plain;charset=utf-8' }) }];
      }
    }

    if (target === 'html') return [{ name: base + '.html', blob: new Blob([wrapHtmlDoc(base, html)], { type: 'text/html;charset=utf-8' }) }];
    if (target === 'docx') {
      const blocks = kind === 'text' && !/^(md|markdown)$/.test(extOf(file.name))
        ? plain.replace(/\r\n?/g, '\n').split('\n').map(l => ({ type: 'p', runs: [{ text: l }] }))
        : htmlToBlocks(html);
      return [{ name: base + '.docx', blob: await blocksToDocx(blocks) }];
    }
    report('Impagino il documento…');
    const pages = await htmlToPages(html, target === 'pdf' ? 2 : 2);
    if (target === 'pdf') return [{ name: base + '.pdf', blob: await pagesToPdf(pages) }];
    return canvasesToImages(pages, target, base, o.quality);
  }

  async function imagesToPdf(items, o) {
    await need('jspdf');
    const { jsPDF } = window.jspdf;
    let pdf = null;
    for (const { canvas: c } of items) {
      const flat = flatten(c);
      const data = flat.toDataURL('image/jpeg', 0.92);
      if (o.fit === 'image') {
        const w = c.width * 0.75, h = c.height * 0.75; // px → pt (96 dpi)
        const orient = w > h ? 'l' : 'p';
        if (!pdf) pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: orient, compress: true });
        else pdf.addPage([w, h], orient);
        pdf.addImage(data, 'JPEG', 0, 0, w, h, undefined, 'FAST');
      } else {
        const land = c.width > c.height * 1.1;
        const W = land ? 297 : 210, H = land ? 210 : 297, m = 10;
        if (!pdf) pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: land ? 'l' : 'p', compress: true });
        else pdf.addPage('a4', land ? 'l' : 'p');
        const k = Math.min((W - 2 * m) / c.width, (H - 2 * m) / c.height);
        const w = c.width * k, h = c.height * k;
        pdf.addImage(data, 'JPEG', (W - w) / 2, (H - h) / 2, w, h, undefined, 'FAST');
      }
    }
    return pdf.output('blob');
  }

  // ---------- esecuzione ----------
  const go = $('#go'), status = $('#status');
  function setProgress(p, msg) {
    go.querySelector('.go-bar').style.width = Math.round(p * 100) + '%';
    if (msg != null) { status.textContent = msg; status.classList.remove('err'); }
  }

  go.addEventListener('click', async () => {
    if (!state.target || go.classList.contains('busy')) return;
    const target = state.target, o = { ...state.opts }, items = [...state.files];
    go.classList.add('busy'); go.disabled = true;
    go.querySelector('.go-label').textContent = 'Converto…';
    const results = [];
    const pdfImages = [];
    let errors = 0;
    try {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const report = msg => setProgress((i + 0.5) / items.length, `${it.file.name}: ${msg}`);
        setProgress(i / items.length, `Converto ${it.file.name}…`);
        await sleep(20);
        try {
          const out = await convert(it, target, o, report);
          for (const r of out) (r.canvas ? pdfImages : results).push(r);
        } catch (e) {
          console.error(e); errors++;
          toast(`${it.file.name}: ${e.message || 'errore di conversione'}`);
        }
      }
      if (pdfImages.length) {
        setProgress(0.95, 'Creo il PDF…');
        if (o.merge && pdfImages.length > 1) {
          results.push({ name: (pdfImages.length > 1 ? 'immagini' : baseName(pdfImages[0].name)) + '.pdf', blob: await imagesToPdf(pdfImages, o) });
        } else {
          for (const p of pdfImages) results.push({ name: p.name, blob: await imagesToPdf([p], o) });
        }
      }
      setProgress(1, results.length ? `Fatto${errors ? ` (${errors} file con errori)` : ''}.` : '');
      if (!results.length) { status.textContent = 'Nessun file convertito.'; status.classList.add('err'); }
      else showResults(results);
    } finally {
      go.classList.remove('busy'); go.disabled = !state.target;
      go.querySelector('.go-label').textContent = 'Converti';
      setTimeout(() => setProgress(0), 600);
    }
  });

  function download(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function showResults(results) {
    state.results.forEach(r => r.url && URL.revokeObjectURL(r.url));
    const seenNames = new Set();
    for (const r of results) {
      let n = r.name, i = 1;
      while (seenNames.has(n)) n = r.name.replace(/(\.[^.]+)$/, ` (${++i})$1`);
      seenNames.add(n); r.name = n;
    }
    state.results = results;
    const ul = $('#outList');
    ul.replaceChildren(...results.map(r => {
      const ext = extOf(r.name);
      const b = el('div', { class: `badge t-${ext === 'docx' ? 'docx' : ext === 'pdf' ? 'pdf' : ext === 'svg' ? 'svg' : ext === 'html' ? 'html' : 'text'}` });
      if (/^(png|jpg|webp|svg)$/.test(ext)) { r.url = URL.createObjectURL(r.blob); b.append(el('img', { src: r.url, alt: '' })); } else b.textContent = ext;
      const canShare = navigator.canShare && (() => { try { return navigator.canShare({ files: [new File([r.blob], r.name, { type: r.blob.type })] }); } catch { return false; } })();
      return el('li', { class: 'file' }, b,
        el('div', { class: 'meta' }, el('div', { class: 'name' }, r.name), el('div', { class: 'size' }, fmtSize(r.blob.size))),
        canShare && matchMedia('(pointer: coarse)').matches ? el('button', {
          class: 'ghost share', onclick: () => navigator.share({ files: [new File([r.blob], r.name, { type: r.blob.type })] }).catch(() => {}),
        }, 'Condividi') : null,
        el('button', { class: 'dl', onclick: () => download(r.blob, r.name) }, 'Scarica'));
    }));
    $('#zipAll').hidden = results.length < 2;
    const sec = $('#results');
    sec.hidden = false;
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#zipAll').addEventListener('click', async () => {
    await need('jszip');
    const zip = new window.JSZip();
    const used = new Set();
    for (const r of state.results) {
      let n = r.name, i = 1;
      while (used.has(n)) n = r.name.replace(/(\.[^.]+)$/, `-${++i}$1`);
      used.add(n); zip.file(n, r.blob);
    }
    download(await zip.generateAsync({ type: 'blob' }), 'easyconverter.zip');
  });

  $('#clear').addEventListener('click', () => {
    state.files = []; state.target = null; state.opts = defaults();
    renderFiles();
    $('#results').hidden = true; status.textContent = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ---------- input file ----------
  fileInput.addEventListener('change', () => addFiles(fileInput.files));
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); if (!drop.contains(e.target)) addFiles(e.dataTransfer.files); });
  window.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) addFiles(f); });

  let tt;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 3800);
  }

  // condivisione verso l'app (Android: "Condividi con EasyConverter")
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async p => { if (p.files?.length) addFiles(await Promise.all(p.files.map(h => h.getFile()))); });
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // per i test automatici
  window.EasyConverter = { convert, state, defaults };
})();
