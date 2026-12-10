# HashFarm — демо

Telegram Mini App в стиле майнинг-фермы. **Демо для конкурса: все деньги игровые**, пополнение и вывод имитируются, надпись «ДЕМО» остаётся на месте.

## Быстрый просмотр
Открой `HashFarm-demo.html` в браузере — приложение запустится без сервера.

## Запуск в Telegram
Подробная пошаговая инструкция — в `FAQ.txt`. Коротко:

1. Создай бота у [@BotFather](https://t.me/BotFather) → получи `BOT_TOKEN`.
2. Залей этот репозиторий на GitHub.
3. На [Railway](https://railway.app): New Project → Deploy from GitHub repo.
4. Variables → добавь `BOT_TOKEN`.
5. Settings → Networking → Generate Domain.
6. Открой бота в Telegram, нажми Start, жми кнопку «Открыть HashFarm».

## Локальный запуск
```
npm install
BOT_TOKEN=твой_токен PUBLIC_URL=https://твой-https-адрес npm start
```
Без `BOT_TOKEN` поднимется только веб-страница на `http://localhost:3000`.

## Структура
- `index.html` — приложение целиком (логика, стили, картинки внутри).
- `server.js` — отдаёт страницу и поднимает бота.
- `assets/` — картинки майнеров и иконок на прозрачном фоне.
