//Найпростіший локальний сервер каталогу настільних ігор.
//Обрано вбудований модуль http: сервер не має жодних зовнішніх залежностей (npm install не потрібен).
//Один сервер і роздає статичні файли застосунку (index.html, CSS, JS, зображення),
//і віддає JSON-дані через власні ендпоінти - тобто клієнт і API мають один origin
//(http://localhost:3000), тому браузер не блокує fetch і CORS-заголовки не потрібні.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;

//Тека з клієнтською частиною - корінь проєкту (на рівень вище за server/)
const PUBLIC_DIR = path.join(__dirname, '..');

//Локальні дані домену: 8 ігор у тій самій формі, що й у клієнтській частині
//(id, title, minPlayers/maxPlayers - кількість гравців, duration, genre, owned, completed)
const games = require('./data/games.json');

//Content-Type для статичних файлів за розширенням
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

//Заголовки безпеки для кожної відповіді (практикум 15):
//X-Content-Type-Options: nosniff - браузер не «вгадує» тип файлу (JSON чи .txt не виконається як HTML/JS);
//X-Frame-Options та frame-ancestors - сторінку не можна вбудувати в чужий <iframe> (захист від clickjacking),
//цю директиву CSP неможливо задати через <meta>, тому вона тут; решта CSP - у <meta> в index.html;
//Referrer-Policy - на сторонні сайти (Google Fonts, unpkg) передається лише origin, без шляху й хешу
function setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

//Відповідь у форматі JSON з потрібним статус-кодом і заголовком Content-Type
function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
}

//Ендпоінти API (лише читання, метод GET)
function handleApi(pathname, res) {
    //GET /api/games - весь каталог ігор
    if (pathname === '/api/games') {
        sendJson(res, 200, games);
        return;
    }

    //GET /api/games/:id - одна гра; невідомий id - код 404 з JSON-повідомленням
    const match = pathname.match(/^\/api\/games\/([^/]+)$/);
    if (match) {
        const id = match[1];
        const game = games.find((item) => String(item.id) === id);
        if (!game) {
            sendJson(res, 404, { error: `Гру з id «${id}» не знайдено` });
            return;
        }
        sendJson(res, 200, game);
        return;
    }

    sendJson(res, 404, { error: 'Ендпоінт не знайдено' });
}

//Роздача статичних файлів клієнтської частини з PUBLIC_DIR
function serveStatic(pathname, res) {
    const urlPath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.join(PUBLIC_DIR, urlPath);
    const relative = path.relative(PUBLIC_DIR, filePath);
    const parts = relative.split(path.sep);

    //Захист: файл має лежати всередині PUBLIC_DIR (без виходу через ..),
    //приховані файли й теки (.git, .gitignore) та код самого сервера (server/) не роздаються
    const isForbidden = relative.startsWith('..') || path.isAbsolute(relative) ||
        parts.some((part) => part.startsWith('.')) || parts[0] === 'server';
    if (isForbidden) {
        sendJson(res, 404, { error: 'Не знайдено' });
        return;
    }

    fs.readFile(filePath, (error, content) => {
        if (error) {
            //Файлу немає (або це тека) - 404 замість «зависання» чи порожньої відповіді з кодом 200
            sendJson(res, 404, { error: 'Не знайдено' });
            return;
        }
        const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type });
        res.end(content);
    });
}

//Обробник викликається на кожен запит: req - дані запиту (url, method), res - формування відповіді
const server = http.createServer((req, res) => {
    //Журнал запитів у терміналі: метод, адреса і статус-код відповіді
    res.on('finish', () => console.log(`${req.method} ${req.url} -> ${res.statusCode}`));
    setSecurityHeaders(res);

    try {
        //Сервер лише віддає дані, тому підтримує тільки GET
        if (req.method !== 'GET') {
            res.setHeader('Allow', 'GET');
            sendJson(res, 405, { error: `Метод ${req.method} не підтримується` });
            return;
        }

        //Шлях без query-рядка; %-послідовності декодуються (кирилиця, пробіли)
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);

        if (pathname === '/api' || pathname.startsWith('/api/')) {
            handleApi(pathname, res);
        } else {
            serveStatic(pathname, res);
        }
    } catch (error) {
        //Наприклад, некоректна %-послідовність в адресі
        console.error('Помилка обробки запиту:', error.message);
        sendJson(res, 400, { error: 'Некоректний запит' });
    }
});

//Порт уже зайнятий (наприклад, сервер запущено вдруге) - зрозуміле повідомлення
server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`Порт ${PORT} уже зайнятий. Зупиніть інший сервер або задайте інший порт у змінній середовища PORT`);
    } else {
        console.error('Помилка сервера:', error);
    }
    process.exit(1);
});

server.listen(PORT, () => console.log(`Сервер запущено на http://localhost:${PORT}`));
