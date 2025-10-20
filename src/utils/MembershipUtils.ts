import { GuildMember } from "discord.js";

export class MembershipUtils {
  /**
   * Checks if a member has either of the required YouTube membership roles.
   * @param member The guild member to check.
   * @returns True if the member has at least one of the membership roles, false otherwise.
   */
  public static hasYouTubeMembership(member: GuildMember): boolean {
    const roleA_ID = process.env.MEMBERSHIP_YOUTUBE_TYPE_A_ROLE_ID;
    const roleB_ID = process.env.MEMBERSHIP_YOUTUBE_TYPE_B_ROLE_ID;
    const memberdiscord = process.env.MEMBER_DISCORD_ROLE_ID;

    // It's crucial to check if the environment variables are set.
    if (!roleA_ID || !roleB_ID || !memberdiscord) {
      console.error(
        "⚠️ CRITICAL: MEMBERSHIP_YOUTUBE_TYPE_A_ROLE_ID or MEMBERSHIP_YOUTUBE_TYPE_B_ROLE_ID is not set in the .env file. Membership check is disabled to prevent accidental kicks."
      );
      // Return true as a fail-safe. If we return false, everyone might get kicked.
      return true;
    }

    const hasRoleA = member.roles.cache.has(roleA_ID);
    const hasRoleB = member.roles.cache.has(roleB_ID);
    const hasMemberDiscord = member.roles.cache.has(memberdiscord);

    return hasRoleA || hasRoleB || hasMemberDiscord;
  }

  /**
   * Checks if a member is protected from automatic actions like kicks.
   * @param member The guild member to check.
   * @returns True if the member has a protected role (e.g., Admin, Member Lama).
   */
  public static isProtectedMember(member: GuildMember): boolean {
    const protectedRoleIDs = [
      process.env.ADMIN_ROLE_ID,
      process.env.MEMBER_LAMA_ROLE_ID,
      process.env.MEMBER_DISCORD_ROLE_ID,
      process.env.SERVER_BOSTER_ROLE_ID,
      process.env.SETRA_AI_1_ROLE_ID,
      process.env.SETRA_AI_2_ROLE_ID,
      process.env.TICKET_TOOL_ROLE_ID,
    ].filter(Boolean) as string[];

    if (protectedRoleIDs.length === 0) {
      console.warn("⚠️ No protected role IDs set in environment variables.");
      return false;
    }

    return protectedRoleIDs.some((roleId) => member.roles.cache.has(roleId));
  }
}
