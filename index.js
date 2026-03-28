require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  ChannelType,
  PermissionsBitField,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  SlashCommandBuilder,
  REST,
  Routes,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
} = require("discord.js");

const sqlite3 = require("sqlite3").verbose();

// =========================
// CONFIG
// =========================
const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const STAFF_ROLE_ID = process.env.STAFF_ROLE_ID;
const NEGOCIACAO_CATEGORY_ID = process.env.TICKET_CATEGORY_ID || "0";
const APPROVAL_CHANNEL_ID = process.env.APPROVAL_CHANNEL_ID;

const OWNER_IDS = [
  "1366608304129703979",
  "966025559928893450"
];
const PANEL_OWNER_IDS = [
  "1366608304129703979",
  "966025559928893450"
];
if (!TOKEN || !CLIENT_ID || !GUILD_ID || !STAFF_ROLE_ID || !APPROVAL_CHANNEL_ID) {
  console.log("❌ Faltam variáveis no .env");
  process.exit(1);
}

// =========================
// BANCO SQLITE
// =========================
const path = require("path");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "database.sqlite");

const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error("❌ Erro ao abrir banco:", err.message);
  } else {
    console.log("✅ Banco SQLite conectado em:", DB_PATH);
  }
});

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS negotiations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aberto',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      closed_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      amount TEXT DEFAULT '',
      price REAL NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'aguardando_pagamento',
      proof_message_id TEXT,
      approval_message_id TEXT,
      game TEXT DEFAULT '',
      player_nick TEXT DEFAULT '',
      player_id TEXT DEFAULT '',
      player_region TEXT DEFAULT '',
      extra_data TEXT DEFAULT '',
      waiting_delivery_data INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      paid_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS bot_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      amount TEXT NOT NULL,
      price REAL NOT NULL,
      active INTEGER DEFAULT 1
    )
  `, [], async () => {
    await seedDefaults();
    await ensureColumns();
  });
});

// =========================
// MIGRAÇÕES
// =========================
async function ensureColumns() {
  const columns = await dbAll(`PRAGMA table_info(orders)`);
  const names = columns.map(c => c.name);

  const addColumnIfMissing = async (columnName, sql) => {
    if (!names.includes(columnName)) {
      await dbRun(sql);
      console.log(`✅ Coluna adicionada: ${columnName}`);
    }
  };

  await addColumnIfMissing("game", `ALTER TABLE orders ADD COLUMN game TEXT DEFAULT ''`);
  await addColumnIfMissing("player_nick", `ALTER TABLE orders ADD COLUMN player_nick TEXT DEFAULT ''`);
  await addColumnIfMissing("player_id", `ALTER TABLE orders ADD COLUMN player_id TEXT DEFAULT ''`);
  await addColumnIfMissing("player_region", `ALTER TABLE orders ADD COLUMN player_region TEXT DEFAULT ''`);
  await addColumnIfMissing("extra_data", `ALTER TABLE orders ADD COLUMN extra_data TEXT DEFAULT ''`);
  await addColumnIfMissing("waiting_delivery_data", `ALTER TABLE orders ADD COLUMN waiting_delivery_data INTEGER DEFAULT 0`);
}

// =========================
// DEFAULTS
// =========================
async function seedDefaults() {
  const defaultConfigs = [
    ["store_title", "🔥 LOJA CDGGS"],
    ["store_description", "Bem-vindo à **Loja CDGGS**.\nCompre seus itens com segurança via **Pix**."],
    ["store_footer", "⚡ Entrega rápida • Atendimento pela negociação"],
    ["pix_key", "fbd13a99-6fd3-4f63-9d1c-d311c3025d95"],
    ["pix_name", "Santos Store"],
    ["pix_qr", ""],
    ["store_color", "FF3B30"],
    ["store_thumbnail", "https://i.imgur.com/fR9Jz14.png"],
    ["store_banner", "https://i.imgur.com/2xwN4gS.jpeg"],
    ["negotiation_panel_thumbnail", "https://i.imgur.com/W2i8f0M.png"],
    ["negotiation_panel_banner", ""],
    ["payment_thumbnail", "https://i.imgur.com/0T9r7hA.png"]
  ];

  for (const [key, value] of defaultConfigs) {
    await dbRun(`INSERT OR IGNORE INTO bot_config (key, value) VALUES (?, ?)`, [key, value]);
  }

  const defaultProducts = [
    ["ff_diam_100", "100 Diamantes", "diamantes", "100", 4.99, 1],
    ["ff_diam_310", "310 Diamantes", "diamantes", "310", 12.99, 1],
    ["ff_diam_520", "520 Diamantes", "diamantes", "520", 18.99, 1],
    ["ff_diam_1060", "1060 Diamantes", "diamantes", "1060", 34.99, 1],
    ["ff_pass_semanal", "Passe Semanal", "passes", "7 dias", 8.99, 1],
    ["ff_pass_mensal", "Passe Mensal", "passes", "30 dias", 24.99, 1],
  ];

  for (const p of defaultProducts) {
    await dbRun(`
      INSERT OR IGNORE INTO products (id, name, category, amount, price, active)
      VALUES (?, ?, ?, ?, ?, ?)
    `, p);
  }
}

// =========================
// CLIENT
// =========================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

// =========================
// HELPERS
// =========================
function isStaff(member) {
  return (
    member.roles.cache.has(STAFF_ROLE_ID) ||
    member.permissions.has(PermissionsBitField.Flags.Administrator)
  );
}

function isOwner(userId) {
  return OWNER_IDS.includes(userId);
}

function formatPrice(value) {
  return `R$ ${Number(value).toFixed(2).replace(".", ",")}`;
}
function canUseAdminPanel(userId) {
  return PANEL_OWNER_IDS.includes(userId);
}
function hexColor(value) {
  try {
    return parseInt(String(value).replace("#", ""), 16);
  } catch {
    return 0xFF3B30;
  }
}

function sanitizeChannelName(name) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

async function getConfig(key) {
  const row = await dbGet(`SELECT value FROM bot_config WHERE key = ?`, [key]);
  return row ? row.value : null;
}

async function setConfig(key, value) {
  await dbRun(`
    INSERT INTO bot_config (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `, [key, value]);
}

async function getAllConfigs() {
  const rows = await dbAll(`SELECT * FROM bot_config`);
  const obj = {};
  for (const row of rows) obj[row.key] = row.value;
  return obj;
}

async function getActiveProducts() {
  return await dbAll(`
    SELECT * FROM products
    WHERE active = 1
    ORDER BY category ASC, price ASC
  `);
}

async function getAllProducts() {
  return await dbAll(`
    SELECT * FROM products
    ORDER BY active DESC, category ASC, price ASC
  `);
}

async function getProductById(productId) {
  return await dbGet(`
    SELECT * FROM products
    WHERE id = ?
    LIMIT 1
  `, [productId]);
}

async function getOpenNegotiation(userId, guildId) {
  return await dbGet(`
    SELECT * FROM negotiations
    WHERE user_id = ? AND guild_id = ? AND status = 'aberto'
    ORDER BY id DESC
    LIMIT 1
  `, [userId, guildId]);
}

async function getNegotiationByChannel(channelId) {
  return await dbGet(`
    SELECT * FROM negotiations
    WHERE channel_id = ? AND status = 'aberto'
    LIMIT 1
  `, [channelId]);
}

async function getLatestOrderByChannel(channelId) {
  return await dbGet(`
    SELECT * FROM orders
    WHERE channel_id = ?
    ORDER BY id DESC
    LIMIT 1
  `, [channelId]);
}

async function getOrderById(orderId) {
  return await dbGet(`
    SELECT * FROM orders
    WHERE id = ?
    LIMIT 1
  `, [orderId]);
}

async function updateOrderStatus(orderId, status) {
  if (status === "pago") {
    await dbRun(`
      UPDATE orders
      SET payment_status = ?, paid_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [status, orderId]);
  } else {
    await dbRun(`
      UPDATE orders
      SET payment_status = ?
      WHERE id = ?
    `, [status, orderId]);
  }
}

