// Renders promo.html's designs to out/*.png (1920x1080) and out/*.jpg (1280x720, for upload),
// then out/_overview.jpg (contact sheet). The wide banner (1b, 1920x480) is also a 1920x480 jpg.
// The trailer overlays go to out/trailer/ (title.png, end.png opaque; cap_01..cap_10.png transparent, omitBackground). Playwright comes from the preset builder checkout.
// Usage: node detailed_postgame/promo/render.cjs [dN|wide|trailer]   (no argument renders everything)
const { chromium } = require('D:/web/hp-colors-preset-builder/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const JOBS = [['d1', '1_cover'], ['d2', '2_match_replay'], ['d3', '3_hero_statuses'], ['d4', '4_camera_trails_snow'], ['d5', '5_the_board'], ['d6', '6_damage_breakdown'], ['d7', '7_row_stats'], ['d8', '8_items'], ['d9', '9_exact_numbers'], ['d10', '10_soul_lead_graph'], ['d11', '11_install']];
const TRAILER = [['title', 'title'], ['end', 'end'], ...Array.from({ length: 10 }, (_, i) => { const n = String(i + 1).padStart(2, '0'); return ['cap' + n, 'cap_' + n]; })];
const OUT = path.join(__dirname, 'out');
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const url = 'file:///' + path.resolve(__dirname, 'promo.html').replace(/\\/g, '/');
  const only = process.argv[2];
  const browser = await chromium.launch();
  const shoot = async (page, p, file, opts) => {
    await page.goto(`${url}?p=${p}`);
    await page.waitForFunction('window.__ready === true');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, file), ...opts });
  };
  // PNG at 1920x1080; JPG drawn at 2/3 scale so the text is rendered, not resampled.
  const big = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const small = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 / 3 });
  for (const [p, name] of JOBS) {
    if (only && only !== p) continue;
    await shoot(big, p, name + '.png');
    await shoot(small, p, name + '.jpg', { type: 'jpeg', quality: 86 });
  }
  if (!only || only === 'wide') {
    const wide = await browser.newPage({ viewport: { width: 1920, height: 480 } });
    await shoot(wide, 'wide', '1b_banner_wide.png');
    await shoot(wide, 'wide', '1b_banner_wide.jpg', { type: 'jpeg', quality: 88 });
  }
  if (!only || only === 'trailer') {
    fs.mkdirSync(path.join(OUT, 'trailer'), { recursive: true });
    for (const [p, name] of TRAILER) await shoot(big, p, 'trailer/' + name + '.png', { omitBackground: true });
  }
  if (!only) {
    await shoot(big, 'sheet', '_overview.png');
    await shoot(small, 'sheet', '_overview.jpg', { type: 'jpeg', quality: 85 });
    fs.rmSync(path.join(OUT, '_overview.png'));
  }
  await browser.close();
  for (const f of fs.readdirSync(OUT).filter(f => f.endsWith('.jpg') || f.endsWith('.png'))) console.log(f, Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
  console.log('ok');
})();
