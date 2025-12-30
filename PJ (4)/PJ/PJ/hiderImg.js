const fs = require('fs');
const PNG = require('pngjs').PNG;

function embedMessage(imagePath, message, outputImagePath) {
    fs.createReadStream(imagePath)
        .pipe(new PNG())
        .on('parsed', function () {
            let messageBinary = '';
            for (let i = 0; i < message.length; i++) {
                messageBinary += message.charCodeAt(i).toString(2).padStart(8, '0');
            }
            messageBinary += '00000000';
            let messageIndex = 0;
            for (let y = 0; y < this.height; y++) {
                for (let x = 0; x < this.width; x++) {
                    if (messageIndex < messageBinary.length) {
                        const idx = (this.width * y + x) * 4;
                        for (let color = 0; color < 3; color++) {
                            if (messageIndex < messageBinary.length) {
                                this.data[idx + color] = (this.data[idx + color] & 0xFE) | parseInt(messageBinary[messageIndex]);
                                messageIndex++;
                            }
                        }
                    }
                }
            }
            this.pack().pipe(fs.createWriteStream(outputImagePath));
        });
}

function extractMessage(imagePath) {
    fs.createReadStream(imagePath)
        .pipe(new PNG())
        .on('parsed', function () {
            let messageBinary = '';
            for (let y = 0; y < this.height; y++) {
                for (let x = 0; x < this.width; x++) {
                    const idx = (this.width * y + x) * 4;
                    for (let color = 0; color < 3; color++) {
                        messageBinary += (this.data[idx + color] & 0x01).toString();
                    }
                }
            }
            let message = '';
            for (let i = 0; i < messageBinary.length; i += 8) {
                let byte = messageBinary.slice(i, i + 8);
                if (byte === '00000000') {
                    break;
                }
                message += String.fromCharCode(parseInt(byte, 2));
            }
            console.log('Extracted Message:', message);
        });
}

//embedMessage('stego.png', 'Hello, this is a secret!', 'output.png');
extractMessage('output.png');