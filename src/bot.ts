import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ButtonBuilder,
  ActionRowBuilder,
  ButtonStyle,
  ButtonInteraction,
  Interaction,
  GuildMember,
  MessageFlags,
} from "discord.js";
import { DatabaseService } from "./services/DatabaseService";
import { ValidationService } from "./services/ValidationService";
import { MembershipMonitor } from "./services/MembershipMonitors";
import { BatchManager } from "./services/BatchManager";
import { PermissionManager } from "./services/PermissionManager";
import { RoleSynchronizer } from "./services/RoleSynchronizer";
import { MembershipUtils } from "./utils/MembershipUtils";
import { safeDM } from "./utils/SafeDM";

export class BimbelBot {
  private client: Client;
  private db: DatabaseService;
  private validator: ValidationService;
  private membershipMonitor: MembershipMonitor;
  private batchManager: BatchManager;
  private roleSynchronizer: RoleSynchronizer;
  private isShuttingDown = false;

  constructor() {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
      ],
    });

    this.db = new DatabaseService();
    this.validator = new ValidationService(this.db);
    this.membershipMonitor = new MembershipMonitor(this.client, this.db);
    this.batchManager = new BatchManager(this.client, this.db);
    this.roleSynchronizer = new RoleSynchronizer(this.client, this.db);

    this.setupEventHandlers();
  }

  private setupEventHandlers() {
    this.client.once("clientReady", async () => {
      console.log(`✅ Bot ready! Logged in as ${this.client.user?.tag}`);
      await this.db.connect();
      await this.setupVerificationPanel();
      this.membershipMonitor.startMonitoring();
      this.batchManager.startMonitoring();
      this.roleSynchronizer.start();
    });

    this.client.on("interactionCreate", async (interaction: Interaction) => {
      try {
        if (interaction.isButton()) {
          await this.handleButtonInteraction(interaction);
        }
      } catch (error) {
        console.error("Interaction error:", error);
        if (!interaction.isRepliable()) {
          console.log("Interaction is not repliable.");
          return;
        }

        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({
            content: "❌ Terjadi kesalahan. Silakan coba lagi.",
            flags: MessageFlags.Ephemeral,
          });
        }
      }
    });

    this.client.on("error", (error) => {
      console.error("Discord client error:", error);
    });

    this.client.on("guildMemberAdd", async (member) => {
      await this.handleNewMember(member as GuildMember);
    });
  }

  /**
   * Setup panel verifikasi di channel khusus
   */
  private async setupVerificationPanel() {
    const channel = this.client.channels.cache.get(
      process.env.PANEL_CHANNEL_ID!
    );
    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      console.error("❌ Register channel not found or not text-based");
      return;
    }

    // Clear previous messages
    const messages = await channel.messages.fetch({ limit: 10 });
    const botMessages = messages.filter(
      (msg) => msg.author.id === this.client.user?.id
    );

    if (botMessages.size > 0) {
      try {
        await channel.bulkDelete(botMessages);
      } catch (error) {
        console.warn(
          "⚠️ Could not bulk delete old messages (might be >14 days old), deleting individually..."
        );
        // Fallback: delete satu-satu
        for (const msg of botMessages.values()) {
          try {
            await msg.delete();
          } catch (e) {
            console.error(`Failed to delete message ${msg.id}:`, e);
          }
        }
      }
    }

    // Fetch lagi setelah delete
    const freshMessages = await channel.messages.fetch({ limit: 10 });
    const existingPanel = freshMessages.find(
      (msg) =>
        msg.author.id === this.client.user?.id && msg.components.length > 0
    );

    if (existingPanel) {
      console.log("ℹ️ Verification panel already exists, skipping setup.");
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("🎓 Register Member")
      .setDescription(
        "**Selamat datang di channel Register!**\n\n" +
          "Untuk semua member untuk mendapatkan akses penuh, pastikan Anda sudah mendaftar di website kami dan menghubungkan akun Discord Anda.\n\n" +
          "Dan pilih level trading sesuai dengan kemampuan anda\n\n" +
          "Gunakan tombol di bawah untuk mengelola akun Anda:\n\n" +
          "▶️ **Daftar di Website**\n" +
          "   Tombol ini akan mengarahkan Anda ke halaman pendaftaran.\n\n" +
          "▶️ **Pilih Batch**\n" +
          "   Member **Beginner** yang sudah terdaftar di website dapat memilih batch untuk memulai.\n\n" +
          "▶️ **Cek Status Saya**\n" +
          "   Lihat status verifikasi, level, dan batch (Beginner) Anda saat ini."
      )
      .setColor(0x00ff00)
      .setFooter({ text: "Sekolah Trading Forex Starter" });

    const batchButton = new ButtonBuilder()
      .setCustomId("select_batch")
      .setLabel("Pilih Batch")
      .setStyle(ButtonStyle.Success)
      .setEmoji("📚");

    const statusButton = new ButtonBuilder()
      .setCustomId("check_status")
      .setLabel("Cek Status Saya")
      .setStyle(ButtonStyle.Secondary)
      .setEmoji("ℹ️");

    const registerButton = new ButtonBuilder()
      .setLabel("Daftar di Website")
      .setStyle(ButtonStyle.Link)
      .setURL("https://sekolahtrading.id/bimbel")
      .setEmoji("📝");

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      batchButton,
      statusButton,
      registerButton
    );

    await channel.send({ embeds: [embed], components: [row] });
    console.log("✅ Verification panel setup complete");
  }

  /**
   * Handle button interactions
   */
  private async handleButtonInteraction(interaction: ButtonInteraction) {
    let member: GuildMember | null = interaction.member as GuildMember;

    if (!member) {
      const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
      if (guild) {
        try {
          member = await guild.members.fetch(interaction.user.id);
        } catch (e) {
          console.error(`Could not fetch member ${interaction.user.id}`);
          if (interaction.deferred) {
            await interaction.editReply({
              content: "❌ Tidak dapat menemukan data Anda di server.",
            });
          } else {
            await interaction.reply({
              content: "❌ Tidak dapat menemukan data Anda di server.",
              flags: MessageFlags.Ephemeral,
            });
          }
          return;
        }
      }
    }

    // Jika member tetap tidak ditemukan, hentikan proses.
    if (!member) {
      await interaction.reply({
        content: "❌ Terjadi kesalahan saat memproses data member Anda.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.customId === "select_batch") {
      await this.handleSelectBatchButton(interaction, member);
    } else if (interaction.customId === "check_status") {
      await this.handleCheckStatusButton(interaction, member);
    } else if (interaction.customId.startsWith("batch_")) {
      await this.handleBatchSelection(interaction, member);
    }
  }

  /**
   * Handles new members joining the guild.
   * Checks if they are registered on the website and assigns roles accordingly.
   * @param member The member who just joined.
   */
  private async handleNewMember(member: GuildMember) {
    if (member.user.bot) return;

    console.log(`New member joined: ${member.user.tag} (${member.id})`);

    const userData = await this.db.getUserByDiscordId(member.id);

    if (!userData) {
      console.log(
        `-> ${member.user.tag} not found in database. They need to register on the website if interested.`
      );

      const ok = await safeDM(
        member,
        "👋 Selamat datang di server **Sekolah Trading**!\n\n" +
          "Pastikan anda register di channel **#register-channel** untuk mendapatkan akses penuh.\n\n" +
          "👉 Buat yang baru gabung dan tertarik ikut Bimbel Trading (level beginner), silakan cek channel #register-channel di server untuk info lengkapnya."
      );

      if (!ok) {
        console.warn(`⚠️ Could not send welcome DM to ${member.user.tag}`);
      }

      return;
    }

    try {
      console.log(
        `-> ${member.user.tag} found in database. Level: ${userData.level}.`
      );

      if (userData.level === "expert") {
        await this.giveExpertAccess(member);

        await safeDM(member, {
          content:
            `✅ **Verifikasi berhasil!**\n\n` +
            `👋 Selamat datang, **${userData.discord_username}**!\n` +
            `🎓 Level: **Expert**\n\n` +
            `Anda mendapat akses penuh ke semua channel 🚀`,
        });
      } else {
        // Memberikan role dasar untuk Beginner
        await this.giveBeginnerAccess(member);

        await safeDM(member, {
          content:
            `✅ **Verifikasi berhasil!**\n\n` +
            `👋 Selamat datang, **${userData.discord_username}**!\n` +
            `🎓 Level: **Beginner**\n\n` +
            `Anda telah mendapatkan role **Beginner**. Sekarang, silakan klik tombol **"Pilih Batch"** di panel untuk melanjutkan. 📚`,
        });
      }

      console.log(
        `✅ Automatically processed new member: ${userData.discord_username} (${userData.level}) - Discord: ${member.user.tag}`
      );
    } catch (error) {
      console.error(
        `❌ Error processing new member ${member.user.tag}:`,
        error
      );
    }
  }

  /**
   * Give expert access to member
   */
  private async giveExpertAccess(member: GuildMember) {
    const expertRoleId = process.env.EXPERT_ACCESS_ROLE_ID;
    if (!expertRoleId) {
      console.warn(
        `⚠️ [Role Assignment] EXPERT_ACCESS_ROLE_ID is not set in the .env file. Cannot assign role.`
      );
      return;
    }
    const expertRole = member.guild.roles.cache.get(expertRoleId);
    if (expertRole) {
      await member.roles.add(expertRole);
      console.log(`✅ Expert access given to: ${member.user.tag}`);
    } else {
      console.warn(
        `⚠️ [Role Assignment] Role with ID ${expertRoleId} (EXPERT_ACCESS_ROLE_ID) was not found in this server.`
      );
    }
  }

  /**
   * Give beginner role to member
   */
  private async giveBeginnerAccess(member: GuildMember) {
    const beginnerRoleId = process.env.BEGINNER_ROLE_ID;
    if (!beginnerRoleId) {
      console.warn(
        `⚠️ [Role Assignment] BEGINNER_ROLE_ID is not set in the .env file. Cannot assign role.`
      );
      return;
    }
    const beginnerRole = member.guild.roles.cache.get(beginnerRoleId);
    if (beginnerRole) {
      await member.roles.add(beginnerRole);
      console.log(`✅ Beginner role given to: ${member.user.tag}`);
    } else {
      console.warn(
        `⚠️ [Role Assignment] Role with ID ${beginnerRoleId} (BEGINNER_ROLE_ID) was not found in this server.`
      );
    }
  }

  /**
   * Formats a date string into a more readable format.
   * @param dateString The date string to format.
   * @returns A formatted date string (e.g., "1 Januari 2024").
   */
  private formatDate(dateString: string | null | undefined): string {
    if (!dateString) return "Belum ditentukan";
    return new Date(dateString).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  /**
   * Handle batch selection
   */
  private async handleBatchSelection(
    interaction: ButtonInteraction,
    member: GuildMember
  ) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const batchId = parseInt(interaction.customId.split("_")[1]);
    const userData = await this.db.getUserByDiscordId(member.id);

    if (!userData) {
      await interaction.editReply({ content: "❌ Data tidak ditemukan." });
      return;
    }

    // Validate membership
    if (!MembershipUtils.hasYouTubeMembership(member)) {
      await interaction.editReply({
        content: "❌ YouTube Membership Anda tidak valid atau sudah berakhir.",
      });
      return;
    }

    try {
      // Use transactional assignment with validation
      const result = await this.db.assignUserToBatch(userData.id, batchId);

      if (!result.success) {
        await interaction.editReply({ content: result.reason! });
        return;
      }

      const batch = await this.db.getBatchById(batchId);
      if (!batch) {
        await interaction.editReply({ content: "❌ Data tidak ditemukan." });
        return;
      }

      // FIXED: Handle all three statuses: waiting, full, and active
      if (batch.status === "waiting" || batch.status === "full") {
        // Both waiting and full status go to waiting list
        await this.assignWaitingRole(member, batchId);

        const statusText =
          batch.status === "full"
            ? "Batch sudah penuh - Anda masuk waiting list"
            : "Menunggu batch dimulai";

        await interaction.editReply({
          content:
            `✅ **Berhasil mendaftar Batch ${batchId}!**\n\n` +
            `🗓️ **Jadwal**: ${this.formatDate(
              batch.start_date
            )} - ${this.formatDate(batch.end_date)}\n` +
            `📅 **Status**: ${statusText}\n` +
            `🎯 **Batch**: ${batch.name}\n` +
            `👥 **Peserta**: ${batch.current_participants}/${batch.max_participants}\n` +
            `💬 **Channel**: #waiting-list\n\n` +
            `⚠️ **Penting**: Pertahankan YouTube Membership hingga batch dimulai!\n` +
            `Jika membership habis, Anda akan mendapat peringatan 24 jam sebelum di-kick.`,
        });

        console.log(
          `✅ User ${member.user.tag} assigned to waiting list for batch ${batchId} (status: ${batch.status})`
        );
      } else if (batch.status === "active") {
        // Active batch - direct access
        await this.assignActiveRole(member, batchId);

        await interaction.editReply({
          content:
            `✅ **Berhasil join Batch ${batchId}!**\n\n` +
            `🗓️ **Jadwal**: ${this.formatDate(
              batch.start_date
            )} - ${this.formatDate(batch.end_date)}\n` +
            `🟢 **Status**: Batch sedang aktif\n` +
            `🎯 **Batch**: ${batch.name}\n` +
            `📚 **Akses**: Channel Bimbel batch-${batchId}\n\n` +
            `Selamat belajar! 🚀`,
        });

        console.log(
          `✅ User ${member.user.tag} directly joined active batch ${batchId}`
        );
      } else if (batch.status === "starting") {
        // Starting status - put in waiting, will be moved to active soon
        await this.assignWaitingRole(member, batchId);

        await interaction.editReply({
          content:
            `✅ **Berhasil mendaftar Batch ${batchId}!**\n\n` +
            `🗓️ **Jadwal**: ${this.formatDate(
              batch.start_date
            )} - ${this.formatDate(batch.end_date)}\n` +
            `⏳ **Status**: Batch sedang dimulai...\n` +
            `🎯 **Batch**: ${batch.name}\n` +
            `💬 **Channel**: #waiting-list (sementara)\n\n` +
            `Anda akan segera dipindahkan ke channel batch aktif.`,
        });

        console.log(
          `✅ User ${member.user.tag} joined batch ${batchId} during 'starting' phase`
        );
      } else {
        // Fallback for any other status
        await interaction.editReply({
          content: `❌ Status batch tidak valid: ${batch.status}. Silakan hubungi admin.`,
        });

        console.error(
          `⚠️ Unexpected batch status '${batch.status}' for batch ${batchId}`
        );
      }
    } catch (error) {
      console.error("Error in batch selection:", error);
      await interaction.editReply({
        content: "❌ Terjadi kesalahan. Silakan coba lagi atau hubungi admin.",
      });
    }
  }

  /**
   * Handle "Pilih Batch" button click
   */
  private async handleSelectBatchButton(
    interaction: ButtonInteraction,
    member: GuildMember
  ) {
    try {
      // 1️⃣ Defer reply agar interaction tidak timeout
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      // 2️⃣ Kirim loading message sementara
      await interaction.editReply({ content: "⏳ Memuat pilihan batch..." });

      // 3️⃣ Ambil data user dari DB
      const userData = await this.db.getUserByDiscordId(member.id);

      if (!userData) {
        await interaction.editReply({
          content:
            "❌ Akun Anda tidak ditemukan. Silakan daftar terlebih dahulu melalui website kami menggunakan akun Discord Anda.",
        });
        return;
      }

      // Hanya untuk member level beginner
      if (userData.level !== "beginner") {
        await interaction.editReply({
          content: "ℹ️ Fitur ini hanya tersedia untuk member level 'Beginner'.",
        });
        return;
      }

      if (userData.current_batch) {
        await interaction.editReply({
          content: `ℹ️ Anda sudah terdaftar di Batch ${userData.current_batch}. Gunakan tombol 'Cek Status Saya' untuk detail.`,
        });
        return;
      }

      // 4️⃣ Ambil semua batch dan filter yang tersedia
      const batches = await this.db.getAllBatches();
      const availableBatches = batches.filter(
        (batch) => batch.status !== "completed"
      );

      if (availableBatches.length === 0) {
        await interaction.editReply({
          content:
            "❌ Maaf, saat ini tidak ada batch yang tersedia. Silakan hubungi admin.",
        });
        return;
      }

      // 5️⃣ Buat embed daftar batch
      const embed = new EmbedBuilder()
        .setTitle("📚 Pilih Batch Bimbel")
        .setDescription(
          `Halo **${userData.discord_username}**! 👋\n\nSilakan pilih batch yang ingin Anda ikuti. Perhatikan jadwal dan status setiap batch.`
        )
        .setColor(0x0099ff);

      availableBatches.forEach((batch) => {
        embed.addFields({
          name: `${batch.status === "active" ? "🟢" : "🟡"} Batch ${
            batch.id
          } - ${batch.name}`,
          value:
            `**Jadwal**: ${this.formatDate(
              batch.start_date
            )} - ${this.formatDate(batch.end_date)}\n` +
            `**Peserta**: ${batch.current_participants} / ${batch.max_participants}`,
        });
      });

      // 6️⃣ Buat tombol pilihan batch
      const buttons: ButtonBuilder[] = [];
      availableBatches.forEach((batch) => {
        const isDisabled =
          batch.status === "full" ||
          batch.current_participants >= batch.max_participants;
        const emoji =
          batch.status === "active"
            ? "🟢"
            : batch.status === "waiting"
            ? "🟡"
            : "🔴";
        buttons.push(
          new ButtonBuilder()
            .setCustomId(`batch_${batch.id}`)
            .setLabel(`Pilih Batch ${batch.id}`)
            .setStyle(isDisabled ? ButtonStyle.Secondary : ButtonStyle.Primary)
            .setDisabled(isDisabled)
        );
      });

      // 7️⃣ Kelompokkan tombol ke rows (max 5 per row)
      const rows: ActionRowBuilder<ButtonBuilder>[] = [];
      for (let i = 0; i < buttons.length; i += 5) {
        rows.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            buttons.slice(i, i + 5)
          )
        );
      }

      // 8️⃣ Edit reply dengan embed & tombol
      await interaction.editReply({
        content: undefined,
        embeds: [embed],
        components: rows,
      });
    } catch (error) {
      console.error("Error in handleSelectBatchButton:", error);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: "❌ Terjadi kesalahan saat memuat batch. Silakan coba lagi.",
        });
      } else {
        await interaction.reply({
          content: "❌ Terjadi kesalahan saat memuat batch. Silakan coba lagi.",
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  }

  /**
   * Handle "Cek Status" button click
   */
  private async handleCheckStatusButton(
    interaction: ButtonInteraction,
    member: GuildMember
  ) {
    try {
      // 1️⃣ Defer reply supaya interaction tidak timeout
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      // 2️⃣ Kirim loading message sementara
      await interaction.editReply({ content: "⏳ Memuat status Anda..." });

      // 3️⃣ Ambil data user dari database
      const userData = await this.db.getUserByDiscordId(member.id);
      if (!userData) {
        await interaction.editReply({
          content:
            "❌ Akun Anda tidak ditemukan. Silakan daftar terlebih dahulu melalui website kami menggunakan akun Discord Anda.",
        });
        return;
      }

      // 4️⃣ Ambil data batch jika user sudah terdaftar
      const batch = userData.current_batch
        ? await this.db.getBatchById(userData.current_batch)
        : null;

      // 5️⃣ Buat embed status
      const embed = new EmbedBuilder()
        .setTitle(`ℹ️ Status Member: ${userData.discord_username}`)
        .setColor(0x0099ff)
        .addFields(
          { name: "Level", value: userData.level, inline: true },
          {
            name: "Status Verifikasi",
            value: "✅ Terverifikasi",
            inline: true,
          },
          {
            name: "Batch Saat Ini",
            value: batch
              ? `**Batch ${batch.id} - ${batch.name}**\n` +
                `Jadwal: ${this.formatDate(
                  batch.start_date
                )} - ${this.formatDate(batch.end_date)}`
              : "Belum memilih",
            inline: false,
          }
        );

      // 6️⃣ Edit reply dengan embed
      await interaction.editReply({ content: undefined, embeds: [embed] });
    } catch (error) {
      console.error("Error in handleCheckStatusButton:", error);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content:
            "❌ Terjadi kesalahan saat memuat status Anda. Silakan coba lagi.",
        });
      } else {
        await interaction.reply({
          content:
            "❌ Terjadi kesalahan saat memuat status Anda. Silakan coba lagi.",
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  }

  /**
   * Assign waiting role for batch
   */
  private async assignWaitingRole(member: GuildMember, batchId: number) {
    // Remove any existing batch roles
    await this.removeExistingBatchRoles(member);

    // Find or create waiting role
    const roleName = `waiting-batch-${batchId}`;
    let waitingRole = member.guild.roles.cache.find(
      (role) => role.name === roleName
    );

    if (!waitingRole) {
      waitingRole = await member.guild.roles.create({
        name: roleName,
        color: 0xffff00, // Yellow color for waiting
        reason: `Auto-created waiting role for batch ${batchId}`,
      });
      console.log(`✅ Created new waiting role: ${roleName}`);
      await PermissionManager.giveWaitingListAccess(
        member.guild,
        waitingRole.id
      );
    }

    await member.roles.add(waitingRole);
    console.log(`✅ Assigned waiting role ${roleName} to ${member.user.tag}`);
  }

  /**
   * Assign active role for batch
   */
  private async assignActiveRole(member: GuildMember, batchId: number) {
    // Remove any existing batch roles
    await this.removeExistingBatchRoles(member);

    // Find or create active role
    const roleName = `batch-${batchId}-active`;
    let activeRole = member.guild.roles.cache.find(
      (role) => role.name === roleName
    );

    if (!activeRole) {
      activeRole = await member.guild.roles.create({
        name: roleName,
        color: 0x00ff00, // Green color for active
        reason: `Auto-created active role for batch ${batchId}`,
      });
      console.log(`✅ Created new active role: ${roleName}`);
      await PermissionManager.giveAccessToLearningChannels(
        member.guild,
        activeRole.id
      );
    }

    await member.roles.add(activeRole);
    console.log(`✅ Assigned active role ${roleName} to ${member.user.tag}`);
  }

  /**
   * Remove existing batch roles from member
   */
  private async removeExistingBatchRoles(member: GuildMember) {
    const batchRoles = member.roles.cache.filter(
      (role) =>
        role.name.startsWith("waiting-batch-") ||
        role.name.match(/^batch-\d+-active$/)
    );

    for (const role of batchRoles.values()) {
      await member.roles.remove(role);
      console.log(`✅ Removed role ${role.name} from ${member.user.tag}`);
    }
  }

  /**
   * Start the bot
   */
  async start() {
    try {
      await this.client.login(process.env.DISCORD_TOKEN);
    } catch (error) {
      console.error("Failed to start bot:", error);
      process.exit(1);
    }
  }

  /**
   * Graceful shutdown
   */

  async shutdown() {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    console.log("⏹️ Shutting down bot...");

    // 1️⃣ Stop semua scheduler
    this.membershipMonitor?.stopMonitoring();
    this.batchManager?.stopMonitoring();
    this.roleSynchronizer?.stop();

    // 2️⃣ Tutup database
    await this.db.disconnect();

    // 3️⃣ Disconnect dari Discord
    await this.client.destroy();

    console.log("✅ Bot shutdown complete.");
    process.exit(0);
  }
}
