'use strict';

require('dotenv').config();
const http = require('http');
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits
} = require('discord.js');

const {
  DISCORD_BOT_TOKEN,
  DISCORD_CLIENT_ID,
  DISCORD_GUILD_ID,
  BUYER_ROLE_ID,
  ADMIN_USER_ID,
  DYNEX_BASE_URL = 'https://dynexprotector.vercel.app',
  SUPABASE_URL = 'https://mknrsabckbgmzkugaxui.supabase.co',
  SUPABASE_SECRET_KEY
} = process.env;

const HWID_RESET_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers: {
      apikey: SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Supabase (${res.status}): ${text.slice(0, 140)}`);
  }
  if (options.noJson) return true;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function formatExpiry(iso) {
  if (!iso) return 'Vĩnh viễn';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `<t:${Math.floor(d.getTime() / 1000)}:R>`;
}

function isPremiumKey(row) {
  return Boolean(row && typeof row.key_value === 'string' && row.key_value.startsWith('DYNEXPREMIUM-'));
}

function isKeyActive(row) {
  if (!isPremiumKey(row) || row.is_banned) return false;
  if (!row.expires_at) return true;
  return new Date(row.expires_at).getTime() > Date.now();
}

function buildPanelMessage() {
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('Dynex Hub — Member Panel')
    .setDescription(
      'Welcome to **Dynex Hub**!\n\n' +
      'Tools for members. Click the corresponding button to use it.\n\n' +
      '🎟️ **Redeem Code** — link a key to your Discord account\n' +
      '🔄 **Redeem Reset HWID Code** — redeem a 1-time HWID reset code\n' +
      '🖥️ **Reset HWID** — self-reset HWID for your bound key\n' +
      '📜 **Get Script / Keys** — get loader script & your keys\n' +
      '📊 **My Keys Status** — view your key status & expiry\n' +
      '👤 **Get Buyer Role** — claim Buyer role if whitelisted'
    )
    .setFooter({ text: 'Dynex Protector • Member Panel' })
    .setTimestamp();

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dynex_redeem_key').setLabel('Redeem Code').setEmoji('🎟️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('dynex_redeem_rshwid').setLabel('Redeem Reset HWID Code').setEmoji('🔄').setStyle(ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dynex_self_rshwid').setLabel('Reset HWID').setEmoji('🖥️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dynex_get_script').setLabel('Get Script / Keys').setEmoji('📜').setStyle(ButtonStyle.Secondary)
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dynex_my_keys').setLabel('My Keys Status').setEmoji('📊').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dynex_get_role').setLabel('Get Buyer Role').setEmoji('👤').setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [embed], components: [row1, row2, row3] };
}

async function registerCommands() {
  if (!DISCORD_BOT_TOKEN || !DISCORD_CLIENT_ID) return;
  const commands = [
    new SlashCommandBuilder()
      .setName('panel')
      .setDescription('Gửi bảng Dynex Hub — Member Panel vào kênh hiện tại')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .toJSON()
  ];
  const rest = new REST({ version: '10' }).setToken(DISCORD_BOT_TOKEN);
  if (DISCORD_GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID), { body: commands });
  } else {
    await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body: commands });
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  await registerCommands().catch(console.error);
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'panel') {
      try {
        await interaction.channel.send(buildPanelMessage());
        await interaction.reply({ content: '✅ Đã gửi Member Panel!', ephemeral: true });
      } catch (err) {
        if (err && err.code === 50013) {
          await interaction.reply(buildPanelMessage()).catch(async () => {
            await interaction.reply({
              content: '❌ Bot thiếu quyền `Send Messages` / `Embed Links` trong kênh này. Hãy vào **Edit Channel → Permissions** cấp quyền cho `dynexbot`!',
              ephemeral: true
            }).catch(() => {});
          });
        } else {
          throw err;
        }
      }
      return;
    }

    if (interaction.isButton()) {
      const uid = interaction.user.id;

      if (interaction.customId === 'dynex_redeem_key') {
        const modal = new ModalBuilder().setCustomId('modal_redeem_key').setTitle('Redeem Key');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('key_val').setLabel('Nhập Key (DYNEX-...)').setStyle(TextInputStyle.Short).setRequired(true)
          )
        );
        await interaction.showModal(modal);
        return;
      }

      if (interaction.customId === 'dynex_redeem_rshwid') {
        const modal = new ModalBuilder().setCustomId('modal_redeem_rshwid').setTitle('Redeem Reset HWID Code');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('key_val').setLabel('Key của bạn (DYNEX-...)').setStyle(TextInputStyle.Short).setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('reset_code').setLabel('Code Reset HWID (RST-...)').setStyle(TextInputStyle.Short).setRequired(true)
          )
        );
        await interaction.showModal(modal);
        return;
      }

      if (interaction.customId === 'dynex_self_rshwid') {
        await interaction.deferReply({ ephemeral: true });
        const keys = await sbFetch(`script_keys?discord_user_id=eq.${encodeURIComponent(uid)}&order=created_at.desc&limit=5`);
        const active = (keys || []).find(isKeyActive);
        if (!active) return interaction.editReply('Bạn chưa liên kết Key nào còn hạn. Hãy bấm **Redeem Code** trước.');
        const nowMs = Date.now();
        const lastMs = active.last_hwid_reset_at ? new Date(active.last_hwid_reset_at).getTime() : 0;
        if (active.hwid && nowMs - lastMs < HWID_RESET_COOLDOWN_MS) {
          const leftH = Math.ceil((lastMs + HWID_RESET_COOLDOWN_MS - nowMs) / 3600000);
          return interaction.editReply(`Chưa đủ 3 ngày để tự Reset HWID (còn ~${leftH} giờ). Hãy dùng **Redeem Reset HWID Code**.`);
        }
        await sbFetch(`script_keys?id=eq.${active.id}`, {
          method: 'PATCH',
          body: { hwid: null, last_hwid_reset_at: new Date(nowMs).toISOString() },
          noJson: true
        });
        return interaction.editReply(`✅ Đã Reset HWID cho key \`${active.key_value}\`!`);
      }

      if (interaction.customId === 'dynex_get_script') {
        await interaction.deferReply({ ephemeral: true });
        const keys = await sbFetch(`script_keys?discord_user_id=eq.${encodeURIComponent(uid)}&order=created_at.desc&limit=10`);
        const activeKeys = (keys || []).filter(isKeyActive);
        if (!activeKeys.length) return interaction.editReply('Bạn chưa có Key nào đang hoạt động. Hãy dùng **Redeem Code** để liên kết key.');
        const lines = activeKeys.map(k => {
          const url = `${DYNEX_BASE_URL}/raw/${encodeURIComponent(k.script_slug)}`;
          return `**${k.script_slug}**\n\`\`\`lua\nscript_key = "${k.key_value}"\nloadstring(game:HttpGet("${url}"))()\n\`\`\``;
        });
        return interaction.editReply(lines.join('\n').slice(0, 1900));
      }

      if (interaction.customId === 'dynex_my_keys') {
        await interaction.deferReply({ ephemeral: true });
        const keys = await sbFetch(`script_keys?discord_user_id=eq.${encodeURIComponent(uid)}&order=created_at.desc&limit=10`);
        const premiumKeys = (keys || []).filter(isPremiumKey);
        if (!premiumKeys.length) return interaction.editReply('Bạn chưa liên kết Key Premium (`DYNEXPREMIUM-...`) nào.');
        const desc = premiumKeys.map(k => {
          const st = k.is_banned ? '🔴 Banned' : (isKeyActive(k) ? '🟢 Active' : '🟡 Expired');
          const hw = k.hwid ? `\`${k.hwid.slice(0, 10)}...\`` : 'Unbound';
          return `${st} • \`${k.key_value}\` (${k.script_slug}) • HWID: ${hw} • Exp: ${formatExpiry(k.expires_at)}`;
        }).join('\n');
        return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xf97316).setTitle('My Keys Status').setDescription(desc)] });
      }

      if (interaction.customId === 'dynex_get_role') {
        await interaction.deferReply({ ephemeral: true });
        if (!BUYER_ROLE_ID) return interaction.editReply('Bot chưa cấu hình `BUYER_ROLE_ID`.');
        const keys = await sbFetch(`script_keys?discord_user_id=eq.${encodeURIComponent(uid)}&limit=10`);
        const hasActive = (keys || []).some(isKeyActive);
        if (!hasActive) return interaction.editReply('Bạn cần có ít nhất 1 Key đang hoạt động để nhận Buyer Role.');
        await interaction.member.roles.add(BUYER_ROLE_ID);
        return interaction.editReply('✅ Đã cấp Buyer Role thành công!');
      }
    }

    if (interaction.isModalSubmit()) {
      const uid = interaction.user.id;
      if (interaction.customId === 'modal_redeem_key') {
        await interaction.deferReply({ ephemeral: true });
        const keyVal = interaction.fields.getTextInputValue('key_val').trim();
        if (!keyVal.startsWith('DYNEXPREMIUM-')) {
          return interaction.editReply('❌ Bot Discord chỉ hỗ trợ **Key Premium** (`DYNEXPREMIUM-...`). Key Free vui lòng quản lý trên web GetKey.');
        }
        const rows = await sbFetch(`script_keys?key_value=eq.${encodeURIComponent(keyVal)}&limit=1`);
        const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
        if (!row) return interaction.editReply('❌ Key không tồn tại.');
        if (row.discord_user_id && row.discord_user_id !== uid) {
          return interaction.editReply('❌ Key này đã được liên kết với tài khoản Discord khác.');
        }
        await sbFetch(`script_keys?id=eq.${row.id}`, {
          method: 'PATCH',
          body: { discord_user_id: uid },
          noJson: true
        });
        return interaction.editReply(`✅ Đã liên kết Key Premium \`${row.key_value}\` (${row.script_slug}) với tài khoản của bạn!`);
      }

      if (interaction.customId === 'modal_redeem_rshwid') {
        await interaction.deferReply({ ephemeral: true });
        const keyVal = interaction.fields.getTextInputValue('key_val').trim();
        const code = interaction.fields.getTextInputValue('reset_code').trim();
        if (!keyVal.startsWith('DYNEXPREMIUM-')) {
          return interaction.editReply('❌ Bot Discord chỉ hỗ trợ **Key Premium** (`DYNEXPREMIUM-...`).');
        }
        const rows = await sbFetch(`script_keys?key_value=eq.${encodeURIComponent(keyVal)}&limit=1`);
        const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
        if (!row) return interaction.editReply('❌ Key không tồn tại.');

        const ownerFilter = ADMIN_USER_ID ? `&user_id=eq.${encodeURIComponent(ADMIN_USER_ID)}` : `&user_id=eq.${encodeURIComponent(row.user_id)}`;
        const deleted = await sbFetch(`reset_codes?code=eq.${encodeURIComponent(code)}${ownerFilter}`, {
          method: 'DELETE',
          headers: { Prefer: 'return=representation' }
        });
        if (!Array.isArray(deleted) || deleted.length === 0) {
          return interaction.editReply('❌ Code Reset HWID không hợp lệ hoặc đã được sử dụng.');
        }

        await sbFetch(`script_keys?id=eq.${row.id}`, {
          method: 'PATCH',
          body: { hwid: null },
          noJson: true
        });
        return interaction.editReply(`✅ Đã Reset HWID cho key \`${row.key_value}\` và hủy Code \`${code}\`!`);
      }
    }
  } catch (err) {
    console.error(err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply('❌ Đã xảy ra lỗi xử lý.').catch(() => {});
    }
  }
});

if (!DISCORD_BOT_TOKEN || !SUPABASE_SECRET_KEY) {
  console.error('Missing DISCORD_BOT_TOKEN or SUPABASE_SECRET_KEY in .env');
  process.exit(1);
}

const HEALTH_PORT = Number(process.env.PORT) || 8000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Dynex Discord Bot is running');
}).listen(HEALTH_PORT, '0.0.0.0', () => {
  console.log(`Health server listening on port ${HEALTH_PORT}`);
});

client.login(DISCORD_BOT_TOKEN);
