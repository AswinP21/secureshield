const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public"))); // Serve static files
app.use(express.json()); // Parse JSON body

const usersFile = path.join(__dirname, "users.json");

// Load existing users
let users = {};
if (fs.existsSync(usersFile)) {
    users = JSON.parse(fs.readFileSync(usersFile, "utf8"));
}

// Register endpoint
app.post("/register", (req, res) => {
    const { username, password } = req.body;

    if (users[username]) {
        return res.json({ success: false, message: "Username already exists!" });
    }

    if (password.length < 8) {
        return res.json({ success: false, message: "Password must be at least 8 characters!" });
    }

    users[username] = { password };
    fs.writeFileSync(usersFile, JSON.stringify(users));

    res.json({ success: true, message: "Registration successful! You can now log in." });
});

// Login endpoint
app.post("/login", (req, res) => {
    const { username, password } = req.body;

    if (users[username] && users[username].password === password) {
        return res.json({ success: true, message: "Login successful!" });
    }

    res.json({ success: false, message: "Invalid username or password!" });
});

// Serve pages
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/chatroom", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "chatroom.html"));
});

// WebSocket communication
io.on("connection", (socket) => {
    console.log("A user connected");

    socket.on("chat message", (msg) => {
        io.emit("chat message", msg);
    });

    socket.on("disconnect", () => {
        console.log("A user disconnected");
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