// =========================
// EMBEDS
// =========================
async function buildStoreEmbed() {
  const cfg = await getAllConfigs();
  const products = await getActiveProducts();

  const embed = new EmbedBuilder()
    .setTitle(cfg.store_title || "🔥 LOJA CDGGS")
    .setDescription(cfg.store_description || "Loja")
    .setColor(hexColor(cfg.store_color || "FF3B30"))
    .setFooter({ text: cfg.store_footer || "⚡ Entrega rápida • Atendimento pela negociação" });

  if (cfg.store_thumbnail) embed.setThumbnail(cfg.store_thumbnail);
  if (cfg.store_banner) embed.setImage(cfg.store_banner);

  const categories = [...new Set(products.map(p => p.category))];

  for (const cat of categories) {
    const list = products.filter(p => p.category === cat);
    if (!list.length) continue;

    embed.addFields({
      name: `📦 ${cat.charAt(0).toUpperCase() + cat.slice(1)}`,
      value: list.map(p => `**${p.name}** — ${formatPrice(p.price)}`).join("\n").slice(0, 1024),
      inline: false
    });
  }

  embed.addFields({
    name: "🛒 Como comprar?",
    value: "Abra uma **negociação**, escolha seu produto e envie o **comprovante Pix**.",
    inline: false
  });

  return embed;
}

async function buildPaymentEmbed(order) {
  const cfg = await getAllConfigs();

  const embed = new EmbedBuilder()
    .setTitle("💸 PAGAMENTO PIX")
    .setDescription("Faça o pagamento e envie o **comprovante nesta negociação**.")
    .setColor(hexColor(cfg.store_color || "FF3B30"))
    .addFields(
      { name: "🧾 Pedido", value: `#${order.id}`, inline: true },
      { name: "🎮 Produto", value: order.product_name, inline: true },
      { name: "💰 Valor", value: formatPrice(order.price), inline: true },
      { name: "🔑 Chave Pix", value: `\`${cfg.pix_key || "Não configurada"}\`` },
      { name: "👤 Recebedor", value: cfg.pix_name || "Não configurado" },
      { name: "📌 Status", value: "⏳ Aguardando comprovante" }
    )
    .setFooter({ text: "Depois de pagar, envie o comprovante aqui." });

  if (cfg.payment_thumbnail) embed.setThumbnail(cfg.payment_thumbnail);
  if (cfg.pix_qr) embed.setImage(cfg.pix_qr);

  return embed;
}

