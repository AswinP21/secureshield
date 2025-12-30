const fs = require('fs');
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const PNG = require('pngjs').PNG;
const crypto = require('crypto');
const bcrypt = require('bcrypt');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, { maxHttpBufferSize: 1e8 });

app.use(express.json());
app.use(express.static('public'));

const USERS_FILE = path.join(__dirname, 'users.json');
let users = {};

if (fs.existsSync(USERS_FILE)) {
    try {
        const fileContent = fs.readFileSync(USERS_FILE, 'utf8');
        if (fileContent.trim() === '') {
            users = {};
        } else {
            users = JSON.parse(fileContent);
        }
    } catch (err) {
        console.error('Error reading or parsing users.json:', err.message);
        users = {};
    }
} else {
    fs.writeFileSync(USERS_FILE, JSON.stringify({}, null, 2));
}

const pendingFiles = {};
const pendingMessages = {};
const connectedUsers = {};
const otpStore = {};

// Fixed AES Encryption Key and IV (32 bytes key, 16 bytes IV)
const AES_KEY = Buffer.from('12345678901234567890123456789012', 'utf8'); // 32 bytes
const AES_IV = Buffer.from('1234567890123456', 'utf8'); // 16 bytes

function saveUsers() {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

const CARRIER_PNG_PATH = path.join(__dirname, 'carrier.png');

function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

async function hashPassword(password) {
    const saltRounds = 10;
    return await bcrypt.hash(password, saltRounds);
}

async function comparePassword(password, hash) {
    return await bcrypt.compare(password, hash);
}

// AES Encryption
function encrypt(data) {
    const cipher = crypto.createCipheriv('aes-256-cbc', AES_KEY, AES_IV);
    let encrypted = cipher.update(data, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    console.log('Data encrypted, length:', encrypted.length);
    return encrypted;
}

// AES Decryption
function decrypt(encrypted) {
    const decipher = crypto.createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
    let decrypted = decipher.update(encrypted, 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    console.log('Data decrypted, length:', decrypted.length);
    return decrypted;
}

function base64_encode(file) {
    try {
        const bitmap = fs.readFileSync(file);
        console.log('Encoding file to base64...');
        const base64 = Buffer.from(bitmap).toString('base64');
        console.log('File encoded to base64, length:', base64.length);
        return base64;
    } catch (err) {
        console.error('Error encoding file to base64:', err);
        throw err;
    }
}

function embedDataIntoPNG(encryptedData, outputImagePath) {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(CARRIER_PNG_PATH)) {
            reject(new Error('Carrier PNG not found. Please add carrier.png to the project folder.'));
            return;
        }

        console.log('Embedding encrypted data into carrier PNG...');
        
        const carrierPng = PNG.sync.read(fs.readFileSync(CARRIER_PNG_PATH));
        const maxCapacity = Math.floor((carrierPng.width * carrierPng.height * 3) / 8); // Bytes
        const dataLength = encryptedData.length + 8; // Include terminator
        if (dataLength > maxCapacity) {
            reject(new Error(`Data too large (${dataLength} bytes) for carrier PNG capacity (${maxCapacity} bytes). Use a larger carrier PNG.`));
            return;
        }

        const third = Math.ceil(encryptedData.length / 3);
        const parts = [
            encryptedData.slice(0, third),
            encryptedData.slice(third, 2 * third),
            encryptedData.slice(2 * third)
        ];
        const combinedData = parts.join('|');

        fs.createReadStream(CARRIER_PNG_PATH)
            .pipe(new PNG())
            .on('parsed', function () {
                console.log('Carrier PNG parsed successfully');
                let binaryData = '';
                for (let i = 0; i < combinedData.length; i++) {
                    binaryData += combinedData.charCodeAt(i).toString(2).padStart(8, '0');
                }
                binaryData += '00000000'; // Terminator

                let binaryIndex = 0;
                for (let y = 0; y < this.height && binaryIndex < binaryData.length; y++) {
                    for (let x = 0; x < this.width && binaryIndex < binaryData.length; x++) {
                        const idx = (this.width * y + x) * 4;
                        for (let color = 0; color < 3 && binaryIndex < binaryData.length; color++) {
                            this.data[idx + color] = (this.data[idx + color] & 0xFE) | parseInt(binaryData[binaryIndex]);
                            binaryIndex++;
                        }
                    }
                }

                const writableStream = fs.createWriteStream(outputImagePath);
                console.log('Packing PNG with embedded encrypted data...');
                this.pack()
                    .pipe(writableStream)
                    .on('finish', () => {
                        console.log('Encrypted data embedded in:', outputImagePath);
                        try {
                            const base64Image = base64_encode(outputImagePath);
                            console.log('Stego PNG Base64 Length:', base64Image.length);
                            const thirdImage = Math.ceil(base64Image.length / 3);
                            const imageParts = [
                                { id: 'MF1', data: base64Image.slice(0, thirdImage) },
                                { id: 'MF2', data: base64Image.slice(thirdImage, 2 * thirdImage) },
                                { id: 'MF3', data: base64Image.slice(2 * thirdImage) }
                            ];
                            resolve(imageParts);
                            fs.unlink(outputImagePath, (err) => {
                                if (err) console.error('Error deleting output file:', err);
                                else console.log('File deleted:', outputImagePath);
                            });
                        } catch (err) {
                            console.error('Error during base64 encoding:', err);
                            reject(err);
                        }
                    });
            })
            .on('error', (err) => {
                console.error('PNG parsing error:', err);
                reject(err);
            });
    });
}

