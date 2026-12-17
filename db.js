const LS_KEY = 'boardGames';                  //ключ зі списком ігор у localStorage
const LS_MIGRATED_KEY = 'boardGamesMigrated'; //прапорець одноразової міграції

const DB_NAME = 'BoardGamesDB';               //назва бази IndexedDB
const DB_VERSION = 1;                         //версія схеми
const STORE_NAME = 'games';                   //назва object store (keyPath "id")

//localStorage (синхронний доступ, лише рядки => JSON.stringify/parse)

//Зберігає масив ігор у localStorage.
//Виклик синхронний: поки рядок пишеться, основний потік заблокований.
function saveToLocalStorage(items) {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(items));
    } catch (error) {
        //Наприклад, переповнення квоти (QuotaExceededError)
        console.error('Не вдалося записати дані в localStorage:', error);
    }
}

//Читає масив ігор із localStorage.
//JSON.parse кидає виняток на пошкодженому рядку, тому - try/catch:
//замість «падіння» застосунок просто стартує з порожнім списком.
function loadFromLocalStorage() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        console.error('Пошкоджені дані в localStorage:', error);
        return [];
    }
}

//IndexedDB (асинхронний доступ через транзакції, обгорнуто в Promise)

//Кешуємо з'єднання, щоб не відкривати базу заново при кожній операції
let dbPromise = null;

//Відкриває (або створює) базу BoardGamesDB.
//onupgradeneeded спрацьовує лише при першому створенні бази або
//підвищенні версії - тільки тут можна створювати object store.
function openDB() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window) || !window.indexedDB) {
            reject(new Error('IndexedDB не підтримується цим браузером'));
            return;
        }

        let request;
        try {
            request = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (error) {
            //Деякі режими приватного перегляду кидають виняток одразу
            reject(error);
            return;
        }

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            //Перевірка, щоб не створювати сховище вдруге
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Відкриття бази заблоковане іншою вкладкою'));
    });

    //Якщо відкрити не вдалося - скидаємо кеш, щоб можна було спробувати ще раз
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
}

//Допоміжна функція: виконує дію в транзакції й чекає її завершення.
//mode: 'readonly' для читання, 'readwrite' для запису/видалення.
//Якщо будь-яка операція в транзакції провалиться - жодна зміна не застосується.
async function runTransaction(mode, action) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result;
        const request = action(store);
        if (request) {
            request.onsuccess = () => { result = request.result; };
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Транзакцію скасовано'));
    });
}

//CREATE: додає нову гру. put() замість add(): не кидає помилку при
//однаковому ключі, а перезаписує запис («додати або оновити»).
function addItem(item) {
    return runTransaction('readwrite', (store) => store.put(item));
}

//UPDATE: оновлює наявну гру. Той самий put() з тим самим id -
//запис замінюється, дубліката не з'являється.
function updateItem(item) {
    return runTransaction('readwrite', (store) => store.put(item));
}

//CREATE (масово): додає кілька ігор однією транзакцією
function addItems(items) {
    return runTransaction('readwrite', (store) => {
        items.forEach((item) => store.put(item));
        return null;
    });
}

//READ: повертає всі ігри з object store (масив об'єктів)
function getAllItems() {
    return runTransaction('readonly', (store) => store.getAll());
}

//READ: повертає одну гру за id (або undefined, якщо її немає)
function getItem(id) {
    return runTransaction('readonly', (store) => store.get(id));
}

//READ: кількість записів у сховищі (для перевірки «чи порожнє»)
function countItems() {
    return runTransaction('readonly', (store) => store.count());
}

//DELETE: видаляє гру за id
function deleteItem(id) {
    return runTransaction('readwrite', (store) => store.delete(id));
}

//Одноразова міграція localStorage -> IndexedDB
//Переносимо дані, лише якщо: міграція ще не виконувалась,
//object store порожній і в localStorage є збережені ігри.
//Повертає кількість перенесених записів.
async function migrateFromLocalStorage() {
    if (localStorage.getItem(LS_MIGRATED_KEY) === 'true') {
        return 0;
    }

    const count = await countItems();
    const oldItems = loadFromLocalStorage();

    if (count === 0 && oldItems.length > 0) {
        await addItems(oldItems.map(normalizeGame));
        localStorage.setItem(LS_MIGRATED_KEY, 'true');
        return oldItems.length;
    }

    //Нічого переносити (або база вже заповнена) - теж ставимо прапорець,
    //щоб не перевіряти при кожному завантаженні сторінки
    localStorage.setItem(LS_MIGRATED_KEY, 'true');
    return 0;
}

//Максимальна довжина текстових полів (та сама межа, що й maxlength у формі index.html)
const MAX_TITLE_LENGTH = 60;
const MAX_GENRE_LENGTH = 30;

//Обрізає текстове поле до допустимої довжини. Дані в localStorage та IndexedDB може змінити
//будь-який скрипт на сторінці чи сам користувач через DevTools, тому довжина перевіряється
//не лише у формі, а й під час читання зі сховища. Від XSS це не захищає (короткий рядок теж
//може містити HTML) - від XSS захищає лише виведення через {{ }} / textContent
function limitText(value, maxLength, fallback) {
    const text = String(value ?? '').trim().slice(0, maxLength);
    return text || fallback;
}

//Приводить запис до повної моделі (старі дані з localStorage могли
//не мати нових полів duration/owned/addedAt)
function normalizeGame(game) {
    return {
        id: game.id,
        title: limitText(game.title, MAX_TITLE_LENGTH, 'Без назви'),
        minPlayers: Number(game.minPlayers) || 1,
        maxPlayers: Number(game.maxPlayers) || Number(game.minPlayers) || 1,
        duration: Number(game.duration) || 0,
        genre: limitText(game.genre, MAX_GENRE_LENGTH, ''),
        owned: Boolean(game.owned),
        completed: Boolean(game.completed),
        addedAt: Number(game.addedAt) || 0
    };
}