async function buildApprovalEmbed(order) {
  const cfg = await getAllConfigs();

  return new EmbedBuilder()
    .setTitle("🧾 NOVO COMPROVANTE")
    .setDescription("Um cliente enviou um comprovante para análise.")
    .setColor(hexColor(cfg.store_color || "FF3B30"))
    .addFields(
      { name: "🧾 Pedido", value: `#${order.id}`, inline: true },
      { name: "👤 Cliente", value: `<@${order.user_id}>`, inline: true },
      { name: "🎮 Produto", value: order.product_name, inline: true },
      { name: "💰 Valor", value: formatPrice(order.price), inline: true },
      { name: "🎯 Jogo", value: order.game || "Não informado", inline: true },
      { name: "🧍 Nick", value: order.player_nick || "Não informado", inline: true },
      { name: "🆔 ID", value: order.player_id || "Não informado", inline: true },
      { name: "🌍 Região/Servidor", value: order.player_region || "Não informado", inline: true },
      { name: "📝 Extras", value: order.extra_data || "Nenhum", inline: false },
      { name: "📍 Negociação", value: `<#${order.channel_id}>`, inline: true },
      { name: "📌 Status", value: order.payment_status, inline: true }
    )
    .setFooter({ text: "Aprove ou recuse o pagamento abaixo." });
}

async function buildAdminPanelEmbed() {
  const cfg = await getAllConfigs();
  const products = await getAllProducts();

  return new EmbedBuilder()
    .setTitle("⚙️ PAINEL ADMINISTRATIVO")
    .setDescription("Gerencie a loja, embeds, imagens, Pix e produtos.")
    .setColor(hexColor(cfg.store_color || "FF3B30"))
    .addFields(
      { name: "🏪 Título da Loja", value: cfg.store_title || "Não definido" },
      { name: "📝 Descrição", value: cfg.store_description || "Não definida" },
      { name: "📎 Rodapé", value: cfg.store_footer || "Não definido" },
      { name: "🔑 Chave Pix", value: cfg.pix_key || "Não definida" },
      { name: "👤 Recebedor", value: cfg.pix_name || "Não definido" },
      { name: "🖼️ QR Code Pix", value: cfg.pix_qr || "Nenhum" },
      { name: "🎨 Cor", value: `#${cfg.store_color || "FF3B30"}` },
      { name: "🖼️ Thumbnail Loja", value: cfg.store_thumbnail || "Nenhuma" },
      { name: "🖼️ Banner Loja", value: cfg.store_banner || "Nenhum" },
      {
        name: "📦 Produtos",
        value: products.length
          ? products.map(p => `${p.active ? "🟢" : "🔴"} ${p.name} — ${formatPrice(p.price)} (${p.category})`).join("\n").slice(0, 1024)
          : "Nenhum produto"
      }
    );
}

// =========================
// NEGOCIAÇÃO
// =========================
async function createNegotiation(guild, user) {
  const existing = await getOpenNegotiation(user.id, guild.id);
  if (existing) {
    const existingChannel = guild.channels.cache.get(existing.channel_id);
    if (existingChannel) return { channel: existingChannel, alreadyExists: true };
  }

  const countRow = await dbGet(`SELECT COUNT(*) as total FROM negotiations`);
  const negotiationNumber = (countRow.total + 1).toString().padStart(2, '0');
  const channelName = `negociacao-${negotiationNumber}`;

  const staffRole = guild.roles.cache.get(STAFF_ROLE_ID);
  const category = NEGOCIACAO_CATEGORY_ID && NEGOCIACAO_CATEGORY_ID !== "0"
    ? guild.channels.cache.get(NEGOCIACAO_CATEGORY_ID)
    : null;

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    {
      id: user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks,
      ],
    },
  ];

  if (staffRole) {
    overwrites.push({
      id: staffRole.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.ManageMessages,
        PermissionsBitField.Flags.EmbedLinks,
      ],
    });
  }

  const channelData = {
    name: channelName,
    type: ChannelType.GuildText,
    permissionOverwrites: overwrites,
  };

  if (category && category.type === ChannelType.GuildCategory) {
    channelData.parent = category.id;
  }

  const channel = await guild.channels.create(channelData);

  await dbRun(`
    INSERT INTO negotiations (user_id, guild_id, channel_id, status)
    VALUES (?, ?, ?, 'aberto')
  `, [user.id, guild.id, channel.id]);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("close_negotiation")
      .setLabel("Fechar Negociação")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );

  await channel.send({
    content: `🛒 Olá <@${user.id}>! Bem-vindo à **Loja CDGGS**.\nSua negociação é a **#${negotiationNumber}**.`,
    components: [row],
  });

  await sendStorePanel(channel);

  return { channel, alreadyExists: false };
}

// =========================
// LOJA
// =========================
async function sendStorePanel(channel) {
  const products = await getActiveProducts();
  const embed = await buildStoreEmbed();

  if (!products.length) {
    return channel.send({
      embeds: [embed],
      content: "⚠️ Nenhum produto ativo cadastrado no momento."
    });
  }

  const options = products.map(p => ({
    label: p.name.slice(0, 100),
    description: `${formatPrice(p.price)} • ${p.category}`,
    value: p.id,
    emoji: "🛒"
  })).slice(0, 25);

  const menu = new StringSelectMenuBuilder()
    .setCustomId("select_product")
    .setPlaceholder("🛒 Escolha um produto...")
    .addOptions(options);

  const row = new ActionRowBuilder().addComponents(menu);

  await channel.send({
    embeds: [embed],
    components: [row]
  });
}

