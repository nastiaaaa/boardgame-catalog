# Каталог настільних ігор

Навчальний SPA-застосунок (Vue 3, IndexedDB/localStorage, hash-роутинг) з власним сервером на Node.js.

Запуск:

```
cd server
npm start
```

Застосунок відкривається за адресою http://localhost:3000.

---

## Безпека: аудит і захист (практикум 15, варіант 4)

Варіант 4 «Каталог настільних ігор»: вектор XSS - поле `title` гри, яку користувач додає через форму.
Тестовий рядок для всіх перевірок:

```html
<img src=x onerror="alert('XSS')">
```

### 1. Місця, де дані потрапляють у DOM (кроки 1 і 5)

У коді немає жодного `innerHTML`, `v-html`, `insertAdjacentHTML`, `document.write` чи `eval`.
Ще в практикумі 7 картки створювались через `createElement` і `textContent` (`innerHTML = ''` лише
очищав список), а з практикуму 10
весь рендер іде через шаблони Vue. Інтерполяція `{{ }}` у Vue записує значення як текст
(`textContent`), тому HTML у даних не виконується.

| Де | Які дані | Джерело | Як виводиться | Висновок |
|---|---|---|---|---|
| `script.js`, компонент `GameCard` | `title`, `genre`, кількість гравців, тривалість | форма, сервер `/api/games`, IndexedDB | `{{ }}` | безпечно |
| `index.html`, «Гра дня» | `gameOfDay.title` | IndexedDB | `{{ }}` | безпечно |
| `index.html`, фільтр жанру | `selectedGenre` | клік по жанру картки | `{{ }}` | безпечно |
| `index.html`, сторінки «Гру не знайдено» / «Сторінку не знайдено» | `currentGameId`, `currentPath` | **адреса сторінки** (`location.hash`) | `{{ }}` | безпечно |
| `index.html`, повідомлення | `formError`, `apiError`, `dbError`, `infoMessage` | лише власні рядки застосунку | `{{ }}` | безпечно |
| `script.js`, `removeGame` | `game.title` | IndexedDB | `confirm()` (показує лише текст) | безпечно |
| `script.js`, посилання на картку | `id` | IndexedDB | `:href="'#/games/' + id"` | безпечно: адреса завжди починається з `#/`, тому `javascript:` неможливий |

### 2. Перевірка XSS «до» і «після» (кроки 2-4)

| Перевірка | До (коміт `c4064fc`) | Після |
|---|---|---|
| Додати гру з назвою-тестовим рядком через форму | alert **немає**: на картці видно сам рядок, в Elements лежить текст `&lt;img ...&gt;` | так само |
| Відкрити `#/games/<img src=x onerror="alert('XSS')">` | alert **немає**: рядок видно як текст | так само |
| Та сама назва через `innerHTML`, тобто типова помилка з теорії (код нижче, у Console) | **alert спрацьовує** | alert **немає**. У Console: `Executing inline event handler violates the following Content Security Policy directive 'script-src ...'. The action has been blocked.` |

Код для третьої перевірки (вставити в Console DevTools):

```js
const div = document.createElement('div');
div.innerHTML = `<h3>${'<img src=x onerror="alert(\'XSS\')">'}</h3>`;
document.body.append(div);
```

Висновок: поле `title` у застосунку вже було захищене, бо Vue екранує `{{ }}`. Реальна вразливість
полягала в тому, що сторінка не мала **жодного другого рубежу захисту**: досить було одного місця з
`innerHTML` чи `v-html` (або підміненого скрипта з CDN), щоб виконати будь-який код із доступом до
localStorage та IndexedDB. Після виправлення CSP блокує inline-обробники та inline-скрипти, навіть
якщо HTML потрапить у DOM.

### 3. Знайдені вразливості та виправлення

1. **Vue з CDN без фіксованої версії та без перевірки цілісності** (`index.html`).
   Адреса `https://unpkg.com/vue@3/...` щоразу віддавала найновішу версію 3.x, і браузер ніяк не
   перевіряв, що файл справжній. Сторонній скрипт має повний доступ до сторінки та сховищ.
   *Виправлено:* закріплено версію `vue@3.5.47`, додано `integrity="sha384-..."` (Subresource Integrity)
   і `crossorigin="anonymous"`. Якщо файл на CDN змінять, браузер його не виконає.
