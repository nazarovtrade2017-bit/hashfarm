// HashFarm — демо. Сервер отдаёт мини-апп и поднимает Telegram-бота,
// который открывает приложение кнопкой. Деньги в приложении игровые.
const express = require('express');
const path = require('path');
const TelegramBot = require('node-telegram-bot-api');

const app = express();
app.use(express.static(__dirname));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Веб-сервер запущен на порту ' + PORT));

const token = process.env.BOT_TOKEN;
// Railway сам задаёт RAILWAY_PUBLIC_DOMAIN после первого деплоя.
const publicUrl =
  process.env.PUBLIC_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : null);

if (!token) {
  console.log('BOT_TOKEN не задан — работает только веб-страница, без бота.');
} else if (!publicUrl) {
  console.log('Нет публичного адреса (PUBLIC_URL / RAILWAY_PUBLIC_DOMAIN) — бот не знает, какой URL открывать.');
} else {
  const bot = new TelegramBot(token, { polling: true });
  const webApp = { url: publicUrl };

  // Кнопка меню слева от поля ввода в чате с ботом.
  bot
    .setChatMenuButton({ menu_button: { type: 'web_app', text: 'HashFarm', web_app: webApp } })
    .catch((e) => console.log('setChatMenuButton:', e.message));

  bot.onText(/\/start/, (msg) => {
    bot.sendMessage(
      msg.chat.id,
      'Это демо-версия HashFarm. Все деньги игровые, ничего не списывается. Нажми кнопку, чтобы открыть приложение.',
      { reply_markup: { inline_keyboard: [[{ text: '🚀 Открыть HashFarm (демо)', web_app: webApp }]] } }
    );
  });

  console.log('Бот запущен. Мини-апп: ' + publicUrl);
}