function extractDataFromPNG(carrierBase64) {
    return new Promise((resolve, reject) => {
        const tempCarrierPath = `temp_carrier_${Date.now()}.png`;
        fs.writeFileSync(tempCarrierPath, Buffer.from(carrierBase64, 'base64'));

        fs.createReadStream(tempCarrierPath)
            .pipe(new PNG())
            .on('parsed', function () {
                let binaryData = '';
                for (let y = 0; y < this.height; y++) {
                    for (let x = 0; x < this.width; x++) {
                        const idx = (this.width * y + x) * 4;
                        for (let color = 0; color < 3; color++) {
                            const bit = this.data[idx + color] & 1;
                            binaryData += bit;
                        }
                    }
                }

                let extractedData = '';
                for (let i = 0; i < binaryData.length; i += 8) {
                    const byte = binaryData.slice(i, i + 8);
                    if (byte === '00000000') break;
                    extractedData += String.fromCharCode(parseInt(byte, 2));
                }

                const encryptedData = extractedData.split('|').join('');
                console.log('Extracted encrypted data preview:', encryptedData.substring(0, 50));
                resolve(encryptedData);

                fs.unlink(tempCarrierPath, (err) => {
                    if (err) console.error('Error deleting temp carrier:', err);
                });
            })
            .on('error', (err) => {
                console.error('Error parsing carrier PNG:', err);
                reject(err);
            });
    });
}

function processData(data, isFile, fileType, counter) {
    return new Promise(async (resolve, reject) => {
        const outputPath = `output_${counter}.png`;
        try {
            // Step 1: Convert data to Base64
            let base64Data;
            if (isFile) {
                const tempInputPath = `temp_input_${counter}.${fileType}`;
                fs.writeFileSync(tempInputPath, Buffer.from(data.split(',')[1], 'base64'));
                base64Data = base64_encode(tempInputPath);
                fs.unlinkSync(tempInputPath);
            } else {
                base64Data = Buffer.from(data).toString('base64');
            }
            console.log('Base64 encoded data, length:', base64Data.length);

            // Step 2: Encrypt the Base64 data with AES
            const encryptedData = encrypt(base64Data);

            // Step 3: Embed encrypted data into PNG
            const parts = await embedDataIntoPNG(encryptedData, outputPath);
            resolve(parts);
        } catch (err) {
            console.error('Error processing data:', err);
            reject(err);
        }
    });
}

