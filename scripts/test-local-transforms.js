// Minimal checks for the local render path.
// Run: node scripts/test-local-transforms.js [fixture.png]   (OUT=<path> saves the pad render)
// With no argument the PNG fixture is synthetic; a JPG fixture is always synthetic.
const assert = require('assert');
const fs = require('fs');
const sharp = require('sharp');
const { parsePath, canRenderLocally, isOverCapPad, transformLocally } = require('../server');

const PAD = ['e_trim', 'c_pad', 'w_1200', 'h_1200', 'b_white'];

const bounds = async (buf, size) => {
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    let minX = size, maxX = -1, minY = size, maxY = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
        const o = (y * info.width + x) * info.channels;
        if (data[o] < 250 || data[o + 1] < 250 || data[o + 2] < 250) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
    }
    return { minX, maxX, minY, maxY, data, info };
};

(async () => {
    // Routing decisions.
    const parsed = parsePath('dfgbpib38/image/upload/e_trim,c_pad,w_1200,h_1200,b_white/media/catalog/product/x.png'.split('/'));
    assert.deepStrictEqual(parsed.transforms, PAD);
    assert(canRenderLocally(PAD), 'pad list renders locally');
    assert(canRenderLocally(['c_pad', 'w_10', 'h_10', 'b_white', 'f_auto', 'q_auto']));
    assert(canRenderLocally(['e_trim', 'w_600']) && canRenderLocally(['c_limit', 'w_600']) && canRenderLocally(['w_600']));
    assert(!canRenderLocally(['c_scale', 'w_600']));
    for (const bad of [
        ['h_100', 'w_100'], ['c_pad', 'w_100'], ['w_100', 'b_white'],        // incomplete pad sets
        ['c_pad', 'w_100', 'h_100'],                                           // no b_white: JPG would get black padding
        ['c_pad', 'w_1', 'h_1', 'b_blue'], ['c_pad', 'w_1', 'h_1', 'b_rgb:fff'],
        ['c_LIMIT', 'w_100'], ['E_TRIM', 'w_100'], ['c_pad', 'w_100', 'h_100', 'B_white'], // mixed case
        ['c_pad', 'c_limit', 'w_100', 'h_100', 'b_white'],                     // c_limit + c_pad
        ['c_pad', 'w_100', 'w_200', 'h_100', 'b_white'], ['c_pad', 'w_100', 'h_100', 'h_200', 'b_white'],
        ['c_pad', 'w_100', 'h_100', 'b_white', 'b_white'],                     // duplicates
        ['c_pad', 'w_4001', 'h_100', 'b_white'], ['c_pad', 'w_100', 'h_4001', 'b_white'], // over cap
    ]) assert(!canRenderLocally(bad), 'must not render locally: ' + bad.join(','));
    assert(canRenderLocally(['c_pad', 'w_4000', 'h_4000', 'b_white']), 'cap is inclusive');
    assert(isOverCapPad(['c_pad', 'w_12000', 'h_12000', 'b_white']));
    assert(!isOverCapPad(['w_12000']), 'w_N-only path is deliberately untouched');

    // PNG: transparent 1920x850 canvas, OFF-CENTRE subject 600x400 at (100,300). A render that
    // skipped e_trim would leave the subject small and off-centre; trimmed, its long side
    // (600, the width) must fill the 1200 dimension.
    const png = process.argv[2]
        ? await sharp(process.argv[2]).toBuffer()
        : await sharp({ create: { width: 1920, height: 850, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
            .composite([{ input: { create: { width: 600, height: 400, channels: 4, background: '#cc3333' } }, left: 100, top: 300 }])
            .png().toBuffer();
    const out = await transformLocally(png, PAD);
    const meta = await sharp(out).metadata();
    assert.strictEqual(meta.format, 'png');
    assert.strictEqual(meta.width, 1200);
    assert.strictEqual(meta.height, 1200);
    const b = await bounds(out, 1200);
    if (b.info.channels === 4) for (let i = 3; i < b.data.length; i += 4) assert.strictEqual(b.data[i], 255, 'alpha must be opaque');
    const w = b.maxX - b.minX + 1, h = b.maxY - b.minY + 1;
    assert(Math.max(w, h) >= 1196, 'trimmed subject fills the long side, got ' + w + 'x' + h);
    assert(Math.abs((b.minX + b.maxX) / 2 - 600) <= 3 && Math.abs((b.minY + b.maxY) / 2 - 600) <= 3, 'subject centred');
    if (process.env.OUT) fs.writeFileSync(process.env.OUT, out);

    // JPG with a white background: stays JPEG, 1200x1200, padding white.
    const jpg = await sharp({ create: { width: 1000, height: 500, channels: 3, background: '#ffffff' } })
        .composite([{ input: { create: { width: 300, height: 200, channels: 3, background: '#223344' } }, left: 600, top: 100 }])
        .jpeg({ quality: 95 }).toBuffer();
    const jout = await transformLocally(jpg, PAD);
    const jm = await sharp(jout).metadata();
    assert.strictEqual(jm.format, 'jpeg');
    assert.strictEqual(jm.width, 1200); assert.strictEqual(jm.height, 1200);
    const jb = await bounds(jout, 1200);
    assert(Math.max(jb.maxX - jb.minX + 1, jb.maxY - jb.minY + 1) >= 1196, 'jpg subject fills long side');
    assert(Math.abs((jb.minX + jb.maxX) / 2 - 600) <= 3 && Math.abs((jb.minY + jb.maxY) / 2 - 600) <= 3, 'jpg subject centred');
    assert(jb.data[0] >= 250 && jb.data[1] >= 250 && jb.data[2] >= 250, 'jpg padding is white, not black');

    // Unchanged: w_N alone just resizes, and c_limit never enlarges.
    const pm = await sharp(png).metadata();
    const wm = await sharp(await transformLocally(png, ['w_1200'])).metadata();
    assert.strictEqual(wm.width, 1200); assert.strictEqual(wm.height, Math.round(1200 * pm.height / pm.width));
    const lim = await sharp(await transformLocally(png, ['c_limit', 'w_3000'])).metadata();
    assert.strictEqual(lim.width, 1920);
    console.log('ok: png pad ' + meta.width + 'x' + meta.height + ' subject ' + w + 'x' + h + ' centre ' + (b.minX + b.maxX) / 2 + ',' + (b.minY + b.maxY) / 2 + '; jpg ' + jm.format);
})().catch(e => { console.error(e); process.exit(1); });