async function sendProofToApprovalChannel(proofMessage, order) {
  const approvalChannel = await client.channels.fetch(APPROVAL_CHANNEL_ID).catch(() => null);
  if (!approvalChannel) return;

  const embed = await buildApprovalEmbed(order);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`approve_${order.id}`)
      .setLabel("Aprovar")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`reject_${order.id}`)
      .setLabel("Recusar")
      .setEmoji("❌")
      .setStyle(ButtonStyle.Danger)
  );

  const files = proofMessage.attachments.size
    ? [...proofMessage.attachments.values()].map(a => a.url)
    : [];

  const sent = await approvalChannel.send({
    content: `📥 Novo comprovante do pedido **#${order.id}**`,
    embeds: [embed],
    files,
    components: [row],
  });

  await dbRun(`
    UPDATE orders
    SET approval_message_id = ?
    WHERE id = ?
  `, [sent.id, order.id]);
}

// =========================
// SLASH COMMANDS
// =========================
const commands = [
  new SlashCommandBuilder().setName("ping").setDescription("Testa o bot"),
  new SlashCommandBuilder().setName("setup-negociacao").setDescription("Envia o painel de negociação"),
  new SlashCommandBuilder().setName("shop").setDescription("Mostra a loja"),
  new SlashCommandBuilder().setName("fechar").setDescription("Fecha a negociação atual"),
  new SlashCommandBuilder().setName("pedidos").setDescription("Lista pedidos recentes (staff)"),
].map(cmd => cmd.toJSON());

// =========================
// READY
// =========================
client.once("ready", async () => {
  console.log(`✅ Bot online como ${client.user.tag}`);

  try {
    await client.user.setUsername("Loja CDGGS");
    console.log("🏷️ Nome alterado para: Loja CDGGS");
  } catch (err) {
    console.error("⚠️ Não foi possível mudar o nome:", err.message);
  }

  try {
    const rest = new REST({ version: "10" }).setToken(TOKEN);

    await rest.put(
      Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
      { body: commands }
    );

    console.log("✅ Slash commands registrados com sucesso.");
  } catch (err) {
    console.error("❌ Erro ao registrar slash commands:", err);
  }
});

