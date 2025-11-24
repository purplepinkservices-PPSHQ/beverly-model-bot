const { Client, GatewayIntentBits, Partials, EmbedBuilder } = require("discord.js");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

// ------------------------------------------------------------
// TOKEN
// ------------------------------------------------------------
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error("❌ Kein DISCORD_TOKEN in .env gefunden.");
  process.exit(1);
}

// ------------------------------------------------------------
// MODELS AUS models.js (ID-basiert)
// ------------------------------------------------------------
const models = require("./models.js");

// Hilfsfunktion: Key aus Name
function makeKey(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

// ------------------------------------------------------------
// QUEUE
// ------------------------------------------------------------
const queueFile = path.join(__dirname, "queue.json");
let queue = {};
if (fs.existsSync(queueFile)) {
  try {
    queue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  } catch {
    queue = {};
  }
}
function saveQueue() {
  fs.writeFileSync(queueFile, JSON.stringify(queue, null, 2), "utf8");
}

// ------------------------------------------------------------
// PLANS
// ------------------------------------------------------------
const planFile = path.join(__dirname, "plans.json");
let plans = {};
if (fs.existsSync(planFile)) {
  try {
    plans = JSON.parse(fs.readFileSync(planFile, "utf8"));
  } catch {
    plans = {};
  }
}
function savePlans() {
  fs.writeFileSync(planFile, JSON.stringify(plans, null, 2), "utf8");
}

// ------------------------------------------------------------
// DISCORD CLIENT
// ------------------------------------------------------------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions, // wichtig für Emoji-Menü
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction],
});

// ------------------------------------------------------------
// WEEKLY MOTIVATION
// ------------------------------------------------------------
function randomEveningTime() {
  const hour = 17 + Math.floor(Math.random() * 4); // 17–20
  const minute = Math.floor(Math.random() * 60);
  return { hour, minute };
}

function weeklyMotivationText(model) {
  return `💜 Hey **${model.name}**, bleib dran! Deine Fans lieben deinen Style – du wächst jede Woche! ✨`;
}

function startWeeklyMotivationScheduler(client, guild) {
  models.forEach((model) => {
    const { hour, minute } = randomEveningTime();

    const now = new Date();
    let next = new Date();
    next.setHours(hour, minute, 0, 0);

    if (next < now) next.setDate(next.getDate() + 7);

    const delay = next - now;

    console.log(
      `💌 Weekly Motivation für ${model.name} geplant in ${Math.round(
        delay / 60000
      )} Minuten`
    );

    setTimeout(() => {
      const channel = guild.channels.cache.get(model.uploadChannelId);
      if (channel) {
        channel.send(weeklyMotivationText(model));
      }

      setInterval(() => {
        const channel = guild.channels.cache.get(model.uploadChannelId);
        if (channel) {
          channel.send(weeklyMotivationText(model));
        }
      }, 7 * 24 * 60 * 60 * 1000);
    }, delay);
  });
}

// ------------------------------------------------------------
// RANDOM-AUTOPOSTER
// ------------------------------------------------------------
function randomHours(min, max) {
  return (Math.random() * (max - min) + min) * 60 * 60 * 1000;
}

