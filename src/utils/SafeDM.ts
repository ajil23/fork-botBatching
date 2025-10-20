import { GuildMember, MessagePayload, MessageCreateOptions } from "discord.js";

/**
 * Try to send a DM to a member safely.
 * Supports both string and object payload.
 * Returns true if sent, false if failed (e.g. DM disabled, bot blocked).
 */
export async function safeDM(
  member: GuildMember,
  content: string | MessagePayload | MessageCreateOptions
): Promise<boolean> {
  try {
    await member.send(content);
    return true;
  } catch (err: any) {
    if (err.code === 50007) {
      console.warn(
        `[DM] Cannot send DM to ${member.user.tag} (DM closed or bot blocked).`
      );
      return false;
    } else {
      console.error(
        `[DM] Unexpected error sending DM to ${member.user.tag}:`,
        err
      );
      return false;
    }
  }
}
