// Подключение необходимых модулей
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const bodyParser = require('body-parser');
const bcrypt = require('bcrypt');

// Конфигурация
const JWT_SECRET = 'секрет_для_токена_замените_на_сложный_пароль';
const PORT = 3000;

// Хранилище пользователей (в реальном проекте использовать БД)
const usersDB = new Map(); // username -> { passwordHash }

// Активные сокеты и связанные пользователи
const activeUsers = new Map(); // socket.id -> username

// Создаем express приложение
const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: '*',
    }
});

app.use(cors());
app.use(bodyParser.json());
app.use(express.static(__dirname)); // отдавать статику (index.html и др)

// Регистрация нового пользователя
app.post('/api/register', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ message: 'Имя пользователя и пароль обязательны' });

    if (usersDB.has(username)) {
        return res.status(409).json({ message: 'Пользователь с таким именем уже существует' });
    }

    // Хешируем пароль
    try {
        const passwordHash = await bcrypt.hash(password, 10);
        usersDB.set(username, { passwordHash });
        console.log(`Зарегистрирован новый пользователь: ${username}`);
        res.status(201).json({ message: 'Регистрация прошла успешно' });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Ошибка сервера' });
    }
});

// Вход пользователя, возвращаем JWT
app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ message: 'Имя пользователя и пароль обязательны' });

    const user = usersDB.get(username);
    if (!user) {
        return res.status(401).json({ message: 'Неверное имя пользователя или пароль' });
    }

    try {
        const match = await bcrypt.compare(password, user.passwordHash);
        if (!match) {
            return res.status(401).json({ message: 'Неверное имя пользователя или пароль' });
        }

        // Создаем токен
        const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ token });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Ошибка сервера' });
    }
});

// Middleware для проверки токена socket.io (Auth)
io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
        return next(new Error('invalid token'));
    }
    try {
        const payload = jwt.verify(token, JWT_SECRET);
        socket.username = payload.username;
        next();
    } catch (e) {
        next(new Error('invalid token'));
    }
});

/* Логика socket.io */
io.on('connection', (socket) => {
    console.log(`Пользователь подключился: ${socket.username}`);
    activeUsers.set(socket.id, socket.username);
    updateUsers();

    // Обновить список пользователей (функция внутри)
    function updateUsers() {
        io.emit('usersList', Array.from(activeUsers.values()));
    }

    // Обработка сообщений чата и рассылка всем
    socket.on('chatMessage', (msg) => {
        const message = {
            username: socket.username,
            text: msg.text,
            timestamp: Date.now()
        };
        io.emit('chatMessage', message);
    });

    // Обработка отключения пользователя
    socket.on('disconnect', () => {
        console.log(`Пользователь отключился: ${socket.username}`);
        activeUsers.delete(socket.id);
        updateUsers();
    });

    // ----------------- WebRTC звонки -----------------

    // Пользователь инициирует звонок
    socket.on('callUser', ({ callee, offer }) => {
        // Найдем сокет получателя звонка по имени пользователя
        const calleeSocketId = Array.from(activeUsers.entries())
            .find(([id, username]) => username === callee)?.[0];
        if (calleeSocketId) {
            io.to(calleeSocketId).emit('callIncoming', { caller: socket.username, offer });
        } else {
            socket.emit('callRejected', { from: callee, reason: 'Пользователь не в сети' });
        }
    });

    // Пользователь отвечает на звонок
    socket.on('callAnswer', ({ to, answer }) => {
        const toSocketId = Array.from(activeUsers.entries())
            .find(([id, username]) => username === to)?.[0];
        if (toSocketId) {
            io.to(toSocketId).emit('callAnswered', { answer });
        }
    });

    // Обмен ICE кандидатами
    socket.on('iceCandidate', ({ to, candidate }) => {
        const toSocketId = Array.from(activeUsers.entries())
            .find(([id, username]) => username === to)?.[0];
        if (toSocketId) {
            io.to(toSocketId).emit('iceCandidate', { candidate });
        }
    });

    // Пользователь отклоняет звонок
    socket.on('callRejected', ({ from }) => {
        const fromSocketId = Array.from(activeUsers.entries())
            .find(([id, username]) => username === from)?.[0];
        if (fromSocketId) {
            io.to(fromSocketId).emit('callRejected');
        }
    });

    // Завершение звонка
    socket.on('endCall', ({ to }) => {
        const toSocketId = Array.from(activeUsers.entries())
            .find(([id, username]) => username === to)?.[0];
        if (toSocketId) {
            io.to(toSocketId).emit('callEnded');
        }
    });

});

// Запускаем сервер
server.listen(PORT, () => {
    console.log(`Сервер запущен на порту ${PORT}`);
});
