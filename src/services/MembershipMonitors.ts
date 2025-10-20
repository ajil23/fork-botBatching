import { Client, GuildMember, EmbedBuilder } from "discord.js";
import { DatabaseService } from "./DatabaseService";
import { MembershipUtils } from "../utils/MembershipUtils";
import cron, { ScheduledTask } from "node-cron";
import { safeDM } from "../utils/SafeDM";

export class MembershipMonitor {
  private client: Client;
  private db: DatabaseService;
  private warningTask: ScheduledTask | null = null;
  private kickTask: ScheduledTask | null = null;
  private isShuttingDown = false;

  constructor(client: Client, database: DatabaseService) {
    this.client = client;
    this.db = database;
  }

  /**
   * Starts the monitoring tasks.
   */
  startMonitoring() {
    // Task untuk warning (setiap 6 jam)
    this.warningTask = cron.schedule("0 */6 * * *", async () => {
      if (this.isShuttingDown) return;
      try {
        await this.checkAllMemberships();
      } catch (err) {
        console.error(
          "[Sync] Critical error during check all memberships:",
          err
        );
        // Jangan throw, biarkan cron continue
      }
    });

    // Task untuk kick (setiap menit)
    this.kickTask = cron.schedule("* * * * *", async () => {
      if (this.isShuttingDown) return;
      try {
        await this.processPendingKicks();
      } catch (err) {
        console.error(
          "[Sync] Critical error during process pending kicks:",
          err
        );
        // Jangan throw, biarkan cron continue
      }
    });

    console.log("✅ Membership monitoring system started.");
  }

  /**
   * Stop membership monitoring
   */
  stopMonitoring() {
    this.isShuttingDown = true;

    if (this.warningTask) {
      this.warningTask.stop();
      console.log("⏹️ Membership warning task stopped");
    }
    if (this.kickTask) {
      this.kickTask.stop();
      console.log("⏹️ Membership kick task stopped");
    }
  }

  /**
   * Finds members without valid membership and issues a warning by creating a DB record.
   */
  private async checkAllMemberships() {
    try {
      const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
      if (!guild) {
        console.error("❌ Guild not found for membership check");
        return;
      }

      // Fetch ALL members from the guild to ensure we have the latest data.
      const allMembers = await guild.members.fetch();

      let checkedCount = 0;
      let warningsSent = 0;

      console.log(
        `[Membership] Found ${allMembers.size} total members to check for YouTube Membership.`
      );

      for (const member of allMembers.values()) {
        try {
          // Skip bots and protected members (e.g., Admins)
          if (member.user.bot || MembershipUtils.isProtectedMember(member)) {
            continue;
          }

          // The core check: Does this member have the required YouTube membership?
          if (!MembershipUtils.hasYouTubeMembership(member)) {
            // If not, and they are not already warned, start the warning process.
            const existingWarning = await this.db.getPendingWarning(member.id);
            if (!existingWarning) {
              await this.handleMembershipLoss(member);
              warningsSent++;
            }
          } else {
            // Member has valid membership, remove any warning if it exists.
            const existingWarning = await this.db.getPendingWarning(member.id);
            if (existingWarning) {
              await this.cancelWarning(member.id);
            }
          }

          checkedCount++;
        } catch (error) {
          console.error(
            `[Membership] Error checking member ${member.user.tag}:`,
            error
          );
        }
      }

      console.log(
        `✅ Membership check complete: ${checkedCount} members checked, ${warningsSent} new warnings sent.`
      );
    } catch (error) {
      console.error("❌ Error during membership check:", error);
    }
  }

  /**
   * Creates a persistent warning in the database for a member who lost membership.
   */
  private async handleMembershipLoss(member: GuildMember) {
    // Send warning DM
    await this.sendMembershipWarning(member);

    // Calculate kick time: 24 hours from now
    const kickAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    // Create a persistent record in the database
    try {
      await this.db.createMembershipWarning(member.id, member.user.tag, kickAt);
    } catch (dbError) {
      console.error(`[DB] Failed to create warning for ${member.id}`, dbError);
      return; // Do not log if DB fails
    }

    console.log(
      `⚠️ Warning sent to ${member.user.tag} - 24h grace period started`
    );
  }

  /**
   * Sends a membership warning DM to the member.
   */
  private async sendMembershipWarning(member: GuildMember) {
    const embed = new EmbedBuilder()
      .setTitle("⚠️ YouTube Membership Berakhir")
      .setDescription(
        `Halo ${member.user.username},\n\n` +
          "🚨 **YouTube Membership Anda telah berakhir!**\n\n" +
          "📋 **Yang harus dilakukan:**\n" +
          "• Perpanjang YouTube Membership\n" +
          "• Pastikan role membership aktif di Discord\n\n" +
          "⏰ **Batas waktu**: 24 jam dari sekarang\n" +
          "❌ **Konsekuensi**: Jika tidak diperpanjang, Anda akan di-kick dari server\n\n" +
          "💡 **Catatan**: Untuk level beginner slot batch Anda akan diberikan ke member lain jika di-kick\n\n" +
          "❓ **Butuh bantuan?** Hubungi admin server"
      )
      .setColor(0xff0000)
      .setTimestamp()
      .setFooter({ text: "Sekolah Trading Forex Starter" });

    const ok = await safeDM(member, { embeds: [embed] });

    if (ok) {
      console.log(`✅ Warning DM sent to ${member.user.tag}`);
    } else {
      console.warn(`⚠️ Could not DM ${member.user.tag} (maybe closed DMs).`);
    }
  }

