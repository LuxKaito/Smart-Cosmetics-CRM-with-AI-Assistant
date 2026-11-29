// Dựng tài liệu hướng dẫn hệ thống LuxBerry (HTML → PDF bằng Chrome headless).
// Nội dung nằm ở guide-data.mjs; ảnh giao diện ở docs/huong-dan/anh (chụp bằng capture-screens.mjs).
// Dùng:  node tools/docs/build-guide.mjs            (tạo docs/huong-dan/huong-dan-he-thong.html + .pdf)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LANES, MODULES, OVERVIEW, TECHNOLOGIES } from './guide-data.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const OUT_DIR = resolve(ROOT, 'docs', 'huong-dan');
const IMG_DIR = resolve(OUT_DIR, 'anh');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Cho phép **đậm** và `mã` trong câu ngắn; mọi thứ khác được escape.
const inline = (text) => esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');

const legend = (lanes) =>
  `<div class="legend">${lanes.map((key) => `<span><i class="dot ${key}"></i>${esc(LANES[key].label)}</span>`).join('')}</div>`;

const step = (s, index) => `
  <div class="step ${s.lane}${s.alt ? ' alt' : ''}">
    <div class="head"><span class="n">${index + 1}</span><span class="t">${inline(s.title)}</span></div>
    <div class="who">${esc(LANES[s.lane].label)}${s.alt ? ' · trường hợp khác' : ''}</div>
    <ul>${s.points.map((p) => `<li>${inline(p)}</li>`).join('')}</ul>
    ${s.note ? `<div class="note ${s.noteKind ?? ''}">${inline(s.note)}</div>` : ''}
  </div>`;

// Luồng xếp theo hàng 3 thẻ (vừa khổ A4 dọc), mũi tên giữa các thẻ; hàng sau nối tiếp hàng trước.
// Thẻ `alt` là trường hợp khác (nhánh), không nối tiếp thẻ trước: viền nét đứt, không có mũi tên dẫn vào.
const flow = (steps) => {
  const rows = [];
  for (let i = 0; i < steps.length; i += 3) {
    const part = steps.slice(i, i + 3);
    const cells = part.map((s, j) => (j === 0 ? '' : `<div class="arrow">${s.alt ? '' : '→'}</div>`) + step(s, i + j));
    rows.push({ html: `<div class="row">${cells.join('')}</div>`, altStart: part[0].alt });
  }
  return `<div class="flow">${rows.map((r, k) => (k === 0 ? '' : `<div class="down">${r.altStart ? '&nbsp;' : '↓'}</div>`) + r.html).join('')}</div>`;
};

const shot = (name, caption) => {
  const file = resolve(IMG_DIR, `${name}.png`);
  if (!existsSync(file)) return `<div class="shot missing">Chưa có ảnh: ${esc(name)}</div>`;
  return `<figure class="shot"><img src="${pathToFileURL(file).href}" alt="${esc(caption)}"><figcaption>${esc(caption)}</figcaption></figure>`;
};

const techChip = (key) => `<span class="chip">${esc(TECHNOLOGIES.find((t) => t.key === key)?.name ?? key)}</span>`;

const moduleSection = (m, index) => `
<section class="module">
  <h2><span class="num">${index + 1}</span>${esc(m.title)}</h2>
  <p class="lead">${inline(m.summary)}</p>
  <div class="chips">${m.tech.map(techChip).join('')}</div>
  ${m.shots?.length ? `<div class="shots n${Math.min(m.shots.length, 3)}">${m.shots.map(([name, caption]) => shot(name, caption)).join('')}</div>` : ''}
  <h3>Luồng chạy</h3>
  ${legend([...new Set(m.steps.map((s) => s.lane))])}
  ${flow(m.steps)}
  ${m.howTech?.length ? `<h3>Công nghệ dùng ở đây để làm gì</h3><ul class="how">${m.howTech.map((h) => `<li>${inline(h)}</li>`).join('')}</ul>` : ''}
</section>`;

const techCard = (t) => `
<div class="tech">
  <div class="tname">${esc(t.name)}<span class="tgroup">${esc(t.group)}</span></div>
  <div class="what"><b>Là gì:</b> ${inline(t.what)}</div>
  <div class="why"><b>Trong LuxBerry:</b> ${inline(t.why)}</div>
</div>`;