// Authentication routes (unchanged)
app.post('/register', async (req, res) => {
    const { username, password, gmail } = req.body;
    if (users[username]) {
        return res.json({ message: 'Username already exists' });
    }
    if (!username || !password || !gmail) {
        return res.json({ message: 'All fields (username, password, gmail) are required' });
    }
    if (password.length < 8) {
        return res.json({ message: 'Password must be at least 8 characters long' });
    }

    try {
        const hashedPassword = await hashPassword(password);
        const otp = generateOTP();
        otpStore[username] = { 
            otp, 
            gmail, 
            password: hashedPassword, 
            expires: Date.now() + 5 * 60 * 1000 
        };
        console.log(`OTP for ${username}: ${otp} (Please enter this in the website)`);
        res.json({ message: 'OTP generated. Check the server console and enter it to complete registration.' });
    } catch (err) {
        console.error('Error hashing password:', err);
        res.json({ message: 'Registration failed due to server error' });
    }
});

app.post('/verify-otp', (req, res) => {
    const { username, otp } = req.body;
    const storedData = otpStore[username];

    if (!storedData) {
        return res.json({ message: 'No OTP request found for this username' });
    }
    if (Date.now() > storedData.expires) {
        delete otpStore[username];
        return res.json({ message: 'OTP has expired. Please register again.' });
    }
    if (storedData.otp !== otp) {
        return res.json({ message: 'Invalid OTP' });
    }

    users[username] = { 
        password: storedData.password, 
        gmail: storedData.gmail 
    };
    saveUsers();
    delete otpStore[username];
    console.log(`User ${username} registered with Gmail: ${storedData.gmail}`);
    res.json({ message: 'Registration successful' });
});

app.post('/login', async (req, res) => {
    const { username, password } = req.body;
    if (users[username]) {
        try {
            const passwordMatch = await comparePassword(password, users[username].password);
            if (passwordMatch) {
                res.json({ success: true, message: 'Login successful' });
            } else {
                res.json({ success: false, message: 'Invalid username or password' });
            }
        } catch (err) {
            console.error('Error comparing password:', err);
            res.json({ success: false, message: 'Login failed due to server error' });
        }
    } else {
        res.json({ success: false, message: 'Invalid username or password' });
    }
});

app.post('/forgot-password', (req, res) => {
    const { username } = req.body;
    if (!users[username]) {
        return res.json({ message: 'Username not found' });
    }

    const otp = generateOTP();
    otpStore[username] = { 
        otp, 
        gmail: users[username].gmail, 
        expires: Date.now() + 5 * 60 * 1000 
    };
    console.log(`OTP for password reset for ${username}: ${otp} (Please enter this in the website)`);
    res.json({ message: 'OTP generated. Check the server console and enter it to reset password.' });
});

app.post('/verify-reset-otp', (req, res) => {
    const { username, otp } = req.body;
    const storedData = otpStore[username];

    if (!storedData) {
        return res.json({ message: 'No OTP request found for this username' });
    }
    if (Date.now() > storedData.expires) {
        delete otpStore[username];
        return res.json({ message: 'OTP has expired. Please request again.' });
    }
    if (storedData.otp !== otp) {
        return res.json({ message: 'Invalid OTP' });
    }

    res.json({ message: 'OTP verified. Proceed to reset password.' });
});

app.post('/reset-password', async (req, res) => {
    const { username, newPassword, confirmPassword } = req.body;
    const storedData = otpStore[username];

    if (!storedData) {
        return res.json({ message: 'OTP verification required first' });
    }
    if (newPassword !== confirmPassword) {
        return res.json({ message: 'Passwords do not match' });
    }
    if (newPassword.length < 8) {
        return res.json({ message: 'Password must be at least 8 characters long' });
    }

    try {
        const hashedPassword = await hashPassword(newPassword);
        users[username].password = hashedPassword;
        saveUsers();
        delete otpStore[username];
        console.log(`Password reset for ${username}`);
        res.json({ message: 'Password reset successful. Please log in with your new password.' });
    } catch (err) {
        console.error('Error hashing new password:', err);
        res.json({ message: 'Password reset failed due to server error' });
    }
});

app.get(['/', '/login'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/chatroom', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'chatroom.html'));
});

