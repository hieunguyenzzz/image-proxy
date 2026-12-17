// Minimal checks for the local render path. Run: node scripts/test-local-transforms.js [fixture.png]
// Without an argument it builds a wide transparent PNG with an off-centre-free subject.
const assert = require('assert');
const sharp = require('sharp');
const { parsePath, canRenderLocally, transformLocally } = require('../server');

const PAD = ['e_trim', 'c_pad', 'w_1200', 'h_1200', 'b_white'];

(async () => {
    const parsed = parsePath('dfgbpib38/image/upload/e_trim,c_pad,w_1200,h_1200,b_white/media/catalog/product/x.png'.split('/'));
    assert.deepStrictEqual(parsed.transforms, PAD);
    assert(canRenderLocally(PAD), 'pad list renders locally');
    assert(canRenderLocally(['c_pad', 'w_10', 'h_10', 'b_rgb:ff0000']));
    assert(!canRenderLocally(['h_100', 'w_100']), 'h_N without c_pad goes to Cloudinary');
    assert(!canRenderLocally(['c_pad', 'w_100']), 'c_pad without h_N goes to Cloudinary');
    assert(!canRenderLocally(['w_100', 'b_white']), 'b_ without c_pad goes to Cloudinary');
    assert(!canRenderLocally(['c_pad', 'w_1', 'h_1', 'b_blue']), 'unknown colour goes to Cloudinary');
    assert(canRenderLocally(['e_trim', 'w_600']) && canRenderLocally(['c_limit', 'w_600']));
    assert(!canRenderLocally(['c_scale', 'w_600']));

    const fixture = process.argv[2]
        ? await sharp(process.argv[2]).toBuffer()
        : await sharp({ create: { width: 1920, height: 850, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
            .composite([{ input: { create: { width: 600, height: 400, channels: 4, background: '#cc3333' } }, left: 660, top: 225 }])
            .png().toBuffer();

    const out = await transformLocally(fixture, PAD);
    const meta = await sharp(out).metadata();
    assert.strictEqual(meta.format, 'png');
    assert.strictEqual(meta.width, 1200);
    assert.strictEqual(meta.height, 1200);
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    if (info.channels === 4) for (let i = 3; i < data.length; i += 4) assert.strictEqual(data[i], 255, 'alpha must be opaque');
    // Subject centred: non-white bounding box centre ~ image centre.
    let minX = 1200, maxX = 0, minY = 1200, maxY = 0;
    for (let y = 0; y < 1200; y++) for (let x = 0; x < 1200; x++) {
        const o = (y * 1200 + x) * info.channels;
        if (data[o] < 250 || data[o + 1] < 250 || data[o + 2] < 250) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    assert(Math.abs(cx - 600) <= 3 && Math.abs(cy - 600) <= 3, 'subject centred, got ' + cx + ',' + cy);
    if (process.env.OUT) await require('fs').promises.writeFile(process.env.OUT, out);

    // Unchanged: w_N alone just resizes, and c_limit never enlarges.
    const w = await sharp(await transformLocally(fixture, ['w_1200'])).metadata();
    assert.strictEqual(w.width, 1200); assert.strictEqual(w.height, Math.round(1200 * (await sharp(fixture).metadata()).height / (await sharp(fixture).metadata()).width));
    const lim = await sharp(await transformLocally(fixture, ['c_limit', 'w_3000'])).metadata();
    assert.strictEqual(lim.width, 1920);
    console.log('ok: pad ' + meta.width + 'x' + meta.height + ' ' + info.channels + 'ch, subject centre ' + cx + ',' + cy);
})().catch(e => { console.error(e); process.exit(1); });