async function runRandomPoster(model, guild) {
  const key = makeKey(model.name);

  if (!queue[key] || queue[key].length === 0) return;

  const entryIndex = queue[key].findIndex(
    (e) => !e.slot || e.slot.mode === "RANDOM"
  );
  if (entryIndex === -1) return;

  const entry = queue[key][entryIndex];
  const newsChannel = guild.channels.cache.get(model.newsChannelId);
  if (!newsChannel) {
    console.warn(
      `⚠️ RandomPoster: News-Channel für ${model.name} nicht gefunden.`
    );
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle(`🎲 Geplanter Post — ${model.name}`)
    .setDescription(entry.caption || "Neuer geplanter Inhalt!")
    .setColor(0x9966ff)
    .setTimestamp();

  if (entry.image) {
    embed.setImage(entry.image);
  }

  await newsChannel.send({ embeds: [embed] });

  queue[key].splice(entryIndex, 1);
  saveQueue();
}

function startRandomScheduler(model, guild) {
  const loop = async () => {
    await runRandomPoster(model, guild);

    const delay = randomHours(24, 72);
    console.log(
      `🔮 Nächster Random-Check für ${model.name} in ${Math.round(
        delay / 60000
      )} Minuten`
    );

    setTimeout(loop, delay);
  };

  const firstDelay = randomHours(0.2, 0.5);
  setTimeout(loop, firstDelay);
}

// ------------------------------------------------------------
// ZEITPLAN-EINGABE
// ------------------------------------------------------------
const planInputState = new Map(); // userId:channelId -> true

// ------------------------------------------------------------
// EINZIGER MESSAGE HANDLER
// ------------------------------------------------------------
client.on("messageCreate", async (message) => {
  try {
    if (!message.guild) return;
    if (message.author.bot) return;

    const channelId = message.channel.id;

    // Model anhand uploadChannelId finden
    const model = models.find((m) => m.uploadChannelId === channelId);
    if (!model) return;

    const key = makeKey(model.name);
    if (!queue[key]) queue[key] = [];

    const planKey = `${message.author.id}:${channelId}`;

    // 1 — Zeitplan-Eingabe aktiv?
    if (planInputState.has(planKey)) {
      const lines = message.content
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l);

      plans[key] = plans[key] || [];

      const validDays = {
        mo: "MO",
        di: "DI",
        mi: "MI",
        do: "DO",
        fr: "FR",
        sa: "SA",
        so: "SO",
      };

      lines.forEach((line) => {
        const parts = line.split(/\s+/);
        if (parts.length !== 2) return;

        const day = validDays[parts[0].toLowerCase()];
        const time = parts[1];

        if (!day) return;
        if (!/^\d{2}:\d{2}$/.test(time)) return;

        plans[key].push({ day, time });
      });

      savePlans();
      planInputState.delete(planKey);

      await message.reply("📅 Zeitplan gespeichert! 💜");
      return;
    }

    // 2 — Upload mit Attachment?
    if (!message.attachments || message.attachments.size === 0) return;

    const attachment = message.attachments.first();
    const caption = message.content || "";

    queue[key].push({
      image: attachment.url,
      caption,
      added_at: new Date().toISOString(),
      slot: null,
    });
    saveQueue();

    // Emoji-Menü
    const nowEmoji = "⚡";
    const randomEmoji = "🎲";
    const planEmoji = "📅";

    const menu = await message.reply(
      `💜 **Wie soll ich den Upload einplanen, ${model.name}?**\n\n` +
        `${nowEmoji} Sofort posten\n` +
        `${randomEmoji} Random posten\n` +
        `${planEmoji} Zeitplan festlegen`
    );

    await menu.react(nowEmoji);
    await menu.react(randomEmoji);
    await menu.react(planEmoji);

    const filter = (reaction, user) =>
      user.id === message.author.id &&
      [nowEmoji, randomEmoji, planEmoji].includes(reaction.emoji.name);

    menu
      .awaitReactions({ filter, max: 1, time: 60000 })
      .then(async (collected) => {
        if (collected.size === 0) {
          return message.reply("⏳ Abgelaufen. Bitte erneut versuchen.");
        }

        const chosen = collected.first().emoji.name;

        // ⚡ — Sofort posten
        if (chosen === nowEmoji) {
          const news = message.guild.channels.cache.get(model.newsChannelId);
          if (!news) {
            return message.reply("❌ News-Kanal nicht gefunden.");
          }

          const embed = new EmbedBuilder()
            .setTitle(`⚡ Sofort-Post — ${model.name}`)
            .setDescription(caption || "Neuer Inhalt!")
            .setColor(0xff66cc)
            .setTimestamp();

          if (attachment.url) {
            embed.setImage(attachment.url);
          }

          await news.send({ embeds: [embed] });

          // letzten Queue-Eintrag wieder entfernen (wurde sofort gepostet)
          queue[key].pop();
          saveQueue();

          return message.reply("✨ Sofort gepostet!");
        }

        // 🎲 — Random posten
        if (chosen === randomEmoji) {
          queue[key][queue[key].length - 1].slot = { mode: "RANDOM" };
          saveQueue();
          return message.reply(
            "🎲 Wird irgendwann automatisch im Random-Plan gepostet."
          );
        }

        // 📅 — Zeitplan festlegen
        if (chosen === planEmoji) {
          planInputState.set(planKey, true);
          return message.reply(
            "📅 Sende deinen Zeitplan als Text, z.B.:\n" +
              "`MO 19:00`\n`FR 22:30`\n\nMehrere Zeilen sind möglich."
          );
        }
      })
      .catch((err) => {
        console.error("Fehler im Reaction-Collector:", err);
      });
  } catch (err) {
    console.error("Fehler im messageCreate-Handler:", err);
  }
});

// ------------------------------------------------------------
// STARTUP
// ------------------------------------------------------------
client.once("ready", () => {
  console.log(`💜 Beverly ist online als ${client.user.tag}`);

  for (const [guildId, guild] of client.guilds.cache) {
    console.log(`🟣 Aktiv in Guild: ${guild.name}`);

    startWeeklyMotivationScheduler(client, guild);
    models.forEach((model) => startRandomScheduler(model, guild));
  }

  console.log("🚀 Beverly vollständig gestartet.");
});

client.login(TOKEN);