// =========================
// INTERAÇÕES
// =========================
client.on("interactionCreate", async (interaction) => {
  try {
    // =======================
    // SLASH COMMANDS
    // =======================
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "ping") {
        return interaction.reply({ content: "🏓 Pong!", ephemeral: true });
      }

      if (interaction.commandName === "setup-negociacao") {
        if (!isStaff(interaction.member)) {
          return interaction.reply({ content: "❌ Você não tem permissão.", ephemeral: true });
        }

        const cfg = await getAllConfigs();

        const embed = new EmbedBuilder()
          .setTitle("🛒 CENTRAL DE NEGOCIAÇÃO")
          .setDescription("Clique abaixo para abrir uma **negociação de compra ou suporte**.")
          .setColor(hexColor(cfg.store_color || "5865F2"))
          .setFooter({ text: "💬 Atendimento rápido e seguro" });

        if (cfg.negotiation_panel_thumbnail) embed.setThumbnail(cfg.negotiation_panel_thumbnail);
        if (cfg.negotiation_panel_banner) embed.setImage(cfg.negotiation_panel_banner);

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("open_negotiation")
            .setLabel("Abrir Negociação")
            .setEmoji("🛒")
            .setStyle(ButtonStyle.Success)
        );

        return interaction.reply({ embeds: [embed], components: [row] });
      }

      if (interaction.commandName === "shop") {
        await sendStorePanel(interaction.channel);
        return interaction.reply({ content: "✅ Loja enviada neste canal.", ephemeral: true });
      }

      if (interaction.commandName === "fechar") {
        const negotiation = await getNegotiationByChannel(interaction.channel.id);
        if (!negotiation) {
          return interaction.reply({ content: "❌ Este canal não é uma negociação aberta.", ephemeral: true });
        }

        if (interaction.user.id !== negotiation.user_id && !isStaff(interaction.member)) {
          return interaction.reply({ content: "❌ Você não pode fechar esta negociação.", ephemeral: true });
        }

        await dbRun(`UPDATE negotiations SET status = 'fechado', closed_at = CURRENT_TIMESTAMP WHERE id = ?`, [negotiation.id]);

        await interaction.reply("🔒 Negociação será fechada em 5 segundos...");
        setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
        return;
      }

      if (interaction.commandName === "pedidos") {
        if (!isStaff(interaction.member)) {
          return interaction.reply({ content: "❌ Você não tem permissão.", ephemeral: true });
        }

        const orders = await dbAll(`SELECT * FROM orders ORDER BY id DESC LIMIT 10`);
        if (!orders.length) {
          return interaction.reply({ content: "Nenhum pedido encontrado.", ephemeral: true });
        }

        const text = orders.map(o =>
          `#${o.id} | <@${o.user_id}> | ${o.product_name} | ${formatPrice(o.price)} | ${o.payment_status} | ${o.game || "sem jogo"} | ${o.player_nick || "sem nick"} | ${o.player_id || "sem id"}`
        ).join("\n");

        return interaction.reply({ content: text.slice(0, 2000), ephemeral: true });
      }
    }

    // =======================
    // SELECT MENU
    // =======================
    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === "select_product") {
        await interaction.deferReply({ ephemeral: true });

        const productId = interaction.values[0];
        const product = await getProductById(productId);

        if (!product) {
          return interaction.editReply({ content: "❌ Produto não encontrado." });
        }

        const result = await dbRun(`
          INSERT INTO orders (
            user_id, guild_id, channel_id,
            product_id, product_name, amount, price, payment_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'aguardando_pagamento')
        `, [
          interaction.user.id,
          interaction.guild.id,
          interaction.channel.id,
          product.id,
          product.name,
          product.amount,
          product.price
        ]);

        const order = await getOrderById(result.lastID);
        const cfg = await getAllConfigs();

        await interaction.editReply({ content: `✅ Você selecionou: **${product.name}**` });

        const embedPix = new EmbedBuilder()
          .setTitle("💸 PAGAMENTO VIA PIX")
          .setColor(hexColor(cfg.store_color || "FF3B30"))
          .setDescription(`Você está comprando **${product.name}**.\nValor: **${formatPrice(product.price)}**`)
          .addFields(
            { name: "🔑 Chave Pix", value: `\`${cfg.pix_key || "Não configurada"}\`` },
            { name: "👤 Titular", value: cfg.pix_name || "Não configurado", inline: true },
            { name: "📦 Pedido", value: `#${order.id}`, inline: true },
            { name: "📸 Próximo Passo", value: "Envie o **PRINT DO COMPROVANTE** aqui no chat para prosseguir." }
          );

        if (cfg.pix_qr) embedPix.setImage(cfg.pix_qr);

        await interaction.channel.send({ embeds: [embedPix] });
      }

      if (interaction.customId === "admin_select_product_edit") {
        if (!isOwner(interaction.user.id)) {
          return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });
        }

        const productId = interaction.values[0];
        const product = await getProductById(productId);

        if (!product) {
          return interaction.reply({ content: "❌ Produto não encontrado.", ephemeral: true });
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_edit_product_${product.id}`)
          .setTitle("Editar Produto");

        const input1 = new TextInputBuilder()
          .setCustomId("prod_name")
          .setLabel("Nome do produto")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setValue(product.name);

        const input2 = new TextInputBuilder()
          .setCustomId("prod_category")
          .setLabel("Categoria")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setValue(product.category);

        const input3 = new TextInputBuilder()
          .setCustomId("prod_amount")
          .setLabel("Quantidade / detalhe")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setValue(product.amount);

        const input4 = new TextInputBuilder()
          .setCustomId("prod_price")
          .setLabel("Preço")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setValue(String(product.price));

        modal.addComponents(
          new ActionRowBuilder().addComponents(input1),
          new ActionRowBuilder().addComponents(input2),
          new ActionRowBuilder().addComponents(input3),
          new ActionRowBuilder().addComponents(input4)
        );

        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_select_product_delete") {
        if (!isOwner(interaction.user.id)) {
          return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });
        }

        const productId = interaction.values[0];
        const product = await getProductById(productId);

        if (!product) {
          return interaction.reply({ content: "❌ Produto não encontrado.", ephemeral: true });
        }

        await dbRun(`UPDATE products SET active = 0 WHERE id = ?`, [product.id]);

        return interaction.reply({
          content: `🗑️ Produto **${product.name}** desativado com sucesso.`,
          ephemeral: true
        });
      }
    }

    // =======================
    // BOTÕES
    // =======================
    if (interaction.isButton()) {
      if (interaction.customId === "open_negotiation") {
        await interaction.deferReply({ ephemeral: true });

        try {
          const result = await createNegotiation(interaction.guild, interaction.user);

          if (result.alreadyExists) {
            return interaction.editReply({
              content: `⚠️ Você já tem uma negociação aberta: ${result.channel}`
            });
          }

          return interaction.editReply({
            content: `✅ Sua negociação foi aberta: ${result.channel}`
          });
        } catch (err) {
          console.error("❌ Erro ao abrir negociação:", err);
          return interaction.editReply({
            content: "❌ Não consegui abrir sua negociação. Verifique permissões do bot."
          });
        }
      }

      if (interaction.customId === "close_negotiation") {
        const negotiation = await getNegotiationByChannel(interaction.channel.id);
        if (!negotiation) {
          return interaction.reply({ content: "❌ Este canal não é uma negociação aberta.", ephemeral: true });
        }

        if (interaction.user.id !== negotiation.user_id && !isStaff(interaction.member)) {
          return interaction.reply({ content: "❌ Você não pode fechar esta negociação.", ephemeral: true });
        }

        await dbRun(`UPDATE negotiations SET status = 'fechado', closed_at = CURRENT_TIMESTAMP WHERE id = ?`, [negotiation.id]);

        await interaction.reply("🔒 Negociação será fechada em 5 segundos...");
        setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
        return;
      }

      if (interaction.customId.startsWith("approve_")) {
        if (!isStaff(interaction.member) && !isOwner(interaction.user.id)) {
          return interaction.reply({ content: "❌ Você não tem permissão.", ephemeral: true });
        }

        const orderId = interaction.customId.replace("approve_", "");
        const order = await getOrderById(orderId);

        if (!order) {
          return interaction.reply({ content: "❌ Pedido não encontrado.", ephemeral: true });
        }

        await updateOrderStatus(order.id, "pago");

        const guild = client.guilds.cache.get(order.guild_id);
        if (guild) {
          const channel = guild.channels.cache.get(order.channel_id);
          if (channel) {
            await channel.send(
              `✅ <@${order.user_id}>, seu pagamento do pedido **#${order.id}** foi **APROVADO**!\n\n🎮 **Jogo:** \`${order.game || "não informado"}\`\n🧍 **Nick:** \`${order.player_nick || "não informado"}\`\n🆔 **ID:** \`${order.player_id || "não informado"}\`\n🌍 **Região/Servidor:** \`${order.player_region || "não informado"}\`\n📦 Sua entrega será feita em breve.`
            );
          }
        }

        return interaction.update({
          content: `✅ Pedido #${order.id} aprovado por <@${interaction.user.id}>`,
          embeds: interaction.message.embeds,
          components: [],
        });
      }

      if (interaction.customId.startsWith("reject_")) {
        if (!isStaff(interaction.member) && !isOwner(interaction.user.id)) {
          return interaction.reply({ content: "❌ Você não tem permissão.", ephemeral: true });
        }

        const orderId = interaction.customId.replace("reject_", "");
        const order = await getOrderById(orderId);

        if (!order) {
          return interaction.reply({ content: "❌ Pedido não encontrado.", ephemeral: true });
        }

        await updateOrderStatus(order.id, "recusado");

        const guild = client.guilds.cache.get(order.guild_id);
        if (guild) {
          const channel = guild.channels.cache.get(order.channel_id);
          if (channel) {
            await channel.send(`❌ <@${order.user_id}>, seu comprovante do pedido **#${order.id}** foi **RECUSADO**.\nPor favor, envie novamente um comprovante válido.`);
          }
        }

        return interaction.update({
          content: `❌ Pedido #${order.id} recusado por <@${interaction.user.id}>`,
          embeds: interaction.message.embeds,
          components: [],
        });
      }

      // =======================
      // ADMIN
      // =======================
      if (interaction.customId === "admin_edit_title") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_title")
          .setTitle("Editar Título da Loja");

        const input = new TextInputBuilder()
          .setCustomId("new_title")
          .setLabel("Novo título")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_edit_desc") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_desc")
          .setTitle("Editar Descrição");

        const input = new TextInputBuilder()
          .setCustomId("new_desc")
          .setLabel("Nova descrição")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_edit_footer") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_footer")
          .setTitle("Editar Rodapé");

        const input = new TextInputBuilder()
          .setCustomId("new_footer")
          .setLabel("Novo rodapé")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(200);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_edit_color") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_color")
          .setTitle("Editar Cor");

        const input = new TextInputBuilder()
          .setCustomId("new_color")
          .setLabel("Nova cor HEX (ex: FF3B30)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(7);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_edit_pix") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_pix")
          .setTitle("Editar Pix");

        const input1 = new TextInputBuilder()
          .setCustomId("new_pix")
          .setLabel("Nova chave Pix")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const input2 = new TextInputBuilder()
          .setCustomId("new_pix_name")
          .setLabel("Nome do recebedor")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input1),
          new ActionRowBuilder().addComponents(input2)
        );

        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_add_product") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_add_product")
          .setTitle("Adicionar Produto");

        const input1 = new TextInputBuilder()
          .setCustomId("prod_name")
          .setLabel("Nome do produto")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const input2 = new TextInputBuilder()
          .setCustomId("prod_category")
          .setLabel("Categoria (diamantes, passes, skins...)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const input3 = new TextInputBuilder()
          .setCustomId("prod_amount")
          .setLabel("Quantidade / detalhe")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const input4 = new TextInputBuilder()
          .setCustomId("prod_price")
          .setLabel("Preço (ex: 19.99)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input1),
          new ActionRowBuilder().addComponents(input2),
          new ActionRowBuilder().addComponents(input3),
          new ActionRowBuilder().addComponents(input4)
        );

        return interaction.showModal(modal);
      }

      if (interaction.customId === "admin_manage_products") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const products = await getAllProducts();

        if (!products.length) {
          return interaction.reply({ content: "❌ Não há produtos cadastrados.", ephemeral: true });
        }

        const optionsEdit = products.slice(0, 25).map(p => ({
          label: `${p.name}`.slice(0, 100),
          description: `${formatPrice(p.price)} • ${p.category} • ${p.active ? "Ativo" : "Inativo"}`.slice(0, 100),
          value: p.id
        }));

        const row = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId("admin_select_product_edit")
            .setPlaceholder("✏️ Escolha um produto para editar")
            .addOptions(optionsEdit)
        );

        return interaction.reply({
          content: "Selecione abaixo o produto que deseja editar:",
          components: [row],
          ephemeral: true
        });
      }

      if (interaction.customId === "admin_delete_product") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const products = await getAllProducts();

        if (!products.length) {
          return interaction.reply({ content: "❌ Não há produtos cadastrados.", ephemeral: true });
        }

        const optionsDelete = products.slice(0, 25).map(p => ({
          label: `${p.name}`.slice(0, 100),
          description: `${formatPrice(p.price)} • ${p.category} • ${p.active ? "Ativo" : "Inativo"}`.slice(0, 100),
          value: p.id
        }));

        const row = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId("admin_select_product_delete")
            .setPlaceholder("🗑️ Escolha um produto para desativar")
            .addOptions(optionsDelete)
        );

        return interaction.reply({
          content: "Selecione abaixo o produto que deseja desativar:",
          components: [row],
          ephemeral: true
        });
      }

      if (interaction.customId === "admin_refresh_store") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        await sendStorePanel(interaction.channel);
        return interaction.reply({ content: "✅ Painel da loja reenviado neste canal.", ephemeral: true });
      }

      if (interaction.customId === "admin_edit_images") {
        if (!isOwner(interaction.user.id)) return interaction.reply({ content: "❌ Sem permissão.", ephemeral: true });

        const modal = new ModalBuilder()
          .setCustomId("modal_edit_images")
          .setTitle("Editar Imagens");

        const input1 = new TextInputBuilder()
          .setCustomId("store_thumb")
          .setLabel("Thumbnail da Loja (URL)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false);

        const input2 = new TextInputBuilder()
          .setCustomId("store_banner")
          .setLabel("Banner da Loja (URL)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false);

        const input3 = new TextInputBuilder()
          .setCustomId("negotiation_thumb")
          .setLabel("Imagem do Painel Negociação (URL)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false);

        const input4 = new TextInputBuilder()
          .setCustomId("payment_thumb")
          .setLabel("Imagem do Pagamento (URL)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false);

        const input5 = new TextInputBuilder()
          .setCustomId("pix_qr")
          .setLabel("QR Code Pix (URL)")
          .setStyle(TextInputStyle.Short)
          .setRequired(false);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input1),
          new ActionRowBuilder().addComponents(input2),
          new ActionRowBuilder().addComponents(input3),
          new ActionRowBuilder().addComponents(input4),
          new ActionRowBuilder().addComponents(input5)
        );

        return interaction.showModal(modal);
      }
    }

    // =======================
    // MODAIS
    // =======================
    if (interaction.isModalSubmit()) {
      if (!isOwner(interaction.user.id)) {
        return interaction.reply({ content: "❌ Você não tem permissão.", ephemeral: true });
      }

      if (interaction.customId === "modal_edit_title") {
        const newTitle = interaction.fields.getTextInputValue("new_title");
        await setConfig("store_title", newTitle);
        return interaction.reply({ content: "✅ Título atualizado com sucesso.", ephemeral: true });
      }

      if (interaction.customId === "modal_edit_desc") {
        const newDesc = interaction.fields.getTextInputValue("new_desc");
        await setConfig("store_description", newDesc);
        return interaction.reply({ content: "✅ Descrição atualizada com sucesso.", ephemeral: true });
      }

      if (interaction.customId === "modal_edit_footer") {
        const newFooter = interaction.fields.getTextInputValue("new_footer");
        await setConfig("store_footer", newFooter);
        return interaction.reply({ content: "✅ Rodapé atualizado com sucesso.", ephemeral: true });
      }

      if (interaction.customId === "modal_edit_color") {
        const newColor = interaction.fields.getTextInputValue("new_color").replace("#", "");
        await setConfig("store_color", newColor);
        return interaction.reply({ content: "✅ Cor atualizada com sucesso.", ephemeral: true });
      }

      if (interaction.customId === "modal_edit_pix") {
        const newPix = interaction.fields.getTextInputValue("new_pix");
        const newPixName = interaction.fields.getTextInputValue("new_pix_name");

        await setConfig("pix_key", newPix);
        await setConfig("pix_name", newPixName);

        return interaction.reply({ content: "✅ Dados do Pix atualizados com sucesso.", ephemeral: true });
      }

      if (interaction.customId === "modal_add_product") {
        const name = interaction.fields.getTextInputValue("prod_name");
        const category = interaction.fields.getTextInputValue("prod_category").toLowerCase().trim();
        const amount = interaction.fields.getTextInputValue("prod_amount");
        const price = parseFloat(interaction.fields.getTextInputValue("prod_price").replace(",", "."));

        if (isNaN(price)) {
          return interaction.reply({
            content: "❌ Preço inválido. Exemplo certo: `19.99`",
            ephemeral: true
          });
        }

        const productId = `${sanitizeChannelName(category)}_${Date.now()}`;

        await dbRun(`
          INSERT INTO products (id, name, category, amount, price, active)
          VALUES (?, ?, ?, ?, ?, 1)
        `, [productId, name, category, amount, price]);

        return interaction.reply({
          content: `✅ Produto **${name}** adicionado com sucesso.`,
          ephemeral: true
        });
      }

      if (interaction.customId.startsWith("modal_edit_product_")) {
        const productId = interaction.customId.replace("modal_edit_product_", "");
        const name = interaction.fields.getTextInputValue("prod_name");
        const category = interaction.fields.getTextInputValue("prod_category").toLowerCase().trim();
        const amount = interaction.fields.getTextInputValue("prod_amount");
        const price = parseFloat(interaction.fields.getTextInputValue("prod_price").replace(",", "."));

        if (isNaN(price)) {
          return interaction.reply({
            content: "❌ Preço inválido.",
            ephemeral: true
          });
        }

        await dbRun(`
          UPDATE products
          SET name = ?, category = ?, amount = ?, price = ?
          WHERE id = ?
        `, [name, category, amount, price, productId]);

        return interaction.reply({
          content: `✅ Produto **${name}** atualizado com sucesso.`,
          ephemeral: true
        });
      }

      if (interaction.customId === "modal_edit_images") {
        const storeThumb = interaction.fields.getTextInputValue("store_thumb");
        const storeBanner = interaction.fields.getTextInputValue("store_banner");
        const negotiationThumb = interaction.fields.getTextInputValue("negotiation_thumb");
        const paymentThumb = interaction.fields.getTextInputValue("payment_thumb");
        const pixQr = interaction.fields.getTextInputValue("pix_qr");

        await setConfig("store_thumbnail", storeThumb || "");
        await setConfig("store_banner", storeBanner || "");
        await setConfig("negotiation_panel_thumbnail", negotiationThumb || "");
        await setConfig("payment_thumbnail", paymentThumb || "");
        await setConfig("pix_qr", pixQr || "");

        return interaction.reply({
          content: "✅ Imagens atualizadas com sucesso.",
          ephemeral: true
        });
      }
    }
  } catch (error) {
    console.error("❌ Erro na interação:", error);

    if (interaction.replied || interaction.deferred) {
      return interaction.followUp({
        content: "❌ Ocorreu um erro ao processar sua ação.",
        ephemeral: true,
      }).catch(() => {});
    }

    return interaction.reply({
      content: "❌ Ocorreu um erro ao processar sua ação.",
      ephemeral: true,
    }).catch(() => {});
  }
});

