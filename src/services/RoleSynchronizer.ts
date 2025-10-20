import { Client } from "discord.js";
import { DatabaseService } from "./DatabaseService";
import cron, { ScheduledTask } from "node-cron";
import { safeDM } from "../utils/SafeDM";

/**
 * This class periodically synchronizes roles for new users by checking a 'needs_sync' flag in the database.
 * This approach is highly efficient and scalable as it avoids scanning the entire user table.
 */
export class RoleSynchronizer {
  private client: Client;
  private db: DatabaseService;
  private task: ScheduledTask | null = null;
  private isShuttingDown = false;

  constructor(client: Client, db: DatabaseService) {
    this.client = client;
    this.db = db;
  }

  public start() {
    // Schedule to run every 5 seconds for faster sync
    this.task = cron.schedule("*/5 * * * * *", async () => {
      if (this.isShuttingDown) return;

      try {
        await this.synchronizeRoles();
      } catch (err) {
        console.error("[Sync] Critical error during role sync:", err);
        // Jangan throw, biarkan cron continue
      }
    });

    console.log("✅ Smart Role Synchronizer started.");
  }

  public stop() {
    if (this.task) {
      this.isShuttingDown = true;
      this.task.stop();
      console.log("⏹️ Role synchronization task stopped.");
    }
  }

  /**
   * Fetches only users that need synchronization, processes them, and marks them as synced.
   */
  public async synchronizeRoles() {
    if (this.isShuttingDown) return;
    const usersToSync = await this.db.getUsersNeedingSync();

    if (usersToSync.length === 0) {
      return; // No new users, task is done instantly.
    }

    console.log(`[Sync] Found ${usersToSync.length} new user(s) to process.`);

    const guild = this.client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) return;

    const expertRoleId = process.env.EXPERT_ACCESS_ROLE_ID!;
    const beginnerRoleId = process.env.BEGINNER_ROLE_ID!;

    for (const user of usersToSync) {
      // CRITICAL FIX: If a user needs sync but has no discord_id,
      // do NOT process them and do NOT mark them as synced. Just skip.
      if (!user.discord_id) {
        console.warn(
          `[Sync] Skipping user ID ${user.id} because they have no discord_id set.`
        );
        continue;
      }

      try {
        const member = await guild.members.fetch(user.discord_id);

        if (user.level === "expert") {
          await member.roles.add(expertRoleId);
          await safeDM(member, {
            content: `🎉 Halo **${user.discord_username}**! Akun Anda telah berhasil disinkronkan. Anda sekarang memiliki role **Expert**.`,
          });
        } else if (user.level === "beginner") {
          await member.roles.add(beginnerRoleId);
          await safeDM(member, {
            content: `🎉 Halo **${user.discord_username}**! Akun Anda telah berhasil disinkronkan. Anda sekarang memiliki role **Beginner**. Jka ingin mengikuti bimbel silakan pilih batch di panel registrasi.`,
          });
        }

        console.log(`[Sync] Assigned ${user.level} role to ${member.user.tag}`);
        // Mark as synced only after successful processing.
        await this.db.markUserAsSynced(user.id);
      } catch (error) {
        if (error instanceof Error && (error as any).code === 10007) {
          // Unknown Member
          // User is not in the server. Mark as synced so we don't try again.
          // They will be handled by the 'guildMemberAdd' event if they join later.
          console.log(
            `[Sync] User ${user.discord_id} not found in server. Marking as synced.`
          );
          await this.db.markUserAsSynced(user.id);
        } else {
          // For other errors (e.g., Discord API down), don't mark as synced.
          // The task will retry in the next 5-second cycle.
          console.error(
            `[Sync] Error processing user ${user.discord_id}. Will retry.`,
            error
          );
        }
      }
    }
  }
}
