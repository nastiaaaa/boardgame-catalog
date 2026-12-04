//Обрано фреймворк Vue 3, оскільки його можна підключити одним тегом <script> через CDN 
// без Babel та кроку збірки, а директиви v-for та $emit роблять код шаблонів 
// максимально лаконічним і зрозумілим.

//URL ендпоінта
const API_URL = 'https://jsonplaceholder.typicode.com/todos?userId=1';

const GameCard = {
    props: {
        id: { type: Number, required: true },
        title: { type: String, required: true },
        minPlayers: { type: Number, required: true },
        maxPlayers: { type: Number, required: true },
        duration: { type: Number, default: 0 },
        genre: { type: String, required: true },
        owned: { type: Boolean, default: false },
        completed: { type: Boolean, default: false },
        isGameOfDay: { type: Boolean, default: false } //true - картка «гра дня» (pulse-анімація)
    },
    emits: ['filter', 'toggle-played', 'toggle-owned', 'delete'],
    computed: {
        //Локальна перевірка, чи підходить гра для 4 гравців
        fitsFourPlayers() {
            return 4 >= this.minPlayers && 4 <= this.maxPlayers;
        }
    },
    template: `
        <article class="game-card" :class="{ fits: fitsFourPlayers, played: completed, 'game-of-day': isGameOfDay }">
            <span v-if="isGameOfDay" class="day-badge">🎲 Гра дня</span>
            <h3>{{ title }}</h3>
            <p 
                class="game-genre" 
                @click="$emit('filter', genre)"
                title="Натисніть, щоб відфільтрувати за цим жанром"
            >
                Жанр: <span>{{ genre }}</span>
            </p>
            <div class="badges">
                <span class="player-badge">{{ minPlayers }}-{{ maxPlayers }} гравців</span>
                <span v-if="duration" class="player-badge duration-badge">⏱ {{ duration }} хв</span>
            </div>
            <p class="game-status">
                {{ completed ? '✅ Вже зіграно' : '❌ Ще не зіграно' }}
            </p>
            <p class="game-owned">
                {{ owned ? '📦 Є в колекції' : '🛒 Немає в колекції' }}
            </p>
            <div class="card-actions">
                <button type="button" class="btn-card btn-played" @click="$emit('toggle-played', id)">
                    {{ completed ? 'Зняти «зіграно»' : 'Позначити зіграною' }}
                </button>
                <button type="button" class="btn-card" @click="$emit('toggle-owned', id)">
                    {{ owned ? 'Прибрати з колекції' : 'Додати в колекцію' }}
                </button>
                <button type="button" class="btn-card btn-delete" @click="$emit('delete', id)" title="Видалити гру">
                    🗑 Видалити
                </button>
            </div>
        </article>
    `
};

//Позиції карток до зміни списку (для плавного зникнення картки при фільтрації)
const cardPositions = new Map();