// Socket.IO handling
let counter = 0;
io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    socket.on('join', (username) => {
        console.log(`${username} joined with socket ID: ${socket.id}`);
        connectedUsers[username] = socket.id;
        console.log('Current connected users:', Object.keys(connectedUsers));

        // Send pending messages
        if (pendingMessages[username]) {
            pendingMessages[username].forEach(msg => {
                io.to(socket.id).emit('message', msg);
            });
            delete pendingMessages[username];
        }

        // Send pending file requests
        if (pendingFiles[username]) {
            pendingFiles[username].forEach(file => {
                io.to(socket.id).emit('fileRequest', file);
            });
        }
    });

    socket.on('chat message', async (data) => {
        const { message, fileBase64, recipient, fileType } = data;
        const sender = Object.keys(connectedUsers).find(user => connectedUsers[user] === socket.id);
        console.log(`Message from ${sender} to ${recipient}:`, message, 'File type:', fileType);

        if (!message && !fileBase64) {
            socket.emit('error', 'Please provide a message or a file');
            return;
        }
        if (!recipient) {
            socket.emit('error', 'Please specify at least one recipient');
            return;
        }

        const recipients = recipient.split(',').map(r => r.trim()).filter(r => r);
        const invalidRecipients = recipients.filter(r => !users[r]);
        if (invalidRecipients.length > 0) {
            socket.emit('error', `Invalid recipients: ${invalidRecipients.join(', ')}`);
            return;
        }

        if (message) {
            const msgId = `msg_${counter++}`;
            const msgData = { 
                msgId, 
                sender, 
                message, 
                fileType: 'txt', 
                recipients 
            };

            try {
                console.log('Processing message for recipients:', recipients);
                const parts = await processData(message, false, 'txt', counter);
                msgData.parts = parts;

                const onlineRecipients = [];
                const offlineRecipients = [];

                recipients.forEach(recipient => {
                    const recipientSocketId = connectedUsers[recipient];
                    if (recipientSocketId) {
                        console.log(`Sending message to ${recipient} at socket ${recipientSocketId}`);
                        io.to(recipientSocketId).emit('message', msgData);
                        onlineRecipients.push(recipient);
                    } else {
                        console.log(`${recipient} is offline, queuing message`);
                        if (!pendingMessages[recipient]) pendingMessages[recipient] = [];
                        pendingMessages[recipient].push(msgData);
                        offlineRecipients.push(recipient);
                    }
                });

                socket.emit('sentMessage', msgData);

                let statusMessage = '';
                if (onlineRecipients.length > 0) {
                    statusMessage += `Message sent to ${onlineRecipients.join(', ')}`;
                }
                if (offlineRecipients.length > 0) {
                    statusMessage += `${statusMessage ? '; ' : ''}Queued for ${offlineRecipients.join(', ')} (offline)`;
                }
                socket.emit('messageStatus', { msgId, status: 'sent', message: statusMessage });
            } catch (err) {
                socket.emit('error', 'Failed to process message: ' + err.message);
            }
        }

        if (fileBase64) {
            const fileId = `file_${counter++}`;
            const fileData = { 
                fileId, 
                sender, 
                message: message || 'File from sender', 
                fileType: fileType || 'file', 
                recipients,
                status: recipients.reduce((acc, r) => ({ ...acc, [r]: 'pending' }), {})
            };

            try {
                console.log('Processing file for recipients:', recipients);
                const parts = await processData(fileBase64, true, fileType, counter);
                fileData.parts = parts;

                const onlineRecipients = [];
                const offlineRecipients = [];

                recipients.forEach(recipient => {
                    const recipientSocketId = connectedUsers[recipient];
                    if (recipientSocketId) {
                        console.log(`Sending file request to ${recipient} at socket ${recipientSocketId}`);
                        io.to(recipientSocketId).emit('fileRequest', fileData);
                        onlineRecipients.push(recipient);
                    } else {
                        console.log(`${recipient} is offline, queuing file`);
                        if (!pendingFiles[recipient]) pendingFiles[recipient] = [];
                        pendingFiles[recipient].push(fileData);
                        offlineRecipients.push(recipient);
                    }
                });

                socket.emit('sentFile', fileData);

                let statusMessage = '';
                if (onlineRecipients.length > 0) {
                    statusMessage += `File sent to ${onlineRecipients.join(', ')}`;
                }
                if (offlineRecipients.length > 0) {
                    statusMessage += `${statusMessage ? '; ' : ''}Queued for ${offlineRecipients.join(', ')} (offline)`;
                }
                socket.emit('fileStatus', { fileId, status: 'sent', message: statusMessage });
            } catch (err) {
                socket.emit('error', 'Failed to process file: ' + err.message);
            }
        }
    });

    socket.on('message', ({ msgId, sender, message, fileType, parts }) => {
        console.log(`Message ${msgId} received by ${socket.id} from ${sender}`);
        const fullCarrierBase64 = parts.map(part => part.data).join('');

        extractDataFromPNG(fullCarrierBase64)
            .then(encryptedData => {
                const decryptedBase64 = decrypt(encryptedData);
                const decryptedMessage = Buffer.from(decryptedBase64, 'base64').toString('utf8');
                socket.emit('message', { sender, message: decryptedMessage });
            })
            .catch(err => {
                console.error('Error extracting or decrypting message:', err);
                socket.emit('error', 'Failed to extract or decrypt message: ' + err.message);
            });
    });

    socket.on('acceptFile', ({ fileId, parts, message, fileType }) => {
        console.log(`File ${fileId} accepted by ${socket.id}`);
        const fullCarrierBase64 = parts.map(part => part.data).join('');
        const username = Object.keys(connectedUsers).find(user => connectedUsers[user] === socket.id);

        extractDataFromPNG(fullCarrierBase64)
            .then(encryptedData => {
                const decryptedBase64 = decrypt(encryptedData);
                console.log('Decrypted base64 length:', decryptedBase64.length);

                socket.emit('filePart', {
                    partId: 'FULL',
                    data: decryptedBase64,
                    partNumber: 1,
                    totalParts: 1,
                    message,
                    fileType
                });
                socket.emit('fileStatus', { fileId, status: 'accepted', message: `File ${fileId} accepted` });

                if (username && pendingFiles[username]) {
                    const fileIndex = pendingFiles[username].findIndex(f => f.fileId === fileId);
                    if (fileIndex !== -1) {
                        pendingFiles[username][fileIndex].status[username] = 'accepted';
                        const allResponded = Object.values(pendingFiles[username][fileIndex].status).every(s => s !== 'pending');
                        if (allResponded) {
                            pendingFiles[username].splice(fileIndex, 1);
                            if (pendingFiles[username].length === 0) delete pendingFiles[username];
                        }
                    }
                }
            })
            .catch(err => {
                console.error('Error extracting or decrypting file data:', err);
                socket.emit('error', 'Failed to extract or decrypt file data: ' + err.message);
            });
    });

    socket.on('rejectFile', ({ fileId }) => {
        console.log(`File ${fileId} rejected by ${socket.id}`);
        const username = Object.keys(connectedUsers).find(user => connectedUsers[user] === socket.id);
        socket.emit('fileStatus', { fileId, status: 'rejected', message: `File ${fileId} rejected` });

        if (username && pendingFiles[username]) {
            const fileIndex = pendingFiles[username].findIndex(f => f.fileId === fileId);
            if (fileIndex !== -1) {
                pendingFiles[username][fileIndex].status[username] = 'rejected';
                const allResponded = Object.values(pendingFiles[username][fileIndex].status).every(s => s !== 'pending');
                if (allResponded) {
                    pendingFiles[username].splice(fileIndex, 1);
                    if (pendingFiles[username].length === 0) delete pendingFiles[username];
                }
            }
        }
    });

    socket.on('disconnect', () => {
        const username = Object.keys(connectedUsers).find(user => connectedUsers[user] === socket.id);
        if (username) {
            delete connectedUsers[username];
            console.log(`${username} disconnected`);
            console.log('Current connected users:', Object.keys(connectedUsers));
        }
    });
});

server.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
});