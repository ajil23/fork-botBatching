import mysql from "mysql2/promise";
import { User, Batch } from "../types";

export class DatabaseService {
  private connection: mysql.Connection | null = null;

  async connect() {
    try {
      this.connection = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: parseInt(process.env.DB_PORT || "3306"),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        charset: "utf8mb4",
      });

      console.log("✅ Database connected successfully");
      console.log("Database Name:", process.env.DB_NAME);
    } catch (error) {
      console.error("❌ Database connection failed:", error);
      throw error;
    }
  }

  async disconnect() {
    if (this.connection) {
      await this.connection.end();
      console.log("Database disconnected");
    }
  }

  // User related queries

  /**
   * Update batch user setelah memilih batch (untuk level beginner)
   */
  async updateUserBatch(userId: number, batchId: number | null): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");

    await this.connection.execute(
      "UPDATE membership SET current_batch = ? WHERE id = ?",
      [batchId, userId]
    );
  }

  async getUserByDiscordId(discordId: string): Promise<User | null> {
    if (!this.connection) throw new Error("Database not connected");

    const [rows] = await this.connection.execute(
      "SELECT * FROM membership WHERE discord_id = ?",
      [discordId]
    );

    const users = rows as User[];
    return users.length > 0 ? users[0] : null;
  }

  // Batch related queries
  async getAllBatches(): Promise<Batch[]> {
    if (!this.connection) throw new Error("Database not connected");

    const [rows] = await this.connection.execute(
      "SELECT * FROM batches ORDER BY id ASC"
    );

    return rows as Batch[];
  }

  async getBatchById(id: number): Promise<Batch | null> {
    if (!this.connection) throw new Error("Database not connected");

    const [rows] = await this.connection.execute(
      "SELECT * FROM batches WHERE id = ?",
      [id]
    );

    const batches = rows as Batch[];
    return batches.length > 0 ? batches[0] : null;
  }

  async incrementBatchParticipants(batchId: number): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");

    await this.connection.execute(
      "UPDATE batches SET current_participants = current_participants + 1 WHERE id = ?",
      [batchId]
    );
  }

  async decrementBatchParticipants(batchId: number): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");

    await this.connection.beginTransaction();
    try {
      // Get current batch info
      const [rows] = await this.connection.execute(
        "SELECT current_participants, max_participants, status FROM batches WHERE id = ? FOR UPDATE",
        [batchId]
      );

      const batch = (rows as any[])[0];
      if (!batch) {
        await this.connection.rollback();
        return;
      }

      const newCount = Math.max(batch.current_participants - 1, 0);

      // Update participant count
      await this.connection.execute(
        "UPDATE batches SET current_participants = ? WHERE id = ?",
        [newCount, batchId]
      );

      // FIXED: Reopen batch if it was full and now has space
      if (batch.status === "full" && newCount < batch.max_participants) {
        await this.connection.execute(
          "UPDATE batches SET status = 'waiting' WHERE id = ?",
          [batchId]
        );
        console.log(
          `✅ Batch ${batchId} reopened to WAITING (${newCount}/${batch.max_participants})`
        );
      }

      await this.connection.commit();
    } catch (error) {
      await this.connection.rollback();
      console.error(`Error in decrementBatchParticipants:`, error);
      throw error;
    }
  }

  async updateBatchStatus(
    batchId: number,
    status: "waiting" | "starting" | "active" | "full" | "completed"
  ): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "UPDATE batches SET status = ? WHERE id = ?",
      [status, batchId]
    );
  }

  async updateBatchForumChannel(
    batchId: number,
    channelId: string
  ): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "UPDATE batches SET forum_channel_id = ? WHERE id = ?",
      [channelId, batchId]
    );
    console.log(`Updated batch ${batchId} with forum channel ID ${channelId}`);
  }

  async updateBatchGeneralChannel(
    batchId: number,
    channelId: string
  ): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "UPDATE batches SET general_channel_id = ? WHERE id = ?",
      [channelId, batchId]
    );
    console.log(
      `Updated batch ${batchId} with general channel ID ${channelId}`
    );
  }

  async resetBatchParticipants(batchId: number): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "UPDATE batches SET current_participants = 0 WHERE id = ?",
      [batchId]
    );
  }

  /**
   * Assigns a user to a batch within a transaction to ensure data consistency.
   * It updates the user's current batch and increments the batch participant count.
   */
  async assignUserToBatch(
    userId: number,
    batchId: number
  ): Promise<{ success: boolean; reason?: string }> {
    if (!this.connection) throw new Error("Database not connected");

    await this.connection.beginTransaction();
    try {
      // 1. Lock and check batch capacity
      const [batchRows] = await this.connection.execute(
        "SELECT current_participants, max_participants, status FROM batches WHERE id = ? FOR UPDATE",
        [batchId]
      );

      const batch = (batchRows as any[])[0];
      if (!batch) {
        await this.connection.rollback();
        return { success: false, reason: "Batch tidak ditemukan" };
      }

      if (batch.status === "completed") {
        await this.connection.rollback();
        return { success: false, reason: "Batch sudah selesai" };
      }

      if (batch.current_participants >= batch.max_participants) {
        await this.connection.rollback();
        return { success: false, reason: "Batch sudah penuh" };
      }

      if (batch.status === "full") {
        await this.connection.rollback();
        return { success: false, reason: "Batch sudah penuh" };
      }

      // 2. Check user not in another batch
      const [userRows] = await this.connection.execute(
        "SELECT current_batch FROM membership WHERE id = ? FOR UPDATE",
        [userId]
      );

      const user = (userRows as any[])[0];
      if (user.current_batch && user.current_batch !== batchId) {
        await this.connection.rollback();
        return { success: false, reason: "Anda sudah terdaftar di batch lain" };
      }

      // 3. Update user's batch
      await this.connection.execute(
        "UPDATE membership SET current_batch = ? WHERE id = ?",
        [batchId, userId]
      );

      // 4. Atomic increment with capacity check
      const [updateResult]: any = await this.connection.execute(
        `UPDATE batches 
       SET current_participants = current_participants + 1 
       WHERE id = ? 
       AND current_participants < max_participants`,
        [batchId]
      );

      // Check if update was successful
      if (updateResult.affectedRows === 0) {
        // Batch became full in the meantime
        await this.connection.rollback();
        return {
          success: false,
          reason: "Batch sudah penuh (race condition prevented)",
        };
      }

      // 5. Get updated count and check if batch should become full
      const [updatedBatch] = await this.connection.execute(
        "SELECT current_participants, max_participants FROM batches WHERE id = ?",
        [batchId]
      );

      const newBatch = (updatedBatch as any[])[0];

      // Auto-update to 'full' if capacity reached
      if (
        newBatch.current_participants >= newBatch.max_participants &&
        batch.status === "waiting"
      ) {
        await this.connection.execute(
          "UPDATE batches SET status = 'full' WHERE id = ?",
          [batchId]
        );
        console.log(
          `✅ Batch ${batchId} auto-updated to FULL (${newBatch.current_participants}/${newBatch.max_participants})`
        );
      }

      await this.connection.commit();
      return { success: true };
    } catch (error) {
      await this.connection.rollback();
      console.error(`Transaction failed for assignUserToBatch`, error);
      throw error;
    }
  }

  async getUsersInBatch(batchId: number): Promise<User[]> {
    if (!this.connection) throw new Error("Database not connected");

    const [rows] = await this.connection.execute(
      "SELECT * FROM membership WHERE current_batch = ? AND discord_id IS NOT NULL",
      [batchId]
    );

    return rows as User[];
  }

  async getAllVerifiedUsers(): Promise<User[]> {
    if (!this.connection) throw new Error("Database not connected");

    const [rows] = await this.connection.execute(
      "SELECT * FROM membership WHERE discord_id IS NOT NULL"
    );

    return rows as User[];
  }

  //

  async getUsersNeedingSync(): Promise<User[]> {
    if (!this.connection) throw new Error("Database not connected");
    const [rows] = await this.connection.execute(
      "SELECT * FROM membership WHERE needs_discord_sync = TRUE"
    );
    return rows as User[];
  }

  async markUserAsSynced(userId: number): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "UPDATE membership SET needs_discord_sync = FALSE WHERE id = ?",
      [userId]
    );
  }

  //

  async createMembershipWarning(
    userId: string,
    discordUsername: string,
    kickAt: Date
  ): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "INSERT INTO membership_warnings (user_id, discord_username, kick_at) VALUES (?, ?, ?)",
      [userId, discordUsername, kickAt]
    );
  }

  async getPendingWarning(userId: string): Promise<any | null> {
    if (!this.connection) throw new Error("Database not connected");
    const [rows] = await this.connection.execute(
      "SELECT * FROM membership_warnings WHERE user_id = ?",
      [userId]
    );
    return (rows as any[]).length > 0 ? (rows as any[])[0] : null;
  }

  async getDueKicks(): Promise<any[]> {
    if (!this.connection) throw new Error("Database not connected");
    const [rows] = await this.connection.execute(
      "SELECT * FROM membership_warnings WHERE kick_at <= NOW()"
    );
    return rows as any[];
  }

  async deleteMembershipWarning(userId: string): Promise<void> {
    if (!this.connection) throw new Error("Database not connected");
    await this.connection.execute(
      "DELETE FROM membership_warnings WHERE user_id = ?",
      [userId]
    );
  }
}