// =========================
// MENSAGENS
// =========================
client.on("messageCreate", async (message) => {
  try {
    if (message.author.bot) return;
    if (!message.guild) return;

    // =======================
    // COMANDO PREFIXO: sb!painel
    // =======================
    if (message.content.toLowerCase() === "sb!painel") {
  if (!canUseAdminPanel(message.author.id)) {
    return message.reply("❌ Você não tem permissão para usar este painel.");
  }

      const embed = await buildAdminPanelEmbed();

      const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("admin_edit_title")
          .setLabel("Editar Título")
          .setEmoji("🏪")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("admin_edit_desc")
          .setLabel("Editar Descrição")
          .setEmoji("📝")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("admin_edit_footer")
          .setLabel("Editar Rodapé")
          .setEmoji("📎")
          .setStyle(ButtonStyle.Secondary)
      );

      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("admin_edit_pix")
          .setLabel("Editar Pix")
          .setEmoji("💸")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId("admin_edit_color")
          .setLabel("Editar Cor")
          .setEmoji("🎨")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("admin_edit_images")
          .setLabel("Editar Imagens")
          .setEmoji("🖼️")
          .setStyle(ButtonStyle.Secondary)
      );

      const row3 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("admin_add_product")
          .setLabel("Adicionar Produto")
          .setEmoji("📦")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId("admin_manage_products")
          .setLabel("Editar Produto")
          .setEmoji("✏️")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("admin_delete_product")
          .setLabel("Apagar Produto")
          .setEmoji("🗑️")
          .setStyle(ButtonStyle.Danger)
      );

      const row4 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("admin_refresh_store")
          .setLabel("Reenviar Loja")
          .setEmoji("🔄")
          .setStyle(ButtonStyle.Secondary)
      );

      return message.reply({
        embeds: [embed],
        components: [row1, row2, row3, row4]
      });
    }

    // =======================
    // FLUXO DE NEGOCIAÇÃO
    // =======================
    const negotiation = await getNegotiationByChannel(message.channel.id);
    if (!negotiation) return;

    const order = await getLatestOrderByChannel(message.channel.id);
    if (!order) return;
    if (order.payment_status === "pago") return;

    // Cliente mandou comprovante
    if (message.attachments.size > 0 && order.payment_status === "aguardando_pagamento") {
      await dbRun(`
        UPDATE orders
        SET payment_status = 'aguardando_dados',
            proof_message_id = ?,
            waiting_delivery_data = 1
        WHERE id = ?
      `, [message.id, order.id]);

      return message.reply(
`✅ **Comprovante recebido com sucesso!**

Agora envie seus **dados de entrega** nesse formato:

**Jogo:** Free Fire / Fortnite
**Nick:** Seu nick
**ID:** Seu ID
**Servidor/Região:** BR / NA / etc
**Extras:** (opcional)

📌 Exemplo:
Jogo: Free Fire
Nick: BrunoX
ID: 123456789
Servidor: BR
Extras: entregar hoje`
      );
    }

    // Cliente mandou dados da conta/jogo
    if (order.payment_status === "aguardando_dados" && order.waiting_delivery_data === 1 && message.content.length > 5) {
      const text = message.content;

      const gameMatch = text.match(/jogo\s*:\s*(.+)/i);
      const nickMatch = text.match(/nick\s*:\s*(.+)/i);
      const idMatch = text.match(/id\s*:\s*(.+)/i);
      const regionMatch = text.match(/(servidor|regiao|região)\s*:\s*(.+)/i);
      const extraMatch = text.match(/extras?\s*:\s*(.+)/i);

      const game = gameMatch ? gameMatch[1].trim() : "Não informado";
      const nick = nickMatch ? nickMatch[1].trim() : "Não informado";
      const playerId = idMatch ? idMatch[1].trim() : "Não informado";
      const region = regionMatch ? regionMatch[2].trim() : "Não informado";
      const extra = extraMatch ? extraMatch[1].trim() : "Nenhum";

      await dbRun(`
        UPDATE orders
        SET game = ?,
            player_nick = ?,
            player_id = ?,
            player_region = ?,
            extra_data = ?,
            waiting_delivery_data = 0,
            payment_status = 'em_analise'
        WHERE id = ?
      `, [game, nick, playerId, region, extra, order.id]);

      const updatedOrder = await getOrderById(order.id);

      await message.reply(
`🚀 **Perfeito!** Seus dados foram recebidos com sucesso.

🎮 **Jogo:** \`${game}\`
🧍 **Nick:** \`${nick}\`
🆔 **ID:** \`${playerId}\`
🌍 **Servidor/Região:** \`${region}\`
📝 **Extras:** \`${extra}\`

📨 Seu pedido foi enviado para análise da equipe.`
      );

      return await sendProofToApprovalChannel(message, updatedOrder);
    }
  } catch (error) {
    console.error("❌ Erro ao processar mensagem:", error);
  }
});

// =========================
// LOGIN
// =========================
client.login(TOKEN);