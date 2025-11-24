// Подключаемся к серверу через socket.io
const socket = io();

// Элементы DOM
const authDiv = document.getElementById('auth');
const loginForm = document.getElementById('login-form');
const loginUsernameInput = document.getElementById('login-username');
const loginPasswordInput = document.getElementById('login-password');
const showRegisterBtn = document.getElementById('show-register');

const registerDiv = document.getElementById('register');
const registerForm = document.getElementById('register-form');
const registerUsernameInput = document.getElementById('register-username');
const registerPasswordInput = document.getElementById('register-password');
const registerPasswordConfirmInput = document.getElementById('register-password-confirm');
const showLoginBtn = document.getElementById('show-login');

const chatDiv = document.getElementById('chat');
const userNameSpan = document.getElementById('user-name');
const logoutBtn = document.getElementById('logout-btn');
const usersList = document.getElementById('users');
const messagesDiv = document.getElementById('messages');
const messageForm = document.getElementById('message-form');
const messageInput = document.getElementById('message-input');

const callSection = document.getElementById('call-section');
const callUserSpan = document.getElementById('call-user');
const localVideo = document.getElementById('local-video');
const remoteVideo = document.getElementById('remote-video');
const endCallBtn = document.getElementById('end-call');

let currentUser = null;
let jwtToken = null;

// Переключение видов авторизации
showRegisterBtn.addEventListener('click', () => {
    authDiv.classList.add('hidden');
    registerDiv.classList.remove('hidden');
});

showLoginBtn.addEventListener('click', () => {
    registerDiv.classList.add('hidden');
    authDiv.classList.remove('hidden');
});

// Вход в систему
loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = loginUsernameInput.value.trim();
    const password = loginPasswordInput.value;
    if(!username || !password) return alert('Введите имя пользователя и пароль');

    try {
        const res = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if(res.ok) {
            jwtToken = data.token;
            currentUser = username;
            enterChat();
        } else {
            alert(data.message || 'Ошибка при входе');
        }
    } catch(e) {
        alert('Ошибка сети');
        console.error(e);
    }
});

// Регистрация пользователя
registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = registerUsernameInput.value.trim();
    const password = registerPasswordInput.value;
    const passwordConfirm = registerPasswordConfirmInput.value;
    if(!username || !password) return alert('Введите имя пользователя и пароль');
    if(password !== passwordConfirm) return alert('Пароли не совпадают');

    try {
        const res = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if(res.ok) {
            alert('Регистрация успешна! Теперь войдите.');
            registerDiv.classList.add('hidden');
            authDiv.classList.remove('hidden');
        } else {
            alert(data.message || 'Ошибка при регистрации');
        }
    } catch(e) {
        alert('Ошибка сети');
        console.error(e);
    }
});

// Вход в чат после авторизации
function enterChat() {
    authDiv.classList.add('hidden');
    registerDiv.classList.add('hidden');
    chatDiv.classList.remove('hidden');
    userNameSpan.textContent = currentUser;

    // Передаем токен серверу через socket.io handshake
    socket.auth = { token: jwtToken };
    socket.connect();

    setupSocketListeners();
}

// Выход из системы
logoutBtn.addEventListener('click', () => {
    jwtToken = null;
    currentUser = null;

    socket.disconnect();

    chatDiv.classList.add('hidden');
    authDiv.classList.remove('hidden');

    // Очистка формы
    loginUsernameInput.value = '';
    loginPasswordInput.value = '';
    messagesDiv.innerHTML = '';
    usersList.innerHTML = '';
});

// Отправка сообщения через socket.io
messageForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = messageInput.value.trim();
    if(!text) return;
    socket.emit('chatMessage', { text });
    messageInput.value = '';
});

// Слушаем события от сервера
function setupSocketListeners() {
    socket.on('connect_error', (err) => {
        console.error('Ошибка подключения:', err.message);
        if(err.message === 'invalid token'){
            alert('Неверный токен. Пожалуйста, войдите снова.');
            logoutBtn.click();
        }
    });

    socket.on('chatMessage', (msg) => {
        addMessage(msg.username, msg.text);
    });

    socket.on('usersList', (users) => {
        updateUsersList(users);
    });

    // TODO: события для звонков
}