const html = `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><title>Hướng dẫn hệ thống LuxBerry</title>
<style>
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; color: #2B1B24; font-size: 10.5pt; line-height: 1.45; margin: 0; }
h1 { font-size: 22pt; margin: 0 0 6px; } h2 { font-size: 15pt; margin: 0 0 6px; display: flex; align-items: center; gap: 10px; }
h3 { font-size: 11.5pt; margin: 14px 0 6px; color: #B14063; }
code { font-family: Consolas, monospace; font-size: 9pt; background: #FFF0F5; padding: 0 3px; border-radius: 3px; }
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; padding: 0 10mm; background: linear-gradient(160deg, #FFF7FA, #FFD4E1); border-radius: 12px; }
.cover .sub { font-size: 13pt; color: #7A6A70; margin-top: 6px; } .cover .meta { margin-top: 24px; font-size: 10pt; color: #7A6A70; }
section { break-before: page; } .module { break-before: page; }
.num { display: inline-grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: #F999B7; color: #fff; font-size: 12pt; }
.lead { color: #4a3a42; margin: 2px 0 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; } .chip { font-size: 8.5pt; padding: 2px 8px; border-radius: 999px; background: #FFF0F5; border: 1px solid #FFD4E1; color: #B14063; }
.shots { display: grid; gap: 8px; margin: 8px 0; } .shots.n1 { width: 62%; margin-left: auto; margin-right: auto; } .shots.n2 { grid-template-columns: 1fr 1fr; } .shots.n3 { grid-template-columns: 1fr 1fr 1fr; }
.shot { margin: 0; break-inside: avoid; } .shot img { width: 100%; border: 1px solid #F4DEE6; border-radius: 8px; }
.shot figcaption { font-size: 8.5pt; color: #7A6A70; text-align: center; margin-top: 3px; } .shot.missing { padding: 18px; border: 1px dashed #ccc; color: #999; text-align: center; border-radius: 8px; }
.legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 8.5pt; color: #555; margin: 4px 0 8px; } .legend span { display: inline-flex; align-items: center; gap: 4px; }
.dot { width: 11px; height: 11px; border-radius: 3px; display: inline-block; border: 1.5px solid; }
.flow { break-inside: avoid; } .row { display: flex; align-items: stretch; gap: 0; margin: 0 auto; } .row .step { max-width: 33%; }
.arrow { display: grid; place-items: center; width: 18px; color: #9b8b93; font-size: 14pt; } .down { text-align: center; color: #9b8b93; font-size: 14pt; line-height: 1.2; }
.step { flex: 1 1 0; min-width: 0; border: 1.5px solid; border-radius: 10px; padding: 7px 8px; background: #fff; }
.step .head { display: flex; align-items: center; gap: 5px; margin-bottom: 3px; } .step .n { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; color: #fff; font-size: 8pt; font-weight: 700; flex: none; }
.step .t { font-weight: 700; font-size: 9.5pt; line-height: 1.25; } .step .who { font-size: 7.5pt; font-weight: 600; margin: 0 0 3px 23px; }
.step ul { margin: 0; padding-left: 14px; font-size: 8.5pt; line-height: 1.35; } .step li { margin: 1px 0; }
.step.alt { border-style: dashed; }
.note { margin-top: 5px; font-size: 8pt; padding: 4px 6px; border-radius: 6px; background: #f6f6f6; } .note.warn { background: #FDECEC; color: #9b2c2c; } .note.ok { background: #EAF7EF; color: #1d6b3a; }
${Object.entries(LANES).map(([key, lane]) => `
.step.${key} { border-color: ${lane.border}; background: ${lane.bg}; } .step.${key} .n { background: ${lane.border}; } .step.${key} .who { color: ${lane.border}; }
.dot.${key} { background: ${lane.bg}; border-color: ${lane.border}; }`).join('')}
.how { margin: 0; padding-left: 18px; } .how li { margin: 2px 0; }
.techs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .tech { border: 1px solid #F4DEE6; border-radius: 10px; padding: 8px 10px; break-inside: avoid; background: #fff; }
.tname { font-weight: 700; font-size: 11pt; display: flex; justify-content: space-between; align-items: baseline; } .tgroup { font-size: 8pt; color: #B14063; font-weight: 600; }
.what, .why { font-size: 9pt; margin-top: 3px; }
.arch { border: 1px solid #F4DEE6; border-radius: 10px; padding: 10px; background: #FFF7FA; }
.arch .layer { display: flex; gap: 6px; align-items: stretch; margin: 6px 0; } .arch .lname { width: 90px; flex: none; font-size: 8.5pt; font-weight: 700; color: #7A6A70; display: grid; align-content: center; }
.arch .box { flex: 1; border-radius: 8px; padding: 6px 8px; font-size: 8.5pt; border: 1.5px solid; background: #fff; } .arch .box b { display: block; font-size: 9pt; }
.toc { columns: 2; column-gap: 24px; } .toc li { margin: 3px 0; break-inside: avoid; }
</style></head><body>

<div class="cover">
  <h1>Hướng dẫn hệ thống LuxBerry</h1>
  <div class="sub">Cửa hàng mỹ phẩm · Microservices NestJS · Trợ lý AI</div>
  <div class="meta">Các module chức năng, luồng chạy và công nghệ sử dụng.<br>Ngày ${new Date().toLocaleDateString('vi-VN')}</div>
</div>

<section>
  <h2>Tổng quan kiến trúc</h2>
  <p class="lead">${inline(OVERVIEW.summary)}</p>
  <div class="arch">${OVERVIEW.layers
    .map((layer) => `<div class="layer"><div class="lname">${esc(layer.name)}</div>${layer.boxes
      .map((b) => `<div class="box" style="border-color:${LANES[b.lane].border};background:${LANES[b.lane].bg}"><b>${esc(b.title)}</b>${inline(b.text)}</div>`)
      .join('')}</div>`)
    .join('')}</div>
  <h3>Các chức năng trong tài liệu</h3>
  <ol class="toc">${MODULES.map((m) => `<li>${esc(m.title)}</li>`).join('')}</ol>
</section>

<section>
  <h2>Công nghệ sử dụng</h2>
  <p class="lead">Mỗi công nghệ: nó là gì, và nó làm việc gì trong LuxBerry.</p>
  <div class="techs">${TECHNOLOGIES.map(techCard).join('')}</div>
</section>

${MODULES.map(moduleSection).join('\n')}
</body></html>`;

mkdirSync(IMG_DIR, { recursive: true });
const htmlFile = resolve(OUT_DIR, 'huong-dan-he-thong.html');
const pdfFile = resolve(OUT_DIR, 'huong-dan-he-thong.pdf');
writeFileSync(htmlFile, html);
execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--allow-file-access-from-files', `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href], { stdio: 'ignore' });
console.log(`Đã tạo ${htmlFile}\nĐã tạo ${pdfFile}`);
