import { Client, Guild, GuildMember } from "discord.js";
import { DatabaseService } from "./DatabaseService";
import { MembershipUtils } from "../utils/MembershipUtils";
import { ChannelCreator } from "./ChannelCreator";
import cron, { ScheduledTask } from "node-cron";
import { safeDM } from "../utils/SafeDM";

export class BatchManager {
  private client: Client;
  private db: DatabaseService;
  private channelCreator: ChannelCreator;
  private monitoringTask: ScheduledTask | null = null;
  private isShuttingDown = false;

  constructor(client: Client, database: DatabaseService) {
    this.client = client;
    this.db = database;
    this.channelCreator = new ChannelCreator(client, database);
  }

  /**
   * Starts the batch monitoring cron job.
   * Checks every minute for batches that should be started.
   */
  startMonitoring() {
    // Check every minute

    this.monitoringTask = cron.schedule("* * * * *", async () => {
      if (this.isShuttingDown) return;
      console.log("🔍 Starting check for batches to activate...");
      try {
        await this.checkBatchesToStart(); // Cek batch yang akan dimulai
        await this.checkBatchesToComplete(); // Cek batch yang akan selesai
      } catch (err) {
        console.error(
          "[Sync] Critical error during check batch to start and check batch complete:",
          err
        );
        // Jangan throw, biarkan cron continue
      }
    });

    console.log("✅ Batch monitoring started (every minute)");
  }

  /**
   * Stops the batch monitoring cron job.
   */
  stopMonitoring() {
    this.isShuttingDown = true;
    if (this.monitoringTask) {
      this.monitoringTask.stop();
      console.log("⏹️ Batch monitoring stopped");
    }
  }

  /**
   * Start a batch - move waiting members to active
   */
  async startBatch(
    batchId: number
  ): Promise<{ success: boolean; moved: number; errors: string[] }> {
    const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) {
      return { success: false, moved: 0, errors: ["Guild not found"] };
    }

    const batch = await this.db.getBatchById(batchId);
    if (!batch) {
      return { success: false, moved: 0, errors: ["Batch not found"] };
    }

    if (batch.status !== "waiting" && batch.status !== "full") {
      return {
        success: false,
        moved: 0,
        errors: [`Batch is in '${batch.status}' status, cannot start`],
      };
    }

