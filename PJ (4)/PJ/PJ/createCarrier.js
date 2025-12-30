const fs = require('fs');
const PNG = require('pngjs').PNG;

const width = 6000;
const height = 6000;
const png = new PNG({ width, height });

for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
        const idx = (width * y + x) * 4;
        png.data[idx] = 255;     // R
        png.data[idx + 1] = 255; // G
        png.data[idx + 2] = 255; // B
        png.data[idx + 3] = 255; // A
    }
}

png.pack().pipe(fs.createWriteStream('carrier.png'))
    .on('finish', () => console.log('carrier.png created!'));