// Добавляем сообщение в чат
function addMessage(username, text) {
    const messageEl = document.createElement('div');
    messageEl.className = 'message';
    messageEl.innerHTML = '<div class="username">' + username + '</div><div class="text"></div>';
    messageEl.querySelector('.text').textContent = text;
    messagesDiv.appendChild(messageEl);
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

// Обновляем список пользователей
function updateUsersList(users) {
    usersList.innerHTML = '';
    users.forEach(u => {
        const li = document.createElement('li');
        li.textContent = u;
        usersList.appendChild(li);
    });
}

// ----------------- Логика звонков WebRTC -----------------

let localStream;
let peerConnection;
const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' }
    ]
};
let currentCallUser = null;

// Получаем локальный медиа-поток (камера и микрофон)
async function startLocalStream() {
    if (!localStream) {
        try {
            localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
            localVideo.srcObject = localStream;
        } catch (err) {
            alert('Ошибка доступа к камере и микрофону: ' + err.message);
        }
    }
}

// Инициация звонка пользователю
usersList.addEventListener('click', async (e) => {
    if (e.target.tagName === 'LI') {
        const callee = e.target.textContent;
        if (callee === currentUser) return alert('Нельзя звонить самому себе');
        if(currentCallUser) return alert('Вы уже в звонке');

        currentCallUser = callee;
        callUserSpan.textContent = callee;
        callSection.classList.remove('hidden');

        await startLocalStream();

        createPeerConnection();

        // Добавим локальный трек в соединение
        localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

        // Создаем предложение (offer) и отправляем на сервер для callee
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);

        socket.emit('callUser', { callee, offer });
    }
});

// Создаем RTCPeerConnection и настраиваем обработчики
function createPeerConnection() {
    peerConnection = new RTCPeerConnection(rtcConfig);

    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            socket.emit('iceCandidate', { 
                to: currentCallUser, 
                candidate: event.candidate 
            });
        }
    };

    peerConnection.ontrack = (event) => {
        // Показываем удаленное видео
        remoteVideo.srcObject = event.streams[0];
    };

    peerConnection.onconnectionstatechange = () => {
        if (peerConnection.connectionState === 'disconnected' || 
            peerConnection.connectionState === 'failed' || 
            peerConnection.connectionState === 'closed') {
            endCall();
        }
    };
}

// Принимаем входящий звонок
socket.on('callIncoming', async ({ caller, offer }) => {
    if (currentCallUser) {
        // Уже в звонке, отказываемся
        socket.emit('callRejected', { from: caller });
        return;
    }

    const accept = confirm(`Входящий звонок от ${caller}. Ответить?`);
    if (!accept) {
        socket.emit('callRejected', { from: caller });
        return;
    }

    currentCallUser = caller;
    callUserSpan.textContent = caller;
    callSection.classList.remove('hidden');

    await startLocalStream();

    createPeerConnection();

    // Добавляем локальный поток
    localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);

    socket.emit('callAnswer', { to: caller, answer });
});

// Ответ на звонок принят
socket.on('callAnswered', async ({ answer }) => {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
});

// ICE кандидаты от удаленного пользователя
socket.on('iceCandidate', async ({ candidate }) => {
    try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (e) {
        console.error('Ошибка добавления ICE кандидата', e);
    }
});

// Отмена звонка с другой стороны
socket.on('callRejected', () => {
    alert('Звонок отклонён пользователем');
    endCall();
});

// Завершение звонка
endCallBtn.addEventListener('click', () => {
    socket.emit('endCall', { to: currentCallUser });
    endCall();
});

socket.on('callEnded', () => {
    alert('Звонок завершён');
    endCall();
});

function endCall() {
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
        localVideo.srcObject = null;
        remoteVideo.srcObject = null;
    }
    currentCallUser = null;
    callSection.classList.add('hidden');
}