2. **Немає Content Security Policy** (`index.html`).
   *Виправлено:* додано `<meta http-equiv="Content-Security-Policy">`: скрипти дозволено лише з
   власного origin і `unpkg.com`, inline-скрипти й обробники `on...` заборонені, `object-src 'none'`,
   `base-uri 'self'`, `form-action 'self'`, запити `fetch` лише на власний сервер.
   Inline-атрибути `style="..."` з `index.html` перенесено в класи `css/style.css`, бо CSP їх теж блокує.
3. **Сервер не надсилав заголовків безпеки** (`server/server.js`).
   *Виправлено:* `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` і
   `Content-Security-Policy: frame-ancestors 'none'` (захист від clickjacking; через `<meta>` цю
   директиву задати неможливо), `Referrer-Policy: strict-origin-when-cross-origin`.
4. **Довжина назви не обмежувалась** (`index.html`, `db.js`).
   *Виправлено:* `maxlength="60"` у формі та функція `limitText` у `normalizeGame`. Дані зі сховища
   обрізаються під час читання, бо localStorage та IndexedDB може змінити будь-хто через DevTools.
   Від XSS це не захищає (короткий рядок теж буває шкідливим), але не дає записати у сховище
   величезні рядки.

### 4. Дані в localStorage та IndexedDB (крок 6)

| Сховище | Ключ / store | Вміст |
|---|---|---|
| localStorage | `boardGames` | резервна копія масиву ігор (JSON) |
| localStorage | `boardGamesMigrated` | прапорець `"true"` одноразової міграції |
| IndexedDB | `BoardGamesDB` → `games` | `id`, `title`, `minPlayers`, `maxPlayers`, `duration`, `genre`, `owned`, `completed`, `addedAt` |
| sessionStorage, cookies | - | порожні |

Висновок: чутливих даних немає. Ні паролів, ні токенів, ні персональних даних, лише назви ігор
і їхні характеристики. Зайвих полів немає. Список ігор дублюється в localStorage як резервна копія
на випадок недоступності IndexedDB. Для цього домену це прийнятно, але в застосунку з особистими
даними кожна копія розширювала б поверхню атаки. Обидва сховища не зашифровані й доступні
будь-якому скрипту на сторінці, тому важливо не виконувати чужий код (SRI і CSP) і вважати
прочитані дані недовіреними (`normalizeGame`, виведення лише через `{{ }}`).

### 5. Захардкоджені секрети (крок 7)

Ключів, токенів і паролів немає ні в коді, ні в історії git. Застосунок звертається лише до
власного сервера за відносною адресою `/api/games`, а JSONPlaceholder у практикумі 9 працював
без ключа.

### 6. HTTPS при розгортанні (крок 8)

- Під час розробки застосунок працює на `http://localhost:3000`. Браузер вважає localhost безпечним
  контекстом, тому HTTPS тут не потрібен.
- Для фінальної здачі застосунок розгортається на **Render** (Web Service: коренева тека `server`,
  команда `npm start`). Render видає HTTPS-сертифікат автоматично, а порт сервер уже бере зі
  змінної `PORT`. GitHub Pages / Netlify роздають лише статику, тому `/api/games` там не працював би
  без окремого бекенду.
- API викликається за відносною адресою з того самого origin, тож на HTTPS-сторінці не буде
  mixed content. Зовнішні ресурси (Google Fonts, unpkg) уже підключено по `https://`.

### 7. Що свідомо залишилось

- `'unsafe-eval'` у CSP: Vue компілює шаблони прямо в браузері через `new Function`. Прибрати його
  можна лише збіркою (Vite) з попередньо скомпільованими шаблонами.
- Підключено dev-збірку Vue (`vue.global.js`) заради Vue Devtools. Для публікації варто перейти на
  `vue.global.prod.js` з новим хешем `integrity`.
- Google Fonts: браузер надсилає запит на сервери Google (видно IP користувача). Повністю
  прибрати сторонні запити можна, якщо зберігати шрифти локально.
