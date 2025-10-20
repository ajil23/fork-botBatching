import { GuildMember } from "discord.js";
import { MembershipUtils } from "../utils/MembershipUtils";
import { DatabaseService } from "./DatabaseService";

export class ValidationService {
  private db: DatabaseService;

  constructor(database: DatabaseService) {
    this.db = database;
  }

  /**
   * Validate batch selection - FIXED with proper capacity check
   */
  async canSelectBatch(
    member: GuildMember,
    batchId: number
  ): Promise<{ valid: boolean; reason?: string }> {
    // 1. Check membership
    if (!MembershipUtils.hasYouTubeMembership(member)) {
      return {
        valid: false,
        reason: "❌ YouTube Membership Anda tidak valid atau sudah berakhir.",
      };
    }

    // 2. Check user registered
    const user = await this.db.getUserByDiscordId(member.id);
    if (!user) {
      return {
        valid: false,
        reason: "❌ Akun Anda tidak ditemukan. Silakan daftar terlebih dahulu.",
      };
    }

    // 3. Check level is beginner
    if (user.level !== "beginner") {
      return {
        valid: false,
        reason: "❌ Fitur batch hanya untuk member level Beginner.",
      };
    }

    // 4. Check user not already in another batch
    if (user.current_batch && user.current_batch !== batchId) {
      return {
        valid: false,
        reason: "❌ Anda sudah terdaftar di batch lain.",
      };
    }

    // 5. Check batch exists and available
    const batch = await this.db.getBatchById(batchId);
    if (!batch) {
      return { valid: false, reason: "❌ Batch tidak ditemukan." };
    }

    // 6. FIXED: Check if batch is completed
    if (batch.status === "completed") {
      return { valid: false, reason: "❌ Batch ini sudah selesai." };
    }

    // 7. FIXED: Check capacity BEFORE allowing selection
    if (batch.current_participants >= batch.max_participants) {
      return {
        valid: false,
        reason: "❌ Batch ini sudah penuh. Silakan pilih batch lain.",
      };
    }

    // 8. FIXED: Check if batch is full status
    if (batch.status === "full") {
      return {
        valid: false,
        reason: "❌ Batch ini sudah penuh dan tidak menerima pendaftaran.",
      };
    }

    return { valid: true };
  }

  async getUserAccessType(
    discordId: string
  ): Promise<"expert" | "beginner" | null> {
    const user = await this.db.getUserByDiscordId(discordId);
    return user ? user.level : null;
  }
}