  /**
   * Checks the database for members whose grace period has expired and kicks them.
   * This function is designed to be called periodically by a cron job.
   */
  private async processPendingKicks() {
    const dueKicks = await this.db.getDueKicks();
    if (dueKicks.length === 0) return;

    console.log(
      `[Kick] Found ${dueKicks.length} member(s) to process for kicking.`
    );

    const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) return;

    for (const warning of dueKicks) {
      try {
        const member = await guild.members.fetch(warning.user_id);

        // Final check: maybe they renewed just in time?
        if (MembershipUtils.hasYouTubeMembership(member)) {
          console.log(
            `✅ ${member.user.tag} renewed membership, cancelling kick.`
          );
          await this.db.deleteMembershipWarning(member.id);
          continue;
        }

        // Proceed with kick
        await this.kickMember(member);
      } catch (error) {
        // If member is not found (already left/kicked), just clean up the DB entry.
        if (error instanceof Error && (error as any).code === 10007) {
          console.log(
            `[Kick] Member ${warning.user_id} already gone. Cleaning up warning.`
          );
        } else {
          console.error(
            `[Kick] Error processing kick for ${warning.user_id}:`,
            error
          );
        }
        // Always clean up the warning to prevent reprocessing errors
        await this.db.deleteMembershipWarning(warning.user_id);
      }
    }
  }

  /**
   * The actual logic for kicking a member and logging it.
   */
  private async kickMember(member: GuildMember) {
    try {
      const userData = await this.db.getUserByDiscordId(member.id);
      const warning = await this.db.getPendingWarning(member.id);

      // Kalau tidak ada warning, jangan kick
      if (!warning) {
        console.log(
          `ℹ️ No warning found for ${member.user.tag}, skipping kick`
        );
        return;
      }

      // Cek membership aktif lagi
      if (MembershipUtils.hasYouTubeMembership(member)) {
        console.log(
          `✅ ${member.user.tag} renewed membership, cancelling kick`
        );
        return;
      }

      // Validasi waktu (grace period)
      const kickAt = new Date(warning.kick_at);
      if (new Date() < kickAt) {
        console.log(
          `⏳ Grace period not expired yet for ${member.user.tag}, skipping`
        );
        return;
      }

      // Update database - remove batch assignment
      if (userData?.current_batch) {
        await this.db.updateUserBatch(userData.id, null);
        await this.db.decrementBatchParticipants(userData.current_batch);
        console.log(
          `📉 Freed slot in batch ${userData.current_batch} for ${member.user.tag}`
        );
      }

      // Send DM
      const ok = await safeDM(member, {
        content:
          "❌ **Anda telah di-kick dari server karena YouTube Membership tidak diperpanjang.**\n\n" +
          "Anda dapat bergabung kembali setelah memiliki membership yang valid.",
      });

      if (!ok) {
        console.log(
          `⚠️ Could not send final DM to ${member.user.tag} before kick`
        );
      }

      // Kick member
      await member.kick("YouTube Membership expired after 24h grace period");
      console.log(`🦵 Kicked ${member.user.tag} due to expired membership`);

      // Baru dihapus dari DB setelah berhasil kick
      await this.db.deleteMembershipWarning(member.id);

      // Logging
      const logChannel = member.guild.channels.cache.find(
        (ch) => ch.name.includes("admin") || ch.name.includes("log")
      );
      if (logChannel && logChannel.isTextBased()) {
        await logChannel.send({
          content:
            `🦵 **Member Kicked**: ${member.user.tag} (${member.id})\n` +
            `**Reason**: YouTube Membership expired\n` +
            `**Batch freed**: ${userData?.current_batch || "None"}`,
        });
      }
    } catch (error) {
      console.error(`❌ Error kicking member ${member.user.tag}:`, error);
    }
  }

  /**
   * Cancels a pending warning by deleting it from the database.
   */
  private async cancelWarning(userId: string) {
    try {
      await this.db.deleteMembershipWarning(userId);

      const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
      if (!guild) return;

      const member = await guild.members.fetch(userId).catch(() => null);
      if (!member) return;

      const ok = await safeDM(member, {
        content:
          "✅ **Membership dikonfirmasi!** Peringatan dibatalkan. Terima kasih telah memperpanjang YouTube Membership Anda! 🎉",
      });

      if (ok) {
        console.log(
          `✅ Warning cancelled for ${member.user.tag} - membership renewed`
        );
      } else {
        console.warn(
          `⚠️ Could not DM ${member.user.tag} about cancelled warning`
        );
      }
    } catch (error) {
      console.error(`[Cancel] Error cancelling warning for ${userId}:`, error);
    }
  }
}