    try {
      // 1. Update to 'starting' status
      await this.db.updateBatchStatus(batchId, "starting");
      console.log(`📝 Batch ${batchId} status: ${batch.status} → starting`);

      // 2. Create channels (idempotent)
      console.log(`📺 Creating channels for batch ${batchId}...`);
      await this.channelCreator.createBatchChannels(guild, batchId, batch.name);

      // 3. Get waiting members and process them
      const waitingMembers = await this.getWaitingMembers(guild, batchId);
      const errors: string[] = [];
      let movedCount = 0;
      let removedCount = 0;

      for (const member of waitingMembers) {
        try {
          // FIXED: Check membership and remove if expired
          if (!MembershipUtils.hasYouTubeMembership(member)) {
            // Remove from batch and free slot
            const userData = await this.db.getUserByDiscordId(member.id);

            if (userData && userData.current_batch === batchId) {
              await this.db.updateUserBatch(userData.id, null);
              await this.db.decrementBatchParticipants(batchId);

              // Remove waiting role
              const waitingRole = guild.roles.cache.find(
                (role) => role.name === `waiting-batch-${batchId}`
              );
              if (waitingRole && member.roles.cache.has(waitingRole.id)) {
                await member.roles.remove(waitingRole);
              }

              removedCount++;
              console.log(
                `🗑️ Removed ${member.user.tag} from batch ${batchId} - membership expired`
              );

              // Notify member safely
              const ok = await safeDM(member, {
                content:
                  `⚠️ **YouTube Membership Expired**\n\n` +
                  `Anda telah dihapus dari Batch ${batchId} karena membership tidak aktif saat batch dimulai.\n\n` +
                  `Untuk bergabung kembali, perpanjang membership dan pilih batch yang tersedia.`,
              });

              if (!ok) {
                console.warn(
                  `⚠️ Could not send removal DM to ${member.user.tag}`
                );
              }
            }

            errors.push(`${member.user.tag} - Removed: No YouTube membership`);
            continue;
          }

          // Move valid members to active
          await this.moveToActive(member, batchId);
          movedCount++;
        } catch (error) {
          errors.push(
            `${member.user.tag} - ${
              error instanceof Error ? error.message : "Unknown error"
            }`
          );
        }
      }

      // 4. ALWAYS update to 'active' - don't let errors prevent this
      await this.db.updateBatchStatus(batchId, "active");

      console.log(
        `✅ Batch ${batchId} started:\n` +
          `   - Activated: ${movedCount} members\n` +
          `   - Removed: ${removedCount} members (expired membership)\n` +
          `   - Errors: ${errors.length}`
      );

      return { success: true, moved: movedCount, errors };
    } catch (error) {
      console.error(`❌ Critical error starting batch ${batchId}:`, error);

      // FIX #7: Try to update status to 'active' even if errors occurred
      try {
        await this.db.updateBatchStatus(batchId, "active");
        console.log(`⚠️ Batch ${batchId} marked as active despite errors`);
      } catch (statusError) {
        console.error(`❌ Failed to update batch status:`, statusError);
      }

      return {
        success: false,
        moved: 0,
        errors: [error instanceof Error ? error.message : "Unknown error"],
      };
    }
  }

  /**
   * Complete a batch - remove active roles
   */
  async completeBatch(
    batchId: number
  ): Promise<{ success: boolean; processed: number; errors: string[] }> {
    const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) {
      return { success: false, processed: 0, errors: ["Guild not found"] };
    }

    try {
      // 1. CRITICAL: Update status FIRST to prevent re-processing
      await this.db.updateBatchStatus(batchId, "completed");
      console.log(`✅ Batch ${batchId} marked as completed in database`);

      // 2. Clear user assignments in DB
      await this.db.resetBatchParticipants(batchId);

      const usersInBatch = await this.db.getUsersInBatch(batchId);
      for (const user of usersInBatch) {
        await this.db.updateUserBatch(user.id, null);
      }
      console.log(`🧹 Cleared ${usersInBatch.length} user batch assignments`);

      // 3. Remove roles from Discord members (can fail gracefully)
      const activeMembers = await this.getActiveMembers(guild, batchId);
      const errors: string[] = [];
      let processedCount = 0;

      for (const member of activeMembers) {
        try {
          const activeRole = guild.roles.cache.find(
            (role) => role.name === `batch-${batchId}-active`
          );

          if (activeRole && member.roles.cache.has(activeRole.id)) {
            await member.roles.remove(activeRole);
          }

          const ok = await safeDM(member, {
            content:
              `🎓 **Batch ${batchId} telah berakhir!**\n\n` +
              `Terima kasih telah berpartisipasi. Anda sekarang dapat mendaftar untuk batch baru.`,
          });

          if (!ok) {
            console.warn(
              `⚠️ Could not send batch end DM to ${member.user.tag}`
            );
          }

          processedCount++;
        } catch (error) {
          errors.push(
            `${member.user.tag} - ${
              error instanceof Error ? error.message : "Unknown error"
            }`
          );
        }
      }

      // 4. Archive channels and roles (wrapped in try-catch)
      console.log(`🧹 Archiving channels and roles for batch ${batchId}...`);
      try {
        await this.channelCreator.archiveBatch(guild, batchId);
      } catch (archiveError) {
        console.error(
          `⚠️ Archive partially failed, but batch is completed:`,
          archiveError
        );
        errors.push(
          `Archive error: ${
            archiveError instanceof Error ? archiveError.message : "Unknown"
          }`
        );
      }

      console.log(
        `✅ Batch ${batchId} completion summary:\n` +
          `   - Processed: ${processedCount} members\n` +
          `   - Errors: ${errors.length}`
      );

      return { success: true, processed: processedCount, errors };
    } catch (error) {
      console.error(`❌ Critical error completing batch ${batchId}:`, error);

      // CRITICAL: Ensure status is 'completed' even if errors occurred
      try {
        await this.db.updateBatchStatus(batchId, "completed");
        console.log(
          `⚠️ Force-marked batch ${batchId} as completed despite errors`
        );
      } catch (statusError) {
        console.error(`❌ FATAL: Could not update batch status:`, statusError);
      }

      return {
        success: false,
        processed: 0,
        errors: [error instanceof Error ? error.message : "Unknown error"],
      };
    }
  }

  /**
   * Checks all waiting batches and starts them if their start_date has passed.
   */
  private async checkBatchesToStart() {
    if (this.isShuttingDown) return;

    try {
      const allBatches = await this.db.getAllBatches();

      // FIXED: Include both 'waiting', 'full', and 'starting' status
      const batchesToCheck = allBatches.filter(
        (batch) =>
          (batch.status === "waiting" ||
            batch.status === "full" ||
            batch.status === "starting") &&
          batch.start_date
      );

      for (const batch of batchesToCheck) {
        const startDate = new Date(batch.start_date!);

        // FIXED: Start batch if date reached, regardless of full/waiting status
        if (startDate <= new Date()) {
          console.log(
            `📅 Batch ${batch.id} (${batch.status}) start date reached. Starting...`
          );
          await this.startBatch(batch.id);
        }
      }
    } catch (error) {
      console.error("❌ Error during automated batch start check:", error);
    }
  }

  /**
   * Checks all active batches and completes them if their end_date has passed.
   */
  private async checkBatchesToComplete() {
    if (this.isShuttingDown) return;
    try {
      const allBatches = await this.db.getAllBatches();
      const activeBatches = allBatches.filter(
        (batch) => batch.status === "active" && batch.end_date
      );

      for (const batch of activeBatches) {
        const endDate = new Date(batch.end_date!);
        if (endDate <= new Date()) {
          console.log(`Batch ${batch.id} end date reached. Completing...`);
          await this.completeBatch(batch.id);
        }
      }
    } catch (error) {
      console.error("❌ Error during automated batch complete check:", error);
    }
  }

  /**
   * Get members in waiting list for specific batch
   */
  private async getWaitingMembers(
    guild: Guild,
    batchId: number
  ): Promise<GuildMember[]> {
    const waitingRole = guild.roles.cache.find(
      (role) => role.name === `waiting-batch-${batchId}`
    );
    if (!waitingRole) return [];

    return Array.from(waitingRole.members.values());
  }

  /**
   * Get active members in specific batch
   */
  private async getActiveMembers(
    guild: Guild,
    batchId: number
  ): Promise<GuildMember[]> {
    const activeRole = guild.roles.cache.find(
      (role) => role.name === `batch-${batchId}-active`
    );
    if (!activeRole) return [];

    return Array.from(activeRole.members.values());
  }

  /**
   * Move member from waiting to active
   */
  private async moveToActive(member: GuildMember, batchId: number) {
    const guild = member.guild;

    // Remove waiting role
    const waitingRole = guild.roles.cache.find(
      (role) => role.name === `waiting-batch-${batchId}`
    );
    if (waitingRole && member.roles.cache.has(waitingRole.id)) {
      await member.roles.remove(waitingRole);
    }

    // Add active role
    const activeRoleName = `batch-${batchId}-active`;
    let activeRole = guild.roles.cache.find(
      (role) => role.name === activeRoleName
    );

    if (!activeRole) {
      activeRole = await guild.roles.create({
        name: activeRoleName,
        color: 0x00ff00,
        reason: `Auto-created active role for batch ${batchId}`,
      });
    }

    await member.roles.add(activeRole);

    // Send notification safely
    const ok = await safeDM(member, {
      content:
        `🎉 **Batch ${batchId} telah dimulai!**\n\n` +
        `Anda sekarang memiliki akses ke channel Bimbel batch-${batchId}.\n` +
        `Selamat belajar! 📚🚀`,
    });

    if (!ok) {
      console.warn(
        `⚠️ Could not send batch start notification to ${member.user.tag}`
      );
    }

    console.log(
      `✅ Moved ${member.user.tag} from waiting to active for batch ${batchId}`
    );
  }

  /**
   * Get batch statistics
   */
  async getBatchStats(batchId: number): Promise<{
    waiting: number;
    active: number;
    total: number;
  }> {
    const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) {
      return { waiting: 0, active: 0, total: 0 };
    }

    const waitingMembers = await this.getWaitingMembers(guild, batchId);
    const activeMembers = await this.getActiveMembers(guild, batchId);

    return {
      waiting: waitingMembers.length,
      active: activeMembers.length,
      total: waitingMembers.length + activeMembers.length,
    };
  }
}