//Створення головного Vue-застосунку
const app = Vue.createApp({
    components: {
        GameCard
    },
    //Реактивний стан застосунку
    data() {
        return {
            games: [],
            selectedPlayers: 'all',
            selectedGenre: '',
            isLoading: false,
            apiError: '',
            formError: '',
            dbError: '',        //повідомлення, якщо IndexedDB недоступна
            infoMessage: '',    //повідомлення про міграцію тощо
            useIndexedDB: false, //true - дані читаються з IndexedDB, false - з localStorage
            animationPaused: false, //true - pulse-анімація «гри дня» на паузі (animation-play-state)
            newGame: {
                title: '',
                minPlayers: null,
                maxPlayers: null,
                duration: null,
                genre: '',
                owned: false
            }
        };
    },
    //Обчислювані властивості для автоматичної фільтрації списку
    computed: {
        filteredGames() {
            return this.games.filter(game => {
                //Фільтр за кількістю гравців
                const matchesPlayers = this.selectedPlayers === 'all' || 
                    (Number(this.selectedPlayers) >= game.minPlayers && Number(this.selectedPlayers) <= game.maxPlayers);
                
                //Фільтр за жанром (активується кліком по жанру в GameCard)
                const matchesGenre = !this.selectedGenre || game.genre === this.selectedGenre;

                return matchesPlayers && matchesGenre;
            });
        },

        //«Гра дня» обирається з реальних даних каталогу (масив games з IndexedDB):
        //кандидати - ще не зіграні ігри (якщо зіграно все - весь список).
        //Номер дня однаковий протягом доби, тому гра не змінюється при перезавантаженні,
        //а коли користувач позначає її зіграною - підсвічування переходить на іншу гру.
        gameOfDay() {
            const notPlayed = this.games.filter(game => !game.completed);
            const candidates = notPlayed.length ? notPlayed : this.games;
            if (candidates.length === 0) return null;

            const dayNumber = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
            return candidates[dayNumber % candidates.length];
        },

        storageLabel() {
            return this.useIndexedDB
                ? `IndexedDB (${DB_NAME} → ${STORE_NAME})`
                : 'localStorage (резервний режим)';
        }
    },

    watch: {
        //Watcher спрацьовує до перемальовування списку, тому тут запам'ятовуємо
        //позиції всіх карток. У хуку before-leave вимірювати вже пізно: картки, що
        //зникають, стають position: absolute по черзі, і сусідні встигають зсунутися
        filteredGames() {
            cardPositions.clear();
            document.querySelectorAll('#games-list > .game-card').forEach(el => {
                cardPositions.set(el, {
                    left: el.offsetLeft,
                    top: el.offsetTop,
                    width: el.offsetWidth,
                    height: el.offsetHeight
                });
            });
        }
    },

    methods: {
        //Обробник події filter(genre) від дочірнього компонента GameCard
        filterByGenre(genre) {
            //Повторний клік по тому ж жанру скидає фільтр, інакше - встановлює новий
            this.selectedGenre = (this.selectedGenre === genre) ? '' : genre;
        },

        //Хук transition-group перед зникненням картки: фіксуємо її розмір і позицію,
        //бо в класі card-leave-active вона стає position: absolute (виходить із сітки),
        //а решта карток плавно переїжджає на її місце (клас card-move)
        fixCardPosition(el) {
            const pos = cardPositions.get(el);
            if (!pos) return;
            el.style.width = `${pos.width}px`;
            el.style.height = `${pos.height}px`;
            el.style.left = `${pos.left}px`;
            el.style.top = `${pos.top}px`;
        },

        //Сортування: щойно додані ігри - зверху, ігри з API - за id
        sortGames(items) {
            return items.slice().sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || a.id - b.id);
        },

        //Джерело даних для рендеру - результат await getAllItems()
        async refreshGames() {
            if (this.useIndexedDB) {
                const items = await getAllItems();
                this.games = this.sortGames(items);
            }
            //Синхронна резервна копія в localStorage після кожної зміни
            saveToLocalStorage(this.games.map(normalizeGame));
        },

        //Ініціалізація сховища під час монтування
        async initStorage() {
            try {
                //Відкриття бази (створення object store при першому запуску)
                await openDB();
                this.useIndexedDB = true;

                //Одноразове перенесення даних із localStorage
                const migrated = await migrateFromLocalStorage();
                if (migrated > 0) {
                    this.infoMessage = `Перенесено ${migrated} ігор з localStorage в IndexedDB.`;
                }

                await this.refreshGames();
            } catch (error) {
                //IndexedDB недоступна - зрозуміле повідомлення + робота через localStorage
                console.error('Помилка відкриття IndexedDB:', error);
                this.useIndexedDB = false;
                this.dbError = 'Локальна база даних (IndexedDB) недоступна - можливо, увімкнено режим ' +
                    'приватного перегляду. Дані тимчасово зберігатимуться в localStorage.';
                this.games = this.sortGames(loadFromLocalStorage().map(normalizeGame));
            }

            //Перший запуск: сховище порожнє - завантажуємо стартовий список з API
            if (this.games.length === 0) {
                await this.loadData();
            }
        },

        //Завантаження даних з API
        async loadData() {
            this.isLoading = true;
            this.apiError = '';

            try {
                const response = await fetch(API_URL);
                if (!response.ok) {
                    throw new Error(`Сервер відповів кодом ${response.status}`);
                }

                const data = await response.json();
                const sampleGenres = ['Стратегічна', 'Сімейна', 'Карткова', 'Дитяча', 'Паті-гейм'];
                const sampleDurations = [30, 45, 60, 90, 120];

                //Кожен об'єкт отримує унікальний id для :key у v-for
                const apiGames = data.map((item, index) => ({
                    id: item.id,
                    title: item.title,
                    completed: item.completed,
                    minPlayers: 2,
                    maxPlayers: 4,
                    duration: sampleDurations[index % sampleDurations.length],
                    owned: index % 2 === 0,
                    //Призначення різноманітних жанрів для зручної перевірки фільтрації за жанром
                    genre: sampleGenres[index % sampleGenres.length],
                    addedAt: 0
                }));

                //Додаємо лише ті ігри, яких ще немає в сховищі
                const existingIds = new Set(this.games.map(game => game.id));
                const newGames = apiGames.filter(game => !existingIds.has(game.id));

                if (this.useIndexedDB) {
                    await addItems(newGames);
                } else {
                    this.games = this.sortGames([...this.games, ...newGames]);
                }
                await this.refreshGames();
            } catch (error) {
                this.apiError = 'Не вдалося завантажити ігри. Перевірте з\'єднання з інтернетом або спробуйте пізніше.';
                console.error('Деталі помилки:', error);
            } finally {
                this.isLoading = false;
            }
        },

        //Збереження (створення або оновлення) однієї гри
        async saveGame(game) {
            const plainGame = normalizeGame(game); //звичайний об'єкт без Vue Proxy
            if (this.useIndexedDB) {
                await updateItem(plainGame); //put: той самий id -> оновлення без дубліката
            } else {
                const index = this.games.findIndex(item => item.id === plainGame.id);
                if (index === -1) {
                    this.games.unshift(plainGame);
                } else {
                    this.games.splice(index, 1, plainGame);
                }
            }
            await this.refreshGames();
        },

        //Перемикання статусу «зіграно»
        async togglePlayed(id) {
            const game = this.games.find(item => item.id === id);
            if (!game) return;
            try {
                await this.saveGame({ ...game, completed: !game.completed });
            } catch (error) {
                console.error('Не вдалося оновити гру:', error);
                this.dbError = 'Не вдалося зберегти зміну статусу гри.';
            }
        },

        //Перемикання «є в колекції»
        async toggleOwned(id) {
            const game = this.games.find(item => item.id === id);
            if (!game) return;
            try {
                await this.saveGame({ ...game, owned: !game.owned });
            } catch (error) {
                console.error('Не вдалося оновити гру:', error);
                this.dbError = 'Не вдалося зберегти зміну гри.';
            }
        },

        //Видалення гри зі сховища та зі списку на екрані
        async removeGame(id) {
            const game = this.games.find(item => item.id === id);
            if (!game || !confirm(`Видалити гру «${game.title}»?`)) return;
            try {
                if (this.useIndexedDB) {
                    await deleteItem(id);
                } else {
                    this.games = this.games.filter(item => item.id !== id);
                }
                await this.refreshGames();
            } catch (error) {
                console.error('Не вдалося видалити гру:', error);
                this.dbError = 'Не вдалося видалити гру.';
            }
        },

        //Додавання нової гри в реактивний масив
        async addGame() {
            if (this.newGame.minPlayers > this.newGame.maxPlayers) {
                this.formError = 'Помилка: Мінімальна кількість гравців не може бути більшою за максимальну!';
                return;
            }

            this.formError = '';

            try {
                await this.saveGame({
                    id: Date.now(), //Унікальний id - ключ запису в IndexedDB
                    title: this.newGame.title,
                    minPlayers: this.newGame.minPlayers,
                    maxPlayers: this.newGame.maxPlayers,
                    duration: this.newGame.duration || 0,
                    genre: this.newGame.genre,
                    owned: this.newGame.owned,
                    completed: false,
                addedAt: Date.now()
            });
            } catch (error) {
                console.error('Не вдалося додати гру:', error);
                this.formError = 'Не вдалося зберегти гру в локальному сховищі.';
                return;
            }

            // Скидання фільтрів та очищення форми
            this.selectedPlayers = 'all';
            this.selectedGenre = '';
            this.newGame = {
                title: '',
                minPlayers: null,
                maxPlayers: null,
                duration: null,
                genre: '',
                owned: false
            };
        }
    },
    //Первинне завантаження даних при монтуванні компонента
    mounted() {
        this.initStorage();
    }
})
app.config.devtools = true;
app.mount('